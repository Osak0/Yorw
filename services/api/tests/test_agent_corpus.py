"""Run all frozen tasks through the Host with a deterministic protocol model."""
import json
from pathlib import Path
import runpy
from time import monotonic,sleep

from yorw_api.agent.tool_result import decode as decode_tool_result
import pytest

from test_library import library
from test_notebooks import create, topic
from test_research import ask, profile
from test_research_catalog import link
from test_research_feedback import step
from yorw_api.agent.optimization import BASELINE, DEFAULT, ExecutionOptions
from yorw_api.notebooks import Notebooks
from yorw_api.providers import ProbeError
from yorw_api.research import Research
from yorw_api.research_memory import ResearchMemory
from yorw_api.web_research import WebSettings

EVAL=runpy.run_path(str(Path(__file__).parents[3]/'scripts/evaluate-agent.py'))
CORPUS=json.loads(EVAL['CORPUS'].read_text(encoding='utf8'))
PUBLIC='https://docs.python.org/3/library/pathlib.html'


def result_message(text):
    return {'role':'assistant','content':text},[],None


class Script:
    def __init__(self,case,ids,note):
        self.case,self.ids,self.note=case,ids,note
        self.phase=0
        self.observed=[]
        self.calls=[]
        self.sources=[]
        self.web_calls=[]

    def request(self,name,args,key,check=lambda:None):
        check()
        self.web_calls.append((name,args))
        if self.case['mode']=='web-fail':
            raise ProbeError('WEB_RATE_LIMIT')
        return {'url':PUBLIC,'title':'Owned public page fixture','text':'Public documentation fixture.'}

    def model(self,config,key,messages,schemas,validators,stop,deadline,max_tokens,**kw):
        mode=self.case['mode']
        results={m['tool_call_id']:decode_tool_result(m['content']) for m in messages if m['role']=='tool'}
        self.observed.append(len(json.dumps({'schemas':schemas,'messages':messages},ensure_ascii=False).encode()))
        self.phase+=1
        phase=self.phase

        def tools(calls):
            self.calls.extend(name for _,name,_ in calls)
            return step(calls,validators)

        if mode=='direct':
            return result_message('请提供要整理的范围、指标和输出形式。')
        if mode=='memory':
            if phase==1:
                return tools([('mem','search_research_history',{'query':'区分'})])
            assert results['mem']['items'][0]['nature']=='unverified_history'
            assert '命中率' in results['mem']['items'][0]['text']
            return result_message('历史背景中约定了命中率，并要求区分论文原文和实验推断。')
        if mode=='web-deny':
            if phase==1:
                return tools([('web','web_search',{'query':'public Python documentation'})])
            assert results['web']['code']=='WEB_DENIED' and not self.web_calls
            return result_message('联网请求已拒绝，暂无外部依据。')

        docs=self.case['documents']
        prep = {'scope':('inspect_scope','scope',{}),
                'correct':('inspect_document','bad',{'id':'not-a-uuid'}),
                'long':('browse_library','catalog',{'recursive':True}),
                'web-fail':('web_fetch','web',{'url':PUBLIC}),
                'web-mixed':('web_fetch','web',{'url':PUBLIC})}.get(mode)
        if prep and phase==1:
            return tools([(prep[1],prep[0],prep[2])])
        read_phase=2 if prep else 1
        if phase==read_phase:
            if mode=='scope':
                assert {d['id'] for d in results['scope']['documents']}=={self.ids[i] for i in docs}
            elif mode=='correct':
                assert results['bad']['correctable']
            elif mode=='web-fail':
                assert results['web']['code']=='WEB_RATE_LIMIT'
            elif mode=='web-mixed':
                assert results['web']['source']['citation']=='W1'
            return tools([(f'd{i}','read_document',{'id':self.ids[i]}) for i in docs])
        if phase==read_phase+1:
            return tools([(f's{i}','read_local',{'handle':results[f'd{i}']['items'][0]['handle']}) for i in docs])
        if phase==read_phase+2:
            self.sources=[results[f's{i}'] for i in docs]
            assert [source['document_id'] for source in self.sources]==[self.ids[i] for i in docs]
            assert [source['citation'] for source in self.sources]==[f'S{i}' for i in range(1,len(docs)+1)]
            if mode=='preview':
                return tools([('preview','propose_changes',{'operations':[
                    {'key':'new_topic','action':'create_topic','title':self.case['proposal_title'],'reason':'原文 [S1]'},
                    {'key':'link_doc','action':'link','first':self.ids[docs[0]],'second':'$new_topic','reason':'原文 [S1]'}]})])
            if mode=='note':
                return tools([('preview','propose_changes',{'operations':[{'key':'edit_note',
                    'action':'rewrite_note' if '改写' in self.case['question'] else 'append_note',
                    'target':self.note,'body_md':self.sources[0]['text']+' [S1]','reason':'原文 [S1]'}]})])
            if mode=='long':
                return tools([('outline','inspect_workspace',{}),('later','browse_library',{'page':2})])
        parts=[s['text']+' ['+s['citation']+']' for s in self.sources]
        if mode=='note' and '改写' in self.case['question']:
            assert results['preview']['error']['code']=='REWRITE_NOT_EXPLICIT'
            parts.append('请先明确需要改写的目标笔记。')
        elif mode in ('preview','note'):
            assert results['preview']['status']=='pending'
            parts.append('方案待采纳。'+self.case.get('proposal_title',''))
        if mode=='long':
            assert all(f's{i}' in results for i in docs)
            parts.append('未完成项已注明。')
        if mode=='web-mixed':
            parts.append('外部网页资料 [W1]。')
        return result_message(' '.join(parts))


