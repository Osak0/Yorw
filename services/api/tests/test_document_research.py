import json
from pathlib import Path
import shutil
import sqlite3
from uuid import uuid4

import pytest
from fastapi import HTTPException

from test_library import library
from test_research import ask, finish, profile
from test_research_catalog import add_block, make_document
from test_research_feedback import step
from test_web_research import Provider, URL, pending
from test_workspace_mcp import loopback
from yorw_api.chat import Chat
from yorw_api.library import Library, now
from yorw_api.research import Research, SessionEdit
from yorw_api.research_memory import Edit, ResearchMemory
from yorw_api.search import Search
from yorw_api.storage.database import Database
from yorw_api.storage.workspace import Workspace
from yorw_api.web_research import WebSettings
from yorw_api.agent.tool_result import decode


def legacy_turn(library, document_id):
    cid,mid=str(uuid4()),str(uuid4())
    with library.db.write() as conn:
        conn.execute('INSERT INTO conversations VALUES(?,?,?)',(cid,document_id,now()))
        conn.execute('INSERT INTO messages(id,conversation_id,question,body_md,status,sources_json,provider_json,created_at) '
                     "VALUES(?,?,?,?,'completed','[]','{}',?)",(mid,cid,'Old imported question','Original legacy reply',now()))
    return mid


REVIEW_QUESTION = '请你带我梳理这篇论文的研究思路'
REVIEW_ANSWER = ('## 一、现有基准的问题（Research Question）\n原基准包含大量对视觉压缩不敏感的样本。'
                 '\n## 二、对照方案与实验设计\n作者筛选压缩前正确、压缩后答错的样本，再用独立的对照组比较方法。'
                 '\n## 三、结果与适用边界\n现有证据支持重新选择样本，结论能否推广到其它基准仍待验证。')


@pytest.mark.parametrize('complete', [True, False])
def test_document_review_rejects_preview_only_answer(library,complete):
    first=make_document(library,'owned.txt')
    add_block(library,first,'Owned evidence: choose samples based on the comparison.')
    intro='我会先通读论文，再按研究问题、方法、实验、结论和局限梳理。'
    turns=[]

    def model(config,key,messages,schemas,validators,stop,deadline,allowance,**kwargs):
        turns.append(messages)
        index=len(turns)
        if index==1:
            return {'role':'assistant','content':intro},[],None
        if index==2:
            assert '避免只给导语或行动计划' in messages[-1]['content']
            return step([('browse','read_document',{'id':first})],validators)
        if index==3:
            handle=decode(messages[-1]['content'])['items'][0]['handle']
            return step([('cite','read_local',{'handle':handle})],validators)
        return {'role':'assistant','content':REVIEW_ANSWER if complete else intro},[],None

    host=Research(library,model)
    try:
        started=host.start(ask(profile(library),REVIEW_QUESTION,scope={'mode':'document','document_id':first},
                               skill={'name':'paper-review','instructions':'按研究问题、方法、实验、结论和局限梳理。'}),'fixture')
        task=finish(host,started['session_id'])['items'][0]
        assert len(turns)==4 and task['sources'][0]['available']
        if complete:
            assert task['status']=='completed' and task['body_md']==REVIEW_ANSWER
        else:
            assert task['status']=='failed' and task['error_code']=='INCOMPLETE_DOCUMENT_REVIEW'
            assert task['body_md']==intro and task['usage']['turns']==4
    finally:
        host.close()


@pytest.mark.parametrize('entry', ['document','garden'])
@pytest.mark.parametrize('read', [True,False])
def test_research_reads_selected_material_only_on_demand(library,entry,read):
    first=make_document(library,'Current.txt')
    unrelated=make_document(library,'Other.txt')
    add_block(library,first,'Owned original marker only available through the reading tool.')
    add_block(library,unrelated,'Out of scope fixture content.')
    turns=0

    def model(config,key,messages,schemas,validators,stop,deadline,allowance,**kwargs):
        nonlocal turns
        turns+=1
        serialized=json.dumps(messages,ensure_ascii=False)
        assert unrelated not in serialized and 'Out of scope fixture content' not in serialized
        assert {'list_selected_documents','read_document','read_local'} <= {s['function']['name'] for s in schemas}
        if turns==1:
            assert first in serialized and 'Current.txt' in serialized and 'Owned original marker' not in serialized
            if not read:
                return {'role':'assistant','content':'当前文献是 Current.txt。'},[],None
            return step([('browse','read_document',{'id':first})],validators)
        assert 'Owned original marker' in serialized
        return {'role':'assistant','content':REVIEW_ANSWER},[],None

    with loopback() as mcp:
        host=Research(library,model)
        host.mcp=mcp
        host.configure_mcp('enable')
        try:
            fields = ({'scope':{'mode':'document','document_id':first}} if entry=='document' else
                      {'scope':{'mode':'workspace'},'selected_document_ids':[first]})
            question = REVIEW_QUESTION if read else '当前文献的文件名是什么？'
            started=host.start(ask(profile(library),question,**fields),'fixture')
            task=finish(host,started['session_id'])['items'][0]
            assert task['status']=='completed'
            assert len(task['tool_calls'])==int(read) and turns==1+int(read)
            assert not task['sources']  # Page browsing supports the answer without creating a citation card.
            assert task['body_md']==(REVIEW_ANSWER if read else '当前文献是 Current.txt。')
        finally:
            host.close()


