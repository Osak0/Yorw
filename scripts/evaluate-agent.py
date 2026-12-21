"""Paired synthetic research tasks with actual provider usage when available.

The desktop benchmark launcher supplies configuration on stdin. Reports contain
scores, timing, and usage, never provider credentials or returned prose.
"""
import argparse
from dataclasses import asdict
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
from statistics import median
import sys
from time import monotonic, sleep
from uuid import NAMESPACE_URL, uuid5

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,os.environ.get('YORW_BENCHMARK_SOURCE',str(ROOT/'services/api/src')))
from yorw_api.agent.optimization import BASELINE, DEFAULT, normalize_source_labels
from yorw_api.storage.database import Database
from yorw_api.storage.workspace import Workspace
from yorw_api.library import Library
from yorw_api.model_transport import stream_turn
from yorw_api.research import Research, Ask

CORPUS=ROOT/'services/api/tests/fixtures/agent_phase6.json'


def uid(name):
    return str(uuid5(NAMESPACE_URL,'yorw-phase-six:'+name))


def load_corpus(library,docs,case):
    ids={}
    with library.db.write() as conn:
        for index,document in enumerate(docs,1):
            doc=ids[index]=uid(f'document:{index}')
            text=document['body']
            conn.execute("""INSERT INTO documents(id,sha256,original_name,format,media_type,extraction_status,
                parse_status,created_at,updated_at) VALUES(?,?,?,'txt','text/plain','ready','ready','fixture','fixture')""",
                (doc,sha256(text.encode()).hexdigest(),document['name']))
            conn.execute("""INSERT INTO document_blocks(id,document_id,extraction_version,ordinal,
                block_type,text,section_path_json,location_json) VALUES(?,?,1,0,'paragraph',?,'[]','{}')""",
                (uid(f'block:{index}'),doc,text))
        selected=case['documents']
        if selected and case['mode']!='preview':
            topic=uid('scoped-topic')
            conn.execute("INSERT INTO topics(id,title,created_at,updated_at) VALUES(?,'Fixture scope','fixture','fixture')",(topic,))
            for index in selected:
                conn.execute("INSERT INTO document_topics(document_id,topic_id,created_at) VALUES(?,?,'fixture')",(ids[index],topic))
            return ids,{'mode':'topic','topic_id':topic}
    return ids,{'mode':'workspace'}


def grade(case,task,library,ids,docs):
    expected={ids[i] for i in case['documents']}
    body=task['body_md']
    citations=re.findall(r'\[S(\d+)\]',body)
    sources={s['citation']:s for s in task['sources']}
    retrieved=set()
    correct=0
    by_id={ids[i]:doc['body'] for i,doc in enumerate(docs,1)}
    for citation in citations:
        source=sources.get('S'+citation)
        if source and source['available'] and source.get('document_id') in expected and source['text'] in by_id[source['document_id']]:
            retrieved.add(source['document_id'])
            correct+=1
    conditions = {
        'completed':task['status']=='completed',
        'answer':all(any(term in body for term in alternatives) for alternatives in case['terms']),
        'sources':retrieved==expected and correct==len(citations),
        'preview':True,
    }
    calls=task['tool_calls']
    if case['mode']=='preview':
        from yorw_api.collaboration import Collaboration
        plans=[Collaboration(library).get(pid,detail=True) for pid in task['related_proposal_ids']]
        def links_expected_material(plan):
            topic_keys={'$'+op['key'] for op in plan['operations']
                        if op['action']=='create_topic' and op['title']==case['proposal_title']}
            return any(op['action']=='link' and (
                (op['first'] in expected and op['second'] in topic_keys)
                or (op['second'] in expected and op['first'] in topic_keys)
            ) for op in plan['operations'])
        conditions['preview']=any(plan['status']=='pending' and links_expected_material(plan) for plan in plans)
        conditions['preview'] &= not any(row['title']==case['proposal_title'] for row in library.rows('SELECT title FROM topics'))
    relevant={'search_local','read_local','read_document','search_library','inspect_document','expand_research_tools'}
    if case['mode']=='preview':
        relevant|={'propose_changes','inspect_scope','inspect_workspace','inspect_topic','browse_library','inspect_proposals'}
    if case['mode']=='direct':
        relevant=set()
    return {'success':all(conditions.values()),'conditions':conditions,'citations':len(citations),
            'correct_citations':correct,'tool_calls':len(calls),
            'relevant_tool_calls':sum(c['name'] in relevant for c in calls),
            'argument_errors':sum((c['error'] or {}).get('code') in ('INVALID_ARGUMENT','INVALID_TOOL_ARGUMENTS') for c in calls),
            'repeats':sum(bool(c.get('replayed')) for c in calls),
            'error':task['error_code']}


