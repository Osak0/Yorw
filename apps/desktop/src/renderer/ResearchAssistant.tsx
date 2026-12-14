import {ResearchActivity,AnswerActions,WebIndicator} from './ResearchActivity'
import {Plus,PanelLeftClose,PanelLeftOpen,Ellipsis} from 'lucide-react'
import {researchStage} from './research-events'
import {ResearchRecall} from './ResearchRecall'
import {emptyDraft,useResearchDrafts,type ResearchDraft} from './research-drafts'
import {ResearchWebPanel} from './WebResearch'
import {ReplyReferences} from './ReplyReferences'
import {ResearchSessionList} from './ResearchSessionList'
import {SplitPane,useGardenPane} from './SplitPane'
import {MoreActions,useSuccessExpiry} from './WorkspaceUI'
import {ProposalList} from './Collaboration'
import React,{useContext,useEffect,useRef,useState} from 'react'
import {ResearchAttachments} from './ResearchAttachments'
import type {Attachment,ModelProfile,ResearchAsk,ResearchScope,ResearchSession,ResearchTask,ResearchView,Topic} from '../shared/status'
import {MarkdownPreview} from './MarkdownPreview'
import {SourceNavigationContext} from './source-navigation'
import {openResearch,researchLaunch} from './research-launch'
import './research.css'
import {ResearchComposer} from './ResearchComposer'
import {ResearchMemoryPanel} from './ResearchMemory'

const messages:Record<string,string>={
 DOCUMENT_UNAVAILABLE:'附件没有可用正文，请检查解析状态后重新选择。',OUT_OF_SCOPE:'附件已删除或不在当前研究范围，请重新选择。',
 MCP_DISABLED:'文献读取服务已关闭，请在 House 的研究助理工具中启用，或移除附件。',MCP_DISCONNECTED:'本地文献服务连接中断，请重试。',MCP_TIMEOUT:'读取附件超时，请重试。',MCP_PROTOCOL:'本地文献服务返回异常，请重试。',
 NETWORK_ERROR:'无法连接模型服务，已有结果已保留。请检查网络及 House 中该模型的连接检测，然后重新回答；不会自动重复请求。',MEMORY_CHANGED:'研究记忆已由用户修改，请重新发送以使用新背景。',GUIDE_TOO_LONG:'研究指引超过预算，请在研究记忆中缩短后重试。',INPUT_TOO_LONG:'输入与研究指引过长，请缩短后重试。',FOREGROUND_BUSY:'已有 AI 任务正在运行，输入已保留，请结束后再次发送。',TOOLS_NOT_VERIFIED:'请先在 House 检测所选模型的工具能力。',CONFIG_MISSING:'请在 House 选择默认研究模型。',PROFILE_NOT_FOUND:'研究模型配置不存在，请在 House 重新选择。',KEY_MISSING:'所选模型尚未保存密钥。',CONFIG_CONFLICT:'模型配置已变化，请刷新后重试。',SESSION_CONFLICT:'会话已变化，请刷新后重试。',CONTEXT_CHANGED:'研究范围或资料已变化，请重新发送问题。',SESSION_ARCHIVED:'该会话已归档，请恢复后继续。',INTERRUPTED:'应用重启，任务已中断，不会自动继续。',CANCELLED:'已停止。',SESSION_NOT_FOUND:'会话已删除或不可用。',TOKEN_BUDGET_EXCEEDED:'达到用量限制，已保留阶段结果。',TURN_LIMIT_EXCEEDED:'达到调用轮数限制，可重新发送继续。',TOOL_LIMIT_EXCEEDED:'工具调用次数达到上限，已保留阶段结果。',CORRECTION_LIMIT_EXCEEDED:'工具参数多次未修正，任务已停止，可换一种问法。',TRANSPORT_BUSY:'上一网络请求正在释放，请稍后发送。',REPEATED_TOOL_CALL:'工具调用陷入重复循环，已停止，可重新发送继续。',TIMEOUT:'任务超时，已有内容保留。',SOURCE_UNAVAILABLE:'来源已变化或不在当前范围。',INVALID_CITATION:'回复包含未读取的来源编号，请重试。',INVALID_TOOL_ARGUMENTS:'工具参数格式错误，任务已停止。',INVALID_TOOL_CALL:'工具调用协议错误，任务已停止。',STREAM_INTERRUPTED:'模型流中断，已有内容保留。',RESEARCH_FAILED:'研究任务未完成，请重试。'}
