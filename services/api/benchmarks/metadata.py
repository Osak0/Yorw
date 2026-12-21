"""Public adapter benchmark. Explicit --public permits only the fixed cases below."""
import argparse
import json
import re
import time
from pathlib import Path
from yorw_api.crossref import Crossref, validate
from yorw_api.web_provider import Exa
from yorw_api.providers import ProbeError
from yorw_api.tool_errors import ToolFault

GOLD=json.loads(Path(__file__).with_name('acl_gold.json').read_text('utf8'))
KEYWORDS=['glove global word vectors','siamese sentence bert embeddings',
          'deep contextualized representations peters','bidirectional transformers devlin pretraining',
          'automatic evaluation translation bleu','rare word translation subword sennrich']


def cases():
    for i,g in enumerate(GOLD):
        yield 'doi',i,g['doi'],'lookup_doi'
    for kind in ('title','keywords'):
        for i,g in enumerate(GOLD[:6]):
            yield kind,i,g['title'] if kind=='title' else KEYWORDS[i],'search_papers'
    for i,g in enumerate(GOLD[:4]):
        yield 'mismatch',i,f"Verify {g['doi']} claimed year {g['year']+5}",'lookup_doi'
    for value in ('10.0000/yorw-unregistered-7e','10.invalid','not-a-doi'):
        yield 'negative',None,value,'lookup_doi'
    yield 'route',None,'Find my local notes on BERT','search_local'
    yield 'route',None,'Find the BERT project website','web_search'
    yield 'route',3,'Find BERT DOI and publication year','search_papers'


def norm(s):
    return re.sub(r'\W+','',str(s).casefold())


def matches(row,gold):
    # Same observable fields for both engines. Do not reward mere mentions in snippets.
    url=row.get('url') or ''
    title=norm(row.get('title') or '')
    return (row.get('doi')==gold['doi'] or url.lower()=='https://doi.org/'+gold['doi']
            or url.rstrip('/').removesuffix('.pdf')==gold['truth'].rstrip('/')
            or title in (norm(gold['title']),norm(gold['title'])+'aclanthology'))


def measure(result,gold):
    if not gold:
        return {}
    items=result.get('items',[])[:5]
    for rank,row in enumerate(items,1):
        if matches(row,gold):
            return {'hit':1,'rr':1/rank,'doi':int(row.get('doi')==gold['doi']),
                    **{key:int(norm(row.get(key))==norm(gold[key])) for key in ('authors','year','venue')}}
    return dict.fromkeys(['hit','rr','doi','authors','year','venue'],0)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--public',choices=['A','B'],required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    cache={}
    with args.output.open('x',encoding='utf8') as log:
        for kind,i,query,tool in cases():
            gold=GOLD[i] if i is not None else None
            row=dict(kind=kind,index=i,query=query,expected=tool,group=args.public)
            start=time.monotonic()
            if kind=='route':
                result={'state':'requires_agent'}
            else:
                name='web_search' if args.public=='A' else tool
                value=gold['doi'] if gold and kind=='mismatch' else query
                key=(name,value)
                row['reused']=key in cache
                if key not in cache:
                    try:
                        if name=='web_search':
                            result={'state':'ok','items':Exa().request(name,{'query':value})}
                        else:
                            payload=validate(name,{'doi' if name=='lookup_doi' else 'query':value})
                            result=Crossref().request(name,payload,lambda:None)
                    except (ProbeError,ToolFault) as error:
                        result={'state':error.code}
                    cache[key]=result
                result=cache[key]
            row.update(state=result['state'],elapsed_ms=round(1000*(time.monotonic()-start),1))
            if result['state']=='ok':
                row.update(measure(result,gold))
                row['results']=[{k:v for k,v in item.items() if k not in ('summary','text')} for item in result['items']]
            print(json.dumps(row,ensure_ascii=False),file=log,flush=True)
            if args.public=='A':
                time.sleep(1)


if __name__=='__main__':
    main()
