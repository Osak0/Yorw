"""Fixed external MCP endpoint and allowlisted result extraction."""
import asyncio
import ipaddress
import re
from urllib.parse import urlsplit

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from .providers import ProbeError

TOOLS = {'web_search':'web_search_exa','web_fetch':'web_fetch_exa'}
ENDPOINT = 'https://mcp.exa.ai/mcp?tools=web_search_exa,web_fetch_exa'
TIMEOUT = 20
MAX_BODY = 4000
RESULTS = 5


def public_url(value):
    """Accept conventional public web URLs. The Host never requests these URLs itself."""
    if not isinstance(value,str) or not 1 <= len(value) <= 1500 or re.search(r'[\s\\\x00-\x1f\x7f]',value):
        return False
    try:
        value.encode('ascii')
        url = urlsplit(value)
        name = url.hostname or ''
        if (url.scheme not in ('https','http') or url.username is not None or url.password is not None or
                url.port is not None or url.fragment or not re.fullmatch(r'[a-z0-9-]+(?:\.[a-z0-9-]+)+',name) or
                not re.fullmatch(r'[a-z]{2,63}|xn--[a-z0-9-]+',name.rsplit('.',1)[-1]) or
                name.endswith(('.localhost','.local','.internal','.test','.invalid','.onion'))):
            return False
        try:
            ipaddress.ip_address(name)
            return False
        except ValueError:
            return True
    except (ValueError,UnicodeError):
        return False


def search_rows(result):
    data = result.structuredContent or {}
    rows = data.get('results')
    if not isinstance(rows,list):
        rows = []
        for block in result.content[:10]:
            text = getattr(block,'text','')[:60000]
            for part in text.split('\n\n---\n\n')[:RESULTS]:
                match = re.match(r'^Title: ([^\n]+)\nURL: ([^\n]+)\n',part)
                if match:
                    rows.append({'title':match[1],'url':match[2],'text':part[match.end():]})
    items = []
    for row in rows[:RESULTS]:
        if not isinstance(row,dict) or not public_url(row.get('url')):
            continue
        raw = row.get('highlights')
        summary = '\n'.join(part for part in raw[:4] if isinstance(part,str)) if isinstance(raw,list) else row.get('text')
        items.append({'url':row['url'],'title':str(row.get('title') or urlsplit(row['url']).hostname)[:240],
                      'summary':summary[:500] if isinstance(summary,str) else ''})
    return items


def fetch_row(result,url):
    rows = (result.structuredContent or {}).get('results')
    if isinstance(rows,list):
        for row in rows:
            if isinstance(row,dict) and row.get('url')==url and isinstance(row.get('text'),str) and row['text'].strip():
                return {'url':url,'title':str(row.get('title') or urlsplit(url).hostname)[:240],'text':row['text'][:MAX_BODY]}
    for content in result.content[:3]:
        match = re.match(r'^# ([^\n]+)\nURL: ([^\n]+)\n(?:Published: [^\n]*\n)?(?:Author: [^\n]*\n)?\n(.+)',
                         getattr(content,'text','')[:16000],re.S)
        if match and match[2] == url and match[3].strip():
            return {'url':url,'title':match[1][:240],'text':match[3][:MAX_BODY]}
    return None


def error_code(error):
    if isinstance(error,ProbeError):
        return error.code
    if isinstance(error,BaseExceptionGroup):
        codes = [error_code(part) for part in error.exceptions]
        return next((code for code in codes if code!='WEB_UNAVAILABLE'),'WEB_UNAVAILABLE')
    if isinstance(error,httpx.HTTPStatusError):
        return {401:'WEB_AUTH',403:'WEB_AUTH',429:'WEB_RATE_LIMIT'}.get(error.response.status_code,'WEB_UNAVAILABLE')
    if isinstance(error,(TimeoutError,httpx.TimeoutException)):
        return 'WEB_TIMEOUT'
    return 'WEB_UNAVAILABLE'


class Exa:
    def request(self,name,args,key='',check=lambda:None):
        try:
            return asyncio.run(self._request(name,args,key,check))
        except Exception as error:
            raise ProbeError(error_code(error)) from None

    async def _request(self,name,args,key,check):
        check()
        async with asyncio.timeout(TIMEOUT):
            async with httpx.AsyncClient(headers={'x-api-key':key} if key else {},
                                         trust_env=False,follow_redirects=False,timeout=TIMEOUT) as client:
                async with streamable_http_client(ENDPOINT,http_client=client) as (read,write,_):
                    async with ClientSession(read,write) as session:
                        await session.initialize()
                        check()
                        if name == 'check':
                            listed = await session.list_tools()
                            if set(t.name for t in listed.tools) != set(TOOLS.values()):
                                raise ProbeError('WEB_PROTOCOL')
                            return {'ok':True}
                        payload = ({'query':args['query'],'numResults':RESULTS} if name=='web_search'
                                   else {'urls':[args['url']],'maxCharacters':MAX_BODY})
                        result = await session.call_tool(TOOLS[name],payload)
                        check()
                        if result.isError:
                            message = ' '.join(getattr(part,'text','')[:500] for part in result.content[:3]).lower()
                            if re.search(r'\b429\b|rate.limit',message):
                                raise ProbeError('WEB_RATE_LIMIT')
                            if re.search(r'\b(401|403)\b|invalid api key|unauthori',message):
                                raise ProbeError('WEB_AUTH')
                            raise ProbeError('WEB_PAGE_UNAVAILABLE' if name=='web_fetch' else 'WEB_UNAVAILABLE')
                        return search_rows(result) if name=='web_search' else fetch_row(result,args['url'])
