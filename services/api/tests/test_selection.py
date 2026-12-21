"""Selection policy and lifecycle regressions using only synthetic documents."""
import asyncio
from contextlib import asynccontextmanager
import json
from threading import Event
import time
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from test_library import library
from test_research import ask, profile
from test_research_catalog import add_block, link, make_document, make_topic, research_origin
from yorw_api.collaboration import Collaboration, Decision, Operation, Preview
from yorw_api.mcp_integration import WorkspaceMCP
from yorw_api.providers import ProbeError
from yorw_api.research import Research
from yorw_api.research_tools import ResearchTools
from yorw_api.tool_errors import ToolFault


def test_scope_and_availability(library):
    owner = make_topic(library, 'Topic')
    scope = {'mode':'topic', 'topic_id':owner}
    doc = make_document(library, 'owned.txt')
    other = make_document(library, 'outside.txt')
    add_block(library, other)
    link(library, doc, owner)
    service = Research(library)
    try:
        model = profile(library)
        with pytest.raises(ValidationError):
            ask(model,selected_document_ids=[uuid4() for _ in range(11)])
        for ids, code in [([doc], 'DOCUMENT_UNAVAILABLE'), ([other], 'OUT_OF_SCOPE')]:
            with pytest.raises(HTTPException) as fault:
                service.start(ask(model,scope=scope,selected_document_ids=ids),'fixture')
            assert fault.value.detail==code
        assert not service.listing()['items']
        add_block(library, doc)
        tools = ResearchTools(library,scope,selected=[doc])
        assert not tools.schemas()
        with pytest.raises(ToolFault):
            tools.read_document(other)
        with pytest.raises(ToolFault):
            tools._validate('read_local', {'handle':'a'*32})
        with library.db.write() as conn:
            conn.execute('DELETE FROM document_topics WHERE document_id=?',(doc,))
        with pytest.raises(ProbeError) as fault:
            tools.check()
        assert fault.value.code=='CONTEXT_CHANGED'
    finally:
        service.close()


@pytest.mark.parametrize('change', ['version=version+1', "deleted_at='gone'", 'parse_version=parse_version+1'])
def test_selection_preview_guards(library,change):
    doc, unread = [make_document(library, name) for name in ['one.txt','two.txt']]
    for identity in [doc, unread]:
        add_block(library,identity)
    tid,_ = research_origin(library)
    tools = ResearchTools(library,{'mode':'workspace'},selected=[doc,unread])
    raw = {'selected_document_ids':[doc,unread], 'selected_documents':tools.initial['documents']}
    with library.db.write() as conn:
        conn.execute("UPDATE research_tasks SET request_json=? WHERE id=?",(json.dumps(raw),tid))
    service = Collaboration(library)
    def preview(identity, reason='Evidence [S1]'):
        return service.preview(Preview(request_id=uuid4(),task_id=tid,operations=[
            Operation(key='root', action='create_topic', title='Group', reason=reason),
            Operation(key='link', action='link', first=identity, second='$root', reason=reason)
        ]),sources=tools.sources)
    handle = tools.read_document(doc)['items'][0]['handle']
    with pytest.raises(HTTPException):
        preview(doc)
    tools._execute('read_local',{'handle':handle})
    with pytest.raises(HTTPException):
        preview(unread)
    with pytest.raises(HTTPException):
        preview(doc,'Invented [S2]')
    plan = preview(doc)
    assert not plan['stale']
    assert service.repair(plan['id'],uuid4())['id']!=plan['id']
    with library.db.write() as conn:
        conn.execute(f'UPDATE documents SET {change} WHERE id=?',(doc,))
    detail = service.get(plan['id'],detail=True)
    assert detail['stale']
    assert any(obj['id']==doc for obj in detail['conflict_objects'])
    with pytest.raises(HTTPException):
        service.decide(plan['id'],Decision(request_id=uuid4(),version=plan['version'],selected=['root','link']),'accept')
    assert not library.rows('SELECT id FROM topics')


@pytest.mark.parametrize('mode,expected', [('stop','CANCELLED'),('timeout','MCP_TIMEOUT'),('disconnect','MCP_DISCONNECTED')])
def test_connection_failure_revokes_access(mode,expected):
    from types import SimpleNamespace

    class Broken(WorkspaceMCP):
        @asynccontextmanager
        async def connect(self, grant, dispatch, definitions, read_timeout):
            if mode=='disconnect':
                raise ConnectionError()
            await asyncio.sleep(5)
            yield

    async def run():
        manager = Broken('test',1234)
        stop = Event()
        async with manager.lifespan():
            if mode=='stop':
                asyncio.get_running_loop().call_later(.02,stop.set)
            with pytest.raises(ProbeError) as fault:
                await asyncio.to_thread(manager.bind,SimpleNamespace(selected=True,document_id=None),stop,time.monotonic()+.3)
            assert fault.value.code==expected
        assert not manager.routes and not manager.tasks
    asyncio.run(run())
