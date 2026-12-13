"""Public, keyless provider comparison. Never opens a Yorw workspace."""
import argparse
import asyncio
import json
from pathlib import Path
import re
import sys
from time import perf_counter

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services/api/src'))
from yorw_api.web_provider import Exa, public_url, error_code

class ComparisonError(Exception):
    def __init__(self,code):
        self.code=code


CASES = [
    ('Official Python 3.12 pathlib documentation',
     'https://docs.python.org/3.12/library/pathlib.html','pathlib','PurePath'),
    ('MDN Array map JavaScript reference',
     'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map','/array/map','callback'),
    ('W3C Web Content Accessibility Guidelines WCAG 2.2 specification',
     'https://www.w3.org/TR/WCAG22/','/tr/wcag22','Success Criterion'),
]


async def tavily(name,args):
    async with asyncio.timeout(20):
        async with httpx.AsyncClient(headers={'X-Tavily-Access-Mode':'keyless'},trust_env=False,
                                     follow_redirects=False,timeout=20) as client:
            async with streamable_http_client('https://mcp.tavily.com/mcp/',http_client=client) as (r,w,_):
                async with ClientSession(r,w) as session:
                    await session.initialize()
                    listed={tool.name for tool in (await session.list_tools()).tools}
                    operation='search' if name=='web_search' else 'extract'
                    tool=next((x for x in ('tavily-'+operation,'tavily_'+operation) if x in listed),None)
                    if not tool:
                        return None
                    params={'query':args['query'],'max_results':5} if name=='web_search' else {'urls':[args['url']]}
                    result=await session.call_tool(tool,params)
                    if result.isError:
                        raise RuntimeError('TAVILY_TOOL_ERROR')
                    text='\n'.join(getattr(x,'text','') for x in result.content)[:100000]
                    structured=result.structuredContent or {}
                    try:
                        decoded=json.loads(text)
                    except ValueError:
                        decoded={}
                    if isinstance(decoded,dict):
                        structured = {**structured,**decoded}
                    if (str(structured.get('code','')).startswith(('monthly_cap_reached','rate_limit'))
                            or '"code":"monthly_cap_reached' in text):
                        raise ComparisonError('TAVILY_KEYLESS_LIMIT')
                    rows=structured.get('results')
                    if name=='web_search':
                        urls=[r.get('url') for r in rows if isinstance(r,dict)] if isinstance(rows,list) else re.findall(r'^URL: (\S+)$',text,re.M)
                        return [{'url':url} for url in urls[:5]]
                    if isinstance(rows,list):
                        return next(({'url':r['url'],'text':str(r.get('raw_content',''))[:4000]}
                                     for r in rows if isinstance(r,dict) and r.get('url')==args['url']),None)
                    match=re.search(r'^URL: '+re.escape(args['url'])+r'\nRaw Content: (.+)',text,re.M|re.S)
                    return {'url':args['url'],'text':match[1][:4000]} if match else None


def comparison_code(error):
    if isinstance(error,ComparisonError):
        return error.code
    if isinstance(error, BaseExceptionGroup):
        codes = [comparison_code(part) for part in error.exceptions]
        return next((code for code in codes if code!='WEB_UNAVAILABLE'),'WEB_UNAVAILABLE')
    return error_code(error)


def attempt(call,name,args):
    start=perf_counter()
    try:
        result=call(name,args)
        code=None
    except Exception as error:
        result,code=None,comparison_code(error)
    return result,{'ms':round((perf_counter()-start)*1000,1),'error':code}


def evaluate(call):
    rows=[]
    limited=False
    for question,url,match,anchor in CASES:
        if limited:
            rows.append({'query':question,'url':url,'skipped':'TAVILY_KEYLESS_LIMIT'})
            continue
        found,search=attempt(call,'web_search',{'query':question})
        urls=[row.get('url') for row in found or []]
        valid=[u for u in urls if public_url(u)]
        search.update(returned=len(urls),valid_public_urls=len(valid),
                      expected_path_rank=next((i for i,u in enumerate(valid,1)
                                               if u.split('/')[2]==url.split('/')[2] and match in u.lower()),None))
        limited = search['error']=='TAVILY_KEYLESS_LIMIT'
        body,fetch=(None,{'skipped':'TAVILY_KEYLESS_LIMIT'}) if limited else attempt(call,'web_fetch',{'url':url})
        limited = limited or fetch.get('error')=='TAVILY_KEYLESS_LIMIT'
        text=(body or {}).get('text','')
        fetch.update(readable=bool(text.strip()),anchor_in_excerpt=anchor.casefold() in text.casefold())
        rows.append({'query':question,'url':url,'search':search,'fetch':fetch})
    return rows


if __name__=='__main__':
    from datetime import datetime
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report',required=True,type=Path)
    args=parser.parse_args()
    with args.report.open('x',encoding='utf-8') as out:
        json.dump({'recorded_at':datetime.now().astimezone().isoformat(),'credentials':'none',
                   'price_basis':'Keyless request cost 0 within service limit. Paid reference rates in development record.',
                   'Exa':evaluate(Exa().request),
                   'Tavily':evaluate(lambda *args:asyncio.run(tavily(*args)))},out,ensure_ascii=False,indent=2)
