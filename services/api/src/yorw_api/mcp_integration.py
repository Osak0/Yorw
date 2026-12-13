"""Task-scoped Workspace MCP over the authenticated backend loopback listener."""
import asyncio
import secrets
import time
from concurrent.futures import Future
from contextlib import asynccontextmanager

import httpx
from mcp import ClientSession, types
from mcp.client.streamable_http import streamable_http_client
from mcp.server.lowlevel import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from starlette.responses import Response

from .providers import ProbeError
from .research_tools import TOOL_DEFINITIONS
from .tool_errors import ToolFault
from .tool_registry import ToolRegistry, ToolSpec

ATTACHMENT_TOOLS = {
    name: (description, schema, kind)
    for name, description, schema, kind in TOOL_DEFINITIONS
    if name in ('read_document', 'read_local')
}
ATTACHMENT_TOOLS['read_local'] = (
    'Read a handle issued by read_document in this task to obtain [S] evidence.',
    *ATTACHMENT_TOOLS['read_local'][1:])
ATTACHMENT_TOOLS['list_selected_documents'] = (
    'List only the documents attached to this request. Names are not evidence.',
    {'type': 'object', 'properties': {}, 'additionalProperties': False}, 'documents')

WORKSPACE_TOOLS = {
    name: (description, schema, kind)
    for name, description, schema, kind in TOOL_DEFINITIONS
    if name != 'inspect_proposals'
}
DEFINITIONS = {**WORKSPACE_TOOLS, 'list_selected_documents':ATTACHMENT_TOOLS['list_selected_documents']}

SHORT_DESCRIPTIONS = {
    'search_local': 'Find scoped evidence handles in document and note text.',
    'read_local': 'Verify and read a task-issued handle for [S] evidence.',
    'read_document': 'Page through one document and return evidence handles.',
    'browse_library': 'Page through a Storage logical directory or subtree.',
    'search_library': 'Find Storage names and full paths, never body text.',
    'inspect_document': 'Inspect a visible document metadata, notes and relations.',
    'inspect_topic': 'Inspect a topic hierarchy, notes, materials and relations.',
    'browse_garden': 'Page or search visible Garden topics by path.',
    'find_relations': 'Find existing scoped topics and documents related to an object.',
    'inspect_scope': 'List permitted objects and relations with IDs.',
    'inspect_workspace': 'Summarize visible Storage and Garden paths and counts.',
}
COMPACT_TOOLS = {name:(SHORT_DESCRIPTIONS[name], schema, kind)
                 for name, (_, schema, kind) in WORKSPACE_TOOLS.items()}
CALL_TIMEOUT = 12


def workspace_server(dispatch, definitions):
    """The server receives only a restricted dispatcher, no library or credentials."""
    server = Server('Yorw Workspace')

    @server.list_tools()
    async def listing():
        return [types.Tool(name=name, description=description, inputSchema=schema)
                for name, (description, schema, _) in definitions.items()]

    @server.call_tool()
    async def call(name, arguments):
        if name not in definitions:
            return {'fatal': 'OUT_OF_SCOPE'}
        try:
            return {'value': await asyncio.to_thread(dispatch, name, arguments)}
        except ToolFault as error:
            return {'fault': error.error()}
        except ProbeError as error:
            return {'fatal': error.code}

    return StreamableHTTPSessionManager(app=server, stateless=True, json_response=True)


class WorkspaceMCP:
    def __init__(self, token: str, port: int):
        self.url = f'http://127.0.0.1:{port}/internal/mcp/'
        self.auth = 'Bearer ' + token
        self.routes = {}
        self.tasks = set()

    @asynccontextmanager
    async def lifespan(self):
        self.loop = asyncio.get_running_loop()
        try:
            yield
        finally:
            self.routes.clear()
            for task in self.tasks:
                task.cancel()
            await asyncio.gather(*self.tasks, return_exceptions=True)

    async def __call__(self, scope, receive, send):
        grant = dict(scope['headers']).get(b'x-yorw-grant')
        handler = self.routes.get(grant)
        if handler is None or scope['path'] != '/internal/mcp/':
            return await Response(status_code=403)(scope, receive, send)
        await handler(scope, receive, send)

    @asynccontextmanager
    async def connect(self, grant, dispatch, definitions, read_timeout=CALL_TIMEOUT):
        server = workspace_server(dispatch, definitions)
        headers = {'Authorization': self.auth, 'X-Yorw-Grant': grant}
        async with server.run(), httpx.AsyncClient(headers=headers, trust_env=False,
                                                    timeout=httpx.Timeout(CALL_TIMEOUT, read=read_timeout), follow_redirects=False) as http:
            self.routes[grant.encode()] = server.handle_request
            try:
                async with streamable_http_client(self.url, http_client=http) as (read, write, _):
                    async with ClientSession(read, write) as session:
                        await session.initialize()
                        yield session, (await session.list_tools()).tools
            finally:
                self.routes.pop(grant.encode(), None)

    async def probe(self):
        def deny(*args):
            raise ProbeError('OUT_OF_SCOPE')

        async with asyncio.timeout(CALL_TIMEOUT):
            async with self.connect(secrets.token_hex(32), deny, DEFINITIONS) as (_, listed):
                verify_tools(listed)
                return [tool.name for tool in listed]

    def bind(self, tools, stop, deadline, *, compact=False):
        definitions = ATTACHMENT_TOOLS if tools.selected else COMPACT_TOOLS if compact else WORKSPACE_TOOLS
        return Binding(self, tools, stop, deadline, definitions)


