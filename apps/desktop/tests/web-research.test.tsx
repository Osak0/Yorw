import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect,test,vi} from 'vitest'
import {Research} from '../src/main/research'
import type {Backend} from '../src/main/backend'
import type {Providers} from '../src/main/providers'
import type {ResearchTask} from '../src/shared/status'
import {ResearchWebPanel} from '../src/renderer/WebResearch'

const task='12345678-1234-4234-8234-123456789abc'
const approval='23456789-1234-4234-8234-123456789abc'

test('only approval reads the Exa key and the renderer cannot set tool parameters',async()=>{
 const request=vi.fn(async()=>({ok:true}))
 const webCredentials=vi.fn(async()=>'owned-test-key')
 const bridge=new Research({request} as unknown as Backend,{webCredentials} as unknown as Providers)
 await bridge.decideWeb({task_id:task,id:approval,approved:false})
 expect(webCredentials).not.toHaveBeenCalled()
 expect(request).toHaveBeenLastCalledWith(`/v1/research/tasks/${task}/web/${approval}`,'POST',{approved:false},undefined)
 await bridge.decideWeb({task_id:task,id:approval,approved:true})
 expect(request).toHaveBeenLastCalledWith(`/v1/research/tasks/${task}/web/${approval}`,'POST',{approved:true},'owned-test-key')
 await expect(bridge.decideWeb({task_id:task,id:'../escape',approved:true})).rejects.toThrow('INVALID_INPUT')
 expect(webCredentials).toHaveBeenCalledTimes(1)
})

test('approval shows exact escaped arguments, and only cited fetched sources have cards',()=>{
 const view={id:task,status:'running',body_md:'Use [W1].',web_pending:[
  {id:approval,task_id:task,provider:'Exa',tool:'web_search',args:{query:'<private input>'}},
 ],web_sources:[
  {citation:'W1',title:'Verified web content',url:'https://example.org/a',domain:'example.org',accessed_at:'2026-12-13T01:00:00Z',text:'Original'},
  {citation:'W2',title:'Uncited content',url:'https://example.org/b',domain:'example.org',accessed_at:'2026-12-13T01:00:00Z',text:'Original'}
 ]} as ResearchTask
 const html=renderToStaticMarkup(<ResearchWebPanel task={view} onDecision={()=>{}}/>)
 expect(html).toContain('&lt;private input&gt;')
 expect(html).toContain('Exa')
 expect(html).toContain('批准此请求')
 expect(html).toContain('Verified web content')
 expect(html).not.toContain('Uncited content')
})

test('metadata approval never requests an Exa credential',async()=>{
 const request=vi.fn(async()=>({ok:true}))
 const webCredentials=vi.fn()
 const bridge=new Research({request} as unknown as Backend,{webCredentials} as unknown as Providers)
 await bridge.decideWeb({task_id:task,id:approval,approved:true,provider:'Crossref'})
 expect(webCredentials).not.toHaveBeenCalled()
 expect(request).toHaveBeenCalledWith('/v1/research/tasks/'+task+'/web/'+approval,'POST',{approved:true},undefined)
})

test('bibliography displays unknown fields and cannot masquerade as primary evidence',()=>{
 const item={citation:'W10',kind:'metadata',doi:'10.1234/test',title:null,domain:'doi.org',accessed_at:'2020-01-01'}
 const value={body_md:'Test [W10]',web_sources:[item]} as unknown as ResearchTask
 const html=renderToStaticMarkup(<ResearchWebPanel task={value} onDecision={()=>{}}/>)
 expect(html).toContain('非原文证据')
 expect(html).toContain('作者未知')
 expect(html).toContain('10.1234/test')
})

test('automatic access keeps Exa credentials out of the task and skips them for a local selection',async()=>{
 const request=vi.fn()
 const access=vi.fn(async()=>({version:7,key:'fixture-exa-key'}))
 const providers={researchCredentials:async()=>({profile_id:task,config_version:1,key:'model-key'})}
 const service=new Research({request} as unknown as Backend,providers as unknown as Providers,access)
 const input={request_id:task,scope:{mode:'workspace' as const},question:'test',selected_document_ids:[approval]}
 await service.ask({...input,web_providers:['Crossref']})
 expect(access).not.toHaveBeenCalled()
 expect(request).toHaveBeenLastCalledWith('/v1/research/ask','POST',expect.objectContaining(input),'model-key',undefined,{version:0,key:''})
 await service.ask({...input,web_providers:['Exa'],skill:{name:'review',instructions:'check evidence'}})
 expect(access).toHaveBeenCalledOnce()
 const last=request.mock.calls.at(-1)!
 expect(last[5]).toEqual({version:7,key:'fixture-exa-key'})
 expect(last[2].skill.name).toBe('review')
 expect(JSON.stringify(last[2])).not.toContain('fixture-exa-key')
})