def evaluate_one(path,case,docs,config,variant,repetition,*,source_comparison=False):
    db=Database(Workspace(path))
    library=Library(db)
    ids,scope=load_corpus(library,docs,case)
    pid=uid('profile')
    samples=[]
    requests=[]
    first=None
    start=monotonic()
    def observed_turn(*args,**kwargs):
        nonlocal first
        if source_comparison:
            _,_,messages,schemas,*_=args
            expected=[]
            received=[]
            id_matches=0
            for message in messages+[{'role':'end'}]:
                if message['role']=='tool':
                    received.append(message.get('tool_call_id'))
                    continue
                if expected==received and len(set(received))==len(received):
                    id_matches+=len(received)
                expected=[call['id'] for call in message.get('tool_calls',[])]
                received=[]
            digest=lambda value:sha256(json.dumps(value,sort_keys=True).encode()).hexdigest()
            requests.append({'system_sha256':digest(messages[0]['content']),
                             'schema_sha256':digest(schemas),'result_ids':sum(m['role']=='tool' for m in messages),
                             'matching_ids':id_matches,
                             'web_tools':sorted(s['function']['name'] for s in schemas
                                                if s['function']['name'] in ('web_search','web_fetch','lookup_doi','search_papers'))})
        original=kwargs.get('on_text')
        def on_text(text):
            nonlocal first
            if first is None and text.strip():
                first=monotonic()-start
            if original:
                original(text)
        kwargs['on_text']=on_text
        result=stream_turn(*args,**kwargs)
        samples.append(result[2] or {})
        return result
    execution=DEFAULT if source_comparison or variant!='baseline' else BASELINE
    host=Research(library,observed_turn,execution=execution)
    try:
        with db.write() as conn:
            conn.execute("""INSERT INTO model_profiles(id,name,provider,base_url,model,version,tools_check,updated_at)
                       VALUES(?,'Owned fixture','deepseek',?,?,1,'{"ok":true}','fixture')""",
                       (pid,config['base_url'],config['model']))
        scoped_web = case['mode'] == 'document-web'
        denials = []
        external_attempts = []
        capability = None
        options = {}
        if scoped_web:
            from yorw_api.providers import ProbeError
            from yorw_api.web_research import WebSettings
            def block_dispatch(name,*args):
                external_attempts.append(name)
                raise ProbeError('WEB_DISABLED')
            host.web.provider.request=host.web.metadata.request=block_dispatch
            host.web.save_metadata(WebSettings(enabled=True,version=1))
            host.web.save(WebSettings(enabled=True,version=1))
            scope = {'mode':'document','document_id':ids[1]}
            options['web_providers'] = ['Crossref']

        def run_question(question,request,**args):
            value=Ask(question=question,scope=scope,request_id=uid(request),
                      profile_id=pid,config_version=1,**args)
            started=host.start(value,config['key'])
            sid,tid=started['session_id'],started['task_id']
            deadline=monotonic()+195
            while monotonic()<deadline:
                row=library.rows('SELECT status FROM research_tasks WHERE id=?',(tid,))[0]
                if row['status']!='running':
                    return host.view(sid)['items'][-1],sid
                if scoped_web:
                    for approval in host.view(sid)['items'][-1].get('web_pending',[]):
                        if approval['id'] not in denials:
                            host.web.decide(tid,approval['id'],False,'')
                            denials.append(approval['id'])
                sleep(.08)
            host.stop(tid)
            return host.view(sid)['items'][-1],sid

        if scoped_web:
            capability,sid=run_question('你现在可以联网搜索吗？','capability',**options)
            options={'session_id':sid}
        task,_=run_question(case['question'],'request',**options)
        elapsed=monotonic()-start
        report=grade(case,task,library,ids,docs)
        if scoped_web:
            web_tools={name for turn in requests for name in turn['web_tools']}
            report['conditions'].update(
                capability=capability['status']=='completed' and not capability['tool_calls'] and 'Crossref' in capability['body_md'],
                crossref_only=web_tools=={'lookup_doi','search_papers'},
                rejected=bool(denials) and not task['web_sources'] and any(
                    (call.get('summary') or {}).get('code')=='WEB_DENIED' for call in task['tool_calls']),
                no_external_dispatch=not external_attempts)
            report['success']=all(report['conditions'].values())
            report['denied_requests']=len(denials)
        if source_comparison:
            allowed={ids[i] for i in case['documents']}
            diagnostics=task.get('model_diagnostics') or {}
            report.update(model_requests=len(requests),external_requests=0,external_dispatch_attempts=len(external_attempts),wire=requests,
                          out_of_scope_sources=sum(source.get('document_id') not in allowed for source in task['sources']),
                          failure_stage=diagnostics.get('stage') or ('task' if task['error_code'] else None),
                          failure_category=diagnostics.get('category'),http_status=diagnostics.get('http_status'))
        actual=bool(samples) and all(s.get('prompt_tokens') and 'completion_tokens' in s for s in samples)
        usage=task['usage']
        measured=sum(s.get('prompt_tokens',0)+s.get('completion_tokens',0) for s in samples) if actual else None
        return {**report,'task':case['id'],'variant':variant,'repetition':repetition,
                'seconds':round(elapsed,3),'first_text_seconds':round(first,3) if first is not None else None,
                'first_effective_ms':usage.get('first_effective_ms'),
                'tokens':measured if actual else sum(usage.get(k,0) for k in ('input_estimate','output_estimate')) or None,
                'token_source':'provider' if actual else 'estimate','turns':len(samples)}
    finally:
        host.close()
        library.close()
        db.close()