def verify_tools(listed, definitions=DEFINITIONS):
    names = [tool.name for tool in listed]
    if len(names)!=len(definitions) or set(names)!=set(definitions):
        raise ProbeError('MCP_PROTOCOL')
    if any(tool.inputSchema != definitions[tool.name][1] for tool in listed):
        raise ProbeError('MCP_PROTOCOL')


class Binding:
    """Bridge the existing research worker to one session on the ASGI loop."""
    def __init__(self, manager, tools, stop, deadline, definitions):
        self.manager, self.tools = manager, tools
        self.stop, self.deadline = stop, deadline
        self.definitions = definitions
        self.grant = secrets.token_hex(32)
        self.ready = Future()
        self.closed = False
        self.worker = asyncio.run_coroutine_threadsafe(self.serve(), manager.loop)
        try:
            self.session, listed = self.wait(self.ready)
            verify_tools(listed, definitions)
            registry = ToolRegistry()
            remote = {tool.name:tool for tool in listed}
            # Keep the original schema order and native Host-only operations.
            for name in tools.registry.names or definitions:
                if name not in remote:
                    registry.register(tools.registry.get(name))
                    continue
                tool = remote[name]
                registry.register(ToolSpec(name, tool.description, tool.inputSchema, definitions[name][2],
                    lambda args, n=name: self.validate(n, args),
                    lambda args, n=name: self.call(n, args), transport='mcp',
                    permission='selected' if tools.selected else 'read'))
            tools.registry = registry
        except Exception:
            self.close()
            raise

    async def serve(self):
        task = asyncio.current_task()
        self.manager.tasks.add(task)
        try:
            self.done = asyncio.Event()
            async with self.manager.connect(self.grant, self.dispatch, self.definitions, max(CALL_TIMEOUT, self.deadline-time.monotonic())) as connected:
                self.ready.set_result(connected)
                await self.done.wait()
        except Exception:
            if not self.ready.done():
                self.ready.set_exception(ProbeError('MCP_DISCONNECTED'))
        finally:
            self.manager.tasks.discard(task)

    def check(self):
        if self.closed or self.stop.is_set():
            raise ProbeError('CANCELLED')
        if time.monotonic() >= self.deadline:
            raise ProbeError('MCP_TIMEOUT')

    def wait(self, future, *, search=False):
        until = self.deadline if search else time.monotonic() + CALL_TIMEOUT
        try:
            while not future.done():
                self.check()
                if self.worker.done():
                    raise ProbeError('MCP_DISCONNECTED')
                if time.monotonic() >= until:
                    raise ProbeError('MCP_TIMEOUT')
                try:
                    return future.result(timeout=.05)
                except TimeoutError:
                    continue
            return future.result()
        except ProbeError:
            raise
        except Exception:
            raise ProbeError('MCP_DISCONNECTED') from None
        finally:
            if not future.done() and future is not self.ready:
                future.cancel()

    def validate(self, name, args):
        if name == 'list_selected_documents':
            if args != {}:
                raise ToolFault('INVALID_ARGUMENT', field='arguments', expected='{}')
            return {}
        return self.tools._validate(name, args)

    def current(self):
        self.check()
        active = self.tools.rows("SELECT status FROM research_tasks WHERE id=?", (self.tools.task_id,))
        if not active or active[0]['status'] != 'running':
            raise ProbeError('CANCELLED')
        self.tools.retrieval_check()

    def dispatch(self, name, args):
        if name not in self.definitions:
            raise ProbeError('OUT_OF_SCOPE')
        if name == 'search_local':
            # Retrieval can await Embedding. It performs scope and version
            # checks at every boundary without holding the SQLite lock.
            self.current()
            result = self.tools._execute(name, self.validate(name, args))
            self.current()
            return result
        with self.tools.library.db.lock:
            self.current()
            args = self.validate(name, args)
            if name == 'list_selected_documents':
                return {'items': self.tools.initial['documents']}
            return self.tools._execute(name, args)

    def call(self, name, args):
        self.check()
        result = self.wait(asyncio.run_coroutine_threadsafe(
            self.session.call_tool(name, args), self.manager.loop), search=name == 'search_local')
        data = result.structuredContent or {}
        if result.isError or not data:
            raise ProbeError('MCP_PROTOCOL')
        if 'fatal' in data:
            raise ProbeError(data['fatal'])
        if 'fault' in data:
            raise ToolFault(**data['fault'])
        self.check()
        value = data.get('value')
        if not isinstance(value, dict):
            raise ProbeError('MCP_PROTOCOL')
        return value

    def close(self):
        self.closed = True
        if self.ready.done() and hasattr(self, 'done'):
            self.manager.loop.call_soon_threadsafe(self.done.set)
        else:
            self.worker.cancel()
        try:
            self.worker.result(timeout=1)
        except Exception:
            self.worker.cancel()
