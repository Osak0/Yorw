"""Compare three tool configurations against the same owned task and scripted model."""
from contextlib import contextmanager
from datetime import datetime
from hashlib import sha256
from pathlib import Path
import platform
import subprocess
import json
import socket
from threading import Event, Thread
from time import monotonic, perf_counter_ns, sleep

from yorw_api.agent.tool_result import decode as decode_tool_result
import pytest
import uvicorn
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response
from starlette.routing import Mount

from test_library import library
from test_research import ask, finish, profile
from test_research_catalog import add_block, link, make_document, make_folder, make_topic
from test_research_feedback import step
from yorw_api.agent.policy import MAX_CALLS, MAX_TURNS, TASK_SECONDS
from yorw_api.mcp_integration import WorkspaceMCP, WORKSPACE_TOOLS
from yorw_api.providers import ProbeError
from yorw_api.research import Research


@contextmanager
def loopback():
    """Run the SDK's real Streamable HTTP path with a private fixture listener."""
    listener = socket.socket()
    listener.bind(('127.0.0.1', 0))
    listener.listen()
    manager = WorkspaceMCP('owned-test', listener.getsockname()[1])

    async def authenticate(request, next_app):
        if request.headers.get('authorization') != manager.auth:
            return Response(status_code=401)
        return await next_app(request)

    app = Starlette(routes=[Mount('/internal/mcp', app=manager)],
                    middleware=[Middleware(BaseHTTPMiddleware, dispatch=authenticate)],
                    lifespan=lambda _: manager.lifespan())
    server = uvicorn.Server(uvicorn.Config(app, log_level='error', timeout_graceful_shutdown=2))
    thread = Thread(target=server.run, kwargs={'sockets':[listener]}, daemon=True)
    thread.start()
    try:
        deadline = monotonic() + 5
        while not server.started:
            assert thread.is_alive() and monotonic() < deadline
            sleep(.01)
        yield manager
    finally:
        server.should_exit = True
        thread.join(5)
        listener.close()
        assert not thread.is_alive()


def corpus(library):
    topic = make_topic(library,'Visible study')
    left, right = make_folder(library,'Alpha'), make_folder(library,'Beta')
    first, second = [make_document(library,'same.txt',folder) for folder in (left,right)]
    hidden = make_document(library,'hidden-corpus.txt',make_folder(library,'Hidden path'))
    for doc, text in [(first,'fixture recall results alpha'),(second,'fixture recall results beta'),
                      (hidden,'fixture hidden marker')]:
        add_block(library,doc,text)
    for doc in (first,second):
        link(library,doc,topic)
    return topic, [first,second], hidden


