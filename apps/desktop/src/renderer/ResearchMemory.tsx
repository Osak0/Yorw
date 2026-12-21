import type {MemoryEntry,MemoryExclusion,MemoryForgotten,MemoryPreferences,MemorySemantic,MemoryView,ResearchMemoryBridge,Topic} from '../shared/status'
import React,{useEffect,useId,useRef,useState} from 'react'
import {MarkdownPreview} from './MarkdownPreview'
import {houseForms} from './house-forms'

const error=(code:string)=>({
 MEMORY_CONFLICT:'研究记忆已变化，请重新载入后修改。',
 CONFIG_CONFLICT:'设置已变化，请重新载入。',
 GUIDE_TOO_LONG:'研究指引过长，请缩短后再发送问题。',
 DOCUMENT_NOT_FOUND:'所选文献不在当前范围内。',
 MEMORY_NOT_FOUND:'目标记忆不存在或已变化，请重新载入。'
}[code]??'操作未完成，请重试。')

const STATE_LABELS:Record<string,string>={source_invalid:'来源失效',user_confirmed:'用户确认',auto_organized:'自动整理',pending_review:'待核对'}
const REASON_LABELS:Record<string,string>={event_missing:'依据事件不存在',event_excluded:'依据事件已排除',event_invalid:'依据事件已失效',source_unavailable:'依据片段已不可用'}

export function memoryStateLabel(state?:string){return (state&&STATE_LABELS[state])||STATE_LABELS.auto_organized}
export function invalidReasonLabel(reason?:string){return (reason&&REASON_LABELS[reason])||'来源暂不可用'}
export function exclusionLabel(item:Pick<MemoryExclusion,'object_kind'|'object_id'|'label'>){return item.label||`${item.object_kind} · ${item.object_id}`}

export function MemoryStateBadge({entry}:{entry:{state?:string;invalid_reason?:string}}){
 const state=entry.state&&STATE_LABELS[entry.state]?entry.state:'auto_organized'
 return <span className={`memory-state memory-state-${state}`} data-state={state}>{memoryStateLabel(state)}{state==='source_invalid'&&entry.invalid_reason?` · ${invalidReasonLabel(entry.invalid_reason)}`:''}</span>
}

export function reconcileMemoryView(previous:MemoryView|null,incoming:MemoryView,dirty:boolean):'apply'|'stale'{
 if(!previous||!dirty)return 'apply'
 if(previous.content_version!==incoming.content_version||previous.guide!==incoming.guide||JSON.stringify(previous.preferences)!==JSON.stringify(incoming.preferences))return 'stale'
 return 'apply'
}

export function shouldSyncMemoryEvent(detail:{panelId?:string;scopeKey?:string;kind?:string}|null|undefined,panelId:string,scopeKey:string){
 if(!detail||typeof detail!=='object'||!detail.panelId||detail.panelId===panelId)return false
 if(detail.kind==='preferences')return true
 return detail.kind==='edit'&&detail.scopeKey===scopeKey
}

export function draftFlags(view:MemoryView|null,guide:string,preferences:MemoryPreferences|null,editing:string|null,correction:string,correctionOriginal:string){
 if(!view)return {guideDirty:false,preferencesDirty:false,correctionDirty:false,dirty:false}
 const guideDirty=guide!==view.guide
 const preferencesDirty=!!preferences&&JSON.stringify(preferences)!==JSON.stringify(view.preferences)
 const correctionDirty=!!editing&&correction!==correctionOriginal
 return {guideDirty,preferencesDirty,correctionDirty,dirty:guideDirty||preferencesDirty||correctionDirty}
}

const TABS=[['memory','背景与指引'],['journal','活动记录'],['versions','修订与恢复'],['exclusions','排除管理'],['settings','自动维护设置']] as const
type TabId=typeof TABS[number][0]
type EditInput=Omit<Parameters<ResearchMemoryBridge['edit']>[0],'scope_key'|'version'>

