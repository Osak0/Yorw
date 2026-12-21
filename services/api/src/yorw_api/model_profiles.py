"""Versioned model profiles and bounded, cancellable capability checks."""
import json
from datetime import datetime, timezone
from threading import Event, Lock, Thread
from uuid import UUID, uuid4
from typing import Literal
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from .providers import ProviderConfig, ProbeError
from .model_transport import capability_probe, tool_probe

CheckKind = Literal['chat', 'stream', 'function', 'tools', 'multi_tools', 'json']


def chat_config(library, profile_id=None):
    if profile_id is None:
        rows = library.rows("SELECT base_url,model,version FROM provider_configs WHERE kind='chat'")
    else:
        rows = library.rows('SELECT id AS profile_id,base_url,model,version,context_window,max_output_tokens '
                            'FROM model_profiles WHERE id=?',(str(profile_id),))
    return rows[0] if rows else None


class ProfileInput(ProviderConfig):
    name: str = Field(min_length=1,max_length=100)
    provider: Literal['deepseek','kimi','glm','qwen','compatible'] = 'compatible'
    context_window: int | None = Field(None,ge=512,le=10_000_000,strict=True)
    max_output_tokens: int | None = Field(None,ge=1,le=1_000_000,strict=True)


class DefaultsInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    research_id: UUID | None
    memory_id: UUID | None
    generation_id: UUID | None = None
    version: int = Field(ge=1,strict=True)


