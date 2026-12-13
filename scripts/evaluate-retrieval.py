"""Fixed synthetic retrieval comparison; no network or model-quality claims."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys
import tempfile
import time
from types import SimpleNamespace
from xml.sax.saxutils import escape
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services/api/src'))
from yorw_api.library import Library
from yorw_api.retrieval import Retriever
from yorw_api.storage.database import Database
from yorw_api.storage.workspace import Workspace


def payload(doc):
    text = doc['text']
    if doc['format'] == 'docx':
        data = BytesIO()
        with ZipFile(data, 'w') as archive:
            archive.writestr('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' + escape(text) + '</w:t></w:r></w:p></w:body></w:document>')
        return data.getvalue()
    if doc['format'] == 'pdf':
        from pypdf import PdfWriter
        from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject
        writer = PdfWriter()
        page = writer.add_blank_page(600, 800)
        font = DictionaryObject({NameObject('/Type'): NameObject('/Font'), NameObject('/Subtype'): NameObject('/Type1'), NameObject('/BaseFont'): NameObject('/Helvetica')})
        page[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'): DictionaryObject({NameObject('/F1'): writer._add_object(font)})})
        stream = DecodedStreamObject()
        stream.set_data(('BT /F1 10 Tf 20 700 Td (' + text + ') Tj ET').encode('ascii'))
        page[NameObject('/Contents')] = writer._add_object(stream)
        data = BytesIO(); writer.write(data)
        return data.getvalue()
    return text.encode('utf-8')


def stage_three(library, identities, hybrid):
    """Controlled synonym labels exercise engineering behavior only."""
    from unittest.mock import patch
    from uuid import uuid4
    from yorw_api.embedding import normalize
    from yorw_api.garden import Garden, CreateTopic
    from yorw_api.notes import Notes, NewNote, NoteBody
    from yorw_api.resources import DocumentResources
    from yorw_api.research_tools import ResearchTools
    from yorw_api.retrieval import RetrievalRequest, RetrievalContext

    db = library.db
    docs = [identities['d01'], identities['d02']]
    topic = str(uuid4())
    Garden(db).create(CreateTopic(id=topic, title='Review'))
    for doc in docs:
        DocumentResources(library).add_document_topic(doc, topic)
    notes = Notes(db)
    note = notes.create(NewNote(id=uuid4(), document_id=docs[0], body_md='复核意见：关注盲法。'))
    scope = dict(mode='topic', document_ids=docs, note_ids=[note['id']], wiki_topic_ids=[])
    cases = [('english', 'retinal photography', [docs[1]]),
             ('synonym', '低剂量胸部成像', [docs[0]]),
             ('cross_document', 'cohort', docs),
             ('note', '盲法', [note['id']]),
             ('outside_topic', 'd03', []),
             ('no_answer', 'quasar', [])]
    calls = []

    def fixture(config, key, texts, dimension):
        calls.append(len(texts))
        def vector(text):
            if 'chest imaging' in text or '胸部成像' in text:
                return [1.,0.,0.,0.]
            if 'retinal' in text:
                return [0.,1.,0.,0.]
            if '盲法' in text:
                return [0.,0.,1.,0.]
            return [0.,0.,0.,1.]
        return [normalize(vector(text), dimension) for text in texts]

    config = {'base_url':'https://fixture.invalid', 'model':'synthetic', 'version':1}
    if hybrid:
        with db.write() as conn:
            conn.execute('UPDATE ai_preferences SET semantic_decided=1,semantic_enabled=1')
            conn.execute("INSERT INTO provider_configs(kind,base_url,model,version,updated_at) "
                         "VALUES('embedding',:base_url,:model,:version,'fixture')", config)
    retriever = Retriever(library)
    context = RetrievalContext(config, 'fixture', embedder=fixture)
    tools = ResearchTools(library, {'mode':'topic','topic_id':topic})
    tools.embedding_key = 'fixture' if hybrid else ''
    rows = []
    for label, query, expected in cases:
        request = RetrievalRequest(query, scope, mode='hybrid' if hybrid else 'keyword')
        def measure():
            count = len(calls)
            start = time.perf_counter()
            hits = retriever.retrieve(request, context)['items']
            return hits, round((time.perf_counter()-start)*1000, 3), len(calls)-count

        with db.write() as conn:
            conn.execute('DELETE FROM knowledge_sources')
        hits, cold, first_calls = measure()
        warm_hits, warm, warm_calls = measure()
        assert [x['id'] for x in hits] == [x['id'] for x in warm_hits]
        found = [x['object_id'] for x in hits]
        rank = next((i for i,k in enumerate(found,1) if k in expected), None)
        with patch('yorw_api.retrieval.embed', fixture):
            agent_hits = tools.execute('search_local', {'query':query})['items'][:5]
        assert [hit['id'] for hit in hits] == [hit['segment_id'] for hit in agent_hits]
        errors = 0
        for hit, agent_hit in zip(hits, agent_hits):
            citation = tools.execute('read_local', {'handle':agent_hit['handle']})
            source = hit['source']
            if hit['kind'] == 'note':
                original = notes._get(hit['object_id'])['body_md']
            else:
                block = source['evidence'][0]['block_id']
                original = library.rows('SELECT text FROM document_blocks WHERE id=? AND document_id=?',
                                        (block,hit['object_id']))[0]['text']
            errors += (original[source['start_offset']:source['end_offset']] != hit['text']
                       or not citation['text'].startswith(hit['text']) or not tools.available(citation)
                       or citation['start'] != source['start_offset'])
        rows.append(dict(case=label, recall=len(set(expected)&set(found))/len(expected) if expected else None,
                         rr=1/rank if rank else 0, false_positive=bool(found) and not expected,
                         scope_violations=len(set(found)-set(docs+[note['id']])), evidence_violations=errors,
                         hits=len(hits), cold_ms=cold, warm_ms=warm, cold_calls=first_calls, warm_calls=warm_calls))
    with patch('yorw_api.retrieval.embed', fixture):
        handle = tools.execute('search_local', {'query':'盲法'})['items'][0]['handle']
    citation = tools.execute('read_local', {'handle':handle})
    assert citation['text'] == note['body_md']
    notes.update(note['id'], NoteBody(body_md='已更新',version=note['version']))
    assert not tools.available(citation)
    assert not retriever.retrieve(RetrievalRequest('盲法',scope))['items']
    positive = [row for row in rows if row['recall'] is not None]
    def mean(field, group=rows):
        return round(sum(row[field] for row in group)/len(group), 4)
    def total(field):
        return sum(row[field] for row in rows)
    return dict(recall_at_5=mean('recall',positive), mrr_at_5=mean('rr',positive),
                no_answer_false_positives=total('false_positive'), scope_violations=total('scope_violations'),
                evidence_violations=total('evidence_violations'), citation_match=1-total('evidence_violations')/total('hits'),
                cold_ms=mean('cold_ms'), warm_ms=mean('warm_ms'), cold_embedding_calls=total('cold_calls'),
                warm_embedding_calls=total('warm_calls'), stale_citation_rejected=True, same_agent_top5=True,
                total_embedding_calls=len(calls), top_k=5, min_similarity=.5, items=rows)


def evaluate(mode, corpus):
    cache = Path(__file__).resolve().parents[1] / '.cache'
    cache.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='yorw-eval-', dir=cache) as folder:
        db = Database(Workspace(Path(folder).resolve()))
        library = Library(db)
        try:
            identities = {}
            for doc in corpus['documents']:
                result = library.import_document(BytesIO(payload(doc)), doc['id'] + '.' + doc['format'])
                task = result['task']
                deadline = time.monotonic() + 15
                while library.task(task['id'])['status'] in ('queued', 'running'):
                    if time.monotonic() > deadline: raise RuntimeError('import timeout')
                    time.sleep(.01)
                identity = result['document']['id']
                assert library.document(identity)['extraction_status'] in ('ready', 'partial')
                identities[doc['id']] = identity
            if mode.startswith('stage3'):
                return stage_three(library, identities, mode == 'stage3-hybrid')
            retriever = Retriever(SimpleNamespace(db=db, library=library))
            if mode == 'metadata':
                for doc in corpus['documents']:
                    identity = identities[doc['id']]
                    current = library.document(identity)
                    blocks = library.blocks(identity)
                    with db.write() as conn:
                        conn.execute('INSERT INTO document_enrichments(document_id,extraction_version,config_hash,prompt_version,result_json,coverage_json,created_at) VALUES(?,?,?,?,?,?,?)',
                            (identity,current['extraction_version'],'authored-fixture','fixture',json.dumps({**doc['metadata'], 'evidence_ids':[b['id'] for b in blocks]}),json.dumps([b['id'] for b in blocks]),'fixture'))
            inverse = {v:k for k,v in identities.items()}
            rows = []
            for question in corpus['questions']:
                scope = {'mode':'topic','document_ids':[identities[k] for k in question['scope']], 'note_ids':[], 'wiki_topic_ids':[]} if question['scope'] else None
                start = time.perf_counter()
                options = {} if mode == 'baseline' else {'strategy':mode}
                result = retriever.retrieve(question['query'], scope=scope, semantic=False, **options)
                found = [inverse[x['object_id']] for x in result['items']]
                expected = question['expected']
                rank = next((i for i,k in enumerate(found,1) if k in expected),None)
                rows.append({'id':question['id'],'subset':question['subset'],'expected':expected,'found':found,'recall':len(set(expected)&set(found))/len(expected) if expected else None,'rr':1/rank if rank else 0,'scope_violations':sum(k not in question['scope'] for k in found) if question['scope'] else 0,'false_positive':bool(found) and not expected,'evidence_violations':sum(not hit['source']['evidence'] or any(e['document_id']!=hit['object_id'] or e['quote'] not in next(d['text'] for d in corpus['documents'] if d['id']==inverse[hit['object_id']]) for e in hit['source']['evidence']) for hit in result['items']),'latency_ms':round((time.perf_counter()-start)*1000,3)})
            positive = [r for r in rows if r['expected']]
            meta = [r for r in positive if r['subset']=='metadata']
            return {'mode':mode,'recall_at_5':sum(r['recall'] for r in positive)/len(positive),'mrr_at_5':sum(r['rr'] for r in positive)/len(positive),'metadata_recall_at_5':sum(r['recall'] for r in meta)/len(meta),'metadata_mrr_at_5':sum(r['rr'] for r in meta)/len(meta),'scope_violations':sum(r['scope_violations'] for r in rows),'no_answer_false_positives':sum(r['false_positive'] for r in rows),'model_calls':0,'evidence_violations':sum(r['evidence_violations'] for r in rows),'latency_ms_mean':round(sum(r['latency_ms'] for r in rows)/len(rows),3),'latency_ms_p95':sorted(r['latency_ms'] for r in rows)[int(.95*(len(rows)-1))],'items':rows}
        finally:
            library.close(); db.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', choices=['stage3-local','stage3-hybrid','baseline','keywords','metadata'], default='baseline')
    parser.add_argument('--report', type=Path, required=True)
    args = parser.parse_args()
    corpus_path = Path(__file__).resolve().parents[1] / 'services/api/tests/fixtures/retrieval_phase2.json'
    raw = corpus_path.read_bytes()
    result = evaluate(args.mode,json.loads(raw))
    result['corpus_sha256'] = sha256(raw).hexdigest()
    result['model_configuration'] = 'lexical-only; no embeddings/chat; authored metadata fixture, not model output'
    if args.mode.startswith('stage3'):
        result['mode'] = args.mode
        result['model_configuration'] = 'synthetic labels only, no network' if args.mode.endswith('hybrid') else 'local only'
        import platform
        import subprocess
        from datetime import datetime
        root = Path(__file__).resolve().parents[1]
        api = root / 'services/api/src/yorw_api'
        files = [Path(__file__).resolve(), *(api / name for name in (
            'retrieval.py','retrieval_adapters.py','search.py','research_tools.py','source_status.py',
            'metadata_retrieval.py','agent/context.py','migrations/033_retrieval_consent.sql'))]
        result['implementation_sha256'] = sha256(b''.join(f.read_bytes() for f in files)).hexdigest()
        revision = subprocess.run(['git','rev-parse','HEAD'],cwd=root,capture_output=True,text=True,check=False)
        result['revision'] = revision.stdout.strip() or None
        result.update(timestamp=datetime.now().astimezone().isoformat(), python=platform.python_version(),
                      platform=platform.platform(), seed=None, memory=False, rerank=False, chat_calls=0,
                      prompt=None, metadata=False, agent_schema_sha256=sha256((api/'research_tools.py').read_bytes()).hexdigest())
    args.report.parent.mkdir(parents=True,exist_ok=True)
    with args.report.open('x',encoding='utf-8') as output: json.dump(result,output,ensure_ascii=False,indent=2)
    print(json.dumps({k:v for k,v in result.items() if k!='items'},ensure_ascii=False))
