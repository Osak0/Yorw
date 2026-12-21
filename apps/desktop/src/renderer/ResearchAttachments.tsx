import {Plus,X} from 'lucide-react'
import React,{useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import type {Attachment,DocumentRecord,CollaborationProposal} from '../shared/status'
import {folderPath} from './LibraryDirectory'
import './research-attachments.css'

const MAX_DOCUMENTS=10
type Option=DocumentRecord & {path:string}
const statuses:Record<string,string>={ready:'已解析',partial:'部分解析',failed:'解析失败，请重新解析',pending:'等待解析',running:'正在解析',unsupported:'暂不支持该格式',empty:'无可读正文'}

export function ResearchAttachments({value,onChange,disabled,anchorId}:{anchorId?:string|null;value:Attachment[];onChange:(next:Attachment[])=>void;disabled?:boolean}){
 const dialog=useRef<HTMLDialogElement>(null)
 const [documents,setDocuments]=useState<Option[]>([])
 const [query,setQuery]=useState(''),[message,setMessage]=useState('')
 const [draft,setDraft]=useState<Attachment[]>([])
 async function open(){
  setDraft(value);setQuery('');setDocuments([]);setMessage('正在读取文献…')
  dialog.current?.showModal()
  try{
   const [list,folders]=await Promise.all([window.yorw.documents.list(),window.yorw.documents.library({action:'list'})])
   if(!list.ok||!folders.ok)throw Error()
   setDocuments(list.value.items.map(d=>({...d,path:['Storage',...folderPath(folders.value.items,d.folder_id??'').map(f=>f.name)].join(' / ')})))
   setMessage('')
  }catch{setMessage('文献列表加载失败，请关闭后重试。')}
 }
 function toggle(doc:Option){
  setMessage('')
  if(draft.some(d=>d.id===doc.id))setDraft(draft.filter(d=>d.id!==doc.id))
  else if(draft.length>=MAX_DOCUMENTS)setMessage('每次最多选择 10 篇，请先移除一篇。')
  else setDraft([...draft,{id:doc.id,original_name:doc.original_name}])
 }
 const matches=documents.filter(d=>d.id!==anchorId).filter(d=>[d.original_name,d.title,d.path].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
 return <>
  {!!value.length&&<div className="attach-chips">{value.map(d=><button type="button" key={d.id} disabled={disabled} title={d.original_name} aria-label={'移除 '+d.original_name} onClick={()=>onChange(value.filter(item=>item.id!==d.id))}><span>{d.original_name}</span><X size={15} aria-hidden="true"/></button>)}</div>}
  <button type="button" className="attach-open" aria-label="选择文献" title="选择文献" disabled={disabled} onClick={()=>void open()}><Plus size={18}/></button>
  {typeof document!=='undefined'&&createPortal(<dialog ref={dialog} className="attach-dialog" aria-label="选择 Storage 文献">
    <header><strong>选择 Storage 文献</strong><span>已选 {draft.length} / {MAX_DOCUMENTS}</span></header>
    <input aria-label="搜索文献" placeholder="搜索文件名、标题或目录" value={query} onChange={event=>setQuery(event.target.value)}/>
    <div className="attach-options">
     {matches.map(doc=>{
      const status=doc.parse_status||doc.extraction_status
      const selected=draft.some(d=>d.id===doc.id)
      return <button type="button" key={doc.id} className="attach-option" aria-pressed={selected} disabled={!selected&&!['ready','partial'].includes(status)} onClick={()=>toggle(doc)}>
       <span>{selected?'☑':'☐'}</span><div>{doc.original_name}<small>{doc.path}</small></div><small>{statuses[status]??'暂无可用正文'}</small>
      </button>
     })}
     {!matches.length&&!message&&<p>未找到文献</p>}
    </div>
    <p role="status">{message||(anchorId?'当前文献已包含。追加文献仅用于本轮，发送成功后清空。':'附件仅用于本轮，发送成功后清空。未选附件时按研究范围检索。')}</p>
    <footer><button type="button" disabled={!draft.length} onClick={()=>{setDraft([]);setMessage('')}}>清空选择</button><button type="button" onClick={()=>dialog.current?.close()}>取消</button><button type="button" className="primary attach-done" onClick={()=>{onChange(draft);dialog.current?.close()}}>完成选择</button></footer>
  </dialog>,document.body)}
 </>
}

export function SelectionSummary({item}:{item:CollaborationProposal}){
 if(!item.selected_documents?.length)return null
 const groups=item.operations.filter(op=>op.action==='create_topic')
 const links=item.operations.filter(op=>op.action==='link')
 const unread=item.selected_documents.filter(doc=>!item.sources.some(s=>s.document_id===doc.id))
 return <div className="selection-summary">
  <strong>专题计划 · {groups.length} 个专题 · {new Set(links.map(op=>op.first)).size} 篇拟关联文献</strong>
  {groups.map(group=><small key={group.key}>{group.title}（{links.filter(link=>link.second==='$'+group.key).length} 篇）</small>)}
  {!!unread.length&&<small>未读取原文，未纳入分组：{unread.map(d=>d.original_name).join('、')}</small>}
 </div>
}
