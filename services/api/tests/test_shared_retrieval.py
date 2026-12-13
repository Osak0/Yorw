"""No live providers. Exercise consent, scope and stable legacy references."""
from uuid import uuid4

import pytest
from fastapi import HTTPException

from yorw_api.ai_workflows import Preferences, Workflows, WorkflowInput
from yorw_api.chat import Ask
from yorw_api.providers import ProbeError
from yorw_api.research_tools import ResearchTools
from yorw_api.retrieval import RetrievalRequest, RetrievalContext
from yorw_api.search import IndexInput, SearchInput
from yorw_api.suggestions import Material
from test_library import library
from test_search import config, document, toy_embed, wait
from test_suggestions import service, setup
from test_ai_workflows import settle


@pytest.fixture
def workflows(service):
    value = Workflows(service)
    yield value
    value.close()


def test_disabled_and_revoked_cannot_send_or_publish(workflows, monkeypatch):
    service = workflows.suggestions
    doc, _, _ = setup(service)
    config(service.search)
    calls = []

    def revoke(*args):
        calls.append(args[2])
        workflows.save_preferences(Preferences(version=2, semantic_enabled=False))
        return toy_embed(*args)

    request = RetrievalRequest('lung', document_id=doc, mode='hybrid')
    context = RetrievalContext(service.search.config(), 'fixture', embedder=revoke)
    result = workflows.retriever.retrieve(request, context)
    assert result['reason'] == 'SEMANTIC_DISABLED' and result['items'] and not calls
    with pytest.raises(HTTPException, match='SEMANTIC_DISABLED'):
        service.search.start(doc, IndexInput(semantic=True, config_version=1), 'fixture')
    workflows.save_preferences(Preferences(version=1, semantic_enabled=True))
    with pytest.raises(ProbeError, match='CONFIG_CHANGED'):
        workflows.retriever.retrieve(request, context)
    assert len(calls) == 1 and not service.library.rows('SELECT * FROM knowledge_vectors')
    assert workflows.retriever.retrieve(request, context)['mode'] == 'keyword'
    assert len(calls) == 1


def test_same_candidates_and_vectors_across_entry_points(workflows, monkeypatch):
    service = workflows.suggestions
    doc, _, _ = setup(service)
    config(service.search)
    workflows.save_preferences(Preferences(version=1, semantic_enabled=True))
    calls = []

    def embed(*args):
        calls.append(args[2])
        return toy_embed(*args)

    monkeypatch.setattr('yorw_api.search.embed', embed)
    monkeypatch.setattr('yorw_api.retrieval.embed', embed)
    index = service.search.start(doc, IndexInput(semantic=True, config_version=1), 'fixture')
    assert wait(service.search, index)['status'] == 'succeeded'
    query = '肺部'
    legacy = service.search.query(doc, SearchInput(query=query, semantic=True, config_version=1), 'fixture')
    tools = ResearchTools(service.library, {'mode':'workspace'})
    tools.embedding_key = 'fixture'
    garden = tools.execute('search_local', {'query':query})
    assert garden['mode'] == legacy['mode'] == 'hybrid' and not tools.sources
    value = WorkflowInput(kind='search', target_id=doc, text=query, request_id=uuid4())
    task = settle(workflows, workflows.start(value, embedding_key='fixture', chat_version=1, embedding_version=1))
    ids = [item['id'] for item in task['result']['items']]
    assert ids and ids == [i['segment_id'] for i in garden['items']] == [i['segment_id'] for i in legacy['items']]
    assert calls[1:] == [[query]] * 3
    citation = tools.execute('read_local', {'handle':garden['items'][0]['handle']})
    assert citation['citation'] == 'S1' and citation['text'] == legacy['items'][0]['text']
    assert workflows.history.list(doc)['items'][0]['items'][0]['available']
    local = value.model_copy(update={'semantic':False,'request_id':uuid4()})
    task = settle(workflows, workflows.start(local, chat_version=1, embedding_version=1))
    assert task['result']['mode'] == 'keyword' and len(calls) == 4


