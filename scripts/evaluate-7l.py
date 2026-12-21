"""Compare pre-7G and 7L source on the same owned tasks and provider profile."""

import argparse
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
API_SOURCE = Path('services/api/src')
CORPUS = ROOT / 'services/api/tests/fixtures/agent_phase6.json'
CASES = ('A01', 'A06', 'A09', 'A10')
DOCUMENT_WEB = 'document-web'
UNAVAILABLE = {'NETWORK_ERROR', 'AUTH_FAILED', 'INSUFFICIENT_BALANCE', 'RATE_LIMITED',
               'UPSTREAM_RESOURCE_UNAVAILABLE', 'MODEL_OR_ENDPOINT_NOT_FOUND'}


def unavailable(row):
    return (row['error'] in UNAVAILABLE or row.get('failure_category') in
            {'upstream_unavailable','connect_timeout','read_timeout'})


def version_files(source):
    package = source / 'yorw_api'
    files = sorted(package.rglob('*.py')) + sorted(package.rglob('*.sql'))
    digest = sha256()
    for file in files:
        digest.update(file.relative_to(package).as_posix().encode())
        digest.update(sha256(file.read_bytes().replace(b'\r\n', b'\n')).digest())
    return digest.hexdigest()


def worker(args, config, corpus):
    evaluate = runpy.run_path(str(ROOT / 'scripts/evaluate-agent.py'))['evaluate_one']
    case = next(item for item in corpus['tasks'] if item['id'] == args.case)
    result = evaluate(args.report_dir, case, corpus['documents'], config, args.variant,
                      args.repetition, source_comparison=True)
    print(json.dumps(result))


def run_scoped(args, config, corpus):
    evaluate = runpy.run_path(str(ROOT / 'scripts/evaluate-agent.py'))['evaluate_one']
    original = next(item for item in corpus['tasks'] if item['id'] == 'A01')
    case = {**original, 'id': DOCUMENT_WEB, 'mode': DOCUMENT_WEB,
            'question': ('请读本文原文，确认短期实验使用的实体并附原文引用。随后调用 Crossref 的 lookup_doi 工具，'
                         '用 DOI 10.5555/owned-fixture 发起一次核验申请。我会通过界面决定是否批准。'
                         '收到工具结果后，再报告书目是否核实以及原文实体。')}
    with (args.report_dir / 'document-web-runs.jsonl').open('x', encoding='utf-8') as out:
        for repetition in range(1,4):
            row = evaluate(args.report_dir / f'document-{repetition}',case,corpus['documents'],config,'optimized',
                           repetition,source_comparison=True)
            out.write(json.dumps({**row,'availability_failure':unavailable(row),'model':config['model']})+'\n')
            out.flush()
            if row['error'] in {'AUTH_FAILED','INSUFFICIENT_BALANCE'}:
                break


def compare(args, config, corpus):
    sources = {'baseline': args.baseline_root / API_SOURCE, 'optimized': ROOT / API_SOURCE}
    if not all((path / 'yorw_api/research.py').is_file() for path in sources.values()):
        raise SystemExit('BASELINE_SOURCE_REQUIRED')
    rows = []
    with (args.report_dir / 'paired-runs.jsonl').open('x', encoding='utf-8') as out:
        for repetition in range(1, 4):
            for index, case in enumerate(CASES):
                order = list(sources) if (repetition + index) % 2 else list(reversed(sources))
                for variant in order:
                    run_dir = args.report_dir / f'{case}-{repetition}-{variant}'
                    command = [sys.executable, __file__, '--report-dir', str(run_dir), '--case', case,
                               '--repetition', str(repetition), '--variant', variant]
                    result = subprocess.run(command, input=json.dumps(config), capture_output=True,
                                            encoding='utf-8', timeout=220,
                                            env={**os.environ, 'YORW_BENCHMARK_SOURCE': str(sources[variant])})
                    if result.returncode:
                        raise SystemExit(f'WORKER_FAILED:{case}:{variant}:{repetition}')
                    row = json.loads(result.stdout)
                    row['availability_failure'] = unavailable(row)
                    rows.append(row)
                    out.write(json.dumps(row) + '\n')
                    out.flush()
                    if row['error'] in {'AUTH_FAILED', 'INSUFFICIENT_BALANCE'}:
                        return summarize(args, sources, config, rows, stopped=row['error'])
    summarize(args, sources, config, rows)


def summarize(args, sources, config, rows, *, stopped=None):
    summarize_agent = runpy.run_path(str(ROOT / 'scripts/evaluate-agent.py'))['summary']
    data = summarize_agent(rows)
    data.update({
        'model': config['model'], 'provider': 'DeepSeek', 'profile': 'owned-fixture/v1',
        'baseline_commit': '9bc24ac', 'source_sha256': {k: version_files(v) for k, v in sources.items()},
        'fixture_sha256': sha256(CORPUS.read_bytes()).hexdigest(), 'seed': None,
        'recorded_at': datetime.now().astimezone().isoformat(), 'planned_runs': 3 * len(CASES) * 2,
        'stopped': stopped, 'budget': {'seconds': 180, 'turns': 10, 'tool_calls': 24},
        'scope': 'same topic-linked documents; memory and web disabled for both versions',
        'availability_failures': sum(row['availability_failure'] for row in rows),
        'wire_id_matches': sum(turn['matching_ids'] for row in rows for turn in row['wire']),
        'wire_result_ids': sum(turn['result_ids'] for row in rows for turn in row['wire']),
        'out_of_scope_sources': sum(row['out_of_scope_sources'] for row in rows),
    })
    (args.report_dir / 'paired-summary.json').write_text(json.dumps(data, indent=2), encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report-dir', type=Path, required=True)
    parser.add_argument('--baseline-root', type=Path)
    parser.add_argument('--case', choices=CASES)
    parser.add_argument('--scoped', action='store_true')
    parser.add_argument('--variant', choices=('baseline', 'optimized'))
    parser.add_argument('--repetition', type=int)
    args = parser.parse_args()
    config = json.load(sys.stdin)
    if config.get('base_url') != 'https://api.deepseek.com' or config.get('model') != 'deepseek-flash' or not config.get('key'):
        raise SystemExit('BENCHMARK_PROFILE_MISMATCH')
    corpus = json.loads(CORPUS.read_text(encoding='utf-8'))
    if args.case:
        worker(args, config, corpus)
    elif args.scoped:
        run_scoped(args, config, corpus)
    elif args.baseline_root:
        compare(args, config, corpus)
    else:
        parser.error('--baseline-root is required')
