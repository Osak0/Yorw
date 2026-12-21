"""7H acceptance through the real scoped research host and Workspace MCP."""
import json

import pytest

from test_library import library
from test_research import ask, finish, profile
from test_research_catalog import add_block, make_document
from test_research_feedback import step
from test_web_research import Provider, URL, pending
from test_workspace_mcp import loopback
from yorw_api.agent.prompts import Intent
from yorw_api.agent.tool_result import decode
from yorw_api.crossref import normalize
from yorw_api.research import Research
from yorw_api.research_memory import Edit, ResearchMemory
from yorw_api.web_research import WebSettings


@pytest.mark.parametrize('question',['你可以联网搜索吗？','请问，你目前能不能联网？','Can you browse the web?'])
def test_capability_consultation_intent(question):
    assert Intent.classify(question).capability
    assert not Intent.classify('你可以联网搜索吗？请查这篇论文的引用量').capability
    assert not Intent.classify('阅读这篇论文，不要创建专题').changes


@pytest.mark.parametrize('value,expected',[(23,23),(0,0),(None,None),(True,None),(-1,None)])
def test_crossref_count_distinguishes_absent_and_zero(value,expected):
    source=normalize({'DOI':'10.5555/owned','is-referenced-by-count':value})
    assert source['citation_count']==expected
    assert 'this DOI' in source['citation_count_scope'] and source['accessed_at']


@pytest.mark.parametrize('approve_external,venue', [(True,None),(False,None),(True,'Owned Research Conference')])
def test_attached_bibliography_needs_local_identity_and_individual_approval(library,approve_external,venue):
    chosen = make_document(library,'Owned paper.txt')
    hidden = make_document(library,'Off-scope secret.md')
    add_block(library,chosen,'Owned paper by Fixture Author. DOI 10.5555/owned. Preprint only.')
    add_block(library,hidden,'Off-scope secret passage.')
    local_calls=[]

    def model(config,key,messages,schemas,validators,stop,deadline,allowance,**kwargs):
        names = {schema['function']['name'] for schema in schemas}
        tool_messages = [message for message in messages if message['role']=='tool']
        assert hidden not in json.dumps(messages) and 'Off-scope secret' not in json.dumps(messages)
        assert names == {'list_selected_documents','read_document','read_local','web_search','web_fetch','search_papers','lookup_doi'}
        assert all(evidence in messages[0]['content'] for evidence in ('投稿','录用','正式发表','无法核实'))
        assert 'create_topic' not in messages[0]['content']
        results = [decode(message['content']) for message in tool_messages]
        if not results:
            return step([('early','web_search',{'query':'Owned paper conference'}),('browse','read_document',{'id':chosen})],validators)
        if len(results)==2:
            assert results[0]['code']=='WEB_IDENTIFY_ATTACHMENT_FIRST'
            local_calls.append(results[1]['id'])
            return step([('source','read_local',{'handle':results[1]['items'][0]['handle']})],validators)
        if len(results)==3:
            assert json.loads(tool_messages[2]['content'])['sources'][0]['citation']=='S1'
            return step([('doi','lookup_doi',{'doi':'10.5555/owned'}),('deny','web_search',{'query':'Owned paper conference'}),
                         ('page','web_fetch',{'url':URL})],validators)
        if not approve_external:
            assert [item['code'] for item in results[3:]]==['WEB_DENIED']*3
            return {'role':'assistant','content':'根据原文 [S1] 可确认预印本，无法核实投稿与引用量。'},[],None
        assert results[3]['items'][0]['citation_count']==23
        assert results[3]['items'][0]['venue']==venue
        assert results[4]['code']=='WEB_DENIED' and results[5]['source']['citation']=='W2'
        if venue:
            assert results[3]['items'][0]['work_type']=='proceedings-article'
            return {'role':'assistant','content':f'正式发表于 {venue} [W1]。登记被引数 23，原始投稿无法核实。'},[],None
        return {'role':'assistant','content':'预印本 [S1]。Crossref 登记引用数 23 [W1]，公开记录不能核实投稿会议 [W2]。'},[],None

    class Metadata:
        def __init__(self):self.calls=[]
        def request(self,name,args,check):
            check()
            self.calls.append((name,args))
            metadata = {'DOI':'10.5555/owned','title':['Owned paper'],'is-referenced-by-count':23,'type':'posted-content'}
            if venue:
                metadata.update({'container-title':[venue],'type':'proceedings-article'})
            return {'state':'ok','result_type':'bibliography','items':[normalize(metadata)]}

    with loopback() as mcp:
        host=Research(library,model)
        host.mcp=mcp
        host.configure_mcp('enable')
        provider=host.web.provider=Provider()
        metadata=host.web.metadata=Metadata()
        host.web.save(WebSettings(enabled=True,version=1))
        host.web.save_metadata(WebSettings(enabled=True,version=1))
        try:
            started=host.start(ask(profile(library),'请核对这篇论文发表在哪个会议，能否确认原始投稿会议，以及引用量。',selected_document_ids=[chosen]),'fixture')
            tid=started['task_id']
            grants=pending(host,tid,3)
            assert local_calls==[chosen] and not metadata.calls and not provider.calls
            for grant in grants:
                assert grant['call_id']!='early' and hidden not in json.dumps(grant)
                host.web.decide(tid,grant['id'],approve_external and grant['call_id']!='deny','')
            task=finish(host,started['session_id'])['items'][-1]
            assert task['status']=='completed' and task['related_proposal_ids']==[]
            assert task['sources'][0]['document_id']==chosen
            if approve_external:
                assert task['web_sources'][0]['citation_count']==23
                assert task['web_sources'][0]['venue']==venue
                if venue:
                    assert venue in task['body_md'] and '原始投稿无法核实' in task['body_md']
                else:
                    assert '不能核实投稿' in task['body_md']
                assert metadata.calls==[('lookup_doi',{'doi':'10.5555/owned'})]
                assert provider.calls==[('web_fetch',{'url':URL},'')]
            else:
                assert not task['web_sources'] and not metadata.calls and not provider.calls
        finally:
            host.close()


