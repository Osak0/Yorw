"""Verify fixed, bounded MCP messages and sanitized failures over loopback."""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from threading import Thread

import pytest

from yorw_api.providers import ProbeError
from yorw_api.web_provider import Exa

URL = 'https://docs.python.org/3/library/pathlib.html'


@contextmanager
def fixture(monkeypatch,reject=0):
    received=[]
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args): pass
        def do_POST(self):
            data=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            received.append((data,self.headers.get('x-api-key')))
            if reject:
                self.send_response(reject)
                self.end_headers()
                return
            method=data['method']
            if 'id' not in data:
                self.send_response(202)
                self.end_headers()
                return
            if method=='initialize':
                value={'protocolVersion':data['params']['protocolVersion'],
                       'capabilities':{'tools':{}},'serverInfo':{'name':'owned-mcp','version':'1'}}
            elif method=='tools/list':
                value={'tools':[{'name':name,'inputSchema':{'type':'object'}}
                                for name in ('web_search_exa','web_fetch_exa')]}
            elif data['params']['name']=='web_search_exa':
                value={'content':[],'structuredContent':{'results':[
                    {'url':URL,'title':'Python','highlights':['A discovery result.']},
                    {'url':'file:///hidden.pdf','title':'Invalid'}]}}
            elif data['params']['arguments']['urls']==[URL]:
                value={'content':[{'type':'text','text':f'# Python\nURL: {URL}\n\nOriginal evidence.'}]}
            else:
                value={'content':[{'type':'text','text':'Error fetching URL(s): not found'}],'isError':True}
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.end_headers()
            self.wfile.write(json.dumps({'jsonrpc':'2.0','id':data['id'],'result':value}).encode())

    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    monkeypatch.setattr('yorw_api.web_provider.ENDPOINT',f'http://127.0.0.1:{server.server_port}/mcp')
    thread=Thread(target=server.serve_forever,daemon=True)
    thread.start()
    try:yield received
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_wire_contains_only_approved_inputs(monkeypatch):
    with fixture(monkeypatch) as received:
        service=Exa()
        assert service.request('check',{},'owned')=={'ok':True}
        result=service.request('web_search',{'query':'public Python','history':'never send'},'owned')
        assert result==[{'url':URL,'title':'Python','summary':'A discovery result.'}]
        result=service.request('web_fetch',{'url':URL},'owned')
        assert result=={'url':URL,'title':'Python','text':'Original evidence.'}
        with pytest.raises(ProbeError,match='WEB_PAGE_UNAVAILABLE'):
            service.request('web_fetch',{'url':'https://example.org/gone'},'owned')
        params=[data['params'] for data,key in received if data['method']=='tools/call' and key=='owned']
        assert params==[
           {'name':'web_search_exa','arguments':{'query':'public Python','numResults':5}},
           {'name':'web_fetch_exa','arguments':{'urls':[URL],'maxCharacters':4000}},
           {'name':'web_fetch_exa','arguments':{'urls':['https://example.org/gone'],'maxCharacters':4000}}]
        assert 'never send' not in json.dumps(received)


@pytest.mark.parametrize('status,code',[(401,'WEB_AUTH'),(403,'WEB_AUTH'),(429,'WEB_RATE_LIMIT')])
def test_protocol_returns_safe_error_codes(monkeypatch,status,code):
    with fixture(monkeypatch,status):
        with pytest.raises(ProbeError,match=code):
            Exa().request('check',{},'owned')
