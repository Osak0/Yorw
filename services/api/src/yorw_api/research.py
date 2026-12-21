"""Persistent research sessions with preview-only formal change tools. Only an explicit ask starts paid work."""
import json
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from uuid import UUID, uuid4
from typing import Literal
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from .library import now
from .providers import ProbeError
from .model_transport import stream_turn
from .research_tools import ResearchTools
from .foreground import assert_idle
from .agent.events import EventRecorder
from .agent.runtime import run_task
from .agent.budget_settings import BudgetEdit, effective as effective_budget, save as save_budget, settings as budget_settings
from .agent.context import proposal_state
from .agent.prompts import Intent
from .agent.registration import OPERATION_SCHEMA
from .web_research import provider_selection, SessionWebChoice, WebProvider


class Scope(BaseModel):
    model_config=ConfigDict(extra='forbid')
    mode:Literal['workspace','topic','document']='workspace'
    topic_id:UUID|None=None
    document_id:UUID|None=None
    @model_validator(mode='after')
    def valid(self):
        if ((self.mode=='topic') != (self.topic_id is not None)
                or (self.mode=='document') != (self.document_id is not None)):
            raise ValueError('scope')
        return self

    def wire(self):
        return self.model_dump(mode='json',exclude={'document_id'} if self.document_id is None else None)


class SkillInput(BaseModel):
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True)
    name:str=Field(min_length=1,max_length=64,pattern=r'^[a-z0-9]+(-[a-z0-9]+)*$')
    instructions:str=Field(min_length=1,max_length=12000)


class Ask(BaseModel):
    skill:SkillInput|None=None
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True)
    session_id:UUID|None=None
    scope:Scope=Field(default_factory=Scope)
    selected_document_ids:list[UUID]=Field(default_factory=list,max_length=10)
    question:str=Field(min_length=1,max_length=4000)
    request_id:UUID
    profile_id:UUID
    config_version:int=Field(ge=1,strict=True)
    web_providers:list[WebProvider]|None=Field(default=None,max_length=2)


class SessionEdit(BaseModel):
    model_config=ConfigDict(extra='forbid')
    version:int=Field(ge=1,strict=True)
    scope:Scope|None=None
    archived:bool|None=None
    title:str|None=Field(default=None,min_length=1,max_length=80)
    partition:str|None=Field(default=None,max_length=40)