def router(database):
    routes = APIRouter(prefix='/profiles')
    jobs, lock = {}, Lock()
    fields = 'id,name,provider,base_url,model,version,legacy_version,chat_check,tools_check,updated_at,context_window,max_output_tokens'

    def profiles():
        with database.lock:
            rows = database.connection.execute('SELECT '+fields+' FROM model_profiles ORDER BY name,id').fetchall()
        return [dict(zip(fields.split(','),row)) for row in rows]

    def checks(profile):
        chat = json.loads(profile['chat_check'] or '{}')
        tools = json.loads(profile['tools_check'] or '{}')
        return {'chat': {k:v for k,v in chat.items() if k!='checks'} or None,
                'tools': tools or None, **chat.get('checks', {})}

    def get(identity):
        item = next((p for p in profiles() if p['id']==str(identity)),None)
        if not item:
            raise HTTPException(404,detail='PROFILE_NOT_FOUND')
        return item

    def defaults():
        with database.lock:
            row = database.connection.execute('SELECT research_id,memory_id,generation_id,version FROM model_defaults WHERE singleton=1').fetchone()
        return dict(zip(('research_id','memory_id','generation_id','version'),row))

    @routes.get('')
    def listing():
        return {'items':[{**profile, 'checks': checks(profile)} for profile in profiles()], 'defaults':defaults()}

    @routes.post('/legacy')
    def legacy_profile():
        identity='00000000-0000-4000-8000-000000000001'
        with database.write() as conn:
            existing=conn.execute('SELECT id FROM model_profiles WHERE id=?',(identity,)).fetchone()
            if not existing:
                cursor=conn.execute("INSERT INTO model_profiles(id,name,provider,base_url,model,version,legacy_version,updated_at) "
                                    "SELECT ?,'原聊天配置','compatible',base_url,model,1,version,updated_at "
                                    "FROM provider_configs WHERE kind='chat'",(identity,))
                if not cursor.rowcount:
                    raise HTTPException(409,detail='CONFIG_MISSING')
        return get(identity)

    @routes.put('/defaults')
    def save_defaults(value:DefaultsInput):
        with database.write() as conn:
            if defaults()['version'] != value.version:
                raise HTTPException(409,detail='CONFIG_CONFLICT')
            generation = value.generation_id if 'generation_id' in value.model_fields_set else defaults()['generation_id']
            for identity in (value.research_id,value.memory_id,generation):
                if identity is not None:
                    get(identity)
            conn.execute('UPDATE model_defaults SET research_id=?,memory_id=?,generation_id=?,version=version+1 WHERE singleton=1',
                         tuple(str(identity) if identity else None for identity in (value.research_id,value.memory_id,generation)))
        return defaults()

    @routes.put('/{identity}')
    def save(identity:UUID,value:ProfileInput):
        with database.write() as conn:
            old = next((p for p in profiles() if p['id']==str(identity)),None)
            if (old['version'] if old else 0) != value.version:
                raise HTTPException(409,detail='CONFIG_CONFLICT')
            conn.execute('INSERT INTO model_profiles(id,name,provider,base_url,model,version,updated_at,context_window,max_output_tokens) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,provider=excluded.provider,base_url=excluded.base_url,model=excluded.model,version=excluded.version,legacy_version=NULL,chat_check=NULL,tools_check=NULL,updated_at=excluded.updated_at,context_window=excluded.context_window,max_output_tokens=excluded.max_output_tokens',
                (str(identity),value.name,value.provider,value.base_url,value.model,value.version+1,datetime.now(timezone.utc).isoformat(),value.context_window,value.max_output_tokens))
        return get(identity)

    @routes.delete('/{identity}')
    def remove(identity:UUID,version:int):
        with database.write() as conn:
            if get(identity)['version'] != version:
                raise HTTPException(409,detail='CONFIG_CONFLICT')
            conn.execute('UPDATE model_defaults SET research_id=CASE WHEN research_id=? THEN NULL ELSE research_id END,memory_id=CASE WHEN memory_id=? THEN NULL ELSE memory_id END,version=version+1 WHERE singleton=1',(str(identity),str(identity)))
            conn.execute('DELETE FROM model_profiles WHERE id=?',(str(identity),))
        return {'removed':True}

    @routes.post('/{identity}/checks/{kind}')
    def start(identity:UUID,kind:CheckKind,x_provider_key:str=Header(default='')):
        config = get(identity)
        if not x_provider_key:
            raise HTTPException(422,detail='KEY_MISSING')
        with lock:
            if any(j.get('active',False) for j in jobs.values()):
                raise HTTPException(409,detail='CHECK_BUSY')
            # Retain only a bounded diagnostic window. No keys or model bodies.
            while len(jobs)>=32:
                jobs.pop(next(iter(jobs)))
            job_id = str(uuid4())
            stop = Event()
            job = {'id':job_id,'profile_id':str(identity),'version':config['version'],'kind':kind,'status':'running','result':None,'stop':stop,'active':True}
            jobs[job_id]=job
        def check_current():
            if get(identity)['version'] != config['version']:
                raise ProbeError('CONFIG_CONFLICT')
        def save_result(conn, result):
            profile = get(identity)
            if profile['version'] != config['version']:
                raise ProbeError('CONFIG_CONFLICT')
            result = {**result, 'tested_at': datetime.now(timezone.utc).isoformat()}
            column = 'tools_check' if kind == 'tools' else 'chat_check'
            if column == 'chat_check':
                chat = json.loads(profile[column] or '{}')
                if kind == 'chat':
                    result = {**result, 'checks': chat.get('checks', {})}
                else:
                    result = {**chat, 'checks': {**chat.get('checks', {}), kind: result}}
            conn.execute(f'UPDATE model_profiles SET {column}=? WHERE id=?', (json.dumps(result),str(identity)))
        def run():
            try:
                result = (tool_probe(config,x_provider_key,stop,check_current=check_current) if kind=='tools'
                          else capability_probe(kind,config,x_provider_key,stop,check_current))
                with lock, database.write() as conn:
                    if stop.is_set():
                        raise ProbeError('CANCELLED')
                    save_result(conn, result)
                    job.update(status='completed',result=result)
            except (ProbeError,HTTPException) as error:
                code = error.code if isinstance(error,ProbeError) else 'CONFIG_CONFLICT'
                result = {'ok':False,'code':code, **({'diagnostics':error.details} if isinstance(error, ProbeError) and error.details else {})}
                with lock:
                    if not stop.is_set():
                        job.update(status='failed',result=result)
                        if code != 'CONFIG_CONFLICT':
                            try:
                                with database.write() as conn:
                                    save_result(conn, result)
                            except (ProbeError, HTTPException):
                                pass
            except Exception:
                with lock:
                    if not stop.is_set():
                        job.update(status='failed',result={'ok':False,'code':'CHECK_FAILED'})
            finally:
                with lock:
                    job['active']=False
        Thread(target=run,daemon=True).start()
        return {'id':job_id,'status':'running'}

    @routes.get('/checks/{job_id}')
    def view(job_id:UUID):
        with lock:
            job=jobs.get(str(job_id))
            if not job:
                raise HTTPException(404,detail='CHECK_NOT_FOUND')
            return {k:v for k,v in job.items() if k not in ('stop','active')}

    @routes.post('/checks/{job_id}/cancel')
    def cancel(job_id:UUID):
        with lock:
            job=jobs.get(str(job_id))
            if not job:
                raise HTTPException(404,detail='CHECK_NOT_FOUND')
            if job['status']=='running':
                job['stop'].set()
                job.update(status='cancelled',result={'ok':False,'code':'CANCELLED'})
        return {'cancelled':True}
    return routes
