"""Scoped ranking of research background and its separate semantic permission."""
from hashlib import sha256
import json
import re

import numpy as np
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .chat_history import clip, tokens
from .embedding import embed
from .providers import ProbeError
from .retrieval import query_terms
from .retrieval_adapters import SQLiteNumpyVectorIndex
from .search import vector_fingerprint

MEMORY_BUDGET = 4000
MAX_RANKED = 12
SEMANTIC_LIMIT = 24
SEMANTIC_MINIMUM = .72
ABORT = {'MEMORY_CHANGED','CONTEXT_CHANGED','CANCELLED','INTERRUPTED','CONFIG_CONFLICT'}


class SemanticChoice(BaseModel):
    model_config = ConfigDict(extra='forbid')
    enabled: bool = Field(strict=True)
    version: int = Field(ge=1,strict=True)
    provider_version: int = Field(ge=0,strict=True)


def digest(value):
    return sha256(json.dumps(value,sort_keys=True,ensure_ascii=False).encode()).hexdigest()


def strip_citations(value):
    return re.sub(r'\[[SW]\d+\]', '', value)


def canonical(value):
    return re.sub(r'[^\w]','',strip_citations(value).casefold())


class MemoryRecall:
    def __init__(self,memory):
        self.memory,self.db = memory,memory.db

    def provider(self):
        configs = self.memory.rows("SELECT base_url,model,version FROM provider_configs WHERE kind='embedding'")
        return configs[0] if configs else None

    def settings(self):
        provider = self.provider()
        state = self.memory.rows('SELECT provider_version,version FROM research_memory_semantic')[0]
        current = provider['version'] if provider else 0
        return {'enabled':bool(current and current==state['provider_version']),'version':state['version'],
                'provider_version':current,'configured':bool(current),
                'needs_approval':state['provider_version'] is not None and state['provider_version']!=current,
                'provider_host':provider['base_url'] if provider else None}

    def save(self,value):
        with self.db.write() as conn:
            state = self.settings()
            if value.version!=state['version'] or (value.enabled and value.provider_version!=state['provider_version']):
                raise HTTPException(409,detail='CONFIG_CONFLICT')
            if value.enabled and not state['configured']:
                raise HTTPException(409,detail='CONFIG_MISSING')
            conn.execute('UPDATE research_memory_semantic SET provider_version=?,version=version+1',
                         (state['provider_version'] if value.enabled else None,))
            conn.execute('DELETE FROM research_memory_vectors')
            self.memory.invalidate_tasks(conn,'global')
            return self.settings()

    def event_candidate(self,event,scope_key):
        payload = json.loads(event['payload_json'])
        # Use only user questions or descriptions from the journal. Earlier
        # model conclusions and raw provider evidence cannot become citations.
        text = payload.get('question') or (payload.get('text') if event['kind'] in ('note','topic') else '')
        if not isinstance(text,str) or not text.strip():
            return None
        body = clip(strip_citations(text),500)
        return {'id':'event-'+str(event['id']), 'scope':event['topic_id'] or scope_key,
                'certainty':'unconfirmed_context','text':body,'event_ids':[event['id']],
                'priority':0,'created_at':event['created_at'],'kind':'event','private':False,
                'sources':payload.get('sources',[]) if event['kind']=='research' else []}

    @staticmethod
    def entry_candidate(entry):
        return {'id':entry['id'],'scope':entry['scope_key'],'certainty':entry['certainty'],
                'text':strip_citations(entry['text_md']),'event_ids':entry['event_ids'],
                'progress':entry['progress'],'created_at':entry['created_at'],'kind':'entry',
                'sources':entry['source_refs'],'private':bool(entry['pinned']),
                'priority':2 if entry.get('revision_kind')=='correction' else int(bool(entry['pinned']))}

    def prepare(self,scope,reader=None):
        from .research_tools import ResearchTools
        reader = reader or ResearchTools(self.memory.library,scope)
        key = scope.get('topic_id') if scope['mode']=='topic' else 'global'
        visible = {item['id'] for item in reader.initial['topics']}
        if reader.selected or reader.document_id:
            keys = ['global'] if key=='global' else ['global',key]
        elif key=='global':
            keys = ['global',*(row['scope_key'] for row in self.memory.rows(
                'SELECT scope_key FROM research_memory_state ORDER BY scope_key') if row['scope_key'] in visible)]
        else:
            # Similarity never grows the topic's authorized descendants.
            keys = ['global',key,*sorted(visible-{key})]
        guides,entries,versions = [],[],{}
        for source in keys:
            state = self.memory.state(source)
            versions[source] = state['content_version']
            if state['user_guide'].strip():
                guides.append({'scope':source,'guide':state['user_guide']})
            entries.extend(self.entry_candidate(item) for item in self.memory.entries(source,scope,tools=reader)
                           if item['certainty']!='index' and (not (reader.selected or reader.document_id)
                               or item['source_refs'] or item['event_ids']
                               or (reader.document_id and item['revision_kind']=='correction')))
        # Index entries have no question-specific evidence. They remain in
        # management and exports, but never fill unused recall budget.
        events = [self.event_candidate(e,key) for e in self.memory.activity(key,limit=100,tools=reader)]
        return key,guides,entries+[event for event in events if event is not None],versions

    def semantic(self,key,question,items,credentials,check,still_valid):
        state = self.settings()
        if not state['enabled'] or not credentials or credentials[0]!=state['provider_version']:
            return {}
        cfg = self.provider()
        if not cfg or cfg['version']!=credentials[0]:
            return {}
        config_hash = vector_fingerprint(cfg)
        items = [item for item in items if not item['private']][:SEMANTIC_LIMIT]
        if not items:
            return {}
        def guard():
            check()
            if self.settings()!=state:
                raise ProbeError('MEMORY_CHANGED')
            still_valid(items)
        try:
            guard()
            signatures = {item['id']:digest(item) for item in items}
            saved = self.memory.rows('SELECT identity,signature,vector FROM research_memory_vectors WHERE scope_key=? AND config_hash=?',
                                     (key,config_hash))
            vectors = {row['identity']:np.frombuffer(row['vector'],dtype='<f4') for row in saved
                       if signatures.get(row['identity'])==row['signature']}
            missing = [item for item in items if item['id'] not in vectors]
            if missing:
                guard()
                generated = embed(cfg,credentials[1],[clip(item['text'],800) for item in missing])
                with self.db.write() as conn:
                    guard()
                    for item, vector in zip(missing,generated):
                        vectors[item['id']] = vector
                        conn.execute('INSERT OR REPLACE INTO research_memory_vectors VALUES(?,?,?,?,?)',
                                     (key,item['id'],signatures[item['id']],config_hash,vector.tobytes()))
            guard()
            query_vector = embed(cfg,credentials[1],[clip(question,1000)])[0]
            guard()
            adapter = SQLiteNumpyVectorIndex(self.memory.library)
            return adapter.similarities(vectors,query_vector,set(signatures))
        except ProbeError as error:
            if error.code in ABORT:
                raise
            return {}

    def context(self,scope,question,credentials=None,check=lambda:None,*,reader=None):
        attachment_scope = bool(reader and reader.selected)
        document_scope = bool(reader and reader.document_id)
        if attachment_scope:
            credentials = None
        with self.db.lock:
            key,guides,candidates,versions = self.prepare(scope,reader)
            mentioned={'global'}
            if key=='global' and not (attachment_scope or document_scope):
                mentioned={'global',*(row['id'] for row in self.memory.rows(
                    'SELECT id,title FROM topics WHERE deleted_at IS NULL AND notebook_only=0')
                    if row['title'].strip() and row['title'].casefold() in question.casefold())}
                guides=[guide for guide in guides if guide['scope'] in mentioned]
        content = {'guides':guides,'memory':[]}
        if tokens(json.dumps(content,ensure_ascii=False))>MEMORY_BUDGET:
            raise ProbeError('GUIDE_TOO_LONG')
        terms = set(query_terms(question))
        candidates.sort(key=lambda item:(item['created_at'],item['id']),reverse=True)
        lexical = {item['id']:len(terms & set(query_terms(item['text']))) for item in candidates}

        def still_valid(items):
            with self.db.lock:
                _,_,current,live_versions = self.prepare(scope,reader)
                if any(live_versions.get(key)!=version for key,version in versions.items()):
                    raise ProbeError('MEMORY_CHANGED')
                live = {item['id']:digest(item) for item in current}
                if any(live.get(item['id'])!=digest(item) for item in items):
                    raise ProbeError('MEMORY_REFRESHED')

        vector_scope=f'document:{reader.document_id}' if document_scope else key
        dense = self.semantic(vector_scope,question,candidates,credentials,check,still_valid) if terms else {}
        if credentials:
            try:
                still_valid(candidates)
            except ProbeError as error:
                if error.code!='MEMORY_REFRESHED':
                    raise
                return self.context(scope,question,None,check,reader=reader)
        def effective_priority(item):
            return item['priority'] if key!='global' or item['scope'] in mentioned else 0
        candidates.sort(key=lambda item:(-effective_priority(item),
                         -(lexical[item['id']]+int(dense.get(item['id'],0)>=SEMANTIC_MINIMUM)),
                         -dense.get(item['id'],0),item['kind']=='event'))
        seen,used = {canonical(question)},set()
        for item in candidates:
            hit = lexical[item['id']]
            enough = hit>=1 if len(terms)<4 else hit>=2
            if len(content['memory'])>=MAX_RANKED and not effective_priority(item):
                break
            if not (effective_priority(item) or enough or dense.get(item['id'],0)>=SEMANTIC_MINIMUM):
                continue
            normalized = canonical(item['text'])
            dependencies = set(item['event_ids'])
            if not normalized or normalized in seen or (dependencies and dependencies.issubset(used)):
                continue
            candidate = {k:item[k] for k in ('id','scope','certainty','text','event_ids','kind')}
            if item.get('progress'):
                candidate['progress'] = item['progress']
            if tokens(json.dumps({**content,'memory':content['memory']+[candidate]},ensure_ascii=False))>MEMORY_BUDGET:
                if effective_priority(item):
                    raise ProbeError('GUIDE_TOO_LONG')
                continue
            content['memory'].append(candidate)
            seen.add(normalized)
            used.update(dependencies)
        return content,versions

    def trace_index(self,scope,reader=None):
        with self.db.lock:
            _,_,current,_ = self.prepare(scope,reader)
        return {item['id']:item for item in current}

    @staticmethod
    def visible_trace(by_id,references):
        result=[]
        for ref in references:
            item=by_id.get(ref.get('id'))
            if item and digest(item['text'])==ref['digest']:
                source=[{**value,'text':clip(value.get('text',''),250)} for value in item['sources'][:3]]
                result.append({k:item[k] for k in ('id','scope','kind','text','certainty','event_ids')}|{'sources':source})
        return result
