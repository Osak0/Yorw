"""Fixed lexical tool-choice baseline. Reuses public responses, never calls an LLM."""
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from statistics import mean,median

from metadata import GOLD, cases, measure
from yorw_api.agent.policy import estimate_tokens
from yorw_api.tool_registry import ToolRegistry
from yorw_api.web_research import WebTask


def descriptions(group):
    names={'web_search','web_fetch','lookup_doi','search_papers'}
    if group=='A':
        names-={'lookup_doi','search_papers'}
    if group=='B':
        names-={'web_search','web_fetch'}
    registry=ToolRegistry()
    WebTask.register(SimpleNamespace(versions=sorted(names)),registry)
    return [spec.schema() for spec in registry.specs.values()]


def choose(question,schemas):
    names=[s['function']['name'] for s in schemas]
    if 'local notes' in question:
        return 'search_local'
    if 'website' in question:
        return 'web_search' if 'web_search' in names else None
    if 'search_papers' not in names:
        return 'web_search'
    return 'lookup_doi' if question.startswith('Verify ') else 'search_papers'


def run(root):
    data={g:[json.loads(l) for l in (root/f'{g}.jsonl').read_text('utf8').splitlines()] for g in 'AB'}
    tasks=list(cases())
    assert len(tasks)==30
    report={}
    for group in 'ABC':
        schemas=descriptions(group)
        output=[]
        for pos,(kind,i,query,expected) in enumerate(tasks):
            question=('Verify '+query if kind in ('doi','negative') else
                      'Find papers: '+query if kind in ('title','keywords') else query)
            action=choose(question,schemas)
            result={'n':pos+1,'kind':kind,'action':action,'expected':expected}
            if kind!='route':
                provider='A' if action=='web_search' else 'B'
                row=data[provider][pos]
                assert row['query']==query and row['index']==i
                result.update(state=row['state'])
                if group!='C' and not row['reused'] and row['state']!='INVALID_ARGUMENT':
                    result['adapter_ms']=row['elapsed_ms']
                if i is not None:
                    result.update(measure({'items':row.get('results',[])},GOLD[i]))
            output.append(result)
        timings=[r['adapter_ms'] for r in output if 'adapter_ms' in r]
        summary={'schema_estimate':estimate_tokens(schemas),'requests':len(timings),
                 'median_adapter_ms':median(timings) if timings else None,
                 'route_matches':sum(r['action']==r['expected'] for r in output)}
        for kind in ['doi','title','keywords','mismatch']:
            subset=[r for r in output if r['kind']==kind]
            summary[kind]={k:round(mean(r[k] for r in subset),4) for k in ('hit','rr','doi','authors','year','venue')}
        print(group,summary)
        report[group]={'summary':summary,'cases':output,'tools':schemas}
    return report


if __name__=='__main__':
    print('Offline lexical baseline, not model quality.')
    Path(sys.argv[2]).write_text(json.dumps(run(Path(sys.argv[1])),ensure_ascii=False,indent=2)+'\n',encoding='utf8')
