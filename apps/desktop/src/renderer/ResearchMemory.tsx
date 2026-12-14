import type {MemorySemantic} from '../shared/status'
import React,{useEffect,useRef,useState} from 'react'
import type {MemoryView,MemoryPreferences,ResearchMemoryBridge,Topic} from '../shared/status'
import {MarkdownPreview} from './MarkdownPreview'
const error=(code:string)=>({MEMORY_CONFLICT:'研究记忆已变化，请重新载入后修改。',CONFIG_CONFLICT:'设置已变化，请重新载入。',GUIDE_TOO_LONG:'研究指引过长，请缩短后再发送问题。'}[code]??'操作未完成，请重试。')
export function ResearchMemoryPanel({initialScope,topics,onClose}:{initialScope:string;topics:Topic[];onClose:()=>void}){
 const [scope,setScope]=useState(initialScope),[view,setView]=useState<MemoryView|null>(null),[guide,setGuide]=useState(''),[preferences,setPreferences]=useState<MemoryPreferences|null>(null),[tab,setTab]=useState('memory'),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false),[editing,setEditing]=useState<string|null>(null),[correction,setCorrection]=useState('')
 const panel=useRef<HTMLElement>(null)
 useEffect(()=>{panel.current?.querySelector<HTMLElement>('select,button')?.focus()},[])
 useEffect(()=>{const protect=(event:BeforeUnloadEvent)=>{if(dirty){event.preventDefault();event.returnValue=''}};window.addEventListener('beforeunload',protect);return()=>window.removeEventListener('beforeunload',protect)},[dirty])
 function accept(value:MemoryView){setView(value);setGuide(value.guide);setPreferences(value.preferences);setDirty(false);setEditing(null)}
 async function load(){const result=await window.yorw.researchMemory.view(scope);if(result.ok)accept(result.value);else setNotice(error(result.code))}
 useEffect(()=>{let active=true;setView(null);void window.yorw.researchMemory.view(scope).then(r=>{if(active){if(r.ok)accept(r.value);else setNotice(error(r.code))}});return()=>{active=false}},[scope])
 async function edit(value:Omit<Parameters<ResearchMemoryBridge['edit']>[0],'scope_key'|'version'>){if(!view||busy)return;setBusy(true);setNotice('');try{const r=await window.yorw.researchMemory.edit({scope_key:scope,version:view.content_version,...value});if(r.ok){accept(r.value);setNotice('已保存，后续召回按新记忆核对。')}else setNotice(error(r.code))}finally{setBusy(false)}}
 function discard(){return !dirty||window.confirm('放弃尚未保存的研究指引或设置？')}
 return <div className="memory-overlay"><section ref={panel} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();if(discard())onClose()}if(e.key==='Tab'&&panel.current){const nodes=[...panel.current.querySelectorAll<HTMLElement>('button:not(:disabled),select,textarea,input,summary')].filter(n=>n.offsetParent!==null);const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}}} role="dialog" aria-modal="true" aria-label="研究记忆" className="memory-panel"><header><strong>研究记忆</strong><select aria-label="记忆范围" value={scope} onChange={e=>{if(discard()){setScope(e.target.value);setNotice('');setDirty(false);setEditing(null)}}}><option value="global">全局研究指引</option>{topics.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select><button disabled={busy} onClick={()=>{if(discard())void load()}}>重新载入</button><button onClick={()=>{if(discard())onClose()}}>关闭</button></header><nav>{[['memory','背景与指引'],['journal','活动记录'],['versions','修订与遗忘'],['settings','自动维护设置']].map(([id,title])=><button aria-pressed={tab===id} key={id} onClick={()=>{if(id!==tab&&discard()){if(dirty&&view)accept(view);setTab(id)}}}>{title}</button>)}<button onClick={()=>void window.yorw.researchMemory.export(scope).then(r=>setNotice(r.ok?'已将保存内容导出到工作区 research 目录。':error(r.code)))}>导出 Markdown</button></nav><p role="status">{notice}</p>{view&&<div className="memory-content">
 {tab==='memory'&&<><label>用户研究指引<textarea aria-label="用户研究指引" value={guide} onChange={e=>{setGuide(e.target.value);setDirty(true)}}/></label><p>目标、偏好和约束由你维护。系统背景只用于理解研究进展，不作为论文证据。</p><button disabled={busy||guide===view.guide} onClick={()=>void edit({guide})}>保存指引</button><small>本范围已保存指引保守 token 估计 {view.guide_estimate}；全局与专题背景合计预算 {view.memory_limit}；超出预算会提示缩短，不会静默截断指引。</small><h3>当前背景</h3>{!view.entries.length&&<p>尚无摘要。活动会自动积累，无需申请写入。</p>}{view.entries.map(entry=><article key={entry.id}><MarkdownPreview body={entry.text_md}/>{entry.progress?.status&&<p>进展：{entry.progress.status}；下一步：{entry.progress.next_step}</p>}{!!entry.source_refs?.length&&<details><summary>依据片段与影响范围</summary>{entry.source_refs.map((source,i)=><p key={i}>{source.title} · {source.text}</p>)}<p>忘记会排除此条及依赖相同事件的背景，不删除正式资料。</p></details>}<small>{entry.pinned?'用户维护':entry.certainty==='index'?'方向索引':'待核对背景'}{entry.event_ids?.length?' · 依据事件 '+entry.event_ids.join('、'):''}</small>{editing===entry.id?<div><textarea aria-label="纠正研究背景" value={correction} onChange={e=>{setCorrection(e.target.value);setDirty(true)}}/><button disabled={busy||!correction.trim()} onClick={()=>void edit({entry_id:entry.id,text:correction,action:'correct'})}>保存纠正</button><button onClick={()=>{if(discard()){setEditing(null);setDirty(false)}}}>取消纠正</button></div>:<button disabled={busy} onClick={()=>{if(discard()){setGuide(view.guide);setDirty(false);setEditing(entry.id);setCorrection(entry.text_md)}}}>纠正</button>}<button disabled={busy} onClick={()=>{if(discard()&&window.confirm('忘记此条背景及其依据事件？旧对话保留，但不再参与未来召回。'))void edit({entry_id:entry.id,action:'forget'})}}>忘记</button>{entry.certainty!=='index'&&entry.revision_kind!=='correction'&&<button disabled={busy} onClick={()=>{if(discard())void edit({entry_id:entry.id,action:entry.pinned?'unpin':'pin'})}}>{entry.pinned?'取消置顶':'置顶'}</button>}</article>)}<details><summary>查看 Research.md</summary><pre>{view.markdown}</pre></details></>}
 {tab==='journal'&&<><p>最近 200 条活动；完整记录保存在本地。忘记只排除未来召回，保留可追溯历史。</p>{view.events.slice().reverse().map(e=><article key={e.id}><span>{e.summary}</span><details><summary>查看记录片段</summary><pre>{e.text}</pre></details><small>{new Date(e.created_at).toLocaleString()} · 事件 {e.id}</small><button disabled={busy} onClick={()=>{if(discard()&&window.confirm('从未来召回中排除此活动？'))void edit({action:'forget',source_kind:'event',source_id:String(e.id)})}}>忘记活动</button></article>)}<details><summary>查看 Log.md</summary><pre>{view.log_markdown}</pre></details></>}
 {tab==='versions'&&<><h3>用户修订</h3>{view.versions.map(v=><p key={v.id}>版本 {v.content_version} · {new Date(v.created_at).toLocaleString()} <button disabled={busy} onClick={()=>{if(discard()&&window.confirm('恢复该版研究指引？已明确忘记的背景不会自动恢复。'))void edit({action:'restore',restore_version:v.id})}}>恢复指引</button></p>)}<h3>已忘记背景</h3>{view.forgotten.map(e=><article key={e.id}><p>{e.text_md}</p><button disabled={busy} onClick={()=>{if(discard()&&window.confirm('明确重新引入此背景及其事件？来源仍会重新检查。'))void edit({action:'reintroduce',entry_id:e.id})}}>重新引入</button></article>)}<h3>召回排除记录</h3>{view.exclusions.map(e=><p key={e.object_kind+e.object_id}>{e.object_kind} · {e.object_id} <button disabled={busy} onClick={()=>{if(discard()&&window.confirm('允许此记录再次参与召回？'))void edit({action:'reintroduce',source_kind:e.object_kind,source_id:e.object_id})}}>重新引入记录</button></p>)}</>}
 {tab==='settings'&&preferences&&<><label><input type="checkbox" checked={preferences.enabled} onChange={e=>{setPreferences({...preferences,enabled:e.target.checked});setDirty(true)}}/>自动维护研究背景</label><p>全局仅维护方向索引；专题达到阈值后在前台空闲时压缩。使用 House 的记忆模型，未设置时使用研究模型；无模型、无额度或失败时采用本地整理。</p>{([['turn_threshold','讨论轮数阈值',1,100],['event_threshold','活动数量阈值',1,1000],['cooldown_seconds','最短调用间隔（秒）',60,86400],['daily_limit','每日模型摘要调用上限',0,200],['input_limit','单次输入保守预算',4000,128000]] as const).map(([key,title,min,max])=><label key={key}>{title}<input aria-label={title} type="number" min={min} max={max} value={preferences[key]} onChange={e=>{setPreferences({...preferences,[key]:Number(e.target.value)});setDirty(true)}}/></label>)}<button disabled={busy} onClick={()=>{setBusy(true);void window.yorw.researchMemory.preferences(preferences).then(r=>{if(r.ok){setPreferences(r.value);setDirty(false);setNotice('自动维护设置已保存。')}else setNotice(error(r.code))}).finally(()=>setBusy(false))}}>保存自动维护设置</button><MemorySemanticSettings/></>}
 </div>}</section></div>
}

