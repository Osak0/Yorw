import type {Backend} from './backend'
import type {Providers} from './providers'
import {randomUUID} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'

/** Live model evaluation with only synthetic research preferences. */
export async function runLiveMemoryRecall(backend:Backend,providers:Providers,profileId:string,folder:string){
 const credentials=await providers.researchCredentials(profileId)
 const memory='/v1/research-memory/global'
 const config=await backend.request('/v1/research-memory/preferences')
 await backend.request('/v1/research-memory/preferences','PUT',{...config,enabled:false})
 const option=await backend.request('/v1/research-memory/semantic')
 if(option.enabled)throw Error('MEMORY_FIXTURE_SCOPE')
 let state=await backend.request(memory)
 state=await backend.request(memory,'PATCH',{version:state.content_version,text:'约定：当前登记代号是青栎。只用于演示。'})
 const first=state.entries.find((entry:{text_md:string})=>entry.text_md.includes('青栎'))
 const query='根据当前研究记忆，本轮登记代号是什么？只回复代号。没有相关背景时只回复：未知。'
 async function ask(expected:string,forbidden:string,entry_id?:string,session_id?:string){
  const started=await backend.request('/v1/research/ask','POST',{
   request_id:randomUUID(),question:query,scope:{mode:'workspace'},session_id,
   profile_id:credentials.profile_id,config_version:credentials.config_version},credentials.key)
  for(let i=0;i<500;i++){
   const snapshot=await backend.request('/v1/research/sessions/'+started.session_id)
   const task=snapshot.items.find((item:{id:string})=>item.id===started.task_id)
   if(task&&task.status!=='running'){
    return {ok:task.status==='completed'&&task.body_md.includes(expected)&&!task.body_md.includes(forbidden)
      &&(entry_id?task.memory_recall.some((item:{id:string})=>item.id===entry_id):!task.memory_recall.some((item:{text:string})=>item.text.includes(forbidden))),
      status:task.status,scope:started.session_id,citations:task.sources.length}
   }
   await new Promise(resolve=>setTimeout(resolve,100))
  }
  throw Error('MEMORY_LIVE_TIMEOUT')
 }
 const before=await ask('青栎','竹青',first.id)
 state=await backend.request(memory,'PATCH',{version:state.content_version,entry_id:first.id,
   action:'correct',text:'纠正：当前登记代号是竹青。旧代号已作废。'})
 const current=state.entries.find((entry:{text_md:string})=>entry.text_md.includes('竹青'))
 const corrected=await ask('竹青','青栎',current.id)
 state=await backend.request(memory,'PATCH',{version:state.content_version,entry_id:current.id,action:'forget'})
 const forgotten=await ask('未知','竹青',undefined,corrected.scope)
 const results=[before,corrected,forgotten].map(({scope:_,...record})=>record)
 const report={cases:['cross-session','corrected','forgotten-followup'],results,
   correctionFollowing:corrected.ok,forgetLeakage:forgotten.ok?0:1,
   crossSession:before.scope!==corrected.scope,semanticEnabled:false}
 await writeFile(join(folder,'memory-live.json'),JSON.stringify(report,null,2))
 if(!before.ok||!corrected.ok||!forgotten.ok)throw Error('MEMORY_LIVE_ASSERTION')
}
