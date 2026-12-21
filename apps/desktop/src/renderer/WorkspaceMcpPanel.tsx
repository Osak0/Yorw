import React,{useEffect,useRef,useState} from 'react'
import type {WorkspaceAction,WorkspaceService,WebSettings,MetadataSettings} from '../shared/status'
import {ResearchBudgetPanel} from './ResearchBudgetPanel'
import './workspace-mcp.css'

const labels:Record<string,string>={
 list_selected_documents:'列出本轮所选文献',
 read_document:'按页浏览正文片段',
 read_local:'核验原文并生成引用',
 search_local:'搜索范围内正文',
 browse_library:'浏览 Storage 逻辑目录',
 search_library:'搜索目录和文件名',
 inspect_document:'查看文献资料',
 inspect_topic:'查看专题与笔记范围',
 browse_garden:'浏览 Garden 专题',
 find_relations:'查找文献和专题关联',
 inspect_scope:'查看可读对象',
 inspect_workspace:'查看工作区结构'
}

export function WorkspaceMcpPanel({active,onManageWeb}:{active:boolean;onManageWeb?:()=>void}){
 const [web,setWeb]=useState<WebSettings>()
 const [check,setCheck]=useState('尚未检测')
 const [checking,setChecking]=useState(false)
 useEffect(()=>{
  if(!active)return
  let live=true
  void window.yorw.research.webSettings().then(r=>{
   if(live&&r.ok){setWeb(r.value);setCheck('尚未检测')}
  }).catch(()=>{if(live)setWeb(undefined)})
  return ()=>{live=false}
 },[active])
 async function checkWeb(){
  setChecking(true)
  try{
   const result=await window.yorw.research.checkWeb()
   setCheck(result.ok&&result.value.ok?'连接正常':'连接失败，请核对网络和 Exa 设置')
  }catch{setCheck('连接失败，请检查网络')}
  finally{setChecking(false)}
 }
 const [service,setService]=useState<WorkspaceService>()
 const [busy,setBusy]=useState(false)
 const [notice,setNotice]=useState('')
 const pending=useRef(false)

 async function update(action:WorkspaceAction){
  if(pending.current)return
  if((action==='disable'||action==='revoke')&&!window.confirm('将停止正在使用本机文献服务的任务并撤销授权，已生成的方案会保留。继续吗？'))return
  pending.current=true
  if(action!=='status'){setBusy(true);setNotice('')}
  try{
   const result=await window.yorw.research.workspaceMcp(action)
   if(!result.ok){
    if(action==='status')setService(undefined)
    setNotice(result.code==='MCP_DISABLED'?'服务已关闭。':'未能连接本机服务，请重试。')
    return
   }
   setService(result.value)
   if(action==='enable'||action==='disable'||action==='revoke')window.dispatchEvent(new Event('web-settings-updated'))
   if(action==='check')setNotice(result.value.verified?'连接正常，已核对工具清单。':'未能验证工具清单。')
   if(action==='revoke')setNotice('已撤销当前授权。下次选文将使用新凭据。')
   if(action==='disable'||action==='enable')setNotice(result.value.enabled?'已启用文献读取。':'已关闭文献读取。')
  }catch{
   setNotice('操作失败，请重试。')
  }finally{
   pending.current=false
   setBusy(false)
  }
 }

 useEffect(()=>{
  if(!active)return
  void update('status')
  const timer=setInterval(()=>void update('status'),3000)
  return ()=>clearInterval(timer)
 },[active])

 return <><ResearchBudgetPanel/><h2>MCP 服务</h2><section className="workspace-mcp" aria-label="本机文献服务">
  <header><h2>Workspace MCP</h2>
   <span>{!service?'状态未知':!service.enabled?'已关闭':service.active?'正在读取':'已启用'}</span>
   <button disabled={busy||!service} onClick={()=>void update(service?.enabled?'disable':'enable')}>{service?.enabled?'关闭服务':'启用服务'}</button>
  </header>
  <p>允许研究助理读取当前会话范围内的资料。添加附件时只读取本轮所选文献。关闭后，无附件会话改用本机读取。</p>
  <details><summary>可用工具与访问凭据</summary>
  {service?.tools.map(tool=><div className="workspace-tool" key={tool}><span>{labels[tool]??tool}</span><code>{tool}</code></div>)}
  <h3>访问凭据</h3>
  <p>每次任务自动签发临时凭据，任务结束即失效。此服务无需填写 API Key。模型凭据在「研究助理模型」中管理。</p>
  </details><footer>
   <button className="primary" disabled={busy||!service?.enabled} onClick={()=>void update('check')}>检测连接</button>
   <button disabled={busy||!service?.active} onClick={()=>void update('revoke')}>撤销当前授权</button>
   <span role="status">{notice}</span>
  </footer>
 </section>
 <section className="workspace-mcp" aria-label="Exa 服务">
  <header><h2>Exa 联网搜索</h2><span>{!web?'状态未知':web.enabled?'已启用':'已关闭'}</span>
  <button onClick={onManageWeb}>管理联网设置</button></header>
  <p>搜索网页及获取公开网页正文。开启后研究助理可自动向 Exa 发送检索词及网址，可能产生费用。</p>
  <footer><button disabled={!web?.enabled||checking} onClick={()=>void checkWeb()}>检查 Exa 连接</button>
  <span role="status">{checking?'正在检测…':check}</span></footer>
 </section><MetadataPanel active={active}/></>
}

function MetadataPanel({active}:{active:boolean}){
 const [settings,setSettings]=useState<MetadataSettings>()
 const [busy,setBusy]=useState(false)
 const [message,setMessage]=useState('')
 useEffect(()=>{
  if(!active)return
  let live=true
  void window.yorw.research.metadataSettings().then(r=>{
    if(live&&r.ok)setSettings(r.value)
    else if(live)setMessage('无法读取书目服务状态，请重新打开设置。')
  }).catch(()=>{if(live)setMessage('本机服务暂不可用。')})
  return ()=>{live=false}
 },[active])
 async function toggle(){
  if(!settings||busy)return
  setBusy(true)
  try{
   const result=await window.yorw.research.saveMetadataSettings({enabled:!settings.enabled,version:settings.version})
   if(!result.ok){setMessage('未保存，请重新打开设置后重试。');return}
   setSettings(result.value)
   setMessage('')
   window.dispatchEvent(new Event('web-settings-updated'))
  }catch{setMessage('本机服务暂不可用，未保存。')}
  finally{setBusy(false)}
 }
 return <section className="workspace-mcp" aria-label="Crossref 学术检索">
  <header><h2>Crossref 学术检索</h2><span>{!settings?'状态未知':settings.enabled?'已启用':'已关闭'}</span>
   <button disabled={!settings||busy} onClick={toggle}>{settings?.enabled?'关闭学术检索':'启用学术检索'}</button></header>
  <p>检索论文、核验 DOI，无需密钥。开启后可自动向 Crossref 发送查询或 DOI。仅返回书目元数据，不读取全文或修改文献资料。</p>
  {message&&<p role="alert">{message}</p>}
 </section>
}