def test_document_review_uses_verified_evidence_when_next_batch_exceeds_budget(library):
    from yorw_api.model_gateway import tool_history

    first=make_document(library,'owned.txt')
    with library.db.write() as conn:
        conn.executemany("INSERT INTO document_blocks(id,document_id,extraction_version,ordinal,block_type,text,"
                         "section_path_json,physical_page,location_json) VALUES(?,?,1,?,'paragraph',?,'[]',?,'{}')",
                         [(str(uuid4()),first,i,f'Owned evidence for section {i}.',i+1) for i in range(24)])
    handles=[]
    turns=0

    def model(config,key,messages,schemas,validators,stop,deadline,allowance,**kwargs):
        nonlocal turns
        turns+=1
        tool_history(messages)
        if 2<=turns<=5:
            handles.extend(item['handle'] for item in decode(messages[-1]['content'])['items'])
        if turns<=4:
            return step([(f'page-{turns}','read_document',{'id':first,'start':(turns-1)*6})],validators)
        if turns in (5,6):
            offset=0 if turns==5 else 12
            return step([(f'read-{i}','read_local',{'handle':handles[i]}) for i in range(offset,offset+12)],validators)
        if turns==7:
            assert '4 次工具' in messages[0]['content']
            return step([(f'excess-{i}','read_document',{'id':first,'start':i}) for i in range(1,6)],validators)
        assert not schemas and '已结束取证' in messages[0]['content']
        assert not any('excess-' in str(message) for message in messages)
        return {'role':'assistant','content':REVIEW_ANSWER},[],None

    host=Research(library,model)
    try:
        from yorw_api.agent.budget_settings import BudgetEdit, save
        save(host,BudgetEdit(version=1,overrides={'paper_tool_calls':32}))
        started=host.start(ask(profile(library),REVIEW_QUESTION,scope={'mode':'document','document_id':first}),'fixture')
        task=finish(host,started['session_id'])['items'][0]
        assert task['status']=='completed' and task['body_md']==REVIEW_ANSWER
        assert task['usage']['tool_calls']==28 and len(task['sources'])==24 and turns==8
    finally:
        host.close()


