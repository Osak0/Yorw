"""Read-only Research Metadata MCP. No workspaces, credentials or arbitrary endpoints."""
import asyncio
import json
import re
import threading
import time
import unicodedata
from email.utils import parsedate_to_datetime
from urllib.parse import quote, unquote

import httpx
from mcp import types
from mcp.server.lowlevel import Server
from mcp.shared.memory import create_connected_server_and_client_session

from .library import now
from .providers import ProbeError
from .tool_errors import ToolFault
from .web_provider import error_code

YEAR = {'type':'integer','minimum':1000,'maximum':9999}
PAPERS = {
    'search_papers': ('Search Crossref bibliographic metadata by public title or keywords. Not full text.',
        {'query':{'type':'string','minLength':1,'maxLength':250},'year_from':YEAR,'year_to':YEAR,
         'limit':{'type':'integer','minimum':1,'maximum':10,'default':5}}),
    'lookup_doi': ('Verify one DOI in Crossref. A missing record does not disprove publication.',
        {'doi':{'type':'string','maxLength':300}})
}


def schema(name):
    fields = PAPERS[name][1]
    return {'type':'object','properties':fields,'additionalProperties':False,'required':[next(iter(fields))]}


def doi_value(value):
    if not isinstance(value,str) or len(value)>300:
        return None
    value = value.strip().lower()
    if value.startswith('https://doi.org/'):
        value = unquote(value[16:]).lower()
    if re.fullmatch(r'10\.[0-9]{4,9}/[-._;()/:a-z0-9+]+',value) and not any(
            part in ('','.','..') for part in value.split('/')):
        return value
    return None


def validate(name,args):
    if not isinstance(args,dict) or args.keys()-PAPERS[name][1].keys():
        raise ToolFault('INVALID_ARGUMENT',field='arguments',expected='declared fields only')
    if name=='lookup_doi':
        doi=doi_value(args.get('doi'))
        if not doi:
            raise ToolFault('INVALID_ARGUMENT',field='doi',expected='10.1234/example or https://doi.org/10.1234/example')
        return {'doi':doi}
    q=args.get('query')
    if not isinstance(q,str) or not 1<=len(q)<=250 or not q.strip() or any(unicodedata.category(c).startswith('C') for c in q):
        raise ToolFault('INVALID_ARGUMENT',field='query',expected='short public search terms')
    for key,low,high in [('year_from',1000,9999),('year_to',1000,9999),('limit',1,10)]:
        if key in args and (type(args[key]) is not int or not low<=args[key]<=high):
            raise ToolFault('INVALID_ARGUMENT',field=key,expected=f'integer {low}..{high}')
    if args.get('year_from',1000)>args.get('year_to',9999):
        raise ToolFault('INVALID_ARGUMENT',field='year_to',expected='not before year_from')
    return {**args,'limit':args.get('limit',5)}


def clean(value):
    if isinstance(value,list):
        value=next(iter(value),None)
    return (' '.join(value.split())[:400] or None) if isinstance(value,str) else None


def normalize(row):
    if not isinstance(row,dict):
        raise ProbeError('WEB_PROTOCOL')
    doi=doi_value(row.get('DOI'))
    authors=[]
    for author in (row.get('author') or [])[:50]:
        if isinstance(author,dict):
            text=clean(author.get('name')) or clean(' '.join(filter(None,[clean(author.get(k)) for k in ('given','family')])))
            if text:
                authors.append(text)
    year=None
    for field in ('published','issued','published-print','published-online'):
        try:
            number=row[field]['date-parts'][0][0]
            if type(number) is int and 1000<=number<=9999:
                year=number
                break
        except (KeyError,IndexError,TypeError):
            continue
    count = row.get('is-referenced-by-count')
    return {'provider':'Crossref','kind':'metadata','title':clean(row.get('title')),
            'authors':authors or None,'authors_truncated':len(row.get('author') or [])>50,
            'year':year,'venue':clean(row.get('container-title')),'doi':doi,
            'work_type':clean(row.get('type')),'accessed_at':now(),
            'citation_count':count if type(count) is int and count>=0 else None,
            'citation_count_scope':'Crossref registered references for this DOI',
            'url':'https://doi.org/'+quote(doi,safe='/') if doi else None}


