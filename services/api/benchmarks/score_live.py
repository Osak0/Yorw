"""Offline score of authorized metadata_live.py completions. No network or key."""
import json
import re
import sys
from pathlib import Path
from statistics import median

from metadata import GOLD, cases, norm


def parse(raw):
    try:
        answer=json.loads(re.sub(r'^```(?:json)?\s*|\s*```$', '', raw.strip()))
        return answer if isinstance(answer,dict) else {}
    except ValueError:
        return {}


def score(root):
    cached={g:[json.loads(line) for line in (root/f'{g}.jsonl').read_text('utf8').splitlines()] for g in 'AB'}
    report={}
    for group in 'ABC':
        rows=[]
        for n,(kind,i,query,expected) in enumerate(cases(),1):
            raw=json.loads((root/'live'/f'{n:02}-{group}.json').read_text('utf8'))
            assert raw['n']==n and raw['group']==group and raw['status']!='started'
            answer=parse(raw.get('answer',''))
            source=raw['cache']
            records=cached[source][n-1].get('results',[]) if source else []
            evidence=norm(json.dumps(records,ensure_ascii=False))
            row={k:v for k,v in raw.items() if k!='answer'}
            row.update(kind=kind,valid=bool(answer),preferred=raw['action']==expected)
            if kind!='route':
                claims={k:str(answer[k]) for k in ('doi','title','year','first_author','venue')
                        if answer.get(k) not in (None,'','unknown','null')}
                # A repeated question field does not establish independent corroboration.
                novel={k:v for k,v in claims.items() if norm(v) not in norm(query)}
                row['novel']=len(novel)
                row['unmatched']=[k for k,v in novel.items() if norm(v) not in evidence]
                if i is not None:
                    truth=GOLD[i]
                    for k in ('title','year','venue','first_author','doi'):
                        target=truth['authors'][0] if k=='first_author' else truth[k]
                        row[k]=(claims.get(k,'').casefold()==target if k=='doi'
                                else norm(claims.get(k,''))==norm(target))
                    row['verified']=row['doi'] and any(truth['doi'] in
                        (str(rec.get('doi',''))+' '+str(rec.get('url',''))).casefold() for rec in records)
            rows.append(row)
        summary={k:sum(r[k] for r in rows) for k in ('calls','input','output','valid','reported','preferred')}
        summary.update(ms_median=median(r['ms'] for r in rows),cache_hits=sum(bool(r['cache']) for r in rows),
                       unmatched=sum(len(r.get('unmatched',[])) for r in rows),novel=sum(r.get('novel',0) for r in rows))
        for kind in ('doi','title','keywords','mismatch'):
            summary[kind]={k:sum(r[k] for r in rows if r['kind']==kind) for k in
                           ('verified','doi','title','year','first_author','venue')}
        summary['routing_only']=sum(r['preferred'] for r in rows if r['kind']=='route')
        report[group]={'summary':summary,'rows':rows}
        print(group,summary)
    return report


if __name__=='__main__':
    Path(sys.argv[2]).write_text(json.dumps(score(Path(sys.argv[1])),indent=2)+'\n',encoding='utf8')