def test_document_identity_scoped_tools_and_manual_save(library):
    first,second=[make_document(library,name) for name in ('owned.txt','other-private.txt')]
    add_block(library,first,'Bound evidence: an owned paragraph.')
    add_block(library,second,'Unrelated secret fixture.')
    legacy_id=legacy_turn(library,first)
    calls=[]

    def model(config,key,messages,schemas,validators,stop,deadline,allowance,**kwargs):
        names={s['function']['name'] for s in schemas}
        text=json.dumps(messages,ensure_ascii=False)
        calls.append(text)
        result=[decode(m['content']) for m in messages if m['role']=='tool']
        if '你可以联网搜索吗' in messages[-1]['content']:
            assert not names and '当前' not in messages[0]['content'].split('外部服务为')[1].split('。')[0]
            return {'role':'assistant','content':'可逐项申请 Exa 授权。'},[],None
        assert {'search_local','read_document','read_local'}<=names
        assert not names&{'browse_library','inspect_topic','propose_changes','search_research_history'}
        assert second not in text and 'other-private' not in text and 'Original legacy reply' not in text
        assert 'Scoped user guide.' in text
        if not result and messages[-1]['content']=='Follow up on the owned paragraph':
            assert 'Proof [S1]' not in text and 'Proof ' in text
            return {'role':'assistant','content':'Same scoped follow-up.'},[],None
        if not result:return step([('read','read_document',{'id':first})],validators)
        if len(result)==1:return step([('cite','read_local',{'handle':result[0]['items'][0]['handle']})],validators)
        if len(result)==2:return step([('web','web_fetch',{'url':URL})],validators)
        return {'role':'assistant','content':'Proof [S1] and the approved page [W1].'},[],None

    memory=ResearchMemory(library)
    memory.edit('global',Edit(version=memory.state('global')['content_version'],guide='Scoped user guide.'))
    chat=Chat(Search(library))
    with loopback() as mcp:
        host=Research(library,model,memory=memory,legacy_chat=chat)
        host.mcp=mcp
        host.configure_mcp('enable')
        host.web.provider=Provider()
        host.web.save(WebSettings(enabled=True,version=1))
        try:
            pid=profile(library)
            scope={'mode':'document','document_id':first}
            assert host.documents.open(first)['legacy'][0]['id']==legacy_id
            assert host.documents.open(first)['session_id'] is None
            assert not host.listing()['items']
            query=ask(pid,'Read our paragraph and compare the approved page',scope=scope)
            start=host.start(query,'fixture')
            tid,sid=start['task_id'],start['session_id']
            item=pending(host,tid)[0]
            host.web.decide(tid,item['id'],True,'')
            before=finish(host,sid)
            assert before['legacy'][0]['id']==legacy_id and before['items'][0]['status']=='completed'
            assert before['items'][0]['sources'][0]['available']
            assert host.start(query,'fixture')==start
            assert host.documents.open(first)['session_id']==sid
            assert host.documents.open(second)=={'session_id':None,'legacy':[]}
            next_turn=host.start(ask(pid,'Follow up on the owned paragraph',scope=scope),'fixture')
            assert next_turn['session_id']==sid and finish(host,sid)['items'][-1]['status']=='completed'
            capability=host.start(ask(pid,'你可以联网搜索吗？',scope={'mode':'document','document_id':second}),'fixture')
            assert capability['session_id']!=sid and finish(host,capability['session_id'])['items'][0]['status']=='completed'
            with pytest.raises(HTTPException,match='DOCUMENT_SCOPE_FIXED'):
                host.edit(sid,SessionEdit(version=host.session(sid)['version'],scope={'mode':'workspace'}))
            with pytest.raises(HTTPException,match='SESSION_CONFLICT'):
                host.start(ask(pid,scope={'mode':'document','document_id':second},session_id=sid),'fixture')
            save=host.documents.save_note(tid)
            assert host.documents.save_note(tid)==save
            note=library.rows('SELECT document_id,sources_json FROM notes WHERE id=?',(save['id'],))[0]
            sources=json.loads(note['sources_json'])
            assert note['document_id']==first and sources[0]['document_id']==first and sources[0]['block_id']
            assert sources[1]['source_type']=='web' and sources[1]['url']==URL
            snapshot=chat.memory.view(first)
            assert snapshot['export_available'] and snapshot['turn_count']==3
            assert library.rows('SELECT count(*) n FROM messages')[0]['n']==1
        finally:
            host.close()
            chat.close()
            memory.close()


def test_schema_36_upgrade_keeps_legacy_identity_and_failed_first_ask_is_atomic(tmp_path):
    migrations=tmp_path/'sql';migrations.mkdir()
    source=Path(__file__).resolve().parents[1]/'src/yorw_api/migrations'
    for path in source.glob('*.sql'):
        if int(path.name.split('_',1)[0])<=36:
            shutil.copyfile(path,migrations/path.name)
    workspace=Workspace(tmp_path/'old')
    old=Database(workspace,migrations);lib=Library(old)
    identity=make_document(lib,'legacy.txt')
    mid=legacy_turn(lib,identity)
    lib.close();old.close()
    failing=migrations/'037_document_research.sql'
    failing.write_text((source/failing.name).read_text(encoding='utf-8')+"\nSELECT * FROM missing_migration_fixture;\n",
                       encoding='utf-8')
    with pytest.raises(sqlite3.OperationalError,match='missing_migration_fixture'):
        Database(workspace,migrations)
    rolled_back=sqlite3.connect(workspace.database_path)
    try:
        assert rolled_back.execute('PRAGMA user_version').fetchone()==(36,)
        assert not rolled_back.execute("SELECT name FROM sqlite_master WHERE name='document_research_sessions'").fetchall()
        assert rolled_back.execute('SELECT id FROM messages').fetchone()==(mid,)
    finally:
        rolled_back.close()
    for _ in range(2):
        db=Database(workspace);lib=Library(db);chat=Chat(Search(lib))
        host=Research(lib,lambda *args,**kwargs:pytest.fail('opening a thread cannot call the model'),legacy_chat=chat)
        try:
            assert db.version==40 and host.documents.open(identity)['legacy'][0]['id']==mid
            with pytest.raises(HTTPException,match='KEY_MISSING'):
                host.start(ask(profile(lib),scope={'mode':'document','document_id':identity}),'')
            assert not host.listing()['items']
            assert not lib.rows('SELECT * FROM document_research_sessions')
        finally:
            host.close();chat.close();lib.close();db.close()