def test_attachment_followup_filters_history_and_recall_by_current_documents(library):
    docs=[make_document(library,name) for name in ('allowed.txt','other-private.txt')]
    for identity in docs:
        add_block(library,identity,'Owned fixture text')
    calls={}
    def model(config,key,messages,schemas,validators,stop,deadline,allowance,**kwargs):
        question=messages[-1]['content']
        calls[question]=messages,schemas
        return {'role':'assistant','content':f'Answer for {question}.'},[],None

    with loopback() as mcp:
        memory=ResearchMemory(library)
        memory.edit('global',Edit(version=memory.state('global')['content_version'],guide='Use the registered comparison.'))
        host=Research(library,model,memory)
        host.mcp=mcp
        host.configure_mcp('enable')
        host.web.save_metadata(WebSettings(enabled=True,version=1))
        try:
            pid=profile(library)
            started=host.start(ask(pid,'Prior secret broad marker'),'fixture')
            sid=started['session_id']
            finish(host,sid)
            for question,identity in [('Prior secret other marker',docs[1]),('Owned comparison marker',docs[0]),
                                       ('Explain the owned comparison marker',docs[0]),('你可以联网搜索吗？',docs[0])]:
                host.start(ask(pid,question,session_id=sid,selected_document_ids=[identity]),'fixture')
                assert finish(host,sid)['items'][-1]['status']=='completed'
            messages,schemas=calls['Explain the owned comparison marker']
            text=json.dumps(messages,ensure_ascii=False)
            assert 'Prior secret' not in text and 'other-private.txt' not in text
            assert 'Use the registered comparison.' in text and 'Answer for Owned comparison marker.' in text
            recall=next(item['content'].split('\n',1)[1] for item in messages if item['content'].startswith('[自动召回的历史背景'))
            assert any(item['text']=='Owned comparison marker' for item in json.loads(recall))
            assert not any(schema['function']['name']=='propose_changes' for schema in schemas)
            messages,schemas=calls['你可以联网搜索吗？']
            assert not schemas and len(messages)==2
            assert '外部服务为 Crossref' in messages[0]['content'] and 'Exa' not in messages[0]['content']
        finally:
            host.close()
            memory.close()
