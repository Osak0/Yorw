"""Scoped memory ranking and external consent, using synthetic data only."""
import json
from pathlib import Path
from uuid import uuid4

import pytest

from test_library import library
from test_research_catalog import make_document, make_topic
from test_research import ask, finish, profile
from yorw_api.chat_history import tokens
from yorw_api.embedding import normalize
from yorw_api.memory_recall import SemanticChoice
from yorw_api.providers import ProbeError
from yorw_api.research import Research
from yorw_api.research_memory import Edit, MEMORY_BUDGET, ResearchMemory


def entry(memory,scope,text,*,pinned=False,event_ids=(),created='2026-12-12T16:00:00Z'):
    identity=str(uuid4())
    with memory.db.write() as conn:
        conn.execute("""INSERT INTO research_memory_entries(id,scope_key,text_md,certainty,pinned,event_ids_json,created_at)
                       VALUES(?,?,?,'candidate',?,?,?)""",(identity,scope,text,pinned,json.dumps(list(event_ids)),created))
    return identity


def event(memory,scope,identity,body,kind='memory_edit'):
    with memory.db.write() as conn:
        return conn.execute("""INSERT INTO research_activity(event_key,kind,object_id,object_version,topic_id,summary,payload_json,created_at)
                               VALUES(?,?,?,'1',?,?,?,?)""",
                            (str(uuid4()),kind,identity,scope,body,json.dumps({'question':body}),'2026-12-12T16:00:00Z')).lastrowid


def configured(memory,version=1):
    with memory.db.write() as conn:
        conn.execute("""INSERT INTO provider_configs(kind,base_url,model,version,updated_at) VALUES
                        ('embedding','https://fixture.invalid/v1','owned-embedding',?,'now')
                        ON CONFLICT(kind) DO UPDATE SET version=excluded.version""",(version,))


def topic_scope(topic):
    return {'mode':'topic','topic_id':topic}


def test_rank_recall_precedence_scope_recency_budget_and_unrelated(library,tmp_path):
    memory=ResearchMemory(library)
    try:
        topic,neighbor=make_topic(library,'Cell study'),make_topic(library,'Similar cell study')
        memory.edit('global',Edit(version=1,guide='Estimate uncertainty explicitly.'))
        memory.edit(topic,Edit(version=1,text='Correction: the control used batch eight.'))
        pinned=entry(memory,topic,'Use a fixed seed.',pinned=True)
        event1=event(memory,topic,'target','The microscopy batch uses two controls.')
        duplicate=entry(memory,topic,'The microscopy batch uses two controls.',event_ids=[event1])
        entry(memory,topic,'The microscopy batch has a newer note.',created='2026-12-13T01:00:00Z')
        entry(memory,topic,'Ancillary radio test.')
        hidden=entry(memory,neighbor,'The microscopy batch hidden nearby.',pinned=True)
        observations=[]
        for label,query,positives in [('overlap','microscopy batch',{duplicate}),
                                       ('unrelated','planet moon orbit',set()),
                                       ('conflict','control used batch',{duplicate})]:
            context,_=memory.context(topic_scope(topic),query)
            got=context['memory']
            ids={x['id'] for x in got}
            assert got[0]['text']=='Correction: the control used batch eight.'
            assert context['guides'][0]['guide']=='Estimate uncertainty explicitly.'
            assert pinned in ids and hidden not in ids
            assert sum(x['text']=='The microscopy batch uses two controls.' for x in got)<=1
            assert 'Ancillary radio test.' not in json.dumps(context)
            assert tokens(json.dumps(context,ensure_ascii=False))<=MEMORY_BUDGET
            if label=='unrelated':
                assert len(got)==2
            if label=='overlap':
                assert got[2]['text']=='The microscopy batch has a newer note.'
            observations.append({'case':label,'recall':1.0 if positives<=ids else 0.0,
                'unrelated':sum('Ancillary' in x['text'] for x in got),'outside_scope':int(hidden in ids),
                'correction_first':got[0]['text'].startswith('Correction:'),'context_tokens':tokens(json.dumps(context,ensure_ascii=False))})
        assert sum(x['recall'] for x in observations)==len(observations)
        (tmp_path/'memory-metrics.json').write_text(json.dumps(observations,indent=2),encoding='utf8')
    finally:memory.close()


def test_forget_and_correction_exclude_aliases_and_trace(library):
    memory=ResearchMemory(library)
    try:
        topic=make_topic(library,'Owned scope')
        first=event(memory,topic,'same-record','Obsolete alternate baseline')
        event(memory,topic,'same-record','Obsolete alternate baseline')
        identity=entry(memory,topic,'Obsolete alternate baseline',event_ids=[first])
        scope=topic_scope(topic)
        from yorw_api.memory_recall import digest
        refs=[{'id':identity,'digest':digest('Obsolete alternate baseline')}]
        assert memory.recall.visible_trace(memory.recall.trace_index(scope),refs)
        memory.edit(topic,Edit(version=1,action='correct',source_kind='event',source_id=str(first),
                               text='Correction: use the validated baseline.'))
        context,_=memory.context(scope,'obsolete baseline')
        assert 'Obsolete' not in json.dumps(context)
        assert not memory.search(scope,'Obsolete')['items']
        assert not memory.recall.visible_trace(memory.recall.trace_index(scope),refs)
        assert 'Obsolete' in memory.view(topic)['log_markdown']
    finally:memory.close()


