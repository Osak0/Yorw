"""Exercise the real loopback MCP transport, with an owned SSE model."""
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread
from urllib.error import HTTPError
from uuid import uuid4

from yorw_api.agent.tool_result import decode as decode_tool_result
import pytest
from test_search_service import running


class Model(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        tools = {t['function']['name'] for t in payload['tools']}
        results = [decode_tool_result(m['content']) for m in payload['messages'] if m['role']=='tool']
        calls = []
        if 'list_selected_documents' not in tools:
            if not results:
                calls = [('search_local', {'query':'fixture'})]
            elif len(results)==1:
                calls = [('read_local', {'id':'fixture-1'})]
        else:
            assert tools == {'read_document','read_local','list_selected_documents','propose_changes'}
            assert 'private-text' not in json.dumps(payload)
            if not results:
                calls = [('list_selected_documents', {})]
            elif len(results)==1:
                assert len(results[0]['items'])==3
                calls = [('read_document', {'id':d['id']}) for d in results[0]['items']]
            elif len(results)==4:
                calls = [('read_local', {'handle':r['items'][0]['handle']}) for r in results[1:3]]
            elif len(results)==6:
                operations = [{'action':'create_topic','key':'group','title':'Memory','reason':'Recall [S1]'}]
                for i, source in enumerate(results[4:]):
                    operations.append({'key':f'link{i}', 'action':'link', 'first':source['document_id'],
                                       'second':'$group','reason':f"Original [{source['citation']}]"})
                calls = [('propose_changes', {'operations':operations})]
            elif len(results)==7 and self.server.failure:
                if self.server.failure in ('cancelled','revoked'):
                    self.server.waiting.set()
                    self.server.release.wait(8)
                self.send_error(503)
                return
        if calls:
            delta = {'tool_calls':[{'index':i,'id':f't{len(results)}-{i}','type':'function',
                     'function':{'name':name,'arguments':json.dumps(args)}} for i,(name,args) in enumerate(calls)]}
        else:
            delta = {'content':'violet-42 [S1]'}
        self.send_response(200)
        self.send_header('Content-Type','text/event-stream')
        self.end_headers()
        data = {'choices':[{'delta':delta,'finish_reason':'tool_calls' if calls else 'stop'}]}
        self.wfile.write(('data: '+json.dumps(data)+'\n\ndata: [DONE]\n\n').encode())


def poll(get):
    for _ in range(400):
        value = get()
        if value['status']!='running':
            return value
        time.sleep(.05)
    pytest.fail('timeout')


@pytest.mark.parametrize('frozen',[False,True])
def test_selection(frozen,tmp_path):
    with ThreadingHTTPServer(('127.0.0.1',0),Model) as server, running(frozen,tmp_path/'work') as (request,upload):
        server.failure = None
        server.waiting, server.release = Event(), Event()
        Thread(target=server.serve_forever, daemon=True).start()
        profile = str(uuid4())
        request('/v1/providers/profiles/'+profile,'PUT',{'name':'Fixture','provider':'compatible',
            'base_url':f'http://127.0.0.1:{server.server_port}','model':'fixture','version':0})
        job = request(f'/v1/providers/profiles/{profile}/checks/tools','POST',{},key='owned')
        assert poll(lambda:request('/v1/providers/profiles/checks/'+job['id']))['status']=='completed'
        ids = [upload(content.encode(),str(i)+'.txt','text/plain') for i,content in enumerate(
            ['Memory recall experiments', 'Memory decay experiment', 'Visual evidence and occlusion'])]
        upload(b'private-text','private-text.txt','text/plain')
        body = {'scope':{'mode':'workspace'},'question':'根据这几篇文件创建相关专题',
                'request_id':str(uuid4()),'profile_id':profile,'config_version':1,'selected_document_ids':ids}
        def ask(**overrides):
            return request('/v1/research/ask','POST',{**body,**overrides},key='owned')
        with pytest.raises(HTTPError) as denied:
            request('/internal/mcp/','POST',{})
        assert denied.value.code==403
        endpoint = '/v1/research/workspace-mcp'
        assert request(endpoint)['enabled']
        checked = request(endpoint+'/check','POST',{})
        from yorw_api.mcp_integration import DEFINITIONS
        assert checked['verified'] and set(checked['tools']) == set(DEFINITIONS)
        assert not request(endpoint+'/disable','POST',{})['enabled']
        with pytest.raises(HTTPError) as disabled:
            ask()
        assert json.load(disabled.value)['error']['code']=='MCP_DISABLED'
        assert request(endpoint+'/enable','POST',{})['enabled']
        start = ask(selected_document_ids=ids+[ids[0]])
        assert ask()==start
        with pytest.raises(HTTPError) as conflict:
            ask(selected_document_ids=ids[:1])
        assert conflict.value.code==409
        task = poll(lambda:request('/v1/research/sessions/'+start['session_id'])['items'][0])
        assert task['status']=='completed', (task['error_code'],task['tool_calls'])
        assert task['selected_document_ids']==ids
        assert [t['transport'] for t in task['tool_calls']]==['mcp']*6+['native']
        assert len(task['sources'])==2
        assert all(t['elapsed_ms']>0 for t in task['tool_calls'])
        assert task['tool_calls'][4]['citations']==['S1']
        assert task['tool_calls'][-1]['permission']=='preview'
        assert 'x-yorw-grant' not in json.dumps(task).lower()
        assert not request('/v1/topics')['items']
        url = '/v1/collaboration/proposals/'+task['related_proposal_ids'][0]
        proposal = request(url)
        assert len(proposal['selected_documents'])==3
        assert proposal['operations'][2]['source_citations']==['S2']
        accepted = request(url+'/accept','POST',{'version':proposal['version'],'request_id':str(uuid4()),'selected':['group','link0']})
        assert len(accepted['decision']['records'])==2
        request(url+'/undo','POST',{'version':accepted['version'],'request_id':str(uuid4()),'selected':[]})
        assert not request('/v1/topics')['items']
        # Failure after a successful preview must preserve its real pending state.
        for failure in ('failed','cancelled','revoked'):
            server.waiting.clear()
            server.release.clear()
            server.failure = failure
            follow = ask(request_id=str(uuid4()))
            if failure in ('cancelled','revoked'):
                assert server.waiting.wait(10)
                try:
                    if failure=='revoked':
                        assert request(endpoint)['active']
                        assert not request(endpoint+'/revoke','POST',{})['active']
                        assert request(endpoint)['enabled']
                    else:
                        request('/v1/research/tasks/'+follow['task_id']+'/cancel','POST',{})
                finally:
                    server.release.set()
            turn = poll(lambda:request('/v1/research/sessions/'+follow['session_id'])['items'][0])
            assert turn['status']==('cancelled' if failure=='revoked' else failure) and turn['error_code']
            pending_url = '/v1/collaboration/proposals/'+turn['related_proposal_ids'][0]
            pending = request(pending_url)
            assert pending['status']=='pending' and not pending['stale']
            rejected = request(pending_url+'/reject','POST',{'version':pending['version'],'request_id':str(uuid4()),'selected':[]})
            assert rejected['status']=='rejected'
            assert not request('/v1/topics')['items']
        assert not request(endpoint+'/disable','POST',{})['enabled']
        server.shutdown()
    with running(frozen,tmp_path/'work') as (request,_):
        assert not request(endpoint)['enabled']
        restored = request('/v1/research/sessions/'+start['session_id'])['items'][0]
        assert restored['selected_document_ids']==ids
        assert restored['related_proposal_ids']==task['related_proposal_ids']
        assert request(url)['status']=='undone'
