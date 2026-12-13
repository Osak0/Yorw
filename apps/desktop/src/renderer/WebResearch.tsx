import React,{useEffect,useState} from 'react'
import type {ResearchTask,WebSettings} from '../shared/status'

const messages:Record<string,string>={
 WEB_DISABLED:'联网已关闭。',
 WEB_APPROVAL_EXPIRED:'此请求已结束或授权已过期。',
 WEB_AUTH:'服务凭据无效或访问被拒绝。',
 WEB_RATE_LIMIT:'服务暂时限流。',
 WEB_TIMEOUT:'服务响应超时。',
 WEB_PAGE_UNAVAILABLE:'未能读取该网页正文。',
 WEB_DENIED:'此请求未获批准。',
 WEB_UNAVAILABLE:'联网服务暂不可用。',
 WEB_CALL_LIMIT:'本次联网调用已达到上限。',
 KEY_UNAVAILABLE:'无法读取加密密钥，请重新保存或清除。',
 CONFIG_CONFLICT:'设置已变化，请重新打开此页。',
 SOURCE_UNAVAILABLE:'此网页来源已不可用。'
}
const reason=(code:string)=>messages[code]??'操作未完成，请重试。'

export function WebResearchSettings({active}:{active:boolean}){
 const [saved,setSaved]=useState<WebSettings|null>(null)
 const [enabled,setEnabled]=useState(false)
 const [key,setKey]=useState('')
 const [clear,setClear]=useState(false)
 const [busy,setBusy]=useState(false)
 const [notice,setNotice]=useState('')
 useEffect(()=>{
  if(!active)return
  let live=true
  void window.yorw.research.webSettings().then(result=>{
   if(!live)return
   if(result.ok){setSaved(result.value);setEnabled(result.value.enabled)}
   else setNotice(reason(result.code))
  }).catch(()=>{if(live)setNotice('设置加载失败。')})
  return ()=>{live=false}
 },[active])
 async function save(){
  if(!saved||busy)return
  setBusy(true)
  try{
   const result=await window.yorw.research.saveWeb({enabled,version:saved.version,key:key||undefined,clear_key:clear})
   if(result.ok){
    setSaved(result.value)
    setEnabled(result.value.enabled)
    setKey('')
    setClear(false)
    setNotice('已保存。')
   }else setNotice(reason(result.code))
  }catch{setNotice('设置保存失败。')}
  finally{setBusy(false)}
 }
 async function test(){
  if(busy)return
  setBusy(true)
  try{
   const result=await window.yorw.research.checkWeb()
   setNotice(result.ok?(result.value.ok?'连接正常，已核对工具清单。':reason(result.value.code??'')):reason(result.code))
  }catch{setNotice('连接检测失败。')}
  finally{setBusy(false)}
 }
 return <section className="provider" aria-label="Exa 联网设置">
  <label className="check"><input type="checkbox" aria-label="启用联网" disabled={!saved||busy} checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>启用联网</label>
  <p>默认关闭。Garden 每次联网前会显示拟发送的查询词或 URL，由你逐项批准。批准后，Exa 会收到该查询或地址，可能产生费用。</p>
  <label>Exa API Key（可选）<input type="password" autoComplete="off" value={key} disabled={clear||busy||!saved} onChange={e=>setKey(e.target.value)}/></label>
  <p>{saved?.key_error?'密钥读取失败。':saved?.has_key?'已加密保存密钥。':'使用 Exa 的无密钥访问额度。'}</p>
  <label className="check"><input type="checkbox" checked={clear} disabled={busy||!saved} onChange={e=>setClear(e.target.checked)}/>清除已保存密钥</label>
  <button disabled={busy||!saved} onClick={()=>void save()}>保存联网设置</button>
  <button disabled={busy||!saved?.enabled} onClick={()=>void test()}>检测 Exa 连接</button>
  <p role="status">{notice}</p>
 </section>
}

export function ResearchWebPanel({task,onDecision}:{task:ResearchTask;onDecision:()=>void}){
 const [busy,setBusy]=useState<string|null>(null)
 const [notice,setNotice]=useState('')
 const pending=task.status==='running'?task.web_pending??[]:[]
 const used=new Set(task.body_md.match(/\[W[1-8]\]/g)??[])
 const sources=(task.web_sources??[]).filter(item=>used.has('['+item.citation+']'))
 const failures=new Set((task.tool_calls??[])
  .filter(call=>call.name==='web_search'||call.name==='web_fetch')
  .map(call=>call.summary?.code).filter((code):code is string=>typeof code==='string'))
 async function decide(id:string,approved:boolean){
  if(busy)return
  setBusy(id)
  setNotice('')
  try{
   const result=await window.yorw.research.decideWeb({task_id:task.id,id,approved})
   if(!result.ok)setNotice(reason(result.code))
   onDecision()
  }catch{setNotice('未能确认授权状态，请刷新会话。')}
  finally{setBusy(null)}
 }
 async function open(citation:string){
  try{
   const result=await window.yorw.research.openWeb({task_id:task.id,citation})
   if(!result.ok)setNotice(reason(result.code))
  }catch{setNotice('未能打开网页来源。')}
 }
 return <>
  {!!pending.length&&<section className="research-web" aria-label="待确认联网请求">
   <h3>联网请求待确认</h3>
   <p>以下查询或地址在你批准后发送给 Exa。请检查有无私人信息。可以拒绝任一项，也可以停止任务。</p>
   {pending.map(item=><div className="research-web-item" key={item.id}>
    <strong>{item.tool==='web_search'?'搜索':'读取网页'}</strong>
    <p className="research-web-argument">{item.args.query??item.args.url}</p>
    <button disabled={!!busy} onClick={()=>void decide(item.id,true)}>批准此请求</button>
    <button disabled={!!busy} onClick={()=>void decide(item.id,false)}>拒绝此请求</button>
   </div>)}
  </section>}
  {!!sources.length&&<section className="research-web" aria-label="网页来源"><h3>网页来源</h3>
   {sources.map(item=><div className="research-web-item" key={item.citation}>
    <button onClick={()=>void open(item.citation)}>[{item.citation}] {item.title}</button>
    <p>{item.domain} · {new Date(item.accessed_at).toLocaleString()}</p>
   </div>)}
  </section>}
  {[...failures].map(code=><p key={code} role="status">{reason(code)}</p>)}
  {notice&&<p role="status">{notice}</p>}
 </>
}
