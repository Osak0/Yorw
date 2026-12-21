import io
import json
import socket
import ssl
import time
import urllib.error
from threading import Event

import pytest

from yorw_api import model_gateway as gateway
from yorw_api.chat import stream
from yorw_api.model_transport import _stream_turn
from yorw_api.providers import ProbeError


CONFIG = {'base_url': 'https://api.deepseek.com/v1/chat/completions/', 'model': 'fixture', 'version': 2}


def test_request_reserves_context_and_applies_profile_output_limit():
    messages=[{'role':'user','content':'synthetic evidence '*110}]
    config={**CONFIG,'context_window':1500,'max_output_tokens':3000}
    request=gateway.request_for(config,'fixture',messages,stream=True,max_tokens=9000)
    assert 0 < json.loads(request.data)['max_tokens'] < 1000
    request=gateway.request_for(config,'fixture',[],stream=True,max_tokens=9000)
    assert json.loads(request.data)['max_tokens']<=1500
    request=gateway.request_for({**config,'context_window':32768},'fixture',messages,stream=True,max_tokens=9000)
    assert json.loads(request.data)['max_tokens']==3000


def opener(monkeypatch, value):
    class Opener:
        def open(self, request, timeout):
            if isinstance(value, Exception):
                raise value
            return io.BytesIO(value)
    monkeypatch.setattr(gateway.urllib.request, 'build_opener', lambda *_: Opener())


def test_request_policy_and_tool_pairing():
    call = {'id': 'a', 'type': 'function', 'function': {'name': 'read', 'arguments': '{"id":"a"}'}}
    messages = [{'role': 'assistant', 'content': None, 'reasoning_content': 'hidden', 'tool_calls': [call]},
                {'role': 'tool', 'tool_call_id': 'a', 'content': '{"ok":true}'}]
    request = gateway.request_for(CONFIG, 'fixture', messages, stream=True, max_tokens=256)
    payload = json.loads(request.data)
    assert request.full_url == 'https://api.deepseek.com/v1/chat/completions'
    assert payload['thinking'] == {'type': 'disabled'}
    assert payload['messages'][0]['tool_calls'][0] == call
    assert 'reasoning_content' not in payload['messages'][0]
    assert json.loads(payload['messages'][1]['content']) == {'ok': True}
    other = gateway.request_for({**CONFIG, 'base_url': 'https://example.com'}, 'fixture', [],
                                stream=False, max_tokens=32, json_output=True)
    assert 'thinking' not in json.loads(other.data)
    assert json.loads(other.data)['response_format'] == {'type': 'json_object'}
    for broken in (messages[:1], messages[1:], messages+messages, [messages[0], {**messages[1], 'tool_call_id': 'b'}]):
        with pytest.raises(ProbeError, match='INVALID_TOOL_CALL'):
            gateway.request_for(CONFIG, 'fixture', broken, stream=True, max_tokens=32)


@pytest.mark.parametrize('reason,category', [(socket.gaierror(), 'dns'), (ssl.SSLError(), 'tls'),
    (ConnectionRefusedError(), 'connection_refused'), (ConnectionResetError(), 'connection_reset'),
    (TimeoutError(), 'connect_timeout')])
def test_wrapped_connect_faults_are_classified(monkeypatch, reason, category):
    opener(monkeypatch, urllib.error.URLError(reason))
    with pytest.raises(ProbeError) as failure:
        gateway.complete_text(CONFIG, 'fixture', [])
    assert failure.value.details['category'] == category
    assert failure.value.details['response_received'] is False


@pytest.mark.parametrize('status,response_code,expected,category', [
    (400, 'format', 'UPSTREAM_HTTP_ERROR', 'request_incompatible'),
    (422, 'context_length_exceeded', 'CONTEXT_TOO_LARGE', 'context_limit'),
    (401, 'secret', 'AUTH_FAILED', 'http_status'),
    (402, 'secret', 'INSUFFICIENT_BALANCE', 'http_status'),
    (404, 'secret', 'MODEL_OR_ENDPOINT_NOT_FOUND', 'http_status'),
    (429, 'secret', 'RATE_LIMITED', 'http_status'),
    (502, 'secret', 'UPSTREAM_HTTP_ERROR', 'upstream_unavailable'),
])
def test_http_diagnostics_never_copy_upstream_bodies(monkeypatch, status, response_code, expected, category):
    body = json.dumps({'error': {'code': response_code, 'message': 'sensitive provider body'}}).encode()
    opener(monkeypatch, urllib.error.HTTPError('https://example.com', status, 'sensitive', None, io.BytesIO(body)))
    with pytest.raises(ProbeError, match=expected) as failure:
        gateway.complete_text(CONFIG, 'fixture-secret', [{'role': 'user', 'content': 'private fixture'}])
    details = failure.value.details
    assert details['http_status'] == status and details['category'] == category
    assert all(secret not in json.dumps(details) for secret in ('sensitive', 'fixture-secret', 'private fixture'))


def test_shared_sse_multiline_usage_and_empty_tool_content(monkeypatch):
    opener(monkeypatch, b'data: {"choices":[\n'
           b'data: {"delta":{"content":null,"tool_calls":[{"index":0,"id":"a","function":{"name":"read","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n'
           b'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2}}\n\n'
           b'data: [DONE]\n\n')
    message, calls, usage = _stream_turn(CONFIG, 'fixture', [], [{'function': {'name': 'read'}}],
                                        {'read': dict}, Event(), time.monotonic()+5)
    assert message['content'] is None and calls[0].id == 'a'
    assert usage == {'prompt_tokens': 10, 'completion_tokens': 2}


def test_partial_legacy_response_and_cancellation(monkeypatch):
    opener(monkeypatch, b'data: {"choices":[{"delta":{"content":"kept"}}]}\r\n\r\n')
    answer = stream(CONFIG, 'fixture', 'Question', [])
    assert next(answer) == 'kept'
    with pytest.raises(ProbeError, match='STREAM_INTERRUPTED'):
        next(answer)
    stop = Event()
    stop.set()
    with pytest.raises(ProbeError, match='CANCELLED'):
        next(stream(CONFIG, 'fixture', 'Question', [], stop=stop))


def test_interactive_timeout_respects_remaining_deadline_without_replaying(monkeypatch):
    timeouts=[]
    class Opener:
        def open(self, request, timeout):
            timeouts.append(timeout)
            raise ConnectionResetError()
    monkeypatch.setattr(gateway.urllib.request,'build_opener',lambda *_: Opener())
    for remaining in (120,5):
        with pytest.raises(ProbeError) as failure:
            _stream_turn(CONFIG,'fixture',[{'role':'user','content':'test'}],[],{},Event(),time.monotonic()+remaining)
        assert failure.value.details['category']=='connection_reset'
    assert len(timeouts)==2 and timeouts[0]==60 and 0<timeouts[1]<=5