def test_old_and_new_ids_survive_reprojection(service, monkeypatch):
    doc, _, _ = setup(service)
    legacy_id = str(uuid4())
    with service.db.write() as conn:
        conn.execute("INSERT INTO search_segments SELECT ?,document_id,chunk_id,extraction_version,'old',physical_page,0,8,'Computed','' FROM search_segments WHERE document_id=?", (legacy_id, doc))
    service.search.ensure_segments(doc, rebuild=True)
    new = service.search.query(doc, SearchInput(query='lung'), '')['items'][0]
    ids = [legacy_id, new['segment_id']]
    material = Material(kind='document', id=doc, version='1', segment_ids=ids)
    assert service.snapshot(material)['excerpt'].splitlines() == ['Computed', '', new['text']]
    monkeypatch.setattr(service.chat.pool, 'submit', lambda *args: None)
    message = service.chat.start(doc, Ask(question='test', segment_ids=ids, config_version=1), 'fixture')
    assert [s['id'] for s in message['sources'] if s['available']] == ids
    assert service.search.status(doc)['segments'] == 1


def test_scope_checked_before_embedding_and_after_return(workflows):
    service = workflows.suggestions
    doc, _, _ = setup(service)
    other = document(service.search, ['excluded material'])
    workflows.save_preferences(Preferences(version=1, semantic_enabled=True))
    scope = {'mode':'topic','document_ids':[doc]}
    with pytest.raises(ProbeError, match='OUT_OF_SCOPE'):
        workflows.retriever.retrieve(RetrievalRequest('lung', scope, document_id=other))

    def change(*args):
        assert all('excluded' not in text for text in args[2])
        with service.db.write() as conn:
            conn.execute('UPDATE documents SET extraction_version=2 WHERE id=?', (doc,))
        return toy_embed(*args)

    with pytest.raises(ProbeError, match='MATERIAL_CHANGED'):
        workflows.retriever.retrieve(RetrievalRequest('lung', scope, mode='hybrid'),
                                     RetrievalContext({'model':'fixture'},'fixture',embedder=change))


def test_schema32_default_is_not_consent(tmp_path):
    from pathlib import Path
    from shutil import copyfile
    from yorw_api.storage.workspace import Workspace
    from yorw_api.storage.database import Database

    sql = tmp_path / 'sql'
    sql.mkdir()
    for migration in (Path(__file__).parents[1] / 'src/yorw_api/migrations').glob('*.sql'):
        if int(migration.name[:3]) <= 32:
            copyfile(migration, sql / migration.name)
    workspace = Workspace(tmp_path / 'workspace')
    old = Database(workspace, sql)
    assert old.connection.execute('SELECT semantic_enabled FROM ai_preferences').fetchone() == (1,)
    old.close()
    upgraded = Database(workspace)
    try:
        assert upgraded.connection.execute('SELECT semantic_enabled,semantic_decided FROM ai_preferences').fetchone() == (0,0)
        assert list((workspace.root/'backups').glob('*.sqlite3'))
    finally:
        upgraded.close()


def test_agent_failure_is_local_and_read_verifies_version(workflows, monkeypatch):
    service = workflows.suggestions
    doc, _, _ = setup(service)
    config(service.search)
    workflows.save_preferences(Preferences(version=1, semantic_enabled=True))
    tools = ResearchTools(service.library, {'mode':'workspace'})
    tools.embedding_key = 'fixture'

    def fail(*args):
        raise ProbeError('RATE_LIMITED')

    monkeypatch.setattr('yorw_api.retrieval.embed', fail)
    found = tools.execute('search_local', {'query':'lung'})
    assert found['reason'] == 'RATE_LIMITED' and found['mode'] == 'keyword'
    with service.db.write() as conn:
        conn.execute('UPDATE documents SET extraction_version=2 WHERE id=?', (doc,))
    with pytest.raises(ProbeError):
        tools.execute('read_local', {'handle':found['items'][0]['handle']})
    assert not tools.sources
