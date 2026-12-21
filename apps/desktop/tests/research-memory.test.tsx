import React from 'react'
import {renderToStaticMarkup as render} from 'react-dom/server'
import {test,expect} from 'vitest'
import {ResearchMemoryPanel,MemoryStateBadge,memoryStateLabel,invalidReasonLabel,reconcileMemoryView,shouldSyncMemoryEvent,draftFlags,exclusionLabel} from '../src/renderer/ResearchMemory'
import {ResearchMemory as MemoryBridge} from '../src/main/research'
import type {MemoryView} from '../src/shared/status'

const baseView=():MemoryView=>({
 scope_key:'global',guide:'saved guide',entries:[],invalid_entries:[],forgotten:[],exclusions:[],events:[],documents:[],
 document_id:null,query:'',content_version:1,summary_version:0,mode:'local',guide_estimate:2,memory_limit:4000,
 markdown:'',log_markdown:'',versions:[],
 preferences:{enabled:true,daily_limit:5,cooldown_seconds:60,turn_threshold:6,event_threshold:20,input_limit:12000,version:1}
})

test('memory states expose clear labels and invalid reasons',()=>{
 expect(memoryStateLabel('user_confirmed')).toBe('用户确认')
 expect(memoryStateLabel('auto_organized')).toBe('自动整理')
 expect(memoryStateLabel('pending_review')).toBe('待核对')
 expect(memoryStateLabel('source_invalid')).toBe('来源失效')
 expect(memoryStateLabel('unknown')).toBe('自动整理')
 expect(invalidReasonLabel('event_missing')).toBe('依据事件不存在')
 expect(invalidReasonLabel('event_excluded')).toBe('依据事件已排除')
 expect(invalidReasonLabel('event_invalid')).toBe('依据事件已失效')
 expect(invalidReasonLabel('source_unavailable')).toBe('依据片段已不可用')
 const html=render(<MemoryStateBadge entry={{state:'source_invalid',invalid_reason:'event_excluded'}}/>)
 expect(html).toContain('memory-state-source_invalid')
 expect(html).toContain('data-state="source_invalid"')
 expect(html).toContain('来源失效')
 expect(html).toContain('依据事件已排除')
 const confirmed=render(<MemoryStateBadge entry={{state:'user_confirmed'}}/>)
 expect(confirmed).toContain('memory-state-user_confirmed')
 expect(confirmed).toContain('用户确认')
})

test('external refresh keeps local drafts on version or settings conflict',()=>{
 const base=baseView()
 expect(reconcileMemoryView(null,base,true)).toBe('apply')
 expect(reconcileMemoryView(base,{...base},true)).toBe('apply')
 expect(reconcileMemoryView(base,{...base,content_version:2},true)).toBe('stale')
 expect(reconcileMemoryView(base,{...base,guide:'changed elsewhere'},true)).toBe('stale')
 expect(reconcileMemoryView(base,{...base,preferences:{...base.preferences,version:2}},true)).toBe('stale')
 expect(reconcileMemoryView(base,{...base,content_version:2},false)).toBe('apply')
})

test('cross-entry sync ignores own panel and unrelated edit scopes but shares preferences',()=>{
 expect(shouldSyncMemoryEvent({panelId:'other',scopeKey:'global',kind:'edit'},'mine','global')).toBe(true)
 expect(shouldSyncMemoryEvent({panelId:'mine',scopeKey:'global',kind:'edit'},'mine','global')).toBe(false)
 expect(shouldSyncMemoryEvent({panelId:'other',scopeKey:'topic-a',kind:'edit'},'mine','global')).toBe(false)
 expect(shouldSyncMemoryEvent({panelId:'other',scopeKey:'topic-a',kind:'preferences'},'mine','global')).toBe(true)
 expect(shouldSyncMemoryEvent(null,'mine','global')).toBe(false)
})

test('draft flags separate guide preferences and correction edits',()=>{
 const view=baseView()
 expect(draftFlags(view,'saved guide',view.preferences,null,'','')).toEqual({guideDirty:false,preferencesDirty:false,correctionDirty:false,dirty:false})
 expect(draftFlags(view,'draft guide',view.preferences,null,'','')).toMatchObject({guideDirty:true,dirty:true})
 expect(draftFlags(view,'saved guide',{...view.preferences,enabled:false},null,'','')).toMatchObject({preferencesDirty:true,dirty:true})
 expect(draftFlags(view,'saved guide',view.preferences,'entry-1','changed','original')).toMatchObject({correctionDirty:true,dirty:true})
 expect(draftFlags(view,'saved guide',view.preferences,null,'orphan text','')).toMatchObject({correctionDirty:false,dirty:false})
 expect(draftFlags(null,'anything',null,null,'','')).toMatchObject({dirty:false})
})

