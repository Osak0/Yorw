from threading import Event

import pytest
from fastapi import HTTPException

from test_library import library
from test_research import ask, finish, profile
from test_research_feedback import step
from test_web_research import Provider, URL, pending
from yorw_api.research import Research
from yorw_api.web_research import SessionWebChoice, WebSettings


def tools(schemas):
    return {schema['function']['name'] for schema in schemas}


def answer(text='Fixture response.'):
    return {'role':'assistant','content':text},[],None


def test_session_choice_is_private_to_session_and_persists(library):
    seen={}

    def model(config,key,messages,schemas,*args,**kwargs):
        seen[messages[-1]['content']]=tools(schemas)
        return answer()

    host=Research(library,model)
    pid=profile(library)
    host.web.save(WebSettings(enabled=True,version=1))
    host.web.save_metadata(WebSettings(enabled=True,version=1))
    try:
        payload=ask(pid,'Local scope',web_providers=[])
        local=host.start(payload,'fixture')['session_id']
        finish(host,local)
        assert host.start(payload,'fixture')['session_id']==local
        other=host.start(ask(pid,'Inherit external tools'),'fixture')['session_id']
        finish(host,other)
        assert 'web_fetch' not in seen['Local scope'] and 'lookup_doi' not in seen['Local scope']
        assert {'web_fetch','lookup_doi'}<=seen['Inherit external tools']
        version=host.session(local)['version']
        host.set_web_choice(local,SessionWebChoice(expected=[],providers=['Crossref']))
        assert host.session(local)['version']==version
        with pytest.raises(HTTPException,match='MCP_PREFERENCE_CHANGED'):
            host.set_web_choice(local,SessionWebChoice(expected=[],providers=['Exa']))
    finally:
        host.close()

    reopened=Research(library,model)
    try:
        assert reopened.session(local)['web_providers']==['Crossref']
        assert reopened.session(other)['web_providers'] is None
        reopened.start(ask(pid,'Only metadata',session_id=local),'fixture')
        assert finish(reopened,local)['items'][-1]['status']=='completed'
        assert 'lookup_doi' in seen['Only metadata'] and 'web_fetch' not in seen['Only metadata']
    finally:
        reopened.close()


def test_task_keeps_snapshot_during_preference_change_and_checks_house_revocation(library):
    seen=[]

    def model(config,key,messages,schemas,validators,*args,**kwargs):
        seen.append(tools(schemas))
        if any(message['role']=='tool' for message in messages) or 'web_fetch' not in seen[-1]:
            return answer()
        return step([('chosen','web_fetch',{'url':URL})],validators)

    host=Research(library,model)
    host.web.save(WebSettings(enabled=True,version=1))
    provider=host.web.provider=Provider()
    pid=profile(library)
    try:
        started=host.start(ask(pid,'Check approved page',web_providers=['Exa']),'fixture')
        sid,tid=started['session_id'],started['task_id']
        choice=pending(host,tid)[0]
        host.set_web_choice(sid,SessionWebChoice(expected=['Exa'],providers=[]))
        assert not provider.calls
        host.web.decide(tid,choice['id'],True,'')
        assert finish(host,sid)['items'][-1]['status']=='completed'
        assert len(provider.calls)==1 and 'web_fetch' in seen[1]
        host.start(ask(pid,'Second query',session_id=sid),'fixture')
        finish(host,sid)
        assert 'web_fetch' not in seen[-1] and len(provider.calls)==1

        host.set_web_choice(sid,SessionWebChoice(expected=[],providers=['Exa']))
        started=host.start(ask(pid,'Revocation query',session_id=sid),'fixture')
        ticket=pending(host,started['task_id'])[0]
        host.web.save(WebSettings(enabled=False,version=2))
        host.web.save(WebSettings(enabled=True,version=3))
        with pytest.raises(HTTPException,match='WEB_APPROVAL_EXPIRED'):
            host.web.decide(started['task_id'],ticket['id'],True,'')
        assert finish(host,sid)['items'][-1]['status']=='completed'
        assert 'web_fetch' not in seen[-1] and len(provider.calls)==1
    finally:
        host.close()


def test_snapshot_is_taken_at_admission(library):
    entered,resume=Event(),Event()
    seen=[]
    def model(config,key,messages,schemas,*args,**kwargs):
        seen.append(tools(schemas))
        return answer()

    host=Research(library,model)
    host.web.save(WebSettings(enabled=True,version=1))
    run=host.run
    def hold(*args):
        entered.set()
        assert resume.wait(3)
        run(*args)
    host.run=hold
    try:
        started=host.start(ask(profile(library),'Wait for worker'),'fixture')
        assert entered.wait(3)
        host.web.save(WebSettings(enabled=False,version=2))
        host.web.save_metadata(WebSettings(enabled=True,version=1))
        resume.set()
        assert finish(host,started['session_id'])['items'][-1]['status']=='completed'
        assert seen and not seen[0]&{'web_fetch','lookup_doi'}
    finally:
        resume.set()
        host.close()


def test_automatic_web_is_version_bound_and_skill_is_transient(library):
    seen=[]
    def model(config,key,messages,schemas,validators,*args,**kwargs):
        seen.append((messages,tools(schemas)))
        if 'web_fetch' in tools(schemas) and not any(m['role']=='tool' for m in messages):
            return step([('public','web_fetch',{'url':URL})],validators)
        return answer()

    host=Research(library,model)
    host.web.save(WebSettings(enabled=True,version=1))
    provider=host.web.provider=Provider()
    pid=profile(library)
    try:
        value=ask(pid,'Check the public page',skill={'name':'inspect-study','instructions':'Distinct skill marker'})
        started=host.start(value,'fixture',web_version=2,web_key='private-test-token')
        sid=started['session_id']
        assert finish(host,sid)['items'][-1]['status']=='completed'
        assert host.view(sid)['items'][-1]['skill_name']=='inspect-study'
        assert len(provider.calls)==1 and provider.calls[0][2]=='private-test-token'
        assert not host.web.list_pending(started['task_id'])
        assert 'Distinct skill marker' in str(seen[0][0])
        saved=host.rows('SELECT request_json FROM research_tasks WHERE id=?',(started['task_id'],))[0]['request_json']
        assert 'private-test-token' not in saved and 'Distinct skill marker' not in saved
        assert host.start(value,'fixture',web_version=2)['task_id']==started['task_id']
        host.start(ask(pid,'Second query',session_id=sid),'fixture',web_version=1)
        finish(host,sid)
        assert 'web_fetch' not in seen[-1][1] and 'Distinct skill marker' not in str(seen[-1][0])
        assert len(provider.calls)==1
    finally:
        host.close()


def test_long_history_keeps_newest_turn(library):
    seen=[]
    def model(config,key,messages,*args,**kwargs):
        seen.append(messages)
        return answer('Reply '+str(len(seen))+' '+'例'*800)
    host=Research(library,model)
    pid=profile(library)
    try:
        sid=None
        for i in range(4):
            sid=host.start(ask(pid,f'Question {i} '+('例'*600),session_id=sid),'fixture')['session_id']
            finish(host,sid)
        assert 'Question 2' in str(seen[-1]) and 'Reply 3' in str(seen[-1])
    finally:
        host.close()
