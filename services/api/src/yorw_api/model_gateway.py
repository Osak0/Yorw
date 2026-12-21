"""Bounded Chat Completions transport shared by model tasks and probes."""
from contextlib import contextmanager
from http.client import HTTPException, IncompleteRead
import json
import socket
import ssl
from threading import Event, Thread
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from .providers import NoRedirect, ProbeError, ProviderConfig
from .model_limits import model_limits

FINISH_ERRORS = {
    'length': 'OUTPUT_TRUNCATED',
    'content_filter': 'CONTENT_FILTERED',
    'insufficient_system_resource': 'UPSTREAM_RESOURCE_UNAVAILABLE',
    'aborted': 'UPSTREAM_ABORTED',
}
HTTP_ERRORS = {401: 'AUTH_FAILED', 403: 'AUTH_FAILED', 402: 'INSUFFICIENT_BALANCE',
               404: 'MODEL_OR_ENDPOINT_NOT_FOUND', 429: 'RATE_LIMITED'}
CONTEXT_ERRORS = {'context_length_exceeded', 'context_window_exceeded', 'max_context_length_exceeded'}


def check(stop, deadline):
    if stop is not None and stop.is_set():
        raise ProbeError('CANCELLED')
    if time.monotonic() >= deadline:
        raise ProbeError('TIMEOUT')


def tool_history(messages):
    """Verify complete tool exchanges before transmitting a new model turn."""
    pending, seen = set(), set()
    for message in messages:
        if message['role'] == 'tool':
            identity = message.get('tool_call_id')
            if identity not in pending or not isinstance(message.get('content'), str):
                raise ProbeError('INVALID_TOOL_CALL')
            pending.remove(identity)
            continue
        if pending:
            raise ProbeError('INVALID_TOOL_CALL')
        if message['role'] == 'assistant':
            for call in message.get('tool_calls', ()):
                identity = call['id']
                if not identity or identity in seen or not isinstance(call['function']['arguments'], str):
                    raise ProbeError('INVALID_TOOL_CALL')
                pending.add(identity)
                seen.add(identity)
    if pending:
        raise ProbeError('INVALID_TOOL_CALL')
    return seen


def request_for(config, key, messages, *, stream, max_tokens, tools=(), json_output=False):
    if not key:
        raise ProbeError('KEY_MISSING')
    try:
        profile = ProviderConfig(base_url=config['base_url'], model=config['model'], version=config.get('version', 0))
    except (KeyError, ValueError, TypeError):
        raise ProbeError('INVALID_MODEL_CONFIG') from None
    base = profile.base_url.removesuffix('/chat/completions')
    # Only the verified first-party DeepSeek endpoint receives this extension.
    deepseek = urlsplit(base).hostname == 'api.deepseek.com'
    tool_history(messages)
    messages = [{key: value for key, value in message.items() if key != 'reasoning_content'}
                for message in messages]
    payload = {'model': profile.model, 'messages': messages, 'stream': stream, 'max_tokens': max_tokens}
    if tools:
        payload['tools'] = tools
    context_cap, output_cap = model_limits(config)
    if context_cap is not None:
        estimated = len(json.dumps(payload, ensure_ascii=False).encode())//3 + 256
        max_tokens = min(max_tokens, context_cap-estimated)
    if output_cap is not None:
        max_tokens = min(max_tokens, output_cap)
    if max_tokens <= 0:
        raise ProbeError('TOKEN_BUDGET_EXCEEDED')
    payload['max_tokens'] = max_tokens
    if deepseek:
        payload['thinking'] = {'type': 'disabled'}
    if json_output:
        payload['response_format'] = {'type': 'json_object'}
    return urllib.request.Request(base + '/chat/completions', data=json.dumps(payload, ensure_ascii=False).encode(),
                                  headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key})


def _http_failure(error):
    status = error.code
    upstream_code = None
    if status in (400, 422):
        try:
            value = json.loads(error.read(8193))
            if isinstance(value.get('error'), dict):
                candidate = value['error'].get('code')
                if isinstance(candidate, str) and candidate in CONTEXT_ERRORS:
                    upstream_code = candidate
        except (AttributeError, OSError, ValueError, HTTPException):
            pass
    category = ('context_limit' if upstream_code else 'request_incompatible' if status in (400, 422)
                else 'upstream_unavailable' if 500 <= status < 600 else 'http_status')
    return ProbeError('CONTEXT_TOO_LARGE' if upstream_code else HTTP_ERRORS.get(status, 'UPSTREAM_HTTP_ERROR'),
                      category=category, http_status=status)