def unpack(name,args,message):
    if name=='lookup_doi':
        work=normalize(message)
        if work['doi']!=args['doi']:
            raise ProbeError('WEB_PROTOCOL')
        return [work]
    rows=message.get('items') if isinstance(message,dict) else None
    if not isinstance(rows,list):
        raise ProbeError('WEB_PROTOCOL')
    seen=set()
    result=[]
    for raw in rows[:args['limit']]:
        work=normalize(raw)
        if work['doi'] and work['doi'] in seen:
            continue
        seen.add(work['doi'])
        result.append(work)
    return result


_lock=threading.Lock()
_next=0.0


def cooldown(headers,status):
    delay=1.0
    try:
        delay=max(delay,float(headers['x-rate-limit-interval'].rstrip('s'))/max(1,int(headers['x-rate-limit-limit'])))
    except (KeyError,ValueError):
        pass
    retry=headers.get('retry-after','60' if status==429 else '0')
    try:
        return max(delay,float(retry))
    except ValueError:
        try:
            return max(delay,parsedate_to_datetime(retry).timestamp()-time.time())
        except (ValueError,TypeError,OverflowError):
            return max(delay,60)


def fetch(name,args,check):
    global _next
    url='https://api.crossref.org/works'
    params={}
    if name=='lookup_doi':
        url+='/'+quote(args['doi'],safe='/')
    else:
        params={'query.bibliographic':args['query'],'rows':args['limit']}
        filters=[f'{side}-pub-date:{args[key]}' for key,side in [('year_from','from'),('year_to','until')] if key in args]
        if filters:
            params['filter']=','.join(filters)
    with _lock:
        wait=_next-time.monotonic()
        if wait>2:
            raise ProbeError('WEB_RATE_LIMIT')
        if wait>0:
            time.sleep(wait)
        check()
        _next=time.monotonic()+1
        with httpx.stream('GET',url,params=params,headers={'User-Agent':'Yorw/1.0.0 (research metadata)'},
                          trust_env=False,follow_redirects=False,timeout=10) as response:
            _next=time.monotonic()+cooldown(response.headers,response.status_code)
            if response.status_code==404 and name=='lookup_doi':
                return {'state':'not_indexed','items':[]}
            response.raise_for_status()
            data=bytearray()
            for chunk in response.iter_bytes(65536):
                check()
                data.extend(chunk)
                if len(data)>4_000_000:
                    raise ProbeError('WEB_PROTOCOL')
            items=unpack(name,args,json.loads(data)['message'])
            return {'state':'ok' if items else 'empty','items':items}


class Crossref:
    def request(self,name,args,check):
        try:
            return asyncio.run(self._request(name,args,check))
        except Exception as exc:
            raise ProbeError(error_code(exc)) from None

    async def _request(self,name,args,check):
        # One session carries exactly one approved call. No external MCP listener.
        server=Server('Yorw Research Metadata')
        used=False

        @server.list_tools()
        async def listing():
            return [types.Tool(name=n,description=v[0],inputSchema=schema(n)) for n,v in PAPERS.items()]

        @server.call_tool()
        async def dispatch(tool,arguments):
            nonlocal used
            if used or tool!=name or validate(tool,arguments)!=args:
                return {'error':'WEB_APPROVAL_EXPIRED'}
            used=True
            try:
                return await asyncio.to_thread(fetch,tool,args,check)
            except Exception as exc:
                return {'error':error_code(exc)}

        async with asyncio.timeout(16):
            async with create_connected_server_and_client_session(server) as client:
                result=await client.call_tool(name,args)
                value=result.structuredContent
                if result.isError or not value:
                    raise ProbeError('WEB_PROTOCOL')
                if 'error' in value:
                    raise ProbeError(value['error'])
                return value
