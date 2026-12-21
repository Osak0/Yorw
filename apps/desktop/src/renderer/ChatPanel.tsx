import type {ReaderTarget} from '../shared/status'
import {ResearchAssistant} from './ResearchAssistant'
import './chat.css'

export function ChatPanel({documentId,title,onPage,onNavigate,onNote,searchHost}:{
 documentId:string;title?:string;searchHost?:HTMLElement|null;onPage?:(page:number)=>void;
 onNavigate?:(target:ReaderTarget)=>void;onNote(id:string):void
}){
 return <ResearchAssistant key={documentId} onOpenTopic={()=>{}} documentSurface={{
  id:documentId,title:title||'当前文献',searchHost,onNote,
  onNavigate:target=>{if(onNavigate)onNavigate(target);else if(target.page)onPage?.(target.page)},
 }}/>
}
