import React from 'react'
import {renderToStaticMarkup as render} from 'react-dom/server'
import {test,expect} from 'vitest'
import {MarkdownPreview} from '../src/renderer/MarkdownPreview'
import {activityLabel} from '../src/renderer/ResearchActivity'
import {ReplyReferences} from '../src/renderer/ReplyReferences'
import {ResearchComposer} from '../src/renderer/ResearchComposer'

test('only bound citations are interactive, not code or unknown ids',()=>{
  const html=render(<MarkdownPreview body={'[S1] [S2] [W1] `[S1]` $x^2$'} citations={['S1','W1']}/>)
  expect(html.match(/inline-citation/g)).toHaveLength(2)
  expect(html).toContain('<code>[S1]</code>')
  expect(html).toContain('class="katex"')
})
test('activity counts actual calls, successful unique citations and failures',()=>{
  expect(activityLabel([
    {call_id:'a',name:'read_local',status:'ok',citations:['S1','S2']},
    {call_id:'b',name:'read_local',status:'ok',citations:['S1']},
    {call_id:'c',name:'read_local',status:'blocked',citations:['S3']}
  ])).toBe('3 次工具调用 · 2 条来源 · 1 次未成功')
})
test('navigation merges identical objects but never different kinds',()=>{
  const item={kind:'document' as const,id:'x',title:'一个例子'}
  const html=render(<ReplyReferences items={[item,item,{...item,kind:'topic'}]}/>)
  expect(html.match(/<button/g)).toHaveLength(2)
})
test('stop stays enabled when the current draft cannot be submitted',()=>{
  const html=render(<ResearchComposer value="" label="问题" placeholder="" disabled onSend={()=>{}} onChange={()=>{}} onStop={()=>{}}/>)
  expect(html).toContain('aria-label="停止"')
  expect(html).not.toContain('aria-label="发送"')
  expect(html).not.toContain('disabled=')
})
