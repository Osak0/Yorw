"""Replaceable derived indexes; adapters never own original text or scope."""
import json
from typing import Protocol

import numpy as np
from .providers import ProbeError


class LexicalRetriever(Protocol):
    def query(self, terms: list[str], allowed: set[str]) -> list[str]: ...


class SQLiteLexicalRetriever:
    def __init__(self, library): self.library = library

    def query(self, terms, allowed):
        expression = ' OR '.join('"'+word.replace('"','""')+'"' for word in terms)
        rows = self.library.rows('SELECT id,bm25(knowledge_fts) AS score FROM knowledge_fts WHERE knowledge_fts MATCH ? ORDER BY score,id',(expression,)) if expression else []
        return [r['id'] for r in rows if r['id'] in allowed]


class VectorIndex(Protocol):
    def load(self, config_hash: str, allowed: set[str]) -> dict: ...
    def write(self, conn, identity, config_hash, vector): ...
    def similarities(self, vectors, query, allowed) -> dict[str, float]: ...
    def delete(self, conn, identities): ...
    def rebuild(self, conn, config_hash): ...
    def current(self, identity, config_hash): ...


class SQLiteNumpyVectorIndex:
    def __init__(self, library): self.library = library

    def load(self, config_hash, allowed):
        rows = self.library.rows('SELECT segment_id,vector FROM knowledge_vectors WHERE config_hash=? '
                                 'AND segment_id IN (SELECT value FROM json_each(?))',
                                 (config_hash, json.dumps(list(allowed))))
        return {r['segment_id']:np.frombuffer(r['vector'],dtype='<f4') for r in rows}

    def write(self, conn, identity, config_hash, vector):
        conn.execute('INSERT OR REPLACE INTO knowledge_vectors VALUES(?,?,?,?)',(identity,config_hash,len(vector),vector.tobytes()))

    def similarities(self, vectors, query, allowed):
        scores = {}
        for identity in allowed:
            vector = vectors.get(identity)
            if vector is None or len(vector) != len(query):
                raise ProbeError('DIMENSION_CHANGED')
            score = float(np.dot(vector, query))
            if not np.isfinite(score):
                raise ProbeError('INVALID_RESPONSE')
            scores[identity] = max(-1., min(1., score))
        return scores

    def query(self, vectors, query, allowed, limit=40):
        scores = self.similarities(vectors, query, allowed.intersection(vectors))
        return sorted(scores, key=lambda i: (-scores[i], i))[:limit]

    def delete(self, conn, identities):
        conn.executemany('DELETE FROM knowledge_vectors WHERE segment_id=?',[(i,) for i in identities])

    def rebuild(self, conn, config_hash):
        conn.execute('DELETE FROM knowledge_vectors WHERE config_hash=?',(config_hash,))

    def current(self, identity, config_hash):
        return bool(self.library.rows('SELECT 1 FROM knowledge_vectors v JOIN knowledge_segments s ON s.id=v.segment_id WHERE v.segment_id=? AND v.config_hash=?',(identity,config_hash)))
