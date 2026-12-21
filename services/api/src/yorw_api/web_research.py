"""One-shot, task-scoped approval and source handling for public web reads."""
import json
import re
import time
import unicodedata
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from .library import now
from .providers import ProbeError
from .tool_errors import ToolFault
from .tool_registry import ToolSpec
from . import crossref
from .web_provider import Exa, TOOLS, public_url

APPROVAL_SECONDS = 90
MAX_WEB_CALLS = 8
SEND_WINDOW_SECONDS = 60
ABORT_CODES = {'CANCELLED','CONTEXT_CHANGED','CONFIG_CONFLICT','MEMORY_CHANGED','INTERRUPTED','TIMEOUT'}
WebProvider = Literal['Exa','Crossref']


def provider_selection(providers):
    return None if providers is None else sorted(set(providers))


class SessionWebChoice(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected: list[WebProvider] | None = Field(max_length=2)
    providers: list[WebProvider] | None = Field(max_length=2)


class WebSettings(BaseModel):
    model_config = ConfigDict(extra='forbid')
    enabled: bool = Field(strict=True)
    version: int = Field(ge=1,strict=True)


class WebDecision(BaseModel):
    model_config = ConfigDict(extra='forbid')
    approved: bool = Field(strict=True)


def validate(name,args):
    field = 'query' if name=='web_search' else 'url'
    expected = 'a single short public query' if field=='query' else 'a public HTTP or HTTPS URL'
    if not isinstance(args,dict) or set(args)!={field}:
        raise ToolFault('INVALID_ARGUMENT',field='arguments',expected=f'only {field}')
    value = args[field]
    if field=='url':
        ok = public_url(value)
    else:
        ok = (isinstance(value,str) and 1 <= len(value.strip()) <= 250
              and value==value.strip() and not any(unicodedata.category(c).startswith('C') for c in value))
    if not ok:
        raise ToolFault('INVALID_ARGUMENT',field=field,expected=expected)
    return {field:value}


class WebResearch:
    def __init__(self,host):
        self.host = host
        self.db = host.db
        self.provider = Exa()
        self.pending = {}
        self.metadata = crossref.Crossref()

    def metadata_settings(self):
        row=self.host.rows('SELECT crossref_enabled,crossref_version FROM web_preferences')[0]
        return {'provider':'Crossref','enabled':bool(row['crossref_enabled']),'version':row['crossref_version']}

    def save_metadata(self,value):
        with self.db.write() as conn:
            if self.metadata_settings()['version']!=value.version:
                raise HTTPException(409,detail='CONFIG_CONFLICT')
            conn.execute('UPDATE web_preferences SET crossref_enabled=?,crossref_version=crossref_version+1',
                         (int(value.enabled),))
            return self.metadata_settings()

    def config(self,name):
        return self.metadata_settings() if name in crossref.PAPERS else self.settings()

    def snapshot(self, providers=None):
        with self.db.lock:
            services=((TOOLS,self.settings()),(crossref.PAPERS,self.metadata_settings()))
            return {name:settings['version'] for names,settings in services if settings['enabled']
                    and (providers is None or settings['provider'] in providers) for name in names}


    def settings(self):
        row = self.host.rows('SELECT enabled,version FROM web_preferences')[0]
        return {**row,'enabled':bool(row['enabled']),'provider':'Exa'}

    def save(self,value):
        with self.db.write() as conn:
            if self.settings()['version']!=value.version:
                raise HTTPException(409,detail='CONFIG_CONFLICT')
            conn.execute('UPDATE web_preferences SET enabled=?,version=version+1',(int(value.enabled),))
            return self.settings()

    def check_provider(self,key):
        if not self.settings()['enabled']:
            raise HTTPException(409,detail='WEB_DISABLED')
        try:
            return self.provider.request('check',{},key)
        except ProbeError as error:
            return {'ok':False,'code':error.code}

    def list_pending(self,tid):
        with self.db.lock:
            if not self.live(tid):
                return []
            return [{k:v for k,v in item.items() if k not in ('key','until','version','state')}
                    for item in self.pending.get(tid,{}).values()
                    if item['state']=='waiting' and time.monotonic()<item['until']]

    def live(self,tid):
        stop = self.host.stops.get(tid)
        rows = self.host.rows("SELECT status FROM research_tasks WHERE id=?",(tid,))
        return stop is not None and not stop.is_set() and bool(rows and rows[0]['status']=='running')

    def decide(self,tid,approval_id,approved,key):
        with self.db.write() as conn:
            item = self.pending.get(tid,{}).get(approval_id)
            settings = self.config(item['tool']) if item else None
            if (not item or item['state']!='waiting' or time.monotonic()>=item['until']
                    or not self.live(tid) or not settings['enabled'] or item['version']!=settings['version']):
                raise HTTPException(409,detail='WEB_APPROVAL_EXPIRED')
            item['state'] = 'approved' if approved else 'denied'
            item['key'] = key if approved and item['provider']=='Exa' else ''
            self.host.event(conn,item['session_id'],tid,'web_decision',{'id':approval_id,'state':item['state']})
            return {'ok':True}


class WebTask:
    def __init__(self,service,sid,tid,current,*,snapshot=None,ready=lambda: True,automatic_key=None):
        self.automatic_key=automatic_key
        self.service,self.sid,self.tid,self.current = service,sid,tid,current
        self.db = service.db
        self.ready = ready
        self.versions = service.snapshot() if snapshot is None else snapshot
        self.web_calls = 0
        self.grants = {}
        self.waiting_for_local = set()
        self.sources = []

    def enabled_providers(self):
        return tuple(dict.fromkeys(self.service.config(name)['provider'] for name in self.versions if self.active(name)))

    def active(self,name):
        settings = self.service.config(name)
        return settings['enabled'] and settings['version']==self.versions.get(name)

    def register(self,registry):
        for name in self.versions:
            if name in crossref.PAPERS:
                registry.register(ToolSpec(name,crossref.PAPERS[name][0],crossref.schema(name),'bibliography',
                    lambda args,n=name:crossref.validate(n,args),lambda args:None,transport='mcp',permission='web'))
                continue
            field = 'query' if name=='web_search' else 'url'
            text = ('Search public webpages using a short query when enabled. Results are leads and cannot be cited.'
                    if name=='web_search' else
                    'Fetch one public URL when enabled. Only a returned W citation can be used as web evidence.')
            spec = {'type':'object','properties':{field:{'type':'string','maxLength':250 if field=='query' else 1500}},
                    'required':[field],'additionalProperties':False}
            registry.register(ToolSpec(name,text,spec,'web_results' if field=='query' else 'web_source',
                lambda args,n=name:validate(n,args),lambda args:None,transport='mcp',permission='web'))

    def prepare(self,calls,stop):
        todo = {}
        until = time.monotonic()+APPROVAL_SECONDS
        with self.db.write() as conn:
            self.current()
            for call in calls:
                if call.name not in self.versions or not self.active(call.name) or call.fault or not isinstance(call.value,dict):
                    continue
                if not self.ready():
                    self.waiting_for_local.add(call.id)
                    continue
                self.web_calls += 1
                if self.web_calls > MAX_WEB_CALLS:
                    break
                args = (crossref.validate if call.name in crossref.PAPERS else validate)(call.name,call.value)
                item = {'id':str(uuid4()),'task_id':self.tid,'session_id':self.sid,'call_id':call.id,
                        'provider':self.service.config(call.name)['provider'],'tool':call.name,'args':args,'until':until,'version':self.versions[call.name],
                        'state':'waiting','key':''}
                todo[item['id']] = item
            if not todo:
                return
            # An empty string is valid keyless Exa access. None keeps legacy clients interactive.
            if self.automatic_key is not None:
                for item in todo.values():
                    item.update(state='approved',send_by=time.monotonic()+SEND_WINDOW_SECONDS,
                                key=self.automatic_key if item['provider']=='Exa' else '')
                    self.grants[item['call_id']]=item
                return
            self.service.pending[self.tid] = todo
            self.service.host.event(conn,self.sid,self.tid,'web_pending',{'count':len(todo),'timeout_seconds':APPROVAL_SECONDS})
        try:
            while True:
                self.current()
                with self.db.lock:
                    for item in todo.values():
                        if not self.active(item['tool']):
                            item['state']='expired'
                    if all(item['state']!='waiting' for item in todo.values()):
                        break
                remaining = until-time.monotonic()
                if remaining<=0:
                    break
                stop.wait(min(.2,remaining))
            for item in todo.values():
                item['send_by'] = time.monotonic()+SEND_WINDOW_SECONDS
                self.grants[item['call_id']] = item
        finally:
            with self.db.write() as conn:
                self.service.pending.pop(self.tid,None)
                expired = sum(item['state']=='waiting' for item in todo.values())
                if expired:
                    self.service.host.event(conn,self.sid,self.tid,'web_pending_closed',{'count':expired})

    def execute(self,call):
        if not self.active(call.name):
            return {'state':'unavailable','code':'WEB_DISABLED'}
        if call.id in self.waiting_for_local:
            self.waiting_for_local.remove(call.id)
            return {'state':'unavailable','code':'WEB_IDENTIFY_ATTACHMENT_FIRST',
                    'message':'先读取附件的原文核对论文身份，再进行联网检索。'}
        item = self.grants.pop(call.id,None)
        if not item or item['state']!='approved':
            return {'state':'unavailable','code':('WEB_APPROVAL_EXPIRED' if item and item['state']=='waiting'
                    else 'WEB_DENIED' if item else 'WEB_DISABLED' if not self.active(call.name) else 'WEB_CALL_LIMIT')}
        if item['tool']!=call.name or item['args']!=call.value:
            return {'state':'unavailable','code':'WEB_APPROVAL_EXPIRED'}
        key = item.pop('key','')

        def can_send():
            self.current()
            if not self.active(call.name):
                raise ProbeError('WEB_DISABLED')
            if time.monotonic()>=item['send_by']:
                raise ProbeError('WEB_APPROVAL_EXPIRED')
        try:
            can_send()
            if call.name in crossref.PAPERS:
                result = self.service.metadata.request(call.name,item['args'],can_send)
            else:
                result = self.service.provider.request(call.name,item['args'],key,can_send)
        except ProbeError as error:
            if error.code in ABORT_CODES:
                raise
            return {'state':'unavailable','code':error.code}

        with self.db.write() as conn:
            self.current()
            if not self.active(call.name):
                return {'state':'unavailable','code':'WEB_DISABLED'}
            if call.name in crossref.PAPERS:
                for work in result['items']:
                    if not work['url']:
                        continue
                    work['citation']=f'W{len(self.sources)+1}'
                    self.sources.append({**work,'domain':'doi.org','text':'书目元数据，仅限书目核验'})
                conn.execute("UPDATE research_tasks SET web_sources_json=? WHERE id=? AND status='running'",
                             (json.dumps(self.sources,ensure_ascii=False),self.tid))
                return result
            if call.name=='web_search':
                return {'state':'ok','items':result}
            if not result:
                return {'state':'unavailable','code':'WEB_PAGE_UNAVAILABLE'}
            source = {'citation':f'W{len(self.sources)+1}','title':result['title'],'url':result['url'],
                      'domain':urlsplit(result['url']).hostname,'accessed_at':now(),'text':result['text']}
            self.sources.append(source)
            conn.execute('UPDATE research_tasks SET web_sources_json=? WHERE id=? AND status=\'running\'',
                         (json.dumps(self.sources,ensure_ascii=False),self.tid))
            return {'state':'ok','source':source}
