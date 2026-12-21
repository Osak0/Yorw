import {ChevronDown} from 'lucide-react'
import {useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties} from 'react'
import {createPortal} from 'react-dom'
import {webProviders,type ResearchScope,type WebProvider,type WorkspaceService} from '../shared/status'

const localNames:Record<string,string>={
 list_selected_documents:'列出附件',search_local:'检索正文与笔记',read_local:'核对引用',read_document:'浏览正文',
 inspect_scope:'核对材料范围',find_relations:'查找关联',browse_library:'浏览目录',search_library:'搜索目录',
 inspect_document:'查看文献详情',inspect_topic:'查看专题',inspect_workspace:'查看工作区结构',browse_garden:'浏览专题',
}
const remoteNames:Record<WebProvider,string[]>={Crossref:['检索书目','核验 DOI'],Exa:['搜索网页','读取网页']}
const attachmentTools=['list_selected_documents','read_document','read_local']
const documentTools=[...attachmentTools,'search_local']

export function ResearchMcpMenu({scope,attachments,choice,onChange,disabled=false}:{
 scope:ResearchScope;attachments:number;choice:WebProvider[]|null;onChange:(choice:WebProvider[]|null)=>void;disabled?:boolean
}){
 const [open,setOpen]=useState(false)
 const [workspace,setWorkspace]=useState<WorkspaceService|null>(null)
 const [services,setServices]=useState<Record<WebProvider,boolean|null>>({Crossref:null,Exa:null})
 const [position,setPosition]=useState<CSSProperties>({})
 const id=useId(),anchor=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null)
 const read=useRef<()=>void>(()=>{})
 useEffect(()=>{
  let sequence=0
  async function refresh(){
   const n=++sequence
   const research=window.yorw.research
   const [local,exa,crossref]=await Promise.allSettled([
    research.workspaceMcp('status'),research.webSettings(),research.metadataSettings(),
   ])
   if(n!==sequence)return
   setWorkspace(local.status==='fulfilled'&&local.value.ok?local.value.value:null)
   setServices({Exa:exa.status==='fulfilled'&&exa.value.ok?exa.value.value.enabled:null,
    Crossref:crossref.status==='fulfilled'&&crossref.value.ok?crossref.value.value.enabled:null})
  }
  read.current=()=>void refresh()
  read.current()
  window.addEventListener('web-settings-updated',read.current)
  window.addEventListener('focus',read.current)
  return()=>{
   sequence++
   window.removeEventListener('web-settings-updated',read.current)
   window.removeEventListener('focus',read.current)
  }
 },[])
 useLayoutEffect(()=>{
  if(!open)return
  function place(){
   const button=anchor.current
   if(!button?.getClientRects().length){setOpen(false);return}
   const rect=button.getBoundingClientRect(),width=Math.min(320,window.innerWidth-16)
   const above=rect.top-12,below=window.innerHeight-rect.bottom-12
   const upward=above>below
   setPosition({width,left:Math.min(Math.max(8,rect.right-width),window.innerWidth-width-8),
    maxHeight:Math.max(0,upward?above:below),
    ...(upward?{bottom:window.innerHeight-rect.top+4}:{top:rect.bottom+4})})
  }
  place()
  panel.current?.focus({preventScroll:true})
  window.addEventListener('resize',place)
  window.addEventListener('scroll',place,true)
  return()=>{window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true)}
 },[open])
 useEffect(()=>{
  if(!open)return
  function outside(event:Event){
   const node=event.target as Node
   if(!panel.current?.contains(node)&&!anchor.current?.contains(node))setOpen(false)
  }
  function escape(event:KeyboardEvent){
   if(event.key!=='Escape')return
   event.preventDefault();event.stopPropagation();setOpen(false);anchor.current?.focus()
  }
  document.addEventListener('pointerdown',outside,true)
  document.addEventListener('focusin',outside)
  document.addEventListener('keydown',escape,true)
  return()=>{
   document.removeEventListener('pointerdown',outside,true)
   document.removeEventListener('focusin',outside)
   document.removeEventListener('keydown',escape,true)
  }
 },[open])
 const enabled=webProviders.filter(provider=>services[provider]===true)
 const wanted=choice??enabled
 const count=enabled.filter(provider=>wanted.includes(provider)).length
 const pending=webProviders.some(provider=>services[provider]===null)
 const summary=count?`${count} 项`:pending?'状态未知':'本地'
 const allowed=attachments?attachmentTools:scope.mode==='document'?documentTools:
  Object.keys(localNames).filter(name=>name!=='list_selected_documents')
 const tools=workspace&&(workspace.enabled?workspace.tools.filter(name=>allowed.includes(name)):attachments?[]:allowed)
 function openHouse(){
  setOpen(false)
  anchor.current?.closest<HTMLDialogElement>('dialog[open]')?.requestClose()
  window.dispatchEvent(new Event('open-mcp-settings'))
 }
 return <>
  <button className="research-mcp-trigger" type="button" ref={anchor} aria-expanded={open} aria-controls={open?id:undefined}
   aria-haspopup="dialog" aria-label={`MCP 服务，${summary}`} onClick={()=>{if(!open)read.current();setOpen(!open)}}>
   MCP <span>{summary}</span><ChevronDown size={14} aria-hidden="true"/>
  </button>
  {open&&createPortal(<div id={id} className="research-mcp-popover" style={position} ref={panel} tabIndex={-1} role="dialog" aria-label="MCP 服务">
   <details>
    <summary>Workspace · {!workspace?'状态未知':workspace.enabled?(workspace.active?'读取中':'已启用'):attachments?'已关闭':'使用本机读取'}</summary>
    <p>材料范围：{attachments?`${scope.mode==='document'?'本文及':''}所选 ${attachments} 篇文献`:scope.mode==='document'?'本文与阅读笔记':scope.mode==='topic'?'当前专题':'整个工作区'}</p>
    {!!tools?.length&&<ul>{tools.map(name=><li key={name}>{localNames[name]??name}</li>)}</ul>}
   </details>
   <fieldset disabled={disabled}>
    <legend>本会话外部服务</legend>
    {webProviders.map(provider=><div className="research-mcp-provider" key={provider}>
     <label><input type="checkbox" checked={services[provider]===true&&wanted.includes(provider)} disabled={services[provider]!==true}
      onChange={event=>onChange(webProviders.filter(p=>p===provider?event.target.checked:wanted.includes(p)))}/>{provider}</label>
     <details><summary>{services[provider]===null?'状态未知':services[provider]?'工具':'House 已关闭'}</summary>
      <ul>{remoteNames[provider].map(name=><li key={name}>{name}</li>)}</ul>
     </details>
    </div>)}
    {choice!==null&&<button type="button" onClick={()=>onChange(null)}>跟随 House</button>}
   </fieldset>
   <p>勾选后可自动发送检索词、DOI 或网址。取消勾选对下一轮生效。</p>
   <button type="button" onClick={openHouse}>在 House 管理</button>
  </div>,anchor.current?.closest('dialog[open]')??document.body)}
 </>
}
