import type {ChatMessage,ChatSource,ReaderTarget} from '../shared/status'
import {generationError} from './generation-status'
import {MarkdownPreview} from './MarkdownPreview'

export function LegacyResearchTurn({message,navigate,onNote,onRetry,disabled}:{
 message:ChatMessage;navigate:(target:ReaderTarget)=>void;onNote:()=>void;onRetry:()=>void;disabled:boolean
}){
 const place=(source:ChatSource)=>source.physical_page?`第 ${source.physical_page} 页`:source.section_path?.join(' / ')||'内容块'
 const open=(source:ChatSource)=>navigate({page:source.physical_page??undefined,block_id:source.block_id??undefined,
  evidence:source.text,section_path:source.section_path})
 return <article data-message-id={message.id} className="research-turn chat-message">
  <div className="research-question">{message.question}</div>
  {message.error_code&&<p role="status">{generationError(message.error_code)}</p>}
  <MarkdownPreview body={message.body_md||'暂无回复正文。'}/>
  {!!message.sources.length&&<details className="research-sources"><summary>旧问答来源 · {message.sources.length}</summary>
   {message.sources.map((source,index)=><button type="button" key={`${source.id}:${index}`} data-citation={`S${index+1}`}
    disabled={!source.available} onClick={()=>open(source)}>[S{index+1}] · {place(source)}{!source.available?' · 来源不可用':''}</button>)}
  </details>}
  <div className="chat-actions"><button type="button" disabled={disabled} onClick={onRetry}>重新回答</button>
   {message.status==='completed'&&<button type="button" onClick={onNote}>{message.note_id?'打开笔记':'保存到笔记'}</button>}</div>
 </article>
}
