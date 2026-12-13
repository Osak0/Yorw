import React,{useState} from 'react'
import type {MemoryRecallItem,ResearchSource} from '../shared/status'

export function ResearchRecall({items,onChange,onSource}:{items:MemoryRecallItem[];onChange:()=>void;onSource:(source:ResearchSource)=>void}){
 const [editing,setEditing]=useState<MemoryRecallItem|null>(null)
 const [text,setText]=useState('')
 const [busy,setBusy]=useState(false)
 const [notice,setNotice]=useState('')
 async function update(item:MemoryRecallItem,action:'forget'|'correct'){
  if(busy)return
  if(action==='forget'&&!window.confirm('排除此条背景及相同依据的后续召回？历史记录会保留。'))return
  setBusy(true)
  try{
   const view=await window.yorw.researchMemory.view(item.scope)
   if(!view.ok){setNotice('记忆来源当前不可用。');return}
   const args=item.kind==='entry'?{entry_id:item.id}:{source_kind:'event',source_id:String(item.event_ids[0])}
   const result=await window.yorw.researchMemory.edit({scope_key:item.scope,version:view.value.content_version,
    action,...args,...(action==='correct'?{text:text.trim()}: {})})
   if(result.ok){setEditing(null);setNotice('未来召回将使用更新后的记忆。');onChange()}
   else setNotice('未保存。记忆可能已变化，请重新打开会话核对。')
  }catch{setNotice('记忆更新失败，请重试。')}
  finally{setBusy(false)}
 }
 if(!items.length)return notice?<p role="status">{notice}</p>:null
 return <details className="research-recall">
  <summary>本轮召回的研究背景（{items.length}）</summary>
  <p>供理解研究背景。论文结论仍应核对原文。</p>
  {items.map(item=><section key={item.id}>
   <p className="research-web-argument">{item.text}</p>
   <small>{item.scope==='global'?'全局':'专题'} · {item.event_ids.length?'依据事件 '+item.event_ids.join('、'):'用户维护'}</small>
   {!!item.sources?.length&&<details><summary>查看依据原文</summary>
    {item.sources.map((source,index)=><p key={index}><button onClick={()=>onSource(source)}>{source.title}</button> {source.text.slice(0,220)}</p>)}
   </details>}
   {editing?.id===item.id?<div>
    <textarea aria-label="纠正此次召回的背景" value={text} onChange={e=>setText(e.target.value)} maxLength={2000}/>
    <button disabled={busy||!text.trim()} onClick={()=>void update(item,'correct')}>保存纠正</button>
    <button disabled={busy} onClick={()=>setEditing(null)}>取消</button>
   </div>:<button disabled={busy} onClick={()=>{setEditing(item);setText(item.text)}}>纠正召回</button>}
   <button disabled={busy} onClick={()=>void update(item,'forget')}>忘记此条召回</button>
  </section>)}
  {notice&&<p role="status">{notice}</p>}
 </details>
}
