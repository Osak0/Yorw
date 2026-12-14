import React,{useEffect,useState} from 'react'
import {Copy,RotateCcw,Globe} from 'lucide-react'
import type {ResearchTask,ResearchToolCall} from '../shared/status'

export function activityLabel(calls:ResearchToolCall[]){
  const failed=calls.filter(call=>call.status!=='ok'||call.summary?.state==='unavailable').length
  const evidence=new Set(calls.flatMap(call=>call.status==='ok'?call.citations??[]:[]))
  return [calls.length+' 次工具调用', evidence.size?evidence.size+' 条来源':'',failed?failed+' 次未成功':''].filter(Boolean).join(' · ')
}

function target(call:ResearchToolCall,task:ResearchTask){
  const names = new Set<string>()
  for(const ref of call.refs??[]){
    const doc=task.selected_documents?.find(d=>d.id===ref.id)
    const source=task.sources.find(s=>s.object_id===ref.id||s.document_id===ref.id)
    names.add(doc?.original_name||source?.title||ref.kind+' '+ref.id)
  }
  if(!names.size&&typeof call.summary?.title==='string')names.add(call.summary.title)
  if(call.name==='list_selected_documents')names.add('本轮所选文献')
  for(const key of ['query','doi','title','document_id','topic_id','url','id']){
    const value=call.input?.[key]
    if(!names.size && typeof value==='string')names.add(task.selected_documents?.find(d=>d.id===value)?.original_name||value)
  }
  return [...names].join('、')
}

export function ResearchActivity({task}:{task:ResearchTask}){
  const calls=task.tool_calls??[]
  return <details className="research-activity">
    <summary>{calls.length?activityLabel(calls):'回答配置'}</summary>
    {calls.map(c=><div key={c.call_id}>
      <code>{c.name}</code> {target(c,task)} · {c.transport==='mcp'?'MCP':'原生'} · {c.summary?.state==='not_indexed'?'未收录':c.summary?.state==='unavailable'?'未执行或不可用':c.status==='ok'?'成功':c.status==='blocked'?'已拦截':'失败'}
      {c.elapsed_ms!=null&&' · '+(c.elapsed_ms<0.01?'<0.01':c.elapsed_ms.toFixed(2))+' ms'}
      {c.replayed&&' · 复用结果'}{c.truncated&&' · 已截断'}{c.citations?.map(id=>' ['+id+']')}
    </div>)}
    <small>{task.profile.name} · {task.profile.model} · {task.scope.mode==='topic'?'专题范围':'工作区范围'}</small>
  </details>
}

export function AnswerActions({body,disabled,retry}:{body:string;disabled:boolean;retry:()=>void}){
  const [message,setMessage]=useState('')
  async function copy(){
    try {await navigator.clipboard.writeText(body);setMessage('已复制')}
    catch {setMessage('复制失败，请选中正文后按 Ctrl+C')}
  }
  return <footer className="answer-actions">
    <button className="ghost" title="复制回答" aria-label="复制回答" disabled={!body} onClick={copy}><Copy size={16}/></button>
    <button className="ghost" title="重新回答" aria-label="重新回答" disabled={disabled} onClick={retry}><RotateCcw size={16}/></button>
    <small role="status">{message}</small>
  </footer>
}

export function WebIndicator(){
  const [label,setLabel]=useState('联网状态未知')
  useEffect(()=>{
    let version=0
    async function update(){
      const id=++version
      const [r,meta]=await Promise.all([window.yorw.research.webSettings().catch(()=>null),
        window.yorw.research.metadataSettings().catch(()=>null)])
      if(id===version)setLabel(meta?.ok&&meta.value.enabled?(r?.ok&&r.value.enabled?'Exa + Crossref':'Crossref') :
        !r?.ok||!meta?.ok?'联网状态未知':!r.value.enabled?'联网关闭':
        r.value.key_error?'联网未就绪':'联网需确认')
    }
    void update()
    window.addEventListener('web-settings-updated',update)
    return ()=>{version++;window.removeEventListener('web-settings-updated',update)}
  },[])
  return <small className="web-indicator" title="在 House 配置联网服务，每次联网都需确认"><Globe size={16}/>{label}</small>
}
