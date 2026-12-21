import {houseForms} from './house-forms'
import {useSuccessExpiry} from './WorkspaceUI'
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
  if(!active||saved)return
  let live=true
  void window.yorw.research.webSettings().then(result=>{
   if(!live)return
   if(result.ok){setSaved(result.value);setEnabled(result.value.enabled)}
   else setNotice(reason(result.code))
  }).catch(()=>{if(live)setNotice('设置加载失败。')})
  return ()=>{live=false}
 },[active])
 const dirty=!!saved&&(enabled!==saved.enabled||!!key||clear)
 useSuccessExpiry(notice,()=>setNotice(''),notice==='已保存。')
 useEffect(()=>{
  houseForms.set('web',{dirty,save:async()=>!!(await save())})
  return ()=>{houseForms.delete('web')}
 },[saved,dirty,enabled,key,clear,busy])
 async function save(){
  if(!saved||busy)return
  setBusy(true)
  try{
   const result=await window.yorw.research.saveWeb({enabled,version:saved.version,key:key||undefined,clear_key:clear})
   if(result.ok){
    setSaved(result.value)
    window.dispatchEvent(new Event('web-settings-updated'))
    setEnabled(result.value.enabled)
    setKey('')
    setClear(false)
    setNotice('已保存。')
    return true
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
  <p>{!saved?'状态未知':saved.enabled?'配置已启用':'配置已关闭'} · {dirty?'有未保存更改':saved?.enabled?'可检测连接':'未连接'}</p>
  <label className="check"><input type="checkbox" aria-label="启用联网"  disabled={!saved||busy} checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>启用联网</label>
  <p>默认关闭。开启后，允许的会话可自动向 Exa 发送检索词或网址，可能产生费用。可在会话 MCP 菜单中关闭。</p>
  <label>Exa API Key（可选）<input type="password" autoComplete="off" value={key} disabled={clear||busy||!saved} onChange={e=>setKey(e.target.value)}/></label>
  <p>{saved?.key_error?'密钥读取失败。':saved?.has_key?'已加密保存密钥。':'使用 Exa 的无密钥访问额度。'}</p>
  <label className="check"><input type="checkbox" checked={clear} disabled={busy||!saved} onChange={e=>setClear(e.target.checked)}/>清除已保存密钥</label>
  <button disabled={busy||!saved} onClick={()=>void save()}>保存联网设置</button>
  <button disabled={dirty||busy||!saved?.enabled} onClick={()=>void test()}>检测 Exa 连接</button>
  <p role="status">{notice}</p>
 </section>
}

export function ResearchWebPanel({task,onDecision}:{task:ResearchTask;onDecision:()=>void}){
 const [busy,setBusy]=useState<string|null>(null)
 const [notice,setNotice]=useState('')
 const pending=task.status==='running'?task.web_pending??[]:[]
 const used=new Set(task.body_md.match(/\[W[1-9]\d?\]/g)??[])
 const sources=(task.web_sources??[]).filter(item=>used.has('['+item.citation+']'))
 const metadata=sources.filter(s=>s.kind==='metadata')
 const failures=new Set((task.tool_calls??[])
  .filter(call=>call.name==='web_search'||call.name==='web_fetch'||call.name==='lookup_doi'||call.name==='search_papers')
  .map(call=>call.summary?.code).filter((code):code is string=>typeof code==='string'&&code!=='WEB_IDENTIFY_ATTACHMENT_FIRST'))
 async function decide(id:string,approved:boolean){
  if(busy)return
  setBusy(id)
  setNotice('')
  try{
   const result=await window.yorw.research.decideWeb({task_id:task.id,id,approved,provider:pending.find(p=>p.id===id)?.provider})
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
   <p>批准后才会向对应服务发送下列参数。请检查有无私人信息。可以拒绝任一项，也可以停止任务。</p>
   {pending.map(item=><div className="research-web-item" key={item.id}>
    <strong>{item.provider} · {{web_search:'搜索',web_fetch:'读取网页',search_papers:'检索书目',lookup_doi:'核验 DOI'}[item.tool]}</strong>
    <p className="research-web-argument">{item.args.query??item.args.url??item.args.doi}</p>
    {item.tool==='search_papers'&&<p>年份 {item.args.year_from??'不限'} 至 {item.args.year_to??'不限'} · 最多 {item.args.limit??5} 条</p>}
    <button disabled={!!busy} onClick={()=>void decide(item.id,true)}>批准此请求</button>
    <button disabled={!!busy} onClick={()=>void decide(item.id,false)}>拒绝此请求</button>
   </div>)}
  </section>}
  {task.tool_calls?.some(call=>call.summary?.state==='not_indexed')&&<p role="status">Crossref 未收录该 DOI，不能据此认定论文不存在。</p>}
  {metadata.length>0&&<small>含 {metadata.length} 条 Crossref 书目记录，仅用于核验书目信息。</small>}
  {!!sources.length&&<details className="research-web" aria-label="外部来源"><summary>外部来源 · {sources.length}</summary>
   {sources.map(item=><div className="research-web-item" key={item.citation}>
    <button data-citation={item.citation} onClick={()=>void open(item.citation)}>[{item.citation}] {item.title||'标题未知'}</button>
    {item.kind==='metadata'&&<p><strong>Crossref · 仅书目元数据，非原文证据</strong><br/>
      {item.authors?.join('、')||'作者未知'}{item.authors_truncated?' 等':''} · {item.year??'年份未知'} · {item.venue||'出版物未知'} · {item.work_type||'类型未知'}<br/>DOI {item.doi}<br/>
      Crossref 登记引用数 {item.citation_count?.toLocaleString()??'未知'}</p>}
    <p>{item.domain} · {new Date(item.accessed_at).toLocaleString()}</p>
   </div>)}
  </details>}
  {[...failures].map(code=><p key={code} role="status">{reason(code)}</p>)}
  {notice&&<p role="status">{notice}</p>}
 </>
}
