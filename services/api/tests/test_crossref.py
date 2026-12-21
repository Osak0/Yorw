import json
from yorw_api.agent.tool_result import decode as decode_tool_result
import pytest
from fastapi import HTTPException
from test_library import library
from test_research import ask, finish, profile
from test_research_feedback import step
from test_web_research import pending
from yorw_api import crossref
from yorw_api.research import Research
from yorw_api.web_research import WebSettings
from yorw_api.tool_errors import ToolFault

DOI='10.1234/sample'


def test_schema_and_metadata():
    assert crossref.validate('lookup_doi',{'doi':'https://doi.org/10.1234/SAMPLE'})=={'doi':DOI}
    assert crossref.validate('search_papers',{'query':'title'})['limit']==5
    for args in [{'limit':11},{'year_from':2025,'year_to':2022},{'limit':True},{'body':'private'}]:
        with pytest.raises(ToolFault):
            crossref.validate('search_papers',{'query':'paper',**args})
    for doi in ['10.xxx/x','10.1234/../x','https://example.org/'+DOI]:
        with pytest.raises(ToolFault):
            crossref.validate('lookup_doi',{'doi':doi})
    items=crossref.unpack('search_papers',{'limit':5},{'items':[{'DOI':DOI},{'DOI':DOI.upper()}]})
    assert len(items)==1 and items[0]['authors'] is None and items[0]['year'] is None
    assert crossref.cooldown({'retry-after':'120'},429)>=120


@pytest.mark.parametrize('action',['approve','refuse','disable','automatic'])
def test_metadata_grants(library,monkeypatch,action):
    sent=[]
    def fetch(name,args,check):
        check()
        sent.append((name,args))
        return {'state':'ok','items':[crossref.normalize({'DOI':DOI,'title':['Test']})]}
    monkeypatch.setattr(crossref,'fetch',fetch)
    def model(config,key,messages,schemas,validators,stop,deadline,max_tokens,**kwargs):
        results=[decode_tool_result(m['content']) for m in messages if m['role']=='tool']
        if not results:
            assert 'web_search' not in validators and 'search_papers' in validators
            return step([('doi','lookup_doi',{'doi':DOI})],validators)
        if action in ('approve','automatic'):
            assert results[0]['items'][0]['kind']=='metadata'
            return {'role':'assistant','content':'Test [W1]'},[],None
        assert results[0]['state']=='unavailable'
        return {'role':'assistant','content':'Local only'},[],None
    host=Research(library,model)
    try:
        assert not host.web.metadata_settings()['enabled']
        host.web.save_metadata(WebSettings(enabled=True,version=1))
        assert host.web.settings()['version']==1
        started=host.start(ask(profile(library),'Verify '+DOI),'fixture',web_version=0 if action=='automatic' else None)
        if action=='automatic':
            assert finish(host,started['session_id'])['items'][-1]['status']=='completed'
            assert sent==[('lookup_doi',{'doi':DOI})] and not host.web.list_pending(started['task_id'])
            return
        tid=started['task_id']
        item=pending(host,tid)[0]
        assert not sent and item['provider']=='Crossref' and item['args']=={'doi':DOI}
        if action=='disable':
            host.web.save_metadata(WebSettings(enabled=False,version=2))
        else:
            host.web.decide(tid,item['id'],action=='approve','')
        with pytest.raises(HTTPException):
            host.web.decide(tid,item['id'],True,'')
        task=finish(host,started['session_id'])['items'][0]
        assert task['status']=='completed'
        assert len(sent)==len(task['web_sources'])==int(action=='approve')
        if sent:
            assert task['web_sources'][0]['doi']==DOI
            assert task['tool_calls'][0]['citations']==['W1']
    finally:
        host.close()


def test_mixed_services_and_compaction(library,monkeypatch):
    from test_web_research import Provider
    from yorw_api.agent.context import compact_tool
    calls=[]
    def fetch(name,args,check):
        check()
        calls.append(args)
        return {'state':'ok','items':[crossref.normalize({'DOI':f'10.1234/{i}'}) for i in range(10)]}
    monkeypatch.setattr(crossref,'fetch',fetch)
    def model(config,key,messages,schemas,validators,stop,deadline,max_tokens,**kwargs):
        results=[decode_tool_result(m['content']) for m in messages if m['role']=='tool']
        if not results:
            return step([('a','web_search',{'query':'website'}),
                         ('b','search_papers',{'query':'AI','limit':10})],validators)
        assert results[0]['code']=='WEB_DENIED'
        assert json.loads(compact_tool(json.dumps(results[1])))['items'][9]['citation']=='W10'
        return {'role':'assistant','content':'Bibliography [W10]'},[],None
    host=Research(library,model)
    host.web.provider=Provider()
    try:
        host.web.save(WebSettings(enabled=True,version=1))
        host.web.save_metadata(WebSettings(enabled=True,version=1))
        started=host.start(ask(profile(library),'Compare public sources'),'fixture')
        tid=started['task_id']
        exa,meta=pending(host,tid,2)
        assert (exa['provider'],meta['provider'])==('Exa','Crossref')
        host.web.decide(tid,exa['id'],False,'')
        host.web.decide(tid,meta['id'],True,'')
        task=finish(host,started['session_id'])['items'][0]
        assert task['status']=='completed'
        assert calls==[{'query':'AI','limit':10}] and not host.web.provider.calls
        assert task['web_sources'][9]['doi']=='10.1234/9'
    finally:
        host.close()


def test_035_upgrade_preserves_exa(tmp_path):
    import shutil
    from pathlib import Path
    from yorw_api.storage.database import Database
    from yorw_api.storage.workspace import Workspace
    old=tmp_path/'old_sql'
    old.mkdir()
    for path in (Path(crossref.__file__).parent/'migrations').glob('*.sql'):
        if int(path.name[:3])<=35:
            shutil.copyfile(path,old/path.name)
    workspace=Workspace(tmp_path/'workspace')
    db=Database(workspace,old)
    with db.write() as conn:
        conn.execute('UPDATE web_preferences SET enabled=1,version=7')
    db.close()
    db=Database(workspace)
    try:
        assert db.connection.execute('SELECT enabled,version,crossref_enabled,crossref_version FROM web_preferences').fetchone()==(1,7,0,1)
    finally:
        db.close()
