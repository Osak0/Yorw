"""Rebuildable per-document keyword and exact-vector retrieval; never generates answers."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import re
from threading import Event
from uuid import UUID, uuid4

import numpy as np
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .embedding import embed
from .library import Library, now
from .providers import ProbeError

CHUNK_VERSION = 'paragraph-sentence-800-v3'
MAX_INDEX_SEGMENTS = 5000
BATCH_SIZE = 16


def tokens(text: str) -> list[str]:
    result = []
    for word in re.findall(r'[a-z0-9]+|[\u3400-\u9fff]+', text.casefold()):
        result.extend([word] if not re.fullmatch(r'[\u3400-\u9fff]{2,}', word) else [word[index:index + 2] for index in range(len(word) - 1)])
    return result


def split_text(text: str):
    from .retrieval import spans
    for start, end in spans(text):
        yield start, end, text[start:end]


def fingerprint(config: dict) -> str:
    return sha256(json.dumps(config, sort_keys=True).encode()).hexdigest()


def vector_fingerprint(config):
    # Old provider records also contain kind. It does not change the vectors.
    return fingerprint({k: v for k, v in config.items() if k != 'kind'})


class SearchInput(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    query: str = Field(min_length=1, max_length=1000)
    semantic: bool = Field(default=False, strict=True)
    config_version: int = Field(default=0, ge=0, strict=True)
    limit: int = Field(default=8, ge=1, le=20, strict=True)
    # Initial retrieval heuristic, not a calibrated relevance probability.
    min_similarity: float = Field(default=0.5, ge=0, le=1, strict=True)


class IndexInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    semantic: bool = Field(default=False, strict=True)
    config_version: int = Field(default=0, ge=0, strict=True)


class Search:
    def __init__(self, library: Library):
        self.library, self.db = library, library.db
        from .retrieval import EvidenceRetriever
        self.retriever = EvidenceRetriever(library)
        self.closing = Event()
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='embedding-index')
        with self.db.write() as conn:
            conn.execute('DELETE FROM index_generations WHERE id NOT IN (SELECT active_index_generation FROM documents WHERE active_index_generation IS NOT NULL)')

    def config(self):
        rows = self.library.rows("SELECT kind,base_url,model,version FROM provider_configs WHERE kind='embedding'")
        return rows[0] if rows else None

    def ensure_segments(self, identity: str, rebuild=False):
        with self.db.index_lock, self.db.lock:
            return self._project(identity, rebuild)

    def _project(self, identity, rebuild):
        doc = self.library.document(identity)
        current = self.db.connection.execute('SELECT extraction_version,chunk_version FROM search_documents WHERE document_id=?', (identity,)).fetchone()
        if not rebuild and current == (doc['extraction_version'], CHUNK_VERSION) and doc['extraction_status'] in ('ready','partial'):
            return doc
        rows = self.retriever.prepare(identity, None, lambda _: None)
        with self.db.write() as conn:
            if doc['extraction_status'] not in ('ready', 'partial'):
                raise HTTPException(409, detail='TEXT_NOT_READY')
            conn.execute('UPDATE documents SET active_index_generation=NULL WHERE id=?', (identity,))
            conn.execute('DELETE FROM index_generations WHERE document_id=?', (identity,))
            # The legacy PDF API still resolves old segment IDs for saved references.
            for row in rows:
                source = row['source']
                ref = source['evidence'][0]
                if ref.get('chunk_id'):
                    conn.execute('INSERT OR IGNORE INTO search_segments VALUES(?,?,?,?,?,?,?,?,?,?)',
                        (row['id'], identity, ref['chunk_id'], doc['extraction_version'], CHUNK_VERSION,
                         ref['physical_page'], source['start_offset'], source['end_offset'], row['text'], ''))
            conn.execute('INSERT OR REPLACE INTO search_documents VALUES(?,?,?)', (identity,doc['extraction_version'],CHUNK_VERSION))
            return doc

    def status(self, identity: str):
        with self.db.lock:
            doc = self.library.document(identity)
            meta = self.db.connection.execute('SELECT extraction_version,chunk_version FROM search_documents WHERE document_id=?', (identity,)).fetchone()
            current = meta == (doc['extraction_version'], CHUNK_VERSION) and doc['extraction_status'] in ('ready','partial')
            config = self.config()
            generation = self._generation(doc, config) if config else None
            tasks = self.library.rows("SELECT id FROM tasks WHERE kind='index' AND target_id=? ORDER BY created_at DESC LIMIT 1", (identity,))
            return {'keyword_ready': current, 'segments': self.db.connection.execute('SELECT count(*) FROM search_segments WHERE document_id=? AND chunk_version=?', (identity,CHUNK_VERSION)).fetchone()[0] if current else 0,
                    'semantic_ready': bool(generation), 'dimension': generation['dimension'] if generation else None,
                    'chunk_version': CHUNK_VERSION, 'extraction_version': doc['extraction_version'],
                    'config': config, 'task': self.library.task(tasks[0]['id']) if tasks else None}

    def _generation(self, doc, config):
        if doc['extraction_status'] not in ('ready','partial'):
            return None
        rows = self.library.rows('SELECT * FROM index_generations WHERE id=? AND document_id=? AND extraction_version=? AND chunk_version=? AND config_fingerprint=? AND complete=1',
                                 (doc['active_index_generation'],doc['id'],doc['extraction_version'],CHUNK_VERSION,fingerprint(config)))
        return rows[0] if rows else None

    def start(self, identity: str, value: IndexInput, key: str):
        # Check before rebuilding: a local rebuild is explicitly destructive only to derived indexes.
        from .retrieval import authorized, permission
        with self.db.index_lock, self.db.lock:
            prefs = permission(self.library)
            if value.semantic and not authorized(prefs):
                raise HTTPException(409, detail='SEMANTIC_DISABLED')
            if self.library.rows("SELECT id FROM tasks WHERE kind='index' AND target_id=? AND status IN ('queued','running')", (identity,)):
                raise HTTPException(409, detail='TASK_RUNNING')
            config = self.config()
            if value.semantic:
                if not config or config['version'] != value.config_version:
                    raise HTTPException(409, detail='CONFIG_CHANGED')
                if not key:
                    raise HTTPException(409, detail='KEY_MISSING')
            self.ensure_segments(identity, rebuild=not value.semantic)
            segments = self.library.rows('SELECT * FROM search_segments WHERE document_id=? AND chunk_version=? ORDER BY physical_page,start_offset', (identity,CHUNK_VERSION))
            if not segments:
                raise HTTPException(409, detail='TEXT_NOT_READY')
            if value.semantic and len(segments) > MAX_INDEX_SEGMENTS:
                raise HTTPException(409, detail='INDEX_TOO_LARGE')
            task_id = str(uuid4())
            with self.db.write() as conn:
                conn.execute('INSERT INTO tasks(id,kind,target_id,status,stage,progress,input_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
                             (task_id,'index',identity,'queued' if value.semantic else 'succeeded','QUEUED' if value.semantic else 'KEYWORD_READY',0 if value.semantic else 1,json.dumps({'semantic': value.semantic, 'config_version': value.config_version}),now(),now()))
            if value.semantic:
                self.pool.submit(self._build, identity, task_id, config, key, segments, prefs)
            return self.library.task(task_id)

    def _check(self, identity, task_id, config, extraction_version, prefs):
        from .retrieval import permission
        if permission(self.library) != prefs:
            raise ProbeError('CONFIG_CHANGED')
        if self.closing.is_set():
            raise ProbeError('INTERRUPTED')
        task = self.library.task(task_id)
        if task['status'] not in ('queued','running'):
            raise ProbeError('CANCELLED')
        doc = self.library.document(identity)
        if doc['extraction_version'] != extraction_version or doc['extraction_status'] not in ('ready','partial'):
            raise ProbeError('INDEX_SOURCE_CHANGED')
        if self.config() != config:
            raise ProbeError('CONFIG_CHANGED')

    def _build(self, identity, task_id, config, key, segments, prefs):
        with self.db.index_lock:
            self._publish(identity, task_id, config, key, segments, prefs)

    def _publish(self, identity, task_id, config, key, segments, prefs):
        generation = str(uuid4())
        version = segments[0]['extraction_version']
        try:
            with self.db.write() as conn:
                self._check(identity,task_id,config,version,prefs)
                conn.execute("UPDATE tasks SET status='running',stage='EMBEDDING',updated_at=? WHERE id=?", (now(),task_id))
                conn.execute('INSERT INTO index_generations(id,document_id,extraction_version,chunk_version,config_fingerprint,config_json,created_at) VALUES(?,?,?,?,?,?,?)',
                             (generation,identity,version,CHUNK_VERSION,fingerprint(config),json.dumps(config),now()))
            dimension = None
            for offset in range(0, len(segments), BATCH_SIZE):
                with self.db.lock:
                    self._check(identity,task_id,config,version,prefs)
                batch = segments[offset:offset+BATCH_SIZE]
                vectors = embed(config,key,[item['text'] for item in batch],dimension)
                dimension = len(vectors[0])
                with self.db.write() as conn:
                    self._check(identity,task_id,config,version,prefs)
                    conn.executemany('INSERT INTO embeddings VALUES(?,?,?)', [(item['id'],generation,vector.tobytes()) for item,vector in zip(batch,vectors)])
                    conn.execute('UPDATE tasks SET progress=?,updated_at=? WHERE id=?', (min((offset+len(batch))/len(segments),.99),now(),task_id))
            with self.db.write() as conn:
                self._check(identity,task_id,config,version,prefs)
                for sid, blob in conn.execute('SELECT segment_id,vector FROM embeddings WHERE generation_id=?', (generation,)):
                    self.retriever.vector_index.write(conn, sid, vector_fingerprint(config), np.frombuffer(blob, dtype='<f4'))
                conn.execute('UPDATE index_generations SET dimension=?,complete=1 WHERE id=?', (dimension,generation))
                conn.execute('UPDATE documents SET active_index_generation=? WHERE id=?', (generation,identity))
                conn.execute('DELETE FROM index_generations WHERE document_id=? AND id!=?', (identity,generation))
                conn.execute("UPDATE tasks SET status='succeeded',stage='SEMANTIC_READY',progress=1,updated_at=? WHERE id=?", (now(),task_id))
        except Exception as error:
            code = error.code if isinstance(error,ProbeError) else error.detail if isinstance(error,HTTPException) else 'INDEX_FAILED'
            with self.db.write() as conn:
                conn.execute('DELETE FROM index_generations WHERE id=?', (generation,))
                conn.execute("UPDATE tasks SET status=?,stage=?,error_json=?,updated_at=? WHERE id=? AND status IN ('queued','running')",
                             ('interrupted' if code=='INTERRUPTED' else 'failed',code,json.dumps({'code':code}),now(),task_id))
        finally:
            key = ''

    def cancel(self, identity: str):
        with self.db.write() as conn:
            task = self.library.task(identity)
            if task['kind'] != 'index':
                raise HTTPException(404, detail='TASK_NOT_FOUND')
            conn.execute("UPDATE tasks SET status='cancelled',stage='CANCELLED',updated_at=? WHERE id=? AND status IN ('queued','running')", (now(),identity))
        return self.library.task(identity)

    def query(self, identity: str, value: SearchInput, key: str):
        from .retrieval import RetrievalRequest, RetrievalContext, permission, authorized
        self.ensure_segments(identity)
        with self.db.lock:
            doc = self.library.document(identity)
            config = self.config()
            prefs = permission(self.library)
            generation = self._generation(doc,config) if config else None
        reason = None
        if value.semantic:
            reason = ('SEMANTIC_DISABLED' if not authorized(prefs) else 'CONFIG_MISSING' if not config
                      else 'CONFIG_CHANGED' if config['version'] != value.config_version else 'KEY_MISSING'
                      if not key else 'INDEX_NOT_READY' if not generation else None)

        def check(_):
            latest = self.library.document(identity)
            if latest['extraction_version'] != doc['extraction_version'] or latest['active_index_generation'] != doc['active_index_generation']:
                raise ProbeError('INDEX_SOURCE_CHANGED')
            if permission(self.library) != prefs or (value.semantic and self.config() != config):
                raise ProbeError('CONFIG_CHANGED')

        request = RetrievalRequest(value.query, document_id=identity, top_k=value.limit,
            mode='hybrid' if value.semantic and not reason else 'keyword',
            metadata=bool(prefs['metadata_enabled']), min_similarity=value.min_similarity)
        try:
            result = self.retriever.retrieve(request, RetrievalContext(config, key, check=check, embedder=embed))
        except ProbeError as error:
            raise HTTPException(409, detail=error.code) from None
        items = []
        for hit in result['items']:
            source = hit['source']
            ref = source['evidence'][0]
            items.append({**{name:hit[name] for name in ('text','methods','score','similarity')},
                          'segment_id':hit['id'], 'document_id':identity, 'document_title':hit['title'],
                          'chunk_id':ref['chunk_id'], 'physical_page':ref['physical_page'],
                          'extraction_version':ref['extraction_version'], 'chunk_version':CHUNK_VERSION,
                          'start_offset':source['start_offset'], 'end_offset':source['end_offset']})
        return {'items':items, 'query':value.query, 'mode':result['mode'], 'reason':reason or result['reason'],
                'extraction_status':doc['extraction_status'], 'chunk_version':CHUNK_VERSION,
                'min_similarity':value.min_similarity, 'best_similarity':result['best_similarity']}

    def close(self):
        self.closing.set()
        self.pool.shutdown(wait=True,cancel_futures=False)


def router(search: Search):
    routes = APIRouter()

    @routes.get('/v1/documents/{identity}/index')
    def status(identity: UUID):
        return search.status(str(identity))

    @routes.post('/v1/documents/{identity}/index')
    def build(identity: UUID, value: IndexInput, x_provider_key: str = Header(default='')):
        return search.start(str(identity),value,x_provider_key)

    @routes.post('/v1/documents/{identity}/search')
    def query(identity: UUID, value: SearchInput, x_provider_key: str = Header(default='')):
        return search.query(str(identity),value,x_provider_key)

    @routes.post('/v1/search/tasks/{identity}/cancel')
    def cancel(identity: UUID):
        return search.cancel(str(identity))

    return routes
