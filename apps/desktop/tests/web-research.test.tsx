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