export function MemorySemanticSettings(){
 const [state,setState]=useState<MemorySemantic|null>(null)
 const [busy,setBusy]=useState(false)
 const [notice,setNotice]=useState('')
 useEffect(()=>{
  let active=true
  void window.yorw.researchMemory.semantic().then(result=>{
   if(active&&result.ok)setState(result.value)
  }).catch(()=>{if(active)setNotice('语义召回设置暂不可用。')})
  return ()=>{active=false}
 },[])
 async function change(enabled:boolean){
  if(!state||busy)return
  if(enabled&&!window.confirm('允许将本轮问题片段和当前范围内部分研究背景发送给 '+state.provider_host+' 做语义匹配吗？可能产生费用。用户指引、置顶和纠正不会作为候选背景发送。'))return
  setBusy(true)
  try{
   const result=await window.yorw.researchMemory.saveSemantic({enabled,version:state.version,provider_version:state.provider_version})
   if(result.ok){setState(result.value);setNotice(enabled?'已授权研究记忆语义召回。':'已撤销授权并清除记忆向量。')}
   else setNotice(error(result.code))
  }catch{setNotice('未保存语义召回设置。')}
  finally{setBusy(false)}
 }
 return <section aria-label="研究记忆语义召回"><h3>研究记忆语义召回</h3>
  <p>默认仅本地关键词召回。此授权独立于文献检索，Embedding 服务变更后需要重新授权。</p>
  {state?.needs_approval&&<p>Embedding 配置已变化，当前仅使用本地关键词。</p>}
  {state&&!state.configured&&<p>如需启用，请先在 House 配置 Embedding。</p>}
  <label><input type="checkbox" aria-label="允许研究记忆语义召回" checked={state?.enabled??false} disabled={busy||!state?.configured} onChange={e=>void change(e.target.checked)}/>允许向 Embedding 服务发送研究背景</label>
  <p role="status">{notice}</p>
 </section>
}