const label=(code:string)=>messages[code]??`任务未完成（${code}），输入与已有结果已保留。`
const scopeValue=(scope:ResearchScope)=>scope.mode==='topic'?scope.topic_id??'':'workspace'
const scopeFrom=(id:string):ResearchScope=>id==='workspace'?{mode:'workspace',topic_id:null}:{mode:'topic',topic_id:id}
export function ResearchEntry({topics}:{topics:Topic[]}){
 const draft=useResearchDrafts()
 const [text,setText]=useState(''),[scope,setScope]=useState('workspace')
 const [attachments,setAttachments]=useState<Attachment[]>([])
 useEffect(()=>{if(draft.ready){const stored=draft.read('home');if(stored){setText(stored.text);setAttachments(stored.attachments);setScope(scopeValue(stored.scope))}}},[draft.ready])
 useEffect(()=>{
  const sync=(event:Event)=>{
   const value=(event as CustomEvent<ResearchDraft>).detail
   setText(value.text);setAttachments(value.attachments);setScope(scopeValue(value.scope))
  }
  window.addEventListener('research-home-edit',sync)
  return()=>window.removeEventListener('research-home-edit',sync)
 },[])
 function saveHome(text:string,files:Attachment[],scope:string){
  const detail={text,attachments:files,scope:scopeFrom(scope)}
  draft.save('home',detail)
  window.dispatchEvent(new CustomEvent('research-entry-edit',{detail}))
 }
 useEffect(()=>{const accepted=(event:Event)=>{const detail=(event as CustomEvent<{question:string;home:boolean}>).detail;if(detail.home&&detail.question===text){setText('');setAttachments([]);saveHome('',[],scope)}};window.addEventListener('research-input-accepted',accepted);return()=>window.removeEventListener('research-input-accepted',accepted)},[text,scope,draft.ready])
 return <section className="research-entry" aria-label="研究助理入口"><label htmlFor="research-home-input">研究助理</label><ResearchComposer id="research-home-input" onOpenChat={()=>openResearch(text,scopeFrom(scope),attachments,'edit-home')} value={text} onChange={value=>{setText(value);saveHome(value,attachments,scope)}} onSend={()=>{if(text.trim())openResearch(text,scopeFrom(scope),attachments,'send-home')}} label="首页研究问题" placeholder="讨论研究问题、梳理思路或查找本地资料" controls={<><ResearchAttachments value={attachments} onChange={files=>{setAttachments(files);saveHome(text,files,scope)}}/><select aria-label="首页研究范围" value={scope} onChange={e=>{setScope(e.target.value);saveHome(text,attachments,e.target.value)}}><option value="workspace">整个工作区</option>{topics.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select><button type="button" onClick={()=>openResearch('',scopeFrom(scope))}>历史会话</button></>}/></section>
}
export function ResearchAssistant({onOpenTopic,onOpenNote}:{onOpenTopic:(id:string)=>void;onOpenNote:(id:string)=>void}){
 const [attachments,setAttachments]=useState<Attachment[]>([])
 const draft=useResearchDrafts()
 const navigationEpoch=useRef(0),loadEpoch=useRef(0)
 const editingHome=useRef(false)
 function saveInput(value:string,files:Attachment[],range:ResearchScope){
  const detail={text:value,attachments:files,scope:range}
  draft.save(selected??(editingHome.current?'home':'new'),detail)
  if(!selected&&editingHome.current)window.dispatchEvent(new CustomEvent('research-home-edit',{detail}))
 }
 useEffect(()=>{
  const sync=(event:Event)=>{
   if(!editingHome.current)return
   const value=(event as CustomEvent<ResearchDraft>).detail
   request.current=null
   setText(value.text);setAttachments(value.attachments);setScope(value.scope)
  }
  window.addEventListener('research-entry-edit',sync)
  return()=>window.removeEventListener('research-entry-edit',sync)
 },[])
 const restored=useRef(false)
 const historyWidth=useGardenPane('yorw-research-history-width')
 const [memoryOpen,setMemoryOpen]=useState(false)
 const [away,setAway]=useState(false),[unread,setUnread]=useState(false)
 const navigate=useContext(SourceNavigationContext)
 const [sessions,setSessions]=useState<ResearchSession[]>([]),[view,setView]=useState<ResearchView|null>(null),[selected,setSelected]=useState<string|null>(null),[text,setText]=useState(''),[scope,setScope]=useState<ResearchScope>({mode:'workspace',topic_id:null}),[topics,setTopics]=useState<Topic[]>([]),[profiles,setProfiles]=useState<ModelProfile[]>([]),[profile,setProfile]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[history,setHistory]=useState(true),[archived,setArchived]=useState(false),[toolStage,setToolStage]=useState(''),[earlier,setEarlier]=useState<ResearchTask[]>([]),[olderBefore,setOlderBefore]=useState<number|null|undefined>(undefined)
 const launchSeen=useRef(0),selectedRef=useRef<string|null>(null),request=useRef<ResearchAsk|null>(null),body=useRef<HTMLDivElement>(null),follow=useRef(true)
 useSuccessExpiry(notice,()=>setNotice(''),notice==='研究范围已修改，旧消息保留，后续上下文按新范围核对。')
 selectedRef.current=selected
 async function refresh(){const result=await window.yorw.research.list();if(result.ok)setSessions(result.value.items);else setNotice(label(result.code))}
 async function load(id:string){const generation=++loadEpoch.current;const result=await window.yorw.research.get({id});if(selectedRef.current!==id||loadEpoch.current!==generation)return;if(result.ok){setView(previous=>previous&&previous.session.id===result.value.session.id&&previous.session.version>result.value.session.version?previous:result.value);setScope(current=>selectedRef.current===id?result.value.session.scope:current)}else{setNotice(label(result.code));if(result.code==='SESSION_NOT_FOUND'){setSelected(null);setView(null)}}}
 useEffect(()=>{void refresh();void window.yorw.garden.list().then(r=>{if(r.ok)setTopics(r.value.items)});void window.yorw.modelProfiles.list().then(r=>{if(r.ok){setProfiles(r.value.items);setProfile(r.value.defaults.research_id??'')}})},[])
 useEffect(()=>{
  if(!draft.ready||restored.current)return
  restored.current=true
  const stored=draft.read(selectedRef.current??'new')
  if(stored&&!text&&!attachments.length){setText(stored.text);setAttachments(stored.attachments);if(!selectedRef.current)setScope(stored.scope)}
 },[draft.ready])
 const runningRef=useRef(false)
 useEffect(()=>{
  if(!selected)return
  let after=0,active=true,inflight=false,tick=0
  setToolStage('')
  async function sync(){
   if(inflight)return
   inflight=true
   try{
    const result=await window.yorw.research.events({id:selected!,after})
    if(!active||!result.ok)return
    for(const event of result.value.items){
     after=event.sequence
     const status=researchStage(event.kind,event.data)
     if(status!==undefined)setToolStage(status)
    }
    if(tick===0||result.value.items.length||runningRef.current||tick%8===0)await load(selected!)
    if(active&&tick%8===0)await refresh()
    tick++
   }catch{/* A later poll reconciles after a transient interruption. */}
   finally{inflight=false}
  }
  void sync()
  const interval=setInterval(()=>void sync(),600)
  return()=>{active=false;clearInterval(interval)}
 },[selected])
 useEffect(()=>{if(follow.current&&body.current)body.current.scrollTop=body.current.scrollHeight;else if(body.current)setUnread(true)},[view?.items.map(t=>t.id+':'+t.body_md.length+':'+t.status+':'+t.web_pending?.length).join('|')])
 async function send(question=text,newScope=scope,newSession=selected,files=attachments,home=editingHome.current){
  if(!question.trim()||busy)return
  setBusy(true);setNotice('');setAway(false);setUnread(false);follow.current=true
  const nav=navigationEpoch.current
  const payload=request.current??{...(files.length?{selected_document_ids:files.map(d=>d.id)}:{}),session_id:newSession,scope:newScope,question,request_id:crypto.randomUUID(),...(profile?{profile_id:profile}:{})}
  request.current=payload
  try{
   const result=await window.yorw.research.ask(payload)
   if(result.ok){
    window.dispatchEvent(new CustomEvent('research-input-accepted',{detail:{question,home}}))
    const stored=draft.read(newSession??'new')
    const ownsDraft=!stored||stored.text===question&&stored.attachments.map(item=>item.id).join()===files.map(item=>item.id).join()
    if(!home&&ownsDraft)draft.save(newSession??'new',emptyDraft(newScope))
    if(navigationEpoch.current===nav){
     if(ownsDraft||!newSession||home){setText('');setAttachments([])}
     request.current=null
     editingHome.current=false
     selectedRef.current=result.value.session_id;setSelected(result.value.session_id);setEarlier([]);setOlderBefore(undefined)
     await load(result.value.session_id)
    }
    await refresh()
   }else if(navigationEpoch.current===nav)setNotice(label(result.code))
  }catch{if(navigationEpoch.current===nav)setNotice('发送连接中断，输入已保留；重试会复用本次请求，避免重复执行。')}
  finally{setBusy(false)}
 }
 function choose(id:string|null,nextScope:ResearchScope={mode:'workspace',topic_id:null},question=''){
  editingHome.current=false
  navigationEpoch.current++
  loadEpoch.current++
  const stored=draft.read(id??'new')
  request.current=null;setSelected(id);selectedRef.current=id;setView(null);setEarlier([]);setOlderBefore(undefined)
  setAttachments(stored?.attachments??[])
  setScope(id?nextScope:stored?.scope??nextScope)
  setText(question||stored?.text||'')
  setNotice('');setAway(false);setUnread(false);follow.current=true
 }
 useEffect(()=>{
  function launch(){
   const value=researchLaunch()
   if(!value||value.sequence===launchSeen.current)return
   launchSeen.current=value.sequence
   choose(null,value.scope,value.question)
   if(value.mode==='edit-home'){
    // Keep the independent new-session draft intact, even for an attachments-only handoff.
    restored.current=true
    editingHome.current=true
    setText(value.question);setAttachments(value.attachments);setScope(value.scope)
    requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('.research-host textarea[aria-label="研究问题"]')?.focus())
    return
   }
   if(value.question){
    setAttachments(value.attachments);setScope(value.scope)
    void send(value.question,value.scope,null,value.attachments,value.mode==='send-home')
   }
  }
  launch()
  window.addEventListener('research-open',launch)
  return()=>window.removeEventListener('research-open',launch)
 },[profile,busy,selected,text,attachments,draft.ready])
 async function changeScope(id:string){request.current=null;const next=scopeFrom(id);if(!view){setScope(next);saveInput(text,attachments,next);return}setBusy(true);try{const result=await window.yorw.research.edit({id:view.session.id,version:view.session.version,scope:next});if(result.ok){setScope(result.value.scope);await load(result.value.id);setNotice('研究范围已修改，旧消息保留，后续上下文按新范围核对。')}else setNotice(label(result.code))}finally{setBusy(false)}}
 async function renameSession(session:ResearchSession,title:string){const result=await window.yorw.research.edit({id:session.id,version:session.version,title});if(!result.ok){setNotice(label(result.code));return false}await refresh();if(selectedRef.current===session.id)await load(session.id);return true}
 async function moveSession(session:ResearchSession,partition:string){const result=await window.yorw.research.edit({id:session.id,version:session.version,partition});if(!result.ok){setNotice(label(result.code));return false}await refresh();if(selectedRef.current===session.id)await load(session.id);return true}
 async function editPartition(name:string,partition:string){for(const session of sessions.filter(item=>item.partition===name)){const result=await window.yorw.research.edit({id:session.id,version:session.version,partition});if(!result.ok){setNotice(label(result.code));await refresh();return false}}await refresh();if(selectedRef.current)await load(selectedRef.current);return true}
 async function renamePartition(from:string,to:string){return editPartition(from,to)}
 async function removePartition(name:string){return editPartition(name,'')}
 function archiveSession(session:ResearchSession){void window.yorw.research.edit({id:session.id,version:session.version,archived:!session.archived}).then(result=>{if(result.ok){void refresh();if(selectedRef.current===session.id)void load(session.id)}else setNotice(label(result.code))})}
 function removeSession(session:ResearchSession){if(!window.confirm('删除此会话？它将不再参与助理上下文，已采纳的正式资料保留。'))return;void window.yorw.research.remove({id:session.id,version:session.version}).then(result=>{if(result.ok){draft.save(session.id,emptyDraft());if(selectedRef.current===session.id)choose(null);void refresh()}else setNotice(label(result.code))})}
 const tasks=[...earlier,...(view?.items??[])],running=tasks.find(t=>t.status==='running')
 runningRef.current=!!running
 return <div ref={historyWidth.containerRef} className={`research-workspace${history?'':' history-collapsed'}`} aria-label="研究助理会话" style={{'--research-history-width':`${historyWidth.width}px`} as React.CSSProperties}>
 {history&&<aside className="research-history"><div className="research-history-toolbar"><button className="ghost" onClick={()=>choose(null)}><Plus size={16}/>新会话</button><button className="ghost" title="收起会话" aria-label="收起会话" onClick={()=>setHistory(false)}><PanelLeftClose size={18}/></button></div><label className="research-history-archived"><input type="checkbox" checked={archived} onChange={e=>setArchived(e.target.checked)}/>显示归档</label><ResearchSessionList sessions={sessions} selected={selected} archived={archived} onOpen={s=>choose(s.id,s.scope)} onRename={renameSession} onPartition={moveSession} onRenamePartition={renamePartition} onRemovePartition={removePartition} onArchive={archiveSession} onRemove={removeSession}/></aside>}
 {history&&<SplitPane pane={historyWidth} label="调整历史会话宽度"/>}
 {memoryOpen&&<ResearchMemoryPanel initialScope={scope.topic_id??'global'} topics={topics} onClose={()=>setMemoryOpen(false)}/>}
 <section className="research-conversation"><header className="research-toolbar">{!history&&<button className="ghost" title="历史会话" aria-label="历史会话" onClick={()=>setHistory(true)}><PanelLeftOpen size={18}/></button>}<button onClick={()=>setMemoryOpen(true)}>研究记忆</button><strong>{view?.session.title??'研究讨论'}</strong>{!history&&<button onClick={()=>choose(null)}>新会话</button>}
 {view&&<MoreActions label="会话操作" icon={<Ellipsis size={18}/>}><button disabled={busy} onClick={()=>{void window.yorw.research.edit({id:view.session.id,version:view.session.version,archived:!view.session.archived}).then(r=>{if(r.ok){void load(view.session.id);void refresh()}else setNotice(label(r.code))})}}>{view.session.archived?'恢复会话':'归档'}</button><button onClick={()=>{if(window.confirm('删除此会话？它将不再参与助理上下文，已采纳的正式资料保留。'))void window.yorw.research.remove({id:view.session.id,version:view.session.version}).then(r=>{if(r.ok){draft.save(view.session.id,emptyDraft());choose(null);void refresh()}else setNotice(label(r.code))})}}>删除</button></MoreActions>}</header>
  {away&&!!running?.web_pending?.length&&<button onClick={()=>body.current?.querySelector('[aria-label="待确认联网请求"]')?.scrollIntoView({block:'nearest'})}>查看待确认联网请求</button>}
 <p className="research-notice"  role="status">{notice||toolStage||(draft.persistError?'草稿当前只能保存在本次窗口。':'')}</p>
 <div className="research-messages" ref={body} onScroll={()=>{if(body.current){const atBottom=body.current.scrollHeight-body.current.scrollTop-body.current.clientHeight<70;follow.current=atBottom;setAway(!atBottom);if(atBottom)setUnread(false)}}}>
 {view&&(olderBefore===undefined?view.before:olderBefore)&&<button onClick={()=>void window.yorw.research.get({id:view.session.id,before:olderBefore===undefined?view.before!:olderBefore!}).then(r=>{if(r.ok){setEarlier(old=>[...r.value.items,...old]);setOlderBefore(r.value.before)}})}>载入更早消息</button>}
 {!tasks.length&&<p>提出研究问题，查找材料或梳理思路。</p>}
 {tasks.map(task=><article key={task.id} className="research-turn"><div className="research-question">{task.question}</div>
 {task.selected_documents?.length ? <div className="attachment-history">本轮附件 · {task.selected_documents.map(d=>d.original_name).join('、')}
 {task.status!=='running'&&task.selected_documents.filter(d=>!task.sources.some(s=>s.document_id===d.id)).map(d=><div key={d.id}>未取得原文证据 · {d.original_name}</div>)}
 </div>:null}
 <ResearchActivity task={task}/>
 <MarkdownPreview citations={[...task.sources,...(task.web_sources??[])].map(source=>source.citation)} body={task.body_md||(task.status==='running'?'正在检索与思考…':'暂无回复正文。')}/><ReplyReferences items={task.references??[]}/><ProposalList taskId={task.id} refreshKey={`${task.status}:${task.tool_calls?.length??0}`} proposalIds={task.related_proposal_ids??[]}/>{!!task.sources.length&&<details className="research-sources"><summary>文献与工作区来源 · {task.sources.length}</summary>{task.sources.map(source=><button data-citation={source.citation} key={source.citation} disabled={!source.available} onClick={()=>{if(source.kind==='document'&&source.document_id)navigate(source.document_id,{page:source.page,block_id:source.block_id,evidence:source.text});else if(source.kind==='topic')onOpenTopic(source.object_id);else if(source.document_id)window.dispatchEvent(new CustomEvent('reading-note-open',{detail:{document_id:source.document_id,note_id:source.object_id}}))}}>[{source.citation}] {source.title}{source.page?` · 第 ${source.page} 页`:''}{!source.available?' · 来源不可用':''}</button>)}</details>}{task.tool_calls?.some(call=>call.name==='search_local'&&!!call.summary?.reason)&&<p role="status">语义检索不可用，已改用本地文字匹配。</p>}<ResearchRecall items={task.memory_recall??[]} onChange={()=>void load(task.session_id)} onSource={source=>{
    if(source.kind==='document'&&source.document_id){
     navigate(source.document_id,{page:source.page,block_id:source.block_id,evidence:source.text})
    }else if(source.kind==='topic'){onOpenTopic(source.object_id)}
    else if(source.document_id)window.dispatchEvent(new CustomEvent('reading-note-open',{detail:{document_id:source.document_id,note_id:source.object_id}}))
   }}/><ResearchWebPanel task={task} onDecision={()=>void load(task.session_id)}/>{task.status!=='completed'&&(task.tool_calls??[]).filter(record=>record.status!=='ok').map(record=><p role="status" key={record.call_id}>{task.status==='running'&&record.correctable?'工具参数正在纠正：':'工具调用未完成：'}{record.error?.code??record.status}{record.error?.field?`（${record.error.field}）`:''}</p>)}{task.error_code&&<p role="status">{task.body_md?'已保留部分回答。'+label(task.error_code):label(task.error_code)}</p>}{task.status==='running'&&typeof task.usage.turns==='number'&&<p role="status">已执行 {task.usage.turns} 轮、{task.usage.tool_calls??0} 次工具调用</p>}{task.status!=='running'&&<AnswerActions body={task.body_md} disabled={busy||!!running||!!view?.session.archived} retry={()=>{request.current=null;void send(task.question,scope,selected,task.selected_documents??[])}}/>}</article>)}
 </div><ResearchComposer onStop={running?()=>void window.yorw.research.cancel(running.id).then(r=>{if(!r.ok)setNotice(label(r.code));void load(running.session_id)}):undefined} value={text} onChange={value=>{setText(value);request.current=null;saveInput(value,attachments,scope)}} onSend={()=>void send()} disabled={busy||!!running||!!view?.session.archived} label="研究问题" placeholder="输入研究问题，也可以继续追问" controls={<><ResearchAttachments disabled={busy||!!running} value={attachments} onChange={files=>{setAttachments(files);request.current=null;saveInput(text,files,scope)}}/><label><select title="研究范围" aria-label="研究范围" disabled={busy} value={scopeValue(scope)} onChange={e=>void changeScope(e.target.value)}><option value="workspace">整个工作区</option>{topics.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></label><label><select title="研究模型" aria-label="研究模型" value={profile} disabled={busy||!!running} onChange={e=>{setProfile(e.target.value);request.current=null}}><option value="">使用默认研究模型</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}</select></label><WebIndicator/>{away&&<button type="button" onClick={()=>{follow.current=true;setAway(false);setUnread(false);if(body.current)body.current.scrollTop=body.current.scrollHeight}}>{unread?'有新内容 · 回到最新':'回到最新'}</button>}</>}/>

 </section></div>
}