def _io_failure(error, opened):
    reason = error.reason if isinstance(error, urllib.error.URLError) else error
    if isinstance(reason, (TimeoutError, socket.timeout)):
        return ProbeError('TIMEOUT', category='read_timeout' if opened else 'connect_timeout')
    if isinstance(reason, (IncompleteRead, HTTPException)) and opened:
        return ProbeError('STREAM_INTERRUPTED', category='truncated_response')
    category = ('dns' if isinstance(reason, socket.gaierror) else 'tls' if isinstance(reason, ssl.SSLError)
                else 'connection_refused' if isinstance(reason, ConnectionRefusedError)
                else 'connection_reset' if isinstance(reason, ConnectionResetError) else 'network')
    return ProbeError('NETWORK_ERROR', category=category)


@contextmanager
def response_for(request, *, stop=None, deadline, timeout=20, tool_names=(), config=None):
    started = time.monotonic()
    opened = False
    try:
        check(stop, deadline)
        with urllib.request.build_opener(NoRedirect).open(request, timeout=min(timeout, max(.1, deadline-started))) as response:
            opened = True
            done = Event()
            if stop is not None:
                sock = getattr(getattr(getattr(response, 'fp', None), 'raw', None), '_sock', None)

                def interrupt():
                    while not done.wait(.05):
                        if stop.is_set() or time.monotonic() >= deadline:
                            if sock is not None:
                                try:
                                    sock.shutdown(socket.SHUT_RDWR)
                                except OSError:
                                    pass
                            return

                Thread(target=interrupt, daemon=True).start()
            try:
                yield response
            finally:
                done.set()
    except (ProbeError, OSError, HTTPException) as error:
        failure = (error if isinstance(error, ProbeError) else _http_failure(error)
                   if isinstance(error, urllib.error.HTTPError) else _io_failure(error, opened))
        if isinstance(error, urllib.error.HTTPError):
            error.close()
        if stop is not None and stop.is_set():
            raise ProbeError('CANCELLED') from None
        profile = config or {}
        failure.details.update(stage='response' if opened else 'request', response_received=opened or isinstance(error, urllib.error.HTTPError),
                               elapsed_ms=round((time.monotonic()-started)*1000), request_bytes=len(request.data or b''),
                               profile_id=profile.get('id'), profile_version=profile.get('version'), tools=list(tool_names))
        if failure is error:
            raise
        raise failure from None


def stream_choices(response, stop, deadline):
    """Read complete SSE events, including usage-only events and multiline data."""
    pending = []
    total = 0
    while True:
        check(stop, deadline)
        line = response.readline(131073)
        check(stop, deadline)
        total += len(line)
        if len(line) > 131072 or total > 2_000_000:
            raise ProbeError('RESPONSE_TOO_LARGE')
        if not line:
            raise ProbeError('STREAM_INTERRUPTED')
        if line.startswith(b'data:'):
            pending.append(line[5:].rstrip(b'\r\n').removeprefix(b' '))
            continue
        if line.strip() or not pending:
            continue
        raw = b'\n'.join(pending).strip()
        pending.clear()
        if raw == b'[DONE]':
            return
        try:
            event = json.loads(raw)
        except (ValueError, UnicodeError):
            raise ProbeError('INVALID_RESPONSE') from None
        if not isinstance(event, dict) or 'error' in event or not isinstance(event.get('choices', []), list):
            raise ProbeError('INVALID_RESPONSE')
        choices = event.get('choices', [])
        usage = event.get('usage')
        if usage is not None and (not isinstance(usage, dict) or any(
                type(usage.get(key, 0)) is not int or usage.get(key, 0) < 0
                for key in ('prompt_tokens', 'completion_tokens'))):
            raise ProbeError('INVALID_RESPONSE')
        choice = choices[0] if choices else {}
        if not isinstance(choice, dict):
            raise ProbeError('INVALID_RESPONSE')
        delta, finish = choice.get('delta', {}), choice.get('finish_reason')
        if (not isinstance(delta, dict) or (finish is not None and not isinstance(finish, str))
                or (delta.get('content') is not None and not isinstance(delta['content'], str))):
            raise ProbeError('INVALID_RESPONSE')
        yield delta, finish, usage


def complete_text(config, key, messages, *, timeout=15, max_tokens=64, json_output=False, stop=None):
    request = request_for(config, key, messages, stream=False, max_tokens=max_tokens, json_output=json_output)
    deadline = time.monotonic() + timeout
    with response_for(request, deadline=deadline, stop=stop, config=config) as response:
        body = response.read(2_000_001)
        check(stop, deadline)
        if len(body) > 2_000_000:
            raise ProbeError('RESPONSE_TOO_LARGE')
        try:
            choice = json.loads(body)['choices'][0]
            if choice.get('finish_reason') in FINISH_ERRORS:
                raise ProbeError(FINISH_ERRORS[choice['finish_reason']])
            content = choice['message']['content']
            if not isinstance(content, str) or not content.strip():
                raise ValueError()
            return content
        except (ValueError, KeyError, TypeError, IndexError, AttributeError):
            raise ProbeError('INVALID_RESPONSE') from None
