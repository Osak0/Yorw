import json
from ..library import now


class EventRecorder:
    def __init__(self, db):
        self.db = db

    def event(self,conn,sid,tid,kind,data):
        conn.execute('INSERT INTO research_events(session_id,task_id,kind,data_json,created_at) VALUES(?,?,?,?,?)',(sid,tid,kind,json.dumps(data,ensure_ascii=False),now()))

    @staticmethod
    def input_summary(name,args):
        if not isinstance(args,dict):return {}
        if name=='propose_changes':
            operations=args.get('operations')
            if isinstance(operations,str):
                try:operations=json.loads(operations)
                except (ValueError,TypeError):operations=[]
            if not isinstance(operations,list):operations=[]
            dependencies=args.get('dependencies') if isinstance(args.get('dependencies'),list) else []
            return {'operations':[{'key':operation.get('key'),'action':operation.get('action'),
                                   'title':str(operation.get('title') or '')[:80]}
                                  for operation in operations[:20] if isinstance(operation,dict)],
                    'dependencies':[{'folder_id':dependency.get('folder_id')}
                                    for dependency in dependencies[:20] if isinstance(dependency,dict)]}
        fields={'lookup_doi':('doi',),'search_papers':('query','year_from','year_to','limit'),'search_local':('query',),'read_local':('handle',),'find_relations':('kind','id','query'),
                'browse_library':('folder_id','page','page_size','recursive'),
                'search_library':('query','kind','page','page_size'),
                'read_document':('id','start'),
                'inspect_document':('id',),'inspect_topic':('id',),'inspect_proposals':('proposal_id',),
                'search_research_history':('query',)}.get(name,())
        result={}
        for key in fields:
            if key in args:
                value=args[key]
                result[key]=value[:200] if isinstance(value,str) else value
        return result

    @staticmethod
    def result_summary(name,result):
        if not isinstance(result,dict):return {'value':str(result)[:120]}
        if name in ('browse_library','search_library','browse_garden'):
            return {'state':result.get('state'),'total':result.get('total'),'next_page':result.get('next_page'),
                    'has_more':result.get('has_more'),
                    'items':[{'kind':item.get('kind'),'id':item.get('id'),'version':item.get('version'),
                              'title':item.get('title') or item.get('name')}
                             for item in (result.get('items') or [])[:10] if isinstance(item,dict)]}
        if name=='search_local':
            return {'mode':result.get('mode'), 'reason':result.get('reason'), 'count':len(result.get('items', []))}
        if name in ('web_search','web_fetch','lookup_doi','search_papers'):
            source = result.get('source') or {}
            return {'state':result.get('state'),'code':result.get('code'),'count':len(result.get('items',[])),
                    **{key:source[key] for key in ('citation','url','title','domain') if key in source}}
        if name=='read_local':
            return {key:result.get(key) for key in ('kind','object_id','document_id','version','citation','title')}
        if name=='inspect_document':
            relations=result.get('relations') or {}
            return {'id':result.get('id'),'title':result.get('title'),'version':result.get('version'),
                    'folder':result.get('folder'),'note_count':result.get('note_count'),
                    'document_relation_count':relations.get('document_count'),
                    'topic_relation_count':relations.get('topic_count')}
        if name=='read_document':
            return {'document_id':result.get('id'),'title':result.get('title'),'version':result.get('version'),
                    'state':result.get('state'),'total_blocks':result.get('total_blocks'),
                    'next':result.get('next'),
                    'items':[{'page':item.get('page'),'handle':item.get('handle')}
                             for item in (result.get('items') or [])[:6] if isinstance(item,dict)]}
        if name=='inspect_topic':
            return {'id':result.get('id'),'title':result.get('title'),'version':result.get('version'),
                    'child_count':result.get('child_count'),'note_count':result.get('note_count'),
                    'reading_note_count':result.get('reading_note_count'),
                    'material_count':result.get('material_count'),'relation_count':result.get('relation_count'),
                    'path_restricted':result.get('path_restricted')}
        if name=='inspect_proposals':
            return {'state':result.get('state'),
                    'items':[{'id':item.get('id'),'status':item.get('status'),'stale':item.get('stale')}
                             for item in (result.get('items') or [])[:10] if isinstance(item,dict)],
                    'proposal':({'id':result['proposal'].get('id'),'status':result['proposal'].get('status'),
                                 'stale':result['proposal'].get('stale')} if result.get('proposal') else None)}
        if name=='propose_changes':
            return {'proposal_id':result.get('proposal_id'),'status':result.get('status'),
                    'dependencies':result.get('dependencies'),
                    'operations':[{'key':item.get('key'),'action':item.get('action')}
                                  for item in (result.get('operations') or [])[:20] if isinstance(item,dict)]}
        if name=='inspect_scope':
            return {key:len(result.get(key) or []) for key in ('topics','documents','notes','notebooks')}|{'truncated':result.get('truncated')}
        if name=='inspect_workspace':
            return {'scope':result.get('scope'),'folder_count':result.get('folder_count'),
                    'topic_count':result.get('topic_count'),'document_count':result.get('document_count'),
                    'folders_truncated':result.get('folders_truncated'),
                    'topics_truncated':result.get('topics_truncated')}
        if name=='find_relations':
            return {'mode':result.get('mode'),'items':[{'kind':item.get('kind'),'id':item.get('id'),
                                                        'version':item.get('version')}
                                                       for item in (result.get('items') or [])[:10] if isinstance(item,dict)]}
        if name=='search_research_history':
            return {'items':len(result.get('items') or [])}
        return {'kind':result.get('kind')}

    @staticmethod
    def result_refs(result):
        if not isinstance(result,dict):return []
        refs=[]
        def add(kind,identity,version=None):
            if kind and identity and kind!='document_text':refs.append({'kind':kind,'id':identity,'version':version})
        add(result.get('kind'),result.get('id') or result.get('object_id'),result.get('version'))
        for item in result.get('items') or []:
            if isinstance(item,dict):add(item.get('kind'),item.get('id') or item.get('document_id'),item.get('version'))
        for key in ('notes','notebooks','materials','relations','reading_notes'):
            for item in result.get(key) or []:
                if isinstance(item,dict):add(item.get('kind'),item.get('id') or item.get('document_id'),item.get('version'))
        relations=result.get('relations')
        if isinstance(relations,dict):
            for key in ('documents','topics'):
                for item in relations.get(key) or []:
                    if isinstance(item,dict):add(item.get('kind'),item.get('id'),item.get('version'))
        if result.get('proposal_id'):add('proposal',result['proposal_id'])
        if isinstance(result.get('proposal'),dict):add('proposal',result['proposal'].get('id'),result['proposal'].get('version'))
        unique=[];seen=set()
        for ref in refs:
            marker=(ref['kind'],ref['id'])
            if marker not in seen:
                seen.add(marker);unique.append(ref)
        return unique[:20]

    def record_tool(self,sid,tid,call,status,result=None,fault=None,sources=None,execution=None):
        summary=self.result_summary(call.name,result) if result is not None else None
        refs=self.result_refs(result) if result is not None else []
        data={'name':call.name,'call_id':call.id,'status':status,
              'input':self.input_summary(call.name,call.arguments),
              'summary':summary,'error':fault.error() if fault else None,
              'correctable':fault.correctable if fault else None,'refs':refs}
        with self.db.write() as conn:
            conn.execute('INSERT INTO research_tool_calls(task_id,session_id,call_id,name,status,input_json,result_json,error_json,correctable,refs_json,created_at,execution_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                         (tid,sid,call.id,call.name,status,json.dumps(data['input'],ensure_ascii=False),
                          json.dumps(summary,ensure_ascii=False) if summary is not None else None,
                          json.dumps(data['error'],ensure_ascii=False) if fault else None,
                          int(fault.correctable) if fault else None,
                          json.dumps(refs,ensure_ascii=False),now(),json.dumps(execution or {})))
            self.event(conn,sid,tid,'tool',{'name':call.name,'call_id':call.id,'status':status,
                                            'error':data['error'],'correctable':data['correctable'],
                                            **({'reason':summary['reason']} if call.name=='search_local' and (summary or {}).get('reason') else {})})
            if sources is not None:
                conn.execute("UPDATE research_tasks SET sources_json=? WHERE id=? AND status='running'",(json.dumps(sources,ensure_ascii=False),tid))

    def delta(self, tid, text, stop):
        with self.db.write() as conn:
            if not stop.is_set():
                conn.execute("UPDATE research_tasks SET body_md=substr(body_md||?,1,32000),updated_at=? "
                             "WHERE id=? AND status='running'", (text,now(),tid))

    def complete(self, sid, tid, current, body, sources, budget, truncated):
        counts = {'turns':budget.turns,'tool_calls':budget.calls,'corrections':budget.corrections}
        usage = {**budget.snapshot(),
                 'body_truncated':truncated}
        with self.db.write() as conn:
            current()
            conn.execute("UPDATE research_tasks SET body_md=?,sources_json=?,usage_json=?,"
                         "status='completed',updated_at=? WHERE id=? AND status='running'",
                         (body,json.dumps(sources,ensure_ascii=False),json.dumps(usage),now(),tid))
            self.event(conn,sid,tid,'completed',counts)

    def fail(self,tid,sid,code,diagnostics=None):
        with self.db.write() as conn:
            cursor=conn.execute("UPDATE research_tasks SET status=?,error_code=?,updated_at=? WHERE id=? AND status='running'",('context_changed' if code=='CONTEXT_CHANGED' else 'failed',code,now(),tid))
            if cursor.rowcount:
                self.event(conn,sid,tid,'error',{'code':code, **({'diagnostics':diagnostics} if diagnostics else {})})
