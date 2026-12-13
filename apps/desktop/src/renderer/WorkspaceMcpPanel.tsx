import React,{useEffect,useRef,useState} from 'react'
import type {WorkspaceAction,WorkspaceService} from '../shared/status'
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

export function WorkspaceMcpPanel({active}:{active:boolean}){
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

 return <section className="workspace-mcp" aria-label="本机文献服务">
  <header><h2>Workspace MCP</h2>
   <span>{!service?'状态未知':!service.enabled?'已关闭':service.active?'正在读取':'已启用'}</span>
   <button disabled={busy||!service} onClick={()=>void update(service?.enabled?'disable':'enable')}>{service?.enabled?'关闭服务':'启用服务'}</button>
  </header>
  <p>允许研究助理读取当前会话范围内的资料。添加附件时只读取本轮所选文献。关闭后，无附件会话改用本机读取。</p>
  <h3>可用工具</h3>
  {service?.tools.map(tool=><div className="workspace-tool" key={tool}><span>{labels[tool]??tool}</span><code>{tool}</code></div>)}
  <h3>访问凭据</h3>
  <p>每次任务自动签发临时凭据，任务结束即失效。此服务无需填写 API Key。模型凭据在「研究助理模型」中管理。</p>
  <footer>
   <button className="primary" disabled={busy||!service?.enabled} onClick={()=>void update('check')}>检测连接</button>
   <button disabled={busy||!service?.active} onClick={()=>void update('revoke')}>撤销当前授权</button>
   <span role="status">{notice}</span>
  </footer>
 </section>
}