def test_native_equivalent_and_compact(library,tmp_path,monkeypatch):
    topic, docs, hidden = corpus(library)
    pid = profile(library)
    question = 'Disambiguate the two reports, compare their evidence and preview a note.'
    records = {}
    baselines = []
    provider_results = []
    schema_bytes = []
    prompt_hashes = []

    def model(config,key,messages,schemas,validators,stop,deadline,max_tokens,**kwargs):
        name_map = {s['function']['name'] for s in schemas}
        assert WORKSPACE_TOOLS.keys() <= name_map
        results = [decode_tool_result(m['content']) for m in messages if m['role']=='tool']
        assert hidden not in json.dumps(messages)
        assert 'Hidden path' not in json.dumps(messages) and 'hidden marker' not in json.dumps(messages)
        index = len(results)
        if index == 0:
            schema_bytes.append(len(json.dumps(schemas,ensure_ascii=False).encode()))
            prompt_hashes.append(sha256(messages[0]['content'].encode()).hexdigest())
            calls = [('scope','inspect_scope',{}), ('outline','inspect_workspace',{}),
                     ('folders','browse_library',{}), ('names','search_library',{'query':'same.txt'}),
                     ('garden','browse_garden',{}), ('topic','inspect_topic',{'id':topic})]
        elif index == 6:
            names = results[3]
            assert names['total'] == 2
            assert {item['path'] for item in names['items']} == {'Alpha/same.txt','Beta/same.txt'}
            assert results[1]['document_count'] == 2 and results[1]['folder_count'] == 2
            calls = [('document','inspect_document',{'id':docs[0]}),
                     ('relationships','find_relations',{'id':docs[0],'kind':'document','query':'same'}),
                     ('read1','read_document',{'id':docs[0]}),('read2','read_document',{'id':docs[1]}),
                     ('search','search_local',{'query':'fixture recall'})]
        elif index == 11:
            assert {x['id'] for x in results[10]['items']} == set(docs)
            calls = [(f'evidence{i}','read_local',{'handle':result['items'][0]['handle']})
                     for i,result in enumerate(results[8:10])]
        elif index == 13:
            assert [r['text'] for r in results[11:13]] == ['fixture recall results alpha','fixture recall results beta']
            # Same malformed argument and repeat are injected into every arm.
            calls = [('bad','inspect_document',{'id':'invalid'}), ('again','inspect_workspace',{})]
        elif index == 15:
            assert results[13]['correctable'] and results[14]['repeat']
            calls = [('preview','propose_changes',{'operations':[
                {'key':'note','action':'create_note','owner':topic,'title':'Comparison',
                 'reason':'Compare sources','body_md':'Alpha [S1], beta [S2].'}]})]
        elif index == 16:
            calls = [('proposal','inspect_proposals',{'proposal_id':results[15]['proposal_id']})]
        else:
            status = results[16]['proposal']
            assert status['status'] == 'pending' and not status['stale']
            provider_results.append(results)
            return {'role':'assistant','content':'Alpha [S1], beta [S2]. Preview pending.'}, [], None
        return step(calls,validators)

    failures = []
    def record_model(*args,**kwargs):
        try:
            return model(*args,**kwargs)
        except Exception as error:
            failures.append(error)
            raise

    original_bind = WorkspaceMCP.bind
    with loopback() as manager:
        research = Research(library,record_model)
        research.mcp = manager
        try:
            for mode in ('native','equivalent','compact'):
                def bind(self,tools,stop,deadline):
                    return original_bind(self,tools,stop,deadline,compact=mode=='compact')
                monkeypatch.setattr(WorkspaceMCP,'bind',bind)
                research.configure_mcp('disable' if mode=='native' else 'enable')
                start = perf_counter_ns()
                launched = research.start(ask(pid,question,scope={'mode':'topic','topic_id':topic}),'owned')
                task = finish(research,launched['session_id'])['items'][0]
                elapsed = (perf_counter_ns()-start)/1_000_000
                if failures:
                    raise failures[0]
                assert task['status'] == 'completed', (task['error_code'],task['tool_calls'])
                assert [s['document_id'] for s in task['sources']] == docs
                for call in task['tool_calls']:
                    assert call['transport'] == ('mcp' if mode!='native' and call['name'] in WORKSPACE_TOOLS else 'native')
                observed = provider_results[-1]
                for index in (15,16):
                    if index == 15:
                        observed[index]['proposal_id'] = 'pending-id'
                    else:
                        for item in [observed[index]['proposal'], *observed[index]['items']]:
                            item['id'] = 'pending-id'
                            for field in ('created_at', 'updated_at', 'origin', 'navigation'):
                                item.pop(field, None)
                        for operation in observed[index]['proposal']['operations']:
                            operation['object_id'] = 'planned-object'
                baselines.append(observed)
                records[mode] = {
                    'success':True,'wall_ms':round(elapsed,3),'usage':task['usage'],
                    'wrong_tool_calls':sum(c['name'] not in WORKSPACE_TOOLS
                        and c['name'] not in ('propose_changes','inspect_proposals') for c in task['tool_calls']),
                    'schema_bytes':schema_bytes[-1],
                    'prompt_sha256':prompt_hashes[-1],
                    'per_call':[{'name':c['name'],'status':c['status'],'transport':c['transport'],
                                 'argument_error':(c['error'] or {}).get('code')=='INVALID_ARGUMENT',
                                 'repeat':c.get('replayed',False),'elapsed_ms':c['elapsed_ms']}
                                for c in task['tool_calls']],
                }
                assert not library.rows('SELECT id FROM topic_notebooks')
        finally:
            research.close()
    assert baselines[0] == baselines[1] == baselines[2]
    assert len(set(prompt_hashes)) == 1
    assert records['native']['usage']['input_estimate'] == records['equivalent']['usage']['input_estimate']
    assert records['compact']['usage']['input_estimate'] < records['equivalent']['usage']['input_estimate']
    implementation = Path(__file__).parents[1]/'src'/'yorw_api'
    files = [Path(__file__), *(implementation/name for name in (
        'mcp_integration.py','research_tools.py','research_catalog.py','agent/runtime.py',
        'agent/policy.py','agent/registration.py','agent/context.py'))]
    try:
        revision = subprocess.run(['git','rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        revision = None
    report = {'model':'owned scripted fixture', 'question':question, 'scope':'topic',
              'budget':{'turns':MAX_TURNS,'calls':MAX_CALLS,'seconds':TASK_SECONDS,'turn_input':24000},
              'git_revision':revision,
              'implementation_sha256':sha256(b''.join(file.read_bytes() for file in files)).hexdigest(),
              'captured_at':datetime.now().astimezone().isoformat(), 'platform':platform.platform(),
              'python':platform.python_version(), 'seed':None, 'embedding':False, 'memory':False,
              'same_results':True,'groups':records}
    (tmp_path/'workspace-mcp-comparison.json').write_text(json.dumps(report,indent=2),encoding='utf-8')


def test_disconnect_before_execution_falls_back(library,monkeypatch):
    from test_research import Model
    topic, _, _ = corpus(library)
    research = Research(library, Model())
    research.mcp = WorkspaceMCP('owned', 0)

    def disconnected(*args):
        raise ProbeError('MCP_DISCONNECTED')

    monkeypatch.setattr(research.mcp,'bind',disconnected)
    try:
        started = research.start(ask(profile(library),scope={'mode':'topic','topic_id':topic}),'owned')
        task = finish(research,started['session_id'])['items'][0]
        assert task['status'] == 'completed'
        assert all(c['transport']=='native' for c in task['tool_calls'])
        assert [e['kind'] for e in research.events(started['session_id'],0)['items']].count('mcp_fallback') == 1
    finally:
        research.close()


def test_revoke_workspace_task_then_allow_native_when_disabled(library):
    from test_research import Model
    topic, _, _ = corpus(library)
    pid = profile(library)
    received, release, native = Event(), Event(), Model()
    def delayed(*args,**kwargs):
        if not received.is_set():
            received.set()
            release.wait(5)
        return native(*args,**kwargs)
    with loopback() as manager:
        research = Research(library,delayed)
        research.mcp = manager
        try:
            def run():
                return research.start(ask(pid,scope={'mode':'topic','topic_id':topic}),'owned')
            first = run()
            assert received.wait(5) and research.mcp_status()['active']
            status = research.configure_mcp('revoke')
            assert status['enabled'] and not status['active']
            release.set()
            assert finish(research,first['session_id'])['items'][0]['status'] == 'cancelled'
            assert not research.configure_mcp('disable')['enabled']
            second = run()
            task = finish(research,second['session_id'])['items'][0]
            assert task['status'] == 'completed'
            assert task['sources'] and all(c['transport']=='native' for c in task['tool_calls'])
        finally:
            release.set()
            research.close()


def test_invisible_objects_and_unknown_objects_have_same_errors(library):
    topic, docs, hidden = corpus(library)
    unknown = '00000000-0000-4000-8000-000000000001'
    def model(config,key,messages,schemas,validators,stop,deadline,max_tokens,**kwargs):
        results = [decode_tool_result(message['content']) for message in messages if message['role']=='tool']
        if not results:
            return step([('hidden','inspect_document',{'id':hidden}),
                         ('unknown','inspect_document',{'id':unknown}),
                         ('folder','search_library',{'query':'Hidden path'}),
                         ('text','search_local',{'query':'hidden marker'})], validators)
        assert results[0] == results[1]
        assert results[0]['error']['code'] == 'OBJECT_NOT_FOUND'
        assert results[2]['total'] == 0 and not results[3]['items']
        return {'role':'assistant','content':'No visible match.'}, [], None
    with loopback() as manager:
        research = Research(library,model)
        research.mcp = manager
        try:
            launched = research.start(ask(profile(library),scope={'mode':'topic','topic_id':topic}),'owned')
            task = finish(research,launched['session_id'])['items'][0]
            assert task['status'] == 'completed'
            assert not task['sources']
        finally:
            research.close()