def test_document_skill_with_temporary_comparison(library):
    anchor,extra,hidden=[make_document(library,name) for name in ('base.txt','additional.txt','hidden.txt')]
    for identity in (anchor,extra,hidden):
        add_block(library,identity,'Evidence for '+identity)

    def model(config,key,messages,schemas,validators,*args,**kwargs):
        text=json.dumps(messages,ensure_ascii=False)
        assert anchor in text and hidden not in text
        if messages[-1]['content']=='Next turn':
            assert extra not in text and 'compare-flag' not in text and 'private-result' not in text
            return {'role':'assistant','content':'Anchor only.'},[],None
        assert 'compare-flag' in text and extra in text
        results=[decode(m['content']) for m in messages if m['role']=='tool']
        if not results:
            return step([('read','read_document',{'id':extra})],validators)
        if len(results)==1:
            return step([('cite','read_local',{'handle':results[0]['items'][0]['handle']})],validators)
        return {'role':'assistant','content':'private-result [S1]'},[],None

    with loopback() as mcp:
        host=Research(library,model,memory=ResearchMemory(library))
        host.mcp=mcp
        host.configure_mcp('enable')
        try:
            pid=profile(library)
            scope={'mode':'document','document_id':anchor}
            query=ask(pid,'Compare',scope=scope,selected_document_ids=[extra],
                      skill={'name':'compare','instructions':'compare-flag'})
            start=host.start(query,'fixture')
            sid=start['session_id']
            item=finish(host,sid)['items'][-1]
            assert item['status']=='completed', item.get('error_code')
            assert item['skill_name']=='compare' and item['selected_document_ids']==[extra]
            assert item['sources'][0]['available'] and item['sources'][0]['document_id']==extra
            note=host.documents.save_note(start['task_id'])
            row=library.rows('SELECT * FROM notes WHERE id=?',(note['id'],))[0]
            assert row['document_id']==anchor and json.loads(row['sources_json'])[0]['source_object_id']==extra
            assert host.start(ask(pid,'Next turn',scope=scope),'fixture')['session_id']==sid
            assert finish(host,sid)['items'][-1]['status']=='completed'
        finally:
            host.close()


@pytest.mark.parametrize('extra',[False,True])
def test_document_group_preview_needs_user_adoption(library,extra):
    from yorw_api.collaboration import Collaboration, Decision
    anchor,target=[make_document(library,name) for name in ('anchor.txt','second.txt')]
    for identity in (anchor,target):
        add_block(library,identity,'Group evidence')
    chosen=target if extra else anchor

    def model(config,key,messages,schemas,validators,*args,**kwargs):
        results=[decode(m['content']) for m in messages if m['role']=='tool']
        if not results:
            return step([('read','read_document',{'id':chosen})],validators)
        if len(results)==1:
            return step([('cite','read_local',{'handle':results[0]['items'][0]['handle']})],validators)
        if len(results)==2:
            return step([('plan','propose_changes',{'operations':[
                {'key':'root','action':'create_topic','title':'Group','reason':'Group [S1]'},
                {'key':'link','action':'link','first':chosen,'second':'$root','reason':'Evidence [S1]'}
            ]})],validators)
        return {'role':'assistant','content':'Preview [S1]'},[],None

    with loopback() as mcp:
        host=Research(library,model)
        host.mcp=mcp
        host.configure_mcp('enable')
        try:
            query=ask(profile(library),'Create a group',scope={'mode':'document','document_id':anchor},
                      selected_document_ids=[target] if extra else [])
            item=finish(host,host.start(query,'fixture')['session_id'])['items'][-1]
            assert item['status']=='completed', item.get('error_code')
            assert item['related_proposal_ids'], item['tool_calls'][-1]
            assert not library.rows('SELECT id FROM topics')
            service=Collaboration(library)
            plan=service.get(item['related_proposal_ids'][0])
            assert not plan['stale']
            service.decide(plan['id'],Decision(request_id=uuid4(),version=plan['version'],selected=['root','link']),'accept')
            assert [row['document_id'] for row in library.rows('SELECT document_id FROM document_topics')]==[chosen]
        finally:
            host.close()