class Research:
    def __init__(self,library,turn_fn=stream_turn,memory=None,*,execution=None,legacy_chat=None):
        self.recorder = EventRecorder(library.db)
        self.event = self.recorder.event
        self.fail = self.recorder.fail
        self.library,self.db,self.turn_fn=library,library.db,turn_fn
        self.mcp=None
        self.mcp_tasks=set()
        self.memory=memory
        from .document_research import DocumentResearch
        self.documents = DocumentResearch(self,legacy_chat)
        from .agent.optimization import DEFAULT
        self.execution = execution if execution is not None else DEFAULT
        from .web_research import WebResearch
        self.web = WebResearch(self)
        self.pool=ThreadPoolExecutor(max_workers=1,thread_name_prefix='research')
        self.stops={};self.closing=Event()
        if self.memory:self.memory.interrupt=self.interrupt_memory_task
        with self.db.write() as conn:
            conn.execute("UPDATE research_tasks SET status='interrupted',error_code='INTERRUPTED',updated_at=? WHERE status='running'",(now(),))

    def interrupt_memory_task(self,task_id):
        stop=self.stops.get(task_id)
        if stop:stop.set()

    def rows(self,sql,args=()):return self.library.rows(sql,args)

    def proposal_state(self,sid):
        return proposal_state(self,sid)

    def run(self,tid,config,key,tools,stop):
        return run_task(self,tid,config,key,tools,stop)

    def session(self,sid):
        rows=self.rows('SELECT * FROM research_sessions WHERE id=? AND deleted_at IS NULL',(sid,))
        if not rows:raise HTTPException(404,detail='SESSION_NOT_FOUND')
        item=rows[0];item['scope']=json.loads(item.pop('scope_json'))
        item['partition']=item.pop('partition_name','')
        item['web_providers']=json.loads(item.pop('web_providers_json') or 'null')
        return item

    def set_web_choice(self,sid,value):
        choice=provider_selection(value.providers)
        with self.db.write() as conn:
            current=self.session(sid)['web_providers']
            if current!=provider_selection(value.expected):
                raise HTTPException(409,detail='MCP_PREFERENCE_CHANGED')
            conn.execute('UPDATE research_sessions SET web_providers_json=? WHERE id=?',
                         (json.dumps(choice) if choice is not None else None,sid))
            self.event(conn,sid,None,'mcp_preference',{})
        return {'web_providers':choice}

    def listing(self):
        return {'items':[self.session(r['id']) for r in self.rows('SELECT id FROM research_sessions WHERE deleted_at IS NULL ORDER BY updated_at DESC,id')]}

    def view(self,sid,before=None):
        session=self.session(sid)
        try:tools=ResearchTools(self.library,session['scope'])
        except ProbeError:tools=None
        rows=self.rows('SELECT rowid AS ordinal,* FROM research_tasks WHERE session_id=? AND (? IS NULL OR rowid<?) ORDER BY rowid DESC LIMIT 100',(sid,before,before))
        candidates=tools.catalog.reply_candidates() if tools else None
        items=[]
        trace_indexes={}
        source_readers={}
        for item in reversed(rows):
            request=json.loads(item.pop('request_json'))
            selected=tuple(request.get('selected_document_ids', ()))
            item['sources']=json.loads(item.pop('sources_json'))
            item['web_sources']=json.loads(item.pop('web_sources_json'))
            item['web_pending']=self.web.list_pending(item['id'])
            trace=json.loads(item.pop('memory_recall_json'))
            item['memory_recall']=[]
            if self.memory and tools and any(ref.get('id') for ref in trace):
                if selected not in trace_indexes:
                    try:
                        reader = ResearchTools(self.library,session['scope'],selected=selected) if selected else tools
                        trace_indexes[selected]=self.memory.recall.trace_index(session['scope'],reader)
                    except ProbeError:
                        trace_indexes[selected]={}
                item['memory_recall']=self.memory.recall.visible_trace(trace_indexes[selected],trace)
            source_reader=tools
            if selected and session['scope']['mode']=='document' and item['sources']:
                if selected not in source_readers:
                    try:
                        source_readers[selected]=ResearchTools(self.library,session['scope'],selected=selected)
                    except ProbeError:
                        source_readers[selected]=tools
                source_reader=source_readers[selected]
            for source in item['sources']:
                source['available']=bool(source_reader and source_reader.available(source))
            item['profile']=json.loads(item.pop('profile_json'));item['usage']=json.loads(item.pop('usage_json'))
            if item['status']=='failed':
                failures = self.rows("SELECT data_json FROM research_events WHERE session_id=? AND task_id=? AND kind='error' ORDER BY sequence DESC LIMIT 1",(sid,item['id']))
                if failures:
                    item['model_diagnostics'] = json.loads(failures[0]['data_json']).get('diagnostics')
            item['scope']=json.loads(item.pop('scope_json'))
            if 'skill_name' in request:
                item['skill_name']=request['skill_name']
            item['selected_documents']=request.get('selected_documents', [])
            item['selected_document_ids']=request.get('selected_document_ids', [])
            item['tool_calls']=[{'call_id':row['call_id'],'name':row['name'],'status':row['status'],
                                 'transport':'mcp' if item['selected_documents'] and row['name'] in ('list_selected_documents','read_document','read_local') else 'native',
                                 **json.loads(row['execution_json']),
                                 'input':json.loads(row['input_json']),
                                 'summary':json.loads(row['result_json']) if row['result_json'] else None,
                                 'error':json.loads(row['error_json']) if row['error_json'] else None,
                                 'correctable':bool(row['correctable']) if row['correctable'] is not None else None,
                                 'refs':json.loads(row['refs_json'])}
                                for row in self.rows('SELECT * FROM research_tool_calls WHERE task_id=? ORDER BY sequence LIMIT 24',(item['id'],))]
            refs=[ref for call in item['tool_calls'] if call['status']=='ok' for ref in call['refs']]
            # Cards belong to the finished answer: while text is still streaming
            # they would race ahead of the reply and attach unrelated tool hits.
            item['references']=tools.catalog.reply_references(refs,item['body_md'],candidates) if tools and not item['selected_documents'] and item['status']=='completed' else []
            proposals=[] if item['selected_documents'] else self.rows("SELECT id,status FROM collaboration_proposals WHERE json_extract(origin_json,'$.task_id') IN (SELECT id FROM research_tasks WHERE session_id=?) ORDER BY updated_at DESC LIMIT 20",(sid,))
            own={row['id'] for row in self.rows("SELECT id FROM collaboration_proposals WHERE json_extract(origin_json,'$.task_id')=?",(item['id'],))}
            item['related_proposal_ids']=sorted(own) if item['selected_documents'] else [row['id'] for row in proposals if row['id'] in own or row['id'] in item['body_md'] or (item['id']==rows[0]['id'] and row['status']=='pending')]
            items.append(item)
        result={'session':session,'items':items,'before':rows[-1]['ordinal'] if len(rows)==100 else None}
        if session['scope']['mode']=='document' and before is None:
            result['legacy']=self.documents.legacy(session['scope']['document_id'],sid)
        return result

    def events(self,sid,after):
        self.session(sid)
        items=self.rows('SELECT sequence,task_id,kind,data_json,created_at FROM research_events WHERE session_id=? AND sequence>? ORDER BY sequence LIMIT 200',(sid,after))
        for item in items:item['data']=json.loads(item.pop('data_json'))
        return {'items':items}

    def stop(self,tid,code='CANCELLED'):
        with self.db.write() as conn:
            rows=self.rows('SELECT session_id,status FROM research_tasks WHERE id=?',(tid,))
            if not rows:raise HTTPException(404,detail='RESEARCH_TASK_NOT_FOUND')
            if rows[0]['status']=='running':
                if tid in self.stops:self.stops[tid].set()
                conn.execute("UPDATE research_tasks SET status=?,error_code=?,updated_at=? WHERE id=?",('cancelled' if code=='CANCELLED' else 'context_changed',code,now(),tid))
                self.event(conn,rows[0]['session_id'],tid,'stopped',{'code':code})
        return {'stopped':True}

    def edit(self,sid,value):
        scope=value.scope.wire() if value.scope else None
        if scope:
            try:ResearchTools(self.library,scope)
            except ProbeError:raise HTTPException(409,detail='SCOPE_CHANGED') from None
        title=value.title.strip() if value.title is not None else None
        if value.title is not None and not title:raise HTTPException(422,detail='TITLE_REQUIRED')
        partition=value.partition.strip() if value.partition is not None else None
        with self.db.write() as conn:
            session=self.session(sid)
            if session['version']!=value.version:raise HTTPException(409,detail='SESSION_CONFLICT')
            if scope and (scope['mode']=='document' or session['scope']['mode']=='document'):
                raise HTTPException(409,detail='DOCUMENT_SCOPE_FIXED')
            # Renaming or moving a session between partitions does not change the
            # material scope, so a running task keeps its snapshot and continues.
            if scope:
                active=self.rows("SELECT id FROM research_tasks WHERE session_id=? AND status='running'",(sid,))
                for row in active:
                    if row['id'] in self.stops:self.stops[row['id']].set()
                    conn.execute("UPDATE research_tasks SET status='context_changed',error_code='CONTEXT_CHANGED',updated_at=? WHERE id=?",(now(),row['id']))
            conn.execute('UPDATE research_sessions SET scope_json=?,archived=?,title=?,partition_name=?,version=version+1,updated_at=? WHERE id=?',
                (json.dumps(scope or session['scope']),int(value.archived) if value.archived is not None else session['archived'],
                 title or session['title'],partition if partition is not None else session['partition'],now(),sid))
            kind='scope_changed' if scope else 'renamed' if title else 'archived' if value.archived is not None else 'partitioned'
            self.event(conn,sid,None,kind,{'title':title or session['title'],'partition':partition if partition is not None else session['partition']} if not scope else scope)
        return self.session(sid)

    def remove(self,sid,version):
        with self.db.write() as conn:
            session=self.session(sid)
            if session['version']!=version:raise HTTPException(409,detail='SESSION_CONFLICT')
            for row in self.rows("SELECT id FROM research_tasks WHERE session_id=? AND status='running'",(sid,)):
                if row['id'] in self.stops:self.stops[row['id']].set()
                conn.execute("UPDATE research_tasks SET status='cancelled',error_code='SESSION_DELETED' WHERE id=?",(row['id'],))
            conn.execute('UPDATE research_sessions SET deleted_at=?,version=version+1 WHERE id=?',(now(),sid))
            if self.memory:
                conn.execute('INSERT OR IGNORE INTO research_memory_exclusions VALUES(?,?,?)',('session',sid,now()))
                self.memory.invalidate_tasks(conn,'global')
        return {'removed':True}

    def mcp_enabled(self):
        return bool(self.rows('SELECT mcp_enabled FROM workspace_meta')[0]['mcp_enabled'])

    def configure_mcp(self, action):
        # Serialize revocation with task admission. A new task always gets a fresh grant.
        with self.db.lock:
            if action in ('enable','disable'):
                with self.db.write() as conn:
                    conn.execute('UPDATE workspace_meta SET mcp_enabled=?',(action=='enable',))
            if action in ('disable','revoke'):
                for task_id in tuple(self.mcp_tasks):
                    self.stop(task_id)
            return self.mcp_status()

    def mcp_status(self):
        from .mcp_integration import DEFINITIONS
        with self.db.lock:
            active = any(tid in self.stops and not self.stops[tid].is_set() for tid in self.mcp_tasks)
            return {'enabled':self.mcp_enabled(),'active':bool(active),'tools':list(DEFINITIONS),
                    'credentials':'per_task','server':'workspace'}

    def start(self,value,key,embedding_key='',embedding_version=0,*,web_version=None,web_key=''):
        from hashlib import sha256
        raw=value.model_dump(mode='json',exclude={'skill'})
        if value.skill:
            raw['skill_name']=value.skill.name
            raw['skill_digest']=sha256(value.skill.instructions.encode()).hexdigest()
        choice=provider_selection(raw.pop('web_providers'))
        if choice is not None:
            raw['web_providers']=choice
        scope=value.scope.wire()
        raw['scope']=scope
        document_id=scope.get('document_id')
        selected=list(dict.fromkeys(raw.pop('selected_document_ids')))
        if document_id in selected:
            selected.remove(document_id)
        if selected: raw['selected_document_ids']=selected
        def same_request(saved):
            prior=json.loads(saved)
            prior.pop('selected_documents',None)
            prior.pop('document_context',None)
            prior.pop('web_grants',None)
            prior.pop('budget',None)
            return prior==raw
        # A retry acknowledges the existing task even if current memory grew later.
        with self.db.lock:
            old=self.rows('SELECT id,session_id,request_json FROM research_tasks WHERE request_id=?',(str(value.request_id),))
            if old:
                if not same_request(old[0]['request_json']):raise HTTPException(409,detail='REQUEST_CONFLICT')
                self.session(old[0]['session_id']);return {'session_id':old[0]['session_id'],'task_id':old[0]['id']}
        if self.memory and not selected and not Intent.classify(value.question).capability:
            try:
                context,_=self.memory.context(scope,value.question)
                if len(json.dumps(context,ensure_ascii=False).encode())+len(value.question.encode())+2500>self.memory.prefs()['input_limit']:raise ProbeError('INPUT_TOO_LONG')
            except ProbeError as error:raise HTTPException(409,detail=error.code) from None
        with self.db.write() as conn:
            old=self.rows('SELECT id,session_id,request_json FROM research_tasks WHERE request_id=?',(str(value.request_id),))
            if old:
                if not same_request(old[0]['request_json']):raise HTTPException(409,detail='REQUEST_CONFLICT')
                self.session(old[0]['session_id']);return {'session_id':old[0]['session_id'],'task_id':old[0]['id']}
            assert_idle(conn)
            if selected and not self.mcp_enabled():
                raise HTTPException(409,detail='MCP_DISABLED')
            if not key:raise HTTPException(409,detail='KEY_MISSING')
            configs=self.rows('SELECT * FROM model_profiles WHERE id=?',(str(value.profile_id),))
            if not configs:raise HTTPException(409,detail='PROFILE_NOT_FOUND')
            config=configs[0]
            if config['version']!=value.config_version:raise HTTPException(409,detail='CONFIG_CONFLICT')
            if not json.loads(config['tools_check'] or '{}').get('ok'):raise HTTPException(409,detail='TOOLS_NOT_VERIFIED')
            try:tools=ResearchTools(self.library,scope,selected=selected)
            except ProbeError as error:raise HTTPException(409,detail=error.code) from None
            if embedding_key and not selected:
                from .retrieval import authorized
                prefs, embedding = tools.retrieval_settings
                memory_choice=self.memory.recall.settings() if self.memory else {}
                memory_allowed=memory_choice.get('enabled') and memory_choice['provider_version']==embedding_version
                if not embedding or embedding['version']!=embedding_version or not (authorized(prefs) or memory_allowed):
                    raise HTTPException(409,detail='CONFIG_CHANGED')
                if authorized(prefs):
                    tools.embedding_key = embedding_key
                if memory_allowed:
                    tools.memory_embedding = (embedding_version,embedding_key)
            if selected: raw['selected_documents']=[doc for doc in tools.initial['documents'] if doc['id'] in selected]
            if document_id:
                raw['document_context']=tools.initial['documents'][0]['extraction_version']
            existing=self.documents.session_id(document_id) if document_id else None
            if document_id and value.session_id and str(value.session_id)!=existing:
                raise HTTPException(409,detail='SESSION_CONFLICT')
            sid=existing or (str(value.session_id) if value.session_id else str(uuid4()))
            if value.session_id or existing:
                session=self.session(sid)
                if session['archived']:raise HTTPException(409,detail='SESSION_ARCHIVED')
                if session['scope']!=scope:raise HTTPException(409,detail='SESSION_CONFLICT')
                if choice is not None and choice!=session['web_providers']:
                    raise HTTPException(409,detail='MCP_PREFERENCE_CHANGED')
            else:
                title = (tools.initial['documents'][0]['title'] or tools.initial['documents'][0]['original_name']) if document_id else value.question
                stamp=now();conn.execute('INSERT INTO research_sessions(id,title,scope_json,created_at,updated_at,web_providers_json) VALUES(?,?,?,?,?,?)',
                    (sid,title[:80],json.dumps(scope),stamp,stamp,json.dumps(choice) if choice is not None else None))
                if document_id:
                    conn.execute('INSERT INTO document_research_sessions(document_id,session_id) VALUES(?,?) ON CONFLICT(document_id) DO UPDATE SET session_id=excluded.session_id',(document_id,sid))
                session=self.session(sid)
            raw['web_grants']=self.web.snapshot(session['web_providers'])
            raw['budget']=effective_budget(budget_settings(self),config)
            if web_version is not None:
                for name in ('web_search','web_fetch'):
                    if raw['web_grants'].get(name)!=web_version:
                        raw['web_grants'].pop(name,None)
            tools.automatic_web_key=web_key if web_version is not None else None
            tools.skill=value.skill
            serialized=json.dumps(raw,sort_keys=True)
            tid=str(uuid4());stamp=now()
            tools.bind(sid,tid)
            profile={k:config[k] for k in ('id','name','provider','base_url','model','version')}
            conn.execute("INSERT INTO research_tasks(id,session_id,request_id,request_json,question,status,scope_json,scope_version,profile_json,created_at,updated_at) VALUES(?,?,?,?,?,'running',?,?,?,?,?)",(tid,sid,str(value.request_id),serialized,value.question,json.dumps(scope),session['version'],json.dumps(profile),stamp,stamp))
            conn.execute('UPDATE research_sessions SET updated_at=? WHERE id=?',(stamp,sid))
            self.event(conn,sid,tid,'started',{'model':profile['model']})
            stop=Event();self.stops[tid]=stop
            if self.mcp and self.mcp_enabled():
                self.mcp_tasks.add(tid)
        self.pool.submit(self.run,tid,profile,key,tools,stop)
        return {'session_id':sid,'task_id':tid}

    def close(self):
        self.closing.set()
        for stop in list(self.stops.values()):stop.set()
        self.pool.shutdown(wait=True,cancel_futures=True)


