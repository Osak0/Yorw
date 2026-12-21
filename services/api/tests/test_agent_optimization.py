"""Execution guards and frozen task manifest checks."""
import json
from pathlib import Path
from types import SimpleNamespace
from threading import Barrier
import time

from yorw_api.agent.tool_result import decode as decode_tool_result
import pytest
from test_library import library

from yorw_api.agent.context import trim_tools
from yorw_api.agent.optimization import DEFAULT, BASELINE, EXPAND, ToolRoute, execute_turn
from yorw_api.providers import ProbeError
from yorw_api.tool_registry import ToolRegistry, ToolSpec


def call(name,key):
    return SimpleNamespace(name=name,id=key,fault=None)


class FixtureExecutor:
    def __init__(self,count=0):
        self.seen,self.failed={},{}
        self.order=[]
        self.barrier=Barrier(count,timeout=2) if count else None
        self.attempts={}
    def signature(self,call):
        return call.name,call.id
    def prepare_read(self,call):
        self.attempts[call.id]=self.attempts.get(call.id,0)+1
        if self.barrier:
            self.barrier.wait()
        if call.id=='retry' and self.attempts[call.id]==1:
            raise ProbeError('MCP_DISCONNECTED')
        if call.id=='forbidden':
            raise ProbeError('OUT_OF_SCOPE')
        time.sleep({'a':.03,'b':.01}.get(call.id,0))
        return call.id
    def execute(self,call,*,prepare=None):
        result=prepare(call) if prepare else call.id
        self.order.append(call.id)
        return result


def test_three_workers_return_in_order_and_leave_write_serial():
    executor=FixtureExecutor(3)
    calls=[call('read_document','a'),call('inspect_document','b'),call('read_document','c'),
           call('propose_changes','proposal'),call('read_local','citation'),call('web_fetch','external')]
    assert [result for _,result in execute_turn(executor,calls,lambda:None,DEFAULT)]==[c.id for c in calls]
    assert executor.order==[c.id for c in calls]
    assert executor.attempts=={'a':1,'b':1,'c':1}


def test_retry_only_safe_preparation_once_and_skip_known_replays():
    executor=FixtureExecutor()
    executor.seen[('read_document','known')]={}
    calls=[call('read_document','retry'),call('read_document','known'),call('read_document','forbidden')]
    with pytest.raises(ProbeError,match='OUT_OF_SCOPE'):
        list(execute_turn(executor,calls,lambda:None,DEFAULT))
    assert executor.attempts=={'retry':2,'forbidden':1}
    assert [result for _,result in execute_turn(executor,calls,lambda:None,BASELINE)]==['retry','known','forbidden']


def test_focused_route_has_explicit_expansion_and_excludes_sensitive_routes():
    question='请查阅《研究记录1.txt》的原文。'
    route=ToolRoute(question,False,False,DEFAULT)
    defaults=ToolRegistry()
    for name in ('read_document','read_local','inspect_topic','propose_changes'):
        defaults.register(ToolSpec(name,'',{},'',dict,dict))
    route.register(defaults)
    assert EXPAND in defaults
    assert {s['function']['name'] for s in route.schemas(defaults.schemas())}=={EXPAND,'read_document','read_local'}
    defaults.execute(EXPAND,{})
    assert {s['function']['name'] for s in route.schemas(defaults.schemas())}=={'read_document','read_local','inspect_topic','propose_changes'}
    for selected,web,wording in [(True,False,question),(False,True,question),
                                 (False,False,question+'随后创建专题预览。')]:
        assert ToolRoute(wording,selected,web,DEFAULT).mode=='full'


def test_compaction_keeps_old_web_citation_and_new_sibling_handles():
    first={'source':{'url':'https://example.org/doc','citation':'W1','domain':'example.org',
                     'title':'Owned','accessed_at':'fixture','text':'abc '*300}, 'result_type':'web_source'}
    second={'items':[{'handle':'owned','title':'exact','snippet':'abc '*300}], 'next_page':3}
    messages=[{'role':'assistant','content':''},{'role':'tool','content':json.dumps(first)},
              {'role':'assistant','content':''},{'role':'tool','content':json.dumps(second)},
              {'role':'tool','content':'{"items":[]}'}]
    trim_tools(messages,optimized=True)
    assert json.loads(messages[1]['content'])['source']['citation']=='W1'
    assert json.loads(messages[3]['content'])==second
    assert 'abc '*150 not in messages[1]['content']


def test_scope_of_frozen_corpus():
    corpus=json.loads((Path(__file__).parent/'fixtures/agent_phase6.json').read_text(encoding='utf8'))
    assert len(corpus['tasks'])>=30
    assert sum(task['live'] for task in corpus['tasks'])>=10
    assert len({task['id'] for task in corpus['tasks']})==len(corpus['tasks'])
    assert {t['category'] for t in corpus['tasks']}=={'single','compare','topic','clarify','scope','edit','memory','web','recover','long'}


def test_citation_label_only_normalized_for_exact_quoted_material():
    from yorw_api.agent.optimization import normalize_source_labels
    source={'title':'研究记录2.txt','citation':'S1','text':'原文完整句子。'}
    good='原文引用（S1，《研究记录2.txt》）：\n\n> “原文完整句子。”'
    result=normalize_source_labels(good,[source])
    assert '[S1]' in result
    for incorrect in (good.replace('S1','S2'),good.replace('2.txt','1.txt'),
                      good.replace('原文完整句子。','不同句子。'),good.replace('原文引用','示例编号')):
        assert normalize_source_labels(incorrect,[source])==incorrect



def test_exact_unbracketed_source_is_saved_as_clickable_citation(library):
    from test_research import ask, finish, profile
    from test_research_catalog import add_block, make_document
    from test_research_feedback import step
    from yorw_api.research import Research

    document=make_document(library,'引用材料.txt')
    text='可核对的原文。'
    add_block(library,document,text)

    def model(config,key,messages,schemas,validators,stop,deadline,max_tokens,**kwargs):
        received=[decode_tool_result(m['content']) for m in messages if m['role']=='tool']
        if not received:
            return step([('browse','read_document',{'id':document})],validators)
        if len(received)==1:
            return step([('read','read_local',{'handle':received[0]['items'][0]['handle']})],validators)
        return {'role':'assistant','content':'原文引用（S1，《引用材料.txt》）：\n> '+text},[],None

    host=Research(library,model)
    try:
        result=host.start(ask(profile(library),'请查阅《引用材料.txt》的原文并引用。'),'owned')
        task=finish(host,result['session_id'])['items'][0]
        assert task['status']=='completed' and '[S1]' in task['body_md']
        assert task['sources'][0]['available']
    finally:host.close()