export function ResearchMemoryPanel({initialScope,topics,onClose,embedded=false,active=true,showSemantic=true}:{
 initialScope:string;topics:Topic[];onClose?:()=>void;embedded?:boolean;active?:boolean;showSemantic?:boolean
}){
 const panelId=useId()
 const panel=useRef<HTMLElement>(null)
 const [scope,setScopeState]=useState(initialScope)
 const scopeRef=useRef(initialScope)
 const setScope=(value:string)=>{scopeRef.current=value;setScopeState(value)}
 const [view,setViewState]=useState<MemoryView|null>(null)
 const viewRef=useRef<MemoryView|null>(null)
 const setView=(value:MemoryView|null)=>{viewRef.current=value;setViewState(value)}
 const [guide,setGuideState]=useState('')
 const guideRef=useRef('')
 const setGuide=(value:string)=>{guideRef.current=value;setGuideState(value)}
 const [preferences,setPreferencesState]=useState<MemoryPreferences|null>(null)
 const preferencesRef=useRef<MemoryPreferences|null>(null)
 const setPreferences=(value:MemoryPreferences|null)=>{preferencesRef.current=value;setPreferencesState(value)}
 const [editing,setEditingState]=useState<string|null>(null)
 const editingRef=useRef<string|null>(null)
 const setEditing=(value:string|null)=>{editingRef.current=value;setEditingState(value)}
 const [correction,setCorrectionState]=useState('')
 const correctionRef=useRef('')
 const setCorrection=(value:string)=>{correctionRef.current=value;setCorrectionState(value)}
 const [correctionOriginal,setCorrectionOriginalState]=useState('')
 const correctionOriginalRef=useRef('')
 const setCorrectionOriginal=(value:string)=>{correctionOriginalRef.current=value;setCorrectionOriginalState(value)}
 const [queryInput,setQueryInput]=useState('')
 const [query,setQueryState]=useState('')
 const queryRef=useRef('')
 const setQuery=(value:string)=>{queryRef.current=value;setQueryState(value)}
 const [documentId,setDocumentIdState]=useState('')
 const documentIdRef=useRef('')
 const setDocumentId=(value:string)=>{documentIdRef.current=value;setDocumentIdState(value)}
 const [tab,setTab]=useState<TabId>('memory')
 const [notice,setNotice]=useState('')
 const [stale,setStale]=useState(false)
 const [busy,setBusyState]=useState(false)
 const busyRef=useRef(false)
 const setBusy=(value:boolean)=>{busyRef.current=value;setBusyState(value)}
 const lastScopeRef=useRef(initialScope)
 const requestSeq=useRef(0)
 const wasActive=useRef(active)
 const saveAllRef=useRef<()=>Promise<boolean>>(async()=>true)
 const refreshRef=useRef<()=>Promise<void>>(async()=>{})
 const flags=draftFlags(view,guide,preferences,editing,correction,correctionOriginal)

 function currentFlags(){return draftFlags(viewRef.current,guideRef.current,preferencesRef.current,editingRef.current,correctionRef.current,correctionOriginalRef.current)}
 function clearCorrection(){setEditing(null);setCorrection('');setCorrectionOriginal('')}
 function resetDrafts(){const current=viewRef.current;setGuide(current?.guide??'');setPreferences(current?.preferences??null);clearCorrection()}
 function discard(){return !currentFlags().dirty||window.confirm('放弃尚未保存的研究指引或设置？')}

 async function fetchView(targetScope=scopeRef.current,targetQuery=queryRef.current,targetDocument=documentIdRef.current){
  const options=targetQuery||targetDocument?{...(targetQuery?{q:targetQuery}:{}),...(targetDocument?{document_id:targetDocument}:{})}:undefined
  try{return await window.yorw.researchMemory.view(targetScope,options)}
  catch{return {ok:false as const,code:'OPERATION_FAILED'}}
 }
 function emit(kind:'edit'|'preferences'){
  if(typeof window==='undefined'||typeof window.dispatchEvent!=='function'||typeof CustomEvent!=='function')return
  window.dispatchEvent(new CustomEvent('yorw-memory-changed',{detail:{panelId,scopeKey:scopeRef.current,kind}}))
 }
 function acceptFresh(value:MemoryView){setView(value);setGuide(value.guide);setPreferences(value.preferences);clearCorrection();setStale(false)}
 function applyIncoming(value:MemoryView,external=false){
  const current=viewRef.current
  if(current&&currentFlags().dirty){
   if(reconcileMemoryView(current,value,true)==='stale'){
    setStale(true)
    if(external)setNotice('其他入口已更新；当前未保存的编辑已保留，请重新加载最新版本。')
    return
   }
   setView(value)
   return
  }
  setView(value);setGuide(value.guide);setPreferences(value.preferences)
  if(editingRef.current){
   const entry=[...(value.entries??[]),...(value.invalid_entries??[])].find(item=>item.id===editingRef.current)
   if(entry){setCorrection(entry.text_md);setCorrectionOriginal(entry.text_md)}
   else clearCorrection()
  }
  setStale(false)
  if(external)setNotice('已同步其他入口的最新版本。')
 }

 async function refreshExternal(){
  if(!viewRef.current||busyRef.current)return
  const targetScope=scopeRef.current
  const seq=++requestSeq.current
  const result=await fetchView(targetScope,queryRef.current,documentIdRef.current)
  if(seq!==requestSeq.current||targetScope!==scopeRef.current)return
  if(result.ok)applyIncoming(result.value,true)
 }
 refreshRef.current=refreshExternal

 function applySaved(value:MemoryView,action:string,entryId?:string){
  const before=currentFlags()
  setView(value)
  if(action==='guide'||!before.guideDirty)setGuide(value.guide)
  if(action==='preferences'||!before.preferencesDirty)setPreferences(value.preferences)
  if((action==='correct'&&editingRef.current===entryId)||(editingRef.current&&![...(value.entries??[]),...(value.invalid_entries??[])].some(entry=>entry.id===editingRef.current)))clearCorrection()
  setStale(false)
 }

 async function doEdit(payload:EditInput,action:string,entryId?:string):Promise<MemoryView|null>{
  const current=viewRef.current
  if(!current||busyRef.current)return null
  busyRef.current=true;setBusy(true);setNotice('')
  try{
   const result=await window.yorw.researchMemory.edit({scope_key:scopeRef.current,version:current.content_version,...payload})
   if(result.ok){
    let next=result.value
    if(queryRef.current||documentIdRef.current){
     const filtered=await fetchView(scopeRef.current,queryRef.current,documentIdRef.current)
     if(filtered.ok)next=filtered.value
    }
    applySaved(next,action,entryId)
    setNotice('已保存，后续召回按新记忆核对。')
    emit('edit')
    return next
   }
   if(result.code==='MEMORY_CONFLICT')setStale(true)
   setNotice(error(result.code))
   return null
  }catch{setNotice(error('OPERATION_FAILED'));return null}
  finally{busyRef.current=false;setBusy(false)}
 }

 async function savePreferences():Promise<boolean>{
  const current=preferencesRef.current
  if(!current||busyRef.current)return false
  busyRef.current=true;setBusy(true);setNotice('')
  try{
   const result=await window.yorw.researchMemory.preferences(current)
   if(result.ok){
    setPreferences(result.value)
    if(viewRef.current)setView({...viewRef.current,preferences:result.value})
    setStale(false);setNotice('自动维护设置已保存。');emit('preferences')
    return true
   }
   if(result.code==='CONFIG_CONFLICT')setStale(true)
   setNotice(error(result.code))
   return false
  }catch{setNotice(error('OPERATION_FAILED'));return false}
  finally{busyRef.current=false;setBusy(false)}
 }

 async function saveAll():Promise<boolean>{
  const initial=currentFlags()
  if(!initial.dirty)return true
  if(busyRef.current)return false
  if(initial.correctionDirty&&editingRef.current!==null){
   if(!correctionRef.current.trim()){setNotice('纠正内容不能为空，请补充或取消纠正。');return false}
   const entryId=editingRef.current
   const saved=await doEdit({entry_id:entryId,text:correctionRef.current,action:'correct'},'correct',entryId)
   if(!saved)return false
  }
  if(currentFlags().guideDirty){
   const saved=await doEdit({guide:guideRef.current},'guide')
   if(!saved)return false
  }
  if(currentFlags().preferencesDirty){
   const saved=await savePreferences()
   if(!saved)return false
  }
  return !currentFlags().dirty
 }
 saveAllRef.current=saveAll

 async function loadLatest(confirmDirty=true){
  if(busyRef.current)return
  if(confirmDirty&&currentFlags().dirty&&!window.confirm('放弃尚未保存的研究指引或设置？'))return
  busyRef.current=true;setBusy(true);setNotice('')
  try{
   const seq=++requestSeq.current
   const result=await fetchView(scopeRef.current,queryRef.current,documentIdRef.current)
   if(seq!==requestSeq.current)return
   if(result.ok){acceptFresh(result.value);setNotice('已重新载入最新研究记忆。')}
   else if(result.code==='DOCUMENT_NOT_FOUND'&&documentIdRef.current){setDocumentId('');setStale(false)}
   else setNotice(error(result.code))
  }finally{busyRef.current=false;setBusy(false)}
 }

 function changeScope(next:string){
  if(next===scopeRef.current)return
  setQueryInput('');setQuery('');setDocumentId('')
  setView(null);setGuide('');setPreferences(null);clearCorrection();setStale(false);setNotice('')
  setScope(next)
 }
 function beginCorrection(entry:MemoryEntry){
  if(busyRef.current)return
  if(currentFlags().dirty&&!window.confirm('放弃尚未保存的研究指引或设置？'))return
  resetDrafts()
  setEditing(entry.id);setCorrection(entry.text_md);setCorrectionOriginal(entry.text_md)
 }
 function restoreVersion(versionId:number){
  if(busyRef.current)return
  if(!discard())return
  resetDrafts()
  void doEdit({action:'restore',restore_version:versionId},'restore')
 }

 useEffect(()=>{
  if(!embedded)panel.current?.querySelector<HTMLElement>('select,button')?.focus()
 },[])
 useEffect(()=>{
  if(!flags.dirty)return
  const protect=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
  window.addEventListener('beforeunload',protect)
  return ()=>window.removeEventListener('beforeunload',protect)
 },[flags.dirty])
 useEffect(()=>{
  if(!embedded)return
  houseForms.set('memory',{dirty:flags.dirty,save:()=>saveAllRef.current()})
  return ()=>{houseForms.delete('memory')}
 },[embedded,flags.dirty])
 useEffect(()=>{
  let alive=true
  const target=scope
  const scopeChanged=lastScopeRef.current!==target
  lastScopeRef.current=target
  if(scopeChanged){
   setView(null);setGuide('');setPreferences(null);clearCorrection();setStale(false)
  }
  const seq=++requestSeq.current
  setNotice('')
  void fetchView(target,queryRef.current,documentIdRef.current).then(result=>{
   if(!alive||seq!==requestSeq.current)return
   if(result.ok){
    if(scopeChanged||!viewRef.current)acceptFresh(result.value)
    else applyIncoming(result.value)
   }else if(result.code==='DOCUMENT_NOT_FOUND'&&documentIdRef.current){setDocumentId('')}
   else setNotice(error(result.code))
  })
  return ()=>{alive=false}
 },[scope,query,documentId])
 useEffect(()=>{
  const timer=setTimeout(()=>setQuery(queryInput.trim().slice(0,200)),250)
  return ()=>clearTimeout(timer)
 },[queryInput])
 useEffect(()=>{
  const listener=(event:Event)=>{
   const detail=(event as CustomEvent).detail as {panelId?:string;scopeKey?:string;kind?:string}|null|undefined
   if(!shouldSyncMemoryEvent(detail,panelId,scopeRef.current))return
   void refreshRef.current()
  }
  window.addEventListener('yorw-memory-changed',listener)
  return ()=>window.removeEventListener('yorw-memory-changed',listener)
 },[panelId])
 useEffect(()=>{
  if(active&&!wasActive.current){
   if(viewRef.current)void refreshRef.current()
   else void loadLatest(false)
  }
  wasActive.current=active
 },[active])

 function renderEntry(entry:MemoryEntry,invalid=false){
  const editingThis=editing===entry.id
  return <article key={entry.id} className={invalid?'memory-entry-invalid':undefined}>
   <MarkdownPreview body={entry.text_md}/>
   <p className="memory-entry-state"><MemoryStateBadge entry={entry}/></p>
   {entry.progress?.status&&<p>进展：{entry.progress.status}{entry.progress.next_step?`；下一步：${entry.progress.next_step}`:''}</p>}
   {!!entry.source_refs?.length&&<details><summary>依据片段与影响范围</summary>{entry.source_refs.map((source,i)=><p key={i}>{source.title} · {source.text}</p>)}<p>忘记会排除此条及依赖相同事件的背景，不删除正式资料。</p></details>}
   <small>{entry.pinned?'用户维护':entry.certainty==='index'?'方向索引':entry.revision_kind==='correction'?'用户纠正':'自动整理背景'}{entry.event_ids?.length?' · 依据事件 '+entry.event_ids.join('、'):''}</small>
   {editingThis?<div className="memory-correction">
    <textarea aria-label="纠正研究背景" value={correction} onChange={e=>setCorrection(e.target.value)}/>
    <button disabled={busy||!correction.trim()} onClick={()=>void doEdit({entry_id:entry.id,text:correction,action:'correct'},'correct',entry.id)}>保存纠正</button>
    <button onClick={()=>{if(flags.correctionDirty&&!window.confirm('放弃尚未保存的研究指引或设置？'))return;clearCorrection()}}>取消纠正</button>
   </div>:<button disabled={busy} onClick={()=>beginCorrection(entry)}>纠正</button>}
   <button disabled={busy} onClick={()=>{
    if(editingThis&&flags.correctionDirty&&!discard())return
    if(window.confirm('忘记此条背景及其依据事件？旧对话保留，但不再参与未来召回。'))void doEdit({entry_id:entry.id,action:'forget'},'forget',entry.id)
   }}>忘记</button>
   {!invalid&&entry.certainty!=='index'&&entry.revision_kind!=='correction'&&<button disabled={busy} onClick={()=>void doEdit({entry_id:entry.id,action:entry.pinned?'unpin':'pin'},'pin',entry.id)}>{entry.pinned?'取消置顶':'置顶'}</button>}
  </article>
 }

 function renderForgotten(entry:MemoryForgotten){
  return <article key={entry.id}>
   <p>{entry.text_md}</p>
   <small>{entry.created_at?`忘记时间 ${new Date(entry.created_at).toLocaleString()}`:'已忘记'}{entry.event_ids?.length?` · 事件 ${entry.event_ids.join('、')}`:''} · {entry.certainty}</small>
   <button disabled={busy} onClick={()=>{if(window.confirm('明确重新引入此背景及其事件？来源仍会重新检查。'))void doEdit({action:'reintroduce',entry_id:entry.id},'reintroduce')}}>重新引入</button>
  </article>
 }

 const shell=<section ref={panel} onKeyDown={embedded?undefined:e=>{
  if(e.key==='Escape'){e.stopPropagation();if(discard())onClose?.()}
  if(e.key==='Tab'&&panel.current){
   const nodes=[...panel.current.querySelectorAll<HTMLElement>('button:not(:disabled),select,textarea,input,summary')].filter(node=>node.offsetParent!==null)
   const first=nodes[0],last=nodes[nodes.length-1]
   if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}
   else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}
  }
 }} role={embedded?undefined:'dialog'} aria-modal={embedded?undefined:true} aria-label={embedded?'研究记忆管理':'研究记忆'} className={`memory-panel${embedded?' memory-panel-embedded':''}`}>
  <header><strong>研究记忆</strong>
   <select aria-label="记忆范围" value={scope} onChange={event=>{const next=event.target.value;if(!discard()){event.target.value=scopeRef.current;return}changeScope(next)}}><option value="global">全局研究指引</option>{topics.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select>
   <select aria-label="文献关联范围" value={documentId} onChange={event=>setDocumentId(event.target.value)}><option value="">全部文献</option>{(view?.documents??[]).map(doc=><option key={doc.id} value={doc.id}>{doc.title}</option>)}</select>
   <input className="memory-search" type="search" aria-label="搜索研究记忆" placeholder="搜索记忆、依据或活动" maxLength={200} value={queryInput} onChange={event=>setQueryInput(event.target.value.slice(0,200))}/>
   <button disabled={busy} onClick={()=>void loadLatest(true)}>重新载入</button>
   {!embedded&&onClose&&<button onClick={()=>{if(discard())onClose()}}>关闭</button>}
  </header>
  <div className="memory-meta">
   <span className="memory-version">内容版本 {view?.content_version??'—'}</span>
   <span>摘要版本 {view?.summary_version??'—'}</span>
   {view?.document_id&&<span>文献范围：{view.documents?.find(doc=>doc.id===view.document_id)?.title??view.document_id}</span>}
   {view?.query&&<span>关键词：{view.query}</span>}
   <span>显示 {view?.entries?.length??0} 条背景{view?.invalid_entries?.length?` · ${view.invalid_entries.length} 条来源失效`:''}</span>
  </div>
  <nav>{TABS.map(([id,title])=><button aria-pressed={tab===id} key={id} onClick={()=>setTab(id)}>{title}</button>)}<button disabled={busy} onClick={()=>void window.yorw.researchMemory.export(scope).then(r=>setNotice(r.ok?'已将保存内容导出到工作区 research 目录。':error(r.code))).catch(()=>setNotice(error('OPERATION_FAILED')))}>导出 Markdown</button></nav>
  {stale&&<div className="memory-stale" role="alert"><span>其他入口已更新，当前未保存的编辑已保留。</span><button disabled={busy} onClick={()=>void loadLatest(true)}>重新加载最新版本</button></div>}
  <p role="status">{notice}</p>
  <div className="memory-content">
   {tab==='memory'&&<>
    <label>用户研究指引<textarea aria-label="用户研究指引" disabled={!view||busy} value={guide} onChange={e=>setGuide(e.target.value)}/></label>
    <p>目标、偏好和约束由你维护。系统背景只用于理解研究进展，不作为论文证据。</p>
    <button disabled={busy||!view||guide===view.guide} onClick={()=>void doEdit({guide},'guide')}>保存指引</button>
    {view?<small>本范围已保存指引保守 token 估计 {view.guide_estimate}；全局与专题背景合计预算 {view.memory_limit}；超出预算会提示缩短，不会静默截断指引。</small>:<p>正在加载研究记忆…</p>}
    <h3>当前背景</h3>
    {view&&!view.entries.length&&<p>尚无摘要。活动会自动积累，无需申请写入。</p>}
    {(view?.entries??[]).map(entry=>renderEntry(entry))}
    {!!view?.invalid_entries?.length&&<section className="memory-invalid" aria-label="来源失效背景">
     <h3>来源失效背景</h3>
     <p>以下背景的依据事件或来源片段已失效，不参与召回和 Markdown 导出，仍可查看依据、纠正或忘记。</p>
     {view.invalid_entries.map(entry=>renderEntry(entry,true))}
    </section>}
    <details><summary>查看 Research.md</summary><pre>{view?.markdown??''}</pre></details>
   </>}
   {tab==='journal'&&<>
    <p>最近 200 条活动；完整记录保存在本地。忘记只排除未来召回，保留可追溯历史。</p>
    {view&&!view.events.length&&<p>当前筛选下没有活动记录。</p>}
    {(view?.events??[]).slice().reverse().map(e=><article key={e.id}>
     <span>{e.summary}</span>
     <details><summary>查看记录片段</summary><pre>{e.text}</pre></details>
     <small>{new Date(e.created_at).toLocaleString()} · 事件 {e.id}{e.excluded?' · 已排除':e.valid===false?' · 来源失效':''}</small>
     <button disabled={busy||e.excluded||e.valid===false} onClick={()=>{if(window.confirm('从未来召回中排除此活动？'))void doEdit({action:'forget',source_kind:'event',source_id:String(e.id)},'forget_event')}}>{e.excluded?'已排除':'忘记活动'}</button>
    </article>)}
    <details><summary>查看 Log.md</summary><pre>{view?.log_markdown??''}</pre></details>
   </>}
   {tab==='versions'&&<>
    <h3>用户修订</h3>
    {view&&!view.versions.length&&<p>尚无修订记录。</p>}
    {(view?.versions??[]).map(v=><p key={v.id}>版本 {v.content_version} · {new Date(v.created_at).toLocaleString()} <button disabled={busy} onClick={()=>restoreVersion(v.id)}>恢复指引</button></p>)}
    <p>已忘记的背景与召回排除记录在「排除管理」中查看和恢复；恢复不会绕过来源重新检查。</p>
   </>}
   {tab==='exclusions'&&<>
    <h3>已忘记背景</h3>
    <p>遗忘项只排除未来召回，不删除正式资料；可在这里明确重新引入。批量永久删除尚未提供。</p>
    {view&&!view.forgotten.length&&<p>当前筛选下没有已忘记的背景。</p>}
    {(view?.forgotten??[]).map(renderForgotten)}
    <h3>召回排除记录</h3>
    {view&&!view.exclusions.length&&<p>当前筛选下没有召回排除记录。</p>}
    {(view?.exclusions??[]).map(e=><p key={e.object_kind+e.object_id}>{exclusionLabel(e)} <small>{e.object_kind} · {e.object_id}{e.created_at?` · ${new Date(e.created_at).toLocaleString()}`:''}</small><button disabled={busy} onClick={()=>{if(window.confirm('允许此记录再次参与召回？'))void doEdit({action:'reintroduce',source_kind:e.object_kind,source_id:e.object_id},'reintroduce')}}>重新引入记录</button></p>)}
   </>}
   {tab==='settings'&&<>
    {preferences?<>
     <label><input type="checkbox" checked={preferences.enabled} onChange={e=>setPreferences({...preferences,enabled:e.target.checked})}/>自动维护研究背景</label>
     <p>全局仅维护方向索引；专题达到阈值后在前台空闲时压缩。使用 House 的记忆模型，未设置时使用研究模型；无模型、无额度或失败时采用本地整理。</p>
     {([['turn_threshold','讨论轮数阈值',1,100],['event_threshold','活动数量阈值',1,1000],['cooldown_seconds','最短调用间隔（秒）',60,86400],['daily_limit','每日模型摘要调用上限',0,200],['input_limit','单次输入保守预算',4000,128000]] as const).map(([key,title,min,max])=><label key={key}>{title}<input aria-label={title} type="number" min={min} max={max} value={preferences[key]} onChange={e=>setPreferences({...preferences,[key]:Number(e.target.value)})}/></label>)}
     <button disabled={busy} onClick={()=>void savePreferences()}>保存自动维护设置</button>
    </>:<p>正在加载自动维护设置…</p>}
    {showSemantic&&<MemorySemanticSettings/>}
   </>}
  </div>
 </section>
 return embedded?shell:<div className="memory-overlay">{shell}</div>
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