def router(service):
    routes=APIRouter(prefix='/v1/research')
    from .web_research import WebSettings, WebDecision

    @routes.get('/budget')
    def get_budget():
        return budget_settings(service)

    @routes.put('/budget')
    def update_budget(value:BudgetEdit):
        return save_budget(service,value)

    @routes.get('/metadata/settings')
    def metadata_settings():
        return service.web.metadata_settings()

    @routes.put('/metadata/settings')
    def save_metadata(value:WebSettings):
        return service.web.save_metadata(value)

    @routes.get('/web/settings')
    def web_settings():
        return service.web.settings()

    @routes.put('/web/settings')
    def save_web(value:WebSettings):
        return service.web.save(value)

    @routes.post('/web/check')
    def check_web(x_provider_key:str=Header(default='')):
        return service.web.check_provider(x_provider_key)

    @routes.get('/tasks/{tid}/web/source/{citation}')
    def web_source(tid:UUID,citation:str):
        from .web_provider import public_url
        rows = service.rows("SELECT t.web_sources_json FROM research_tasks t JOIN research_sessions s ON s.id=t.session_id "
                            "WHERE t.id=? AND s.deleted_at IS NULL",(str(tid),))
        for source in json.loads(rows[0]['web_sources_json']) if rows else []:
            if source['citation']==citation and public_url(source['url']):
                return {'url':source['url']}
        raise HTTPException(404,detail='SOURCE_UNAVAILABLE')

    @routes.post('/tasks/{tid}/web/{approval_id}')
    def decide_web(tid:UUID,approval_id:UUID,value:WebDecision,x_provider_key:str=Header(default='')):
        return service.web.decide(str(tid),str(approval_id),value.approved,x_provider_key)

    @routes.get('/workspace-mcp')
    def mcp_status():
        return service.mcp_status()

    @routes.post('/workspace-mcp/{action}')
    async def control(action:Literal['enable','disable','check','revoke']):
        import asyncio
        if action!='check':
            return await asyncio.to_thread(service.configure_mcp,action)
        status=await asyncio.to_thread(service.mcp_status)
        if not status['enabled']:
            raise HTTPException(409, detail='MCP_DISABLED')
        try:
            tools=await service.mcp.probe()
        except Exception:
            raise HTTPException(503,detail='MCP_DISCONNECTED') from None
        return {**status,'tools':tools,'verified':True}

    @routes.get('/sessions')
    def listing():return service.listing()
    @routes.put('/sessions/{sid}/mcp')
    def set_mcp(sid:UUID,value:SessionWebChoice):return service.set_web_choice(str(sid),value)
    @routes.get('/documents/{document_id}')
    def document(document_id:UUID):return service.documents.open(str(document_id))
    @routes.post('/tasks/{tid}/note')
    def note(tid:UUID):return service.documents.save_note(str(tid))
    @routes.post('/ask')
    def ask(value:Ask,x_provider_key:str=Header(default=''),x_embedding_key:str=Header(default=''),
            x_embedding_version:int=Header(default=0),x_research_web_version:int|None=Header(default=None),
            x_research_web_key:str=Header(default='')):
        return service.start(value,x_provider_key,x_embedding_key,x_embedding_version,
                             web_version=x_research_web_version,web_key=x_research_web_key)
    @routes.get('/sessions/{sid}')
    def view(sid:UUID,before:int|None=None):return service.view(str(sid),before)
    @routes.get('/sessions/{sid}/events')
    def events(sid:UUID,after:int=0):return service.events(str(sid),max(0,after))
    @routes.patch('/sessions/{sid}')
    def edit(sid:UUID,value:SessionEdit):return service.edit(str(sid),value)
    @routes.delete('/sessions/{sid}')
    def remove(sid:UUID,version:int):return service.remove(str(sid),version)
    @routes.post('/tasks/{tid}/cancel')
    def stop(tid:UUID):return service.stop(str(tid))
    return routes