test('exclusion label falls back to object identity',()=>{
 expect(exclusionLabel({object_kind:'event',object_id:'3',label:'活动摘要'})).toBe('活动摘要')
 expect(exclusionLabel({object_kind:'event',object_id:'3'})).toBe('event · 3')
})

const topic={id:'11111111-1111-1111-1111-111111111111',parent_id:null,title:'Owned topic',current_revision_id:'rev',version:1,created_at:'time',updated_at:'time'}

test('memory panel is a dialog in Garden and an embedded region with management filters in House',()=>{
 const overlay=render(<ResearchMemoryPanel initialScope="global" topics={[topic]} onClose={()=>{}}/>)
 expect(overlay).toContain('memory-overlay')
 expect(overlay).toContain('role="dialog"')
 expect(overlay).toContain('aria-modal="true"')
 expect(overlay).toContain('aria-label="记忆范围"')
 expect(overlay).toContain('aria-label="文献关联范围"')
 expect(overlay).toContain('aria-label="搜索研究记忆"')
 for(const text of ['背景与指引','活动记录','修订与恢复','排除管理','自动维护设置','保存指引','导出 Markdown','关闭','重新载入','内容版本','全部文献'])expect(overlay).toContain(text)
 const embedded=render(<ResearchMemoryPanel initialScope="global" topics={[topic]} embedded active showSemantic={false}/>)
 expect(embedded).toContain('memory-panel-embedded')
 expect(embedded).not.toContain('memory-overlay')
 expect(embedded).not.toContain('role="dialog"')
 expect(embedded).not.toContain('aria-modal')
 expect(embedded).not.toContain('>关闭<')
 expect(embedded).toContain('aria-label="文献关联范围"')
 expect(embedded).toContain('aria-label="搜索研究记忆"')
 expect(embedded).toContain('排除管理')
})

test('House memory page shows semantic settings above the embedded management panel without a dialog',async()=>{
 const globals=globalThis as typeof globalThis&{window?:unknown;document?:unknown;localStorage?:unknown;matchMedia?:unknown}
 globals.window=globalThis;globals.document={documentElement:{dataset:{}}};globals.localStorage={getItem:()=>null,setItem:()=>{}}
 globals.matchMedia=()=>({matches:false,addEventListener:()=>{},removeEventListener:()=>{}})
 const {House}=await import('../src/renderer/House')
 const house=render(<House page="memory" active={true}/>)
 expect(house).toContain('研究记忆语义召回')
 expect(house).toContain('aria-label="允许研究记忆语义召回"')
 expect(house).toContain('memory-panel-embedded')
 expect(house.indexOf('研究记忆语义召回')).toBeLessThan(house.indexOf('memory-panel-embedded'))
 expect(house).not.toContain('memory-overlay')
 expect(house).not.toContain('role="dialog"')
})

test('main memory view bridge forwards only bounded q and uuid document filters',async()=>{
 const paths:string[]=[]
 const bridge=new MemoryBridge({request:async(path:string)=>{paths.push(path);return {ok:true}}} as any,{} as any)
 await bridge.view('global')
 await bridge.view('global',{q:'quantum',document_id:'12345678-1234-1234-1234-123456789abc'})
 await bridge.view('global',{q:''})
 expect(paths).toEqual([
  '/v1/research-memory/global',
  '/v1/research-memory/global?q=quantum&document_id=12345678-1234-1234-1234-123456789abc',
  '/v1/research-memory/global'
 ])
 expect(()=>bridge.view('../outside')).toThrow('INVALID_INPUT')
 expect(()=>bridge.view('global',{q:'x'.repeat(201)})).toThrow('INVALID_INPUT')
 expect(()=>bridge.view('global',{document_id:'not-a-uuid'})).toThrow('INVALID_INPUT')
 expect(()=>bridge.view('global',{extra:true} as any)).toThrow('INVALID_INPUT')
})