def test_semantic_opt_in_independent_scoped_cache_and_revocation(library,monkeypatch):
    memory=ResearchMemory(library)
    try:
        topic,neighbor=make_topic(library,'Focus'),make_topic(library,'Different scope')
        entry(memory,topic,'Cell microscopy outlines.')
        entry(memory,topic,'Pinned secret test.',pinned=True)
        entry(memory,neighbor,'Hidden complete draft.')
        configured(memory)
        calls=[]
        def fixture(cfg,key,body,*args):
            assert cfg['version']==1 and key=='fixture-key'
            calls.append(body)
            return [normalize([1.,0.]) for _ in body]
        monkeypatch.setattr('yorw_api.memory_recall.embed',fixture)
        assert not memory.recall.settings()['enabled']
        scope=topic_scope(topic)
        saved,_=memory.context(scope,'optical image',(1,'fixture-key'))
        assert not calls and 'microscopy' not in json.dumps(saved)
        memory.recall.save(SemanticChoice(enabled=True,version=1,provider_version=1))
        matched,_=memory.context(scope,'optical image',(1,'fixture-key'))
        assert 'Cell microscopy' in json.dumps(matched)
        memory.context(scope,'optical image',(1,'fixture-key'))
        assert calls==[['Cell microscopy outlines.'],['optical image'],['optical image']]
        assert 'Hidden' not in str(calls) and 'Pinned' not in str(calls)
        configured(memory,2)
        assert not memory.recall.settings()['enabled'] and memory.recall.settings()['needs_approval']
        memory.context(scope,'optical image',(2,'fixture-key'))
        assert len(calls)==3
        memory.recall.save(SemanticChoice(enabled=False,version=2,provider_version=2))
        assert not library.rows('SELECT * FROM research_memory_vectors')
    finally:memory.close()


def test_forget_during_embedding_does_not_send_next_batch_or_publish(library,monkeypatch):
    memory=ResearchMemory(library)
    try:
        topic=make_topic(library,'Topic')
        identity=entry(memory,topic,'Private prior study notes.')
        configured(memory)
        memory.recall.save(SemanticChoice(enabled=True,version=1,provider_version=1))
        calls=[]
        def during(cfg,key,body,*args):
            calls.append(body)
            memory.edit(topic,Edit(version=1,entry_id=identity,action='forget'))
            return [normalize([1.,0.]) for _ in body]
        monkeypatch.setattr('yorw_api.memory_recall.embed',during)
        with pytest.raises(ProbeError,match='MEMORY_CHANGED'):
            memory.context(topic_scope(topic),'different search',(1,'fixture-key'))
        assert calls==[['Private prior study notes.']]
        assert not library.rows('SELECT * FROM research_memory_vectors')
    finally:memory.close()


def test_real_host_cross_session_trace_recovers_and_disappears_after_forget(library):
    memory=ResearchMemory(library)
    original=entry(memory,'global','Prior design uses a blocked control.')
    received=[]
    def model(cfg,key,messages,schemas,validators,stop,deadline,max_tokens,**kw):
        received.append(messages)
        assert any('blocked control' in item['content'] for item in messages if item['role']=='user')
        return {'role':'assistant','content':'The design uses a blocked control.'},[],None
    host=Research(library,model,memory=memory)
    try:
        pid=profile(library)
        for _ in range(2):
            started=host.start(ask(pid,'What control was used?'),'fixture')
            task=finish(host,started['session_id'])['items'][0]
            assert task['status']=='completed'
            assert any(item['id']==original for item in task['memory_recall'])
        assert len(received)==2
        sid=started['session_id']
    finally:
        host.close()
        memory.close()
    memory=ResearchMemory(library)
    host=Research(library,memory=memory)
    try:
        assert any(item['id']==original for item in host.view(sid)['items'][0]['memory_recall'])
        memory.edit('global',Edit(version=1,entry_id=original,action='forget'))
        assert all(item['id']!=original for item in host.view(sid)['items'][0]['memory_recall'])
        assert len(host.listing()['items'])==2
    finally:
        host.close()
        memory.close()


def test_forgotten_fact_does_not_reenter_through_followup_history(library):
    memory=ResearchMemory(library)
    identity=entry(memory,'global','The unique prior control is Cerulean.')
    payloads=[]
    def model(cfg,key,messages,schemas,validators,stop,deadline,max_tokens,**kw):
        payloads.append(messages)
        return {'role':'assistant','content':('Cerulean' if len(payloads)<21 else 'Unspecified')},[],None
    host=Research(library,model,memory=memory)
    try:
        pid=profile(library)
        first=host.start(ask(pid,'Which prior control is used?'),'fixture')
        sid=first['session_id']
        assert finish(host,sid)['items'][-1]['body_md']=='Cerulean'
        second=host.start(ask(pid,'Repeat that',session_id=sid),'fixture')
        assert finish(host,sid)['items'][-1]['body_md']=='Cerulean'
        assert any(item['role']=='assistant' and 'Cerulean' in item['content'] for item in payloads[-1])
        for _ in range(18):
            second=host.start(ask(pid,'Repeat that',session_id=sid),'fixture')
            assert finish(host,sid)['items'][-1]['body_md']=='Cerulean'
        assert memory.history_allowed(second['task_id'],sid)
        memory.edit('global',Edit(version=1,entry_id=identity,action='forget'))
        assert not memory.history_allowed(first['task_id'],sid)
        assert not memory.history_allowed(second['task_id'],sid)
        host.start(ask(pid,'What was the control?',session_id=sid),'fixture')
        assert finish(host,sid)['items'][-1]['body_md']=='Unspecified'
        assert 'Cerulean' not in json.dumps(payloads[-1])
        assert host.view(sid)['items'][0]['body_md']=='Cerulean'
    finally:
        host.close()
        memory.close()
