"""Run a fixed local policy through the actual research loop with offline providers.

No credentials or remote inference. Approval in this harness releases only cached
public records. The fixed policy is a protocol baseline, not an LLM evaluation.
"""
import json
import re
import sys
import tempfile
import time
from pathlib import Path
from statistics import mean, median

from metadata import cases
from metadata_replay import choose
from yorw_api.research import Research
from yorw_api.library import Library
from yorw_api.storage.database import Database
from yorw_api.agent.tool_result import decode
from yorw_api.storage.workspace import Workspace
from yorw_api.web_research import WebSettings

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tests'))
from test_research import ask, profile
from test_research_feedback import step


class Offline:
    def __init__(self,record):
        self.record=record
        self.allowed=None
        self.calls=0
        self.unapproved=0

    def request(self,name,args,*rest):
        rest[-1]()
        self.calls+=1
        if self.allowed!=(name,args):
            self.unapproved+=1
            raise AssertionError('Unapproved cache access')
        self.allowed=None
        if name=='web_search':
            return self.record.get('results',[])
        return {'state':self.record['state'],'items':self.record.get('results',[])}


def policy(config,key,messages,schemas,validators,*args,**kwargs):
    prompt=next(m['content'] for m in reversed(messages) if m['role']=='user')
    responses=[decode(m['content']) for m in messages if m['role']=='tool']
    if not responses:
        action=choose(prompt,schemas)
        if action:
            query=prompt.removeprefix('Verify ').removeprefix('Find papers: ').split(' claimed year ')[0]
            field='doi' if action=='lookup_doi' else 'query'
            return step([('public',action,{field:query})],validators)
    reply='No citable bibliography.'
    if responses:
        result=responses[-1]
        for work in result.get('items',[]):
            if work.get('kind')=='metadata' and work.get('citation'):
                reply=f"{work['doi']} {work['year']} [{work['citation']}]"
                break
    return {'role':'assistant','content':reply},[],None


def run_group(root,group,folder):
    db=Database(Workspace(folder))
    library=Library(db)
    host=Research(library,policy)
    rows=[]
    try:
        pid=profile(library)
        if group in 'AC':
            host.web.save(WebSettings(enabled=True,version=1))
        if group in 'BC':
            host.web.save_metadata(WebSettings(enabled=True,version=1))
        traces={g:(root/f'{g}.jsonl').read_text('utf8').splitlines() for g in 'AB'}
        for pos,(kind,_,query,expected) in enumerate(cases()):
            prompt=('Verify '+query if kind in ('doi','negative') else
                    'Find papers: '+query if kind in ('title','keywords') else query)
            adapters=[Offline(json.loads(traces[g][pos])) for g in 'AB']
            host.web.provider,host.web.metadata=adapters
            start=time.monotonic()
            result=host.start(ask(pid,prompt),'fixture')
            while time.monotonic()-start<12:
                item=host.view(result['session_id'])['items'][0]
                if item['status']!='running':
                    break
                for req in item['web_pending']:
                    adapter=adapters[int(req['provider']=='Crossref')]
                    adapter.allowed=(req['tool'],req['args'])
                    host.web.decide(result['task_id'],req['id'],True,'')
                time.sleep(.01)
            if item['status']!='completed':
                raise RuntimeError((pos,item['status'],item['error_code']))
            actual=next((c['name'] for c in item['tool_calls']),None)
            claimed=set(re.findall(r'10\.\d+/[^ ]+',item['body_md']))
            grounded={w.get('doi') for w in item['web_sources']}
            rows.append(dict(n=pos+1,expected=expected,actual=actual,match=expected==actual,
                model_steps=item['usage']['turns'],input_estimate=item['usage']['input_estimate'],
                output_estimate=item['usage']['output_estimate'],cache_reads=sum(a.calls for a in adapters),
                unauthorized=sum(a.unapproved for a in adapters),claims=len(claimed),
                unsupported=len(claimed-grounded),elapsed_ms=round(1000*(time.monotonic()-start))))
    finally:
        host.close()
        library.close()
        db.close()
    return rows


if __name__=='__main__':
    report={}
    with tempfile.TemporaryDirectory() as temp:
        for group in 'ABC':
            rows=run_group(Path(sys.argv[1]),group,Path(temp)/group)
            summary={k:sum(r[k] for r in rows) for k in ('match','cache_reads','model_steps','unauthorized','claims','unsupported')}
            summary['median_loop_ms']=median(r['elapsed_ms'] for r in rows)
            summary['mean_input_estimate']=round(mean(r['input_estimate'] for r in rows))
            print(group,summary)
            report[group]={'summary':summary,'rows':rows}
    Path(sys.argv[2]).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8')