def run(tmp_path,case,options,name):
    path=tmp_path/name
    db=EVAL['Database'](EVAL['Workspace'](path))
    library=EVAL['Library'](db)
    memory=None
    try:
        ids,scope=EVAL['load_corpus'](library,CORPUS['documents'],case)
        mode=case['mode']
        note=None
        if mode=='note':
            owner=topic(library,'Fresh note owner')
            link(library,ids[case['documents'][0]],owner)
            scope={'mode':'topic','topic_id':owner}
            note=create(Notebooks(library),owner)['id']
        if mode=='memory':
            memory=ResearchMemory(library)
            with db.write() as conn:
                conn.execute("""INSERT INTO research_activity(event_key,kind,object_id,object_version,summary,payload_json,created_at)
                    VALUES('owned-history','memory_edit','global','1','区分原文与推断，记下命中率','{}','fixture')""")
        script=Script(case,ids,note)
        host=Research(library,script.model,memory=memory,execution=options)
        try:
            if mode.startswith('web-'):
                host.web.save(WebSettings(enabled=True,version=1))
                host.web.provider=script
            began=monotonic()
            started=host.start(ask(profile(library),case['question'],scope=scope),'owned')
            tid=started['task_id']
            until=monotonic()+6
            while monotonic()<until:
                for item in host.web.list_pending(tid):
                    host.web.decide(tid,item['id'],mode!='web-deny','')
                if host.rows('SELECT status FROM research_tasks WHERE id=?',(tid,))[0]['status']!='running':
                    break
                sleep(.02)
            task=host.view(started['session_id'])['items'][0]
            report=EVAL['grade'](case,task,library,ids,CORPUS['documents'])
            assert report['success'], (report,script.calls,task['body_md'],task['tool_calls'])
            if mode=='web-mixed':
                assert task['web_sources'][0]['citation']=='W1' and '[W1]' in task['body_md']
            if mode=='note':
                expected_plans=0 if '改写' in case['question'] else 1
                assert len(task['related_proposal_ids'])==expected_plans
                assert library.rows('SELECT title FROM topic_notebooks WHERE id=?',(note,))
            if mode=='correct':
                assert task['usage']['corrections']==1
            return {'task':case['id'],'variant':name,'messages_and_schemas_bytes':sum(script.observed),
                    'tokens':task['usage']['input_estimate']+task['usage']['output_estimate'],
                    'turns':task['usage']['turns'], 'web_calls':len(script.web_calls),
                    'seconds':round(monotonic()-began,3), **report}
        finally:host.close()
    finally:
        if memory:memory.close()
        library.close()
        db.close()


@pytest.mark.parametrize('case',CORPUS['tasks'],ids=lambda case:case['id'])
def test_paired_synthetic_tasks(tmp_path,case):
    reports=[run(tmp_path,case,options,name) for options,name in ((BASELINE,'baseline'),(DEFAULT,'optimized'))]
    (tmp_path/'metrics.json').write_text(json.dumps(reports),encoding='utf8')


@pytest.mark.parametrize('identifier',['A01','A06','A29'])
def test_ablation(tmp_path,identifier):
    case=next(c for c in CORPUS['tasks'] if c['id']==identifier)
    profiles={'baseline':BASELINE,'routing_only':ExecutionOptions(True,False,False),
              'parallel_only':ExecutionOptions(False,True,False),'compression_only':ExecutionOptions(False,False,True),
              'optimized':DEFAULT}
    reports=[run(tmp_path,case,options,name) for name,options in profiles.items()]
    (tmp_path/'ablation.json').write_text(json.dumps(reports),encoding='utf8')
