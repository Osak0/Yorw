"""House budget settings and bounded synthesis through the research worker."""

import json
from threading import Event

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from test_library import library
from test_research import ask, finish, profile
from test_research_catalog import add_block, make_document
from test_research_feedback import step
from yorw_api.agent.budget_settings import BudgetEdit, defaults, effective, save, settings
from yorw_api.agent.tool_result import decode
from yorw_api.model_gateway import tool_history
from yorw_api.research import Research


def test_automatic_token_budget_follows_selected_model():
    state={'defaults':defaults(),'overrides':{'output_tokens':3000,'paper_model_calls':9}}
    official={'base_url':'https://api.deepseek.com','model':'deepseek-flash'}
    limits=effective(state,official)
    assert limits['input_tokens']==1048576
    assert limits['output_tokens']==3000
    assert limits['total_output_tokens']==393216*30
    assert effective(state,{'base_url':'https://example.com','model':'deepseek-flash'})['input_tokens']==128000
    custom=effective({'defaults':defaults(),'overrides':{}},
                     {'base_url':'https://example.com','context_window':32000,'max_output_tokens':16000})
    assert (custom['input_tokens'],custom['output_tokens'])==(32000,16000)


def test_budget_defaults_overrides_reset_and_version(library):
    host=Research(library)
    try:
        initial=settings(host)
        assert initial['overrides']=={} and initial['defaults']=={
            'model_calls':30,'paper_model_calls':30,'tool_calls':96,'paper_tool_calls':96,
            'history_turns':3,'input_tokens':128000,'total_input_tokens':640000,
            'output_tokens':8192,'total_output_tokens':48000}
        for overrides in ({'tool_calls':-1},{'model_calls':True},{'output_tokens':12345},{'unexpected':7}):
            with pytest.raises(ValidationError):
                BudgetEdit(version=initial['version'],overrides=overrides)
        saved=save(host,BudgetEdit(version=initial['version'],overrides={'tool_calls':0,'history_turns':0}))
        assert settings(host)==saved and saved['version']==initial['version']+1
        with pytest.raises(HTTPException,match='BUDGET_SETTINGS_CHANGED'):
            save(host,BudgetEdit(version=initial['version'],overrides={}))
        restored=save(host,BudgetEdit(version=saved['version'],overrides={}))
        assert restored['overrides']=={} and restored['defaults']==initial['defaults']
    finally:
        host.close()


def test_task_snapshots_budget_and_synthesizes_after_oversized_batch(library):
    document=make_document(library,'Owned.txt')
    add_block(library,document,'Fixture evidence for the first question.')
    entered,release=Event(),Event()
    calls=[]

    def model(config,key,messages,schemas,validators,stop,deadline,allowance,**kwargs):
        tool_history(messages)
        calls.append((messages,schemas,allowance))
        if len(calls)==1:
            assert allowance==650 and '5 轮、3 次工具' in messages[0]['content']
            entered.set()
            assert release.wait(4)
            return step([('browse','read_document',{'id':document})],validators)
        if len(calls)==2:
            handle=decode(messages[-1]['content'])['items'][0]['handle']
            return step([('source','read_local',{'handle':handle})],validators)
        if len(calls)==3:
            return step([('ignored-1','read_document',{'id':document}),
                         ('ignored-2','read_document',{'id':document,'start':1})],validators)
        assert not schemas and '已结束取证' in messages[0]['content']
        assert 'ignored-' not in json.dumps(messages)
        if len(calls)==5:
            assert all(message['content']!='Explain this fixture' for message in messages)
        return {'role':'assistant','content':'Verified fixture [S1].' if len(calls)==4 else 'Direct next reply.'},[],None

    host=Research(library,model)
    try:
        initial=settings(host)
        saved=save(host,BudgetEdit(version=initial['version'],overrides={'model_calls':5,'tool_calls':3,'output_tokens':650}))
        pid=profile(library)
        scope={'mode':'document','document_id':document}
        question=ask(pid,'Explain this fixture',scope=scope)
        started=host.start(question,'fixture')
        assert entered.wait(4)
        save(host,BudgetEdit(version=saved['version'],overrides={'tool_calls':0,'history_turns':0,'output_tokens':800}))
        assert host.start(question,'fixture')==started
        release.set()
        task=finish(host,started['session_id'])['items'][-1]
        assert task['status']=='completed' and task['usage']['tool_calls']==2
        assert task['body_md']=='Verified fixture [S1].' and len(calls)==4
        host.start(ask(pid,'Follow up',scope=scope),'fixture')
        assert finish(host,started['session_id'])['items'][-1]['status']=='completed'
        assert calls[-1][2]==800 and len(calls)==5
    finally:
        release.set()
        host.close()


@pytest.mark.parametrize('draft', ['', 'Unregistered citation [S9].'])
def test_research_repairs_empty_or_invalid_final_with_existing_evidence(library,draft):
    document=make_document(library,'Owned.txt')
    add_block(library,document,'Fixture evidence for a bounded repair.')
    turns=0

    def model(config,key,messages,schemas,validators,stop,deadline,allowance,on_text=None):
        nonlocal turns
        turns+=1
        if turns==1:
            return step([('browse','read_document',{'id':document})],validators)
        if turns==2:
            handle=decode(messages[-1]['content'])['items'][0]['handle']
            return step([('source','read_local',{'handle':handle})],validators)
        if turns==3:
            if draft:
                on_text(draft)
            return {'role':'assistant','content':draft},[],None
        assert not schemas and '重新提交完整回答' in messages[-1]['content']
        return {'role':'assistant','content':'Confirmed source [S1].'},[],None

    host=Research(library,model)
    try:
        started=host.start(ask(profile(library),'Check fixture',scope={'mode':'document','document_id':document}),'fixture')
        result=finish(host,started['session_id'])['items'][-1]
        assert result['status']=='completed' and result['body_md']=='Confirmed source [S1].'
        assert result['usage']['turns']==4
    finally:
        host.close()