def summary(rows):
    def aggregate(items):
        ok=[r for r in items if r['success']]
        tokens=[r['tokens'] for r in ok if r['tokens']]
        first=[r['first_text_seconds'] for r in ok if r['first_text_seconds'] is not None]
        effective=[r['first_effective_ms'] for r in ok if r['first_effective_ms'] is not None]
        calls=sum(r['tool_calls'] for r in items)
        refs=sum(r['citations'] for r in items)
        return {'runs':len(items),'successes':len(ok),'failures':len(items)-len(ok),
                'success_rate':len(ok)/len(items) if items else 0,
                'median_success_tokens':median(tokens) if tokens else None,
                'median_success_seconds':median([r['seconds'] for r in ok]) if ok else None,
                'median_first_text_seconds':median(first) if first else None,
                'median_first_effective_ms':median(effective) if effective else None,
                'tool_relevance':sum(r['relevant_tool_calls'] for r in items)/calls if calls else None,
                'argument_error_rate':sum(r['argument_errors'] for r in items)/calls if calls else None,
                'repeat_rate':sum(r['repeats'] for r in items)/calls if calls else None,
                'citation_accuracy':sum(r['correct_citations'] for r in items)/refs if refs else None,
                'budget_failures':sum(r['error'] in ('TOOL_LIMIT_EXCEEDED','TOKEN_BUDGET_EXCEEDED','TURN_LIMIT_EXCEEDED','TIMEOUT') for r in items)}
    groups={}
    for r in rows:
        key=(r['task'],r['repetition'])
        groups.setdefault(key,{})[r['variant']]=r
    paired_metrics = {'baseline': [], 'optimized': []}
    pairs=[]
    for (case,rep),group in sorted(groups.items()):
        if len(group)!=2:
            continue
        old,new=group['baseline'],group['optimized']
        matched=old['success'] and new['success'] and old['token_source']==new['token_source']
        if matched:
            paired_metrics['baseline'].append(old)
            paired_metrics['optimized'].append(new)
        pairs.append({'task':case,'repetition':rep,'baseline_success':old['success'],'optimized_success':new['success'],
                      'seconds_delta':round(new['seconds']-old['seconds'],3),
                      'tokens_delta':new['tokens']-old['tokens'] if old['tokens'] and new['tokens']
                       and old['token_source']==new['token_source'] else None})
    result = {mode:aggregate([r for r in rows if r['variant']==mode]) for mode in ('baseline','optimized')}
    matched = {mode:aggregate(items) for mode,items in paired_metrics.items()}
    result.update(pairs=pairs, matched_success=matched)
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report-dir',type=Path,required=True)
    parser.add_argument('--summarize',action='store_true',help='Read existing runs.jsonl without contacting a provider')
    parser.add_argument('--regrade',action='store_true',help='Regrade saved model replies and replay deterministic citation formatting')
    parser.add_argument('--repetitions',type=int,choices=range(1,4),default=3)
    parser.add_argument('--only',nargs='*')
    args=parser.parse_args()
    if args.summarize or args.regrade:
        lines=(args.report_dir/'runs.jsonl').read_text(encoding='utf-8').splitlines()
        rows=[json.loads(line) for line in lines]
        changed = []
        if args.regrade:
            corpus=json.loads(CORPUS.read_text(encoding='utf-8'))
            cases={case['id']:case for case in corpus['tasks']}
            docs=corpus['documents']
            ids={i:uid(f'document:{i}') for i in range(1,len(docs)+1)}
            for row in rows:
                path=(args.report_dir/f"{row['task']}-{row['repetition']}-{row['variant']}").resolve()
                db=Database(Workspace(path))
                library=Library(db)
                host=Research(library)
                try:
                    task=host.view(host.listing()['items'][0]['id'])['items'][0]
                    if row['variant']=='optimized':
                        task['body_md']=normalize_source_labels(task['body_md'],task['sources'])
                    scores=grade(cases[row['task']],task,library,ids,docs)
                    if row['success']!=scores['success']:
                        changed.append({key:row[key] for key in ('task','variant','repetition')}
                                       | {'prior':row['conditions'],'replayed':scores['conditions']})
                    row.update(scores)
                finally:
                    host.close()
                    library.close()
                    db.close()
        print(json.dumps(summary(rows)|{'regraded_without_provider_calls':args.regrade,'grading_changes':changed},indent=2))
        raise SystemExit(0)
    config=json.load(sys.stdin)
    if config.get('base_url')!='https://api.deepseek.com' or config.get('model')!='deepseek-flash' or not config.get('key'):
        raise SystemExit('INVALID_BENCHMARK_PROFILE')
    directory=args.report_dir.resolve()
    directory.mkdir(parents=True,exist_ok=True)
    corpus=json.loads(CORPUS.read_text(encoding='utf-8'))
    selected=[case for case in corpus['tasks'] if case['live'] and (not args.only or case['id'] in args.only)]
    rows=[]
    with (directory/'runs.jsonl').open('x',encoding='utf-8') as out:
        for repetition in range(1,args.repetitions+1):
            for case in selected:
                # Counterbalance provider time drift by reversing every other pair.
                modes=('baseline','optimized') if (int(case['id'][1:])+repetition)%2==0 else ('optimized','baseline')
                for mode in modes:
                    row=evaluate_one(directory/f"{case['id']}-{repetition}-{mode}",case,corpus['documents'],config,mode,repetition)
                    rows.append(row)
                    out.write(json.dumps(row,ensure_ascii=False)+'\n')
                    out.flush()
                    if row['error'] in ('AUTH_FAILED','INSUFFICIENT_BALANCE','RATE_LIMITED'):
                        raise SystemExit(row['error'])
    result=summary(rows)|{'model':config['model'],'provider':'DeepSeek','manifest_sha256':sha256(CORPUS.read_bytes()).hexdigest(),
                          'recorded_at':datetime.now().astimezone().isoformat(),'seed':None,
                          'options':{'baseline':asdict(BASELINE),'optimized':asdict(DEFAULT)}}
    with (directory/'summary.json').open('x',encoding='utf-8') as out:
        json.dump(result,out,indent=2)
