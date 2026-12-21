import {useEffect,useRef,useState} from 'react'
import {webProviders,type Attachment,type ResearchScope,type WebProvider} from '../shared/status'

export interface ResearchDraft {
 text:string
 attachments:Attachment[]
 scope:ResearchScope
 webProviders?:WebProvider[]
}

export const emptyDraft=(scope:ResearchScope={mode:'workspace',topic_id:null}):ResearchDraft=>({text:'',attachments:[],scope})
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const allowedKey=(key:string)=>key==='home'||key==='new'||uuid.test(key)||(key.startsWith('document:')&&uuid.test(key.slice(9)))
export const researchDraftKey=(scope:ResearchScope, session:string|null, fallback='new')=>
 scope.mode==='document'?`document:${scope.document_id}`:session??fallback

export function decodeDrafts(raw:string|null):Map<string,ResearchDraft>{
 const output=new Map<string,ResearchDraft>()
 try{
  const data:unknown=JSON.parse(raw??'[]')
  if(!Array.isArray(data))return output
  for(const entry of data.slice(-30)){
   if(!Array.isArray(entry)||typeof entry[0]!=='string'||!allowedKey(entry[0]))continue
   const draft=entry[1] as Partial<ResearchDraft>|undefined
   if(typeof draft?.text!=='string'||!Array.isArray(draft.attachments))continue
   const scope=draft.scope?.mode==='document'&&uuid.test(draft.scope.document_id)?draft.scope:
    draft.scope?.mode==='topic'&&typeof draft.scope.topic_id==='string'&&uuid.test(draft.scope.topic_id)
    ?draft.scope:{mode:'workspace' as const,topic_id:null}
   const attachments=draft.attachments.filter((item):item is Attachment=>typeof item?.id==='string'&&uuid.test(item.id)&&typeof item?.original_name==='string').slice(0,10)
   const selection=draft.webProviders
   const providers=Array.isArray(selection)?webProviders.filter(provider=>selection.includes(provider)):undefined
   output.set(entry[0],{text:draft.text.slice(0,4000),attachments,scope,...(providers?{webProviders:providers}:{})})
  }
 }catch{/* Malformed local drafts can be replaced by new input. */}
 return output
}

export function useResearchDrafts(){
 const pending=useRef(new Map<string,ResearchDraft>())
 const key=useRef<string|undefined>(undefined)
 const [ready,setReady]=useState(false)
 const [persistError,setPersistError]=useState(false)
 function write(){
  if(!key.current)return
  try{
   const records=decodeDrafts(localStorage.getItem(key.current))
   for(const [id,draft] of pending.current){
    records.delete(id)
    if(draft.text.trim()||draft.attachments.length||draft.webProviders!==undefined||((id==='home'||id==='new')&&draft.scope.mode==='topic'))records.set(id,draft)
   }
   localStorage.setItem(key.current,JSON.stringify([...records].slice(-30)))
   pending.current.clear()
   setPersistError(false)
  }catch{setPersistError(true)}
 }
 useEffect(()=>{
  let active=true
  void window.yorw.workspace.info().then(result=>{
   if(!active||!result.ok)return
   key.current='yorw-research-drafts:'+result.value.workspace_id
   write()
  }).catch(()=>{if(active)setPersistError(true)}).finally(()=>{if(active)setReady(true)})
  return ()=>{active=false}
 },[])
 return {
  ready,persistError,
  read(id:string){
   if(pending.current.has(id))return pending.current.get(id)
   if(!key.current)return undefined
   try{return decodeDrafts(localStorage.getItem(key.current)).get(id)}
   catch{return undefined}
  },
  save(id:string,draft:ResearchDraft){
   pending.current.set(id,draft)
   write()
  }
 }
}
