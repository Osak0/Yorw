import {retrievalConsent} from './retrieval-consent'
import type {ResearchAsk} from '../shared/status'
import type {Backend} from './backend'
import type {Providers} from './providers'
export class Research {
 constructor(private backend:Backend,private providers:Providers){}
 private id(value:string){if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw new Error('INVALID_INPUT');return value}
 async decideWeb(input:{task_id:string;id:string;approved:boolean;provider?:'Exa'|'Crossref'}){
  if(!input||typeof input.approved!=='boolean')throw new Error('INVALID_INPUT')
  const path=`/v1/research/tasks/${this.id(input.task_id)}/web/${this.id(input.id)}`
  const key=input.approved&&input.provider!=='Crossref'?await this.providers.webCredentials():undefined
  return this.backend.request(path,'POST',{approved:input.approved},key)
 }
 async webSource(input:{task_id:string;citation:string}){
  if(!input||typeof input.citation!=='string'||!/^W(?:[1-9]|[1-7][0-9]|80)$/.test(input.citation))throw new Error('INVALID_INPUT')
  const value=await this.backend.request(`/v1/research/tasks/${this.id(input.task_id)}/web/source/${input.citation}`)
  const url=new URL(value.url)
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('INVALID_INPUT')
  return url.href
 }
 workspaceMcp(action:unknown){
  const path='/v1/research/workspace-mcp'
  if(action==='status')return this.backend.request(path)
  if(typeof action!=='string'||!['enable','disable','check','revoke'].includes(action))throw new Error('INVALID_INPUT')
  return this.backend.request(path+'/'+action,'POST',{})
 }
 list(){return this.backend.request('/v1/research/sessions')}
 get(input:{id:string;before?:number}){if(input.before!==undefined&&(!Number.isSafeInteger(input.before)||input.before<1))throw new Error('INVALID_INPUT');return this.backend.request(`/v1/research/sessions/${this.id(input.id)}${input.before?'?before='+input.before:''}`)}
 async ask(input:ResearchAsk){
  if(!input||typeof input.question!=='string'||!input.question.trim()||input.question.length>4000)throw new Error('INVALID_INPUT')
  this.id(input.request_id)
  const ids=input.selected_document_ids
  if(ids!==undefined){
   if(!Array.isArray(ids)||ids.length>10)throw new Error('INVALID_INPUT')
   for(const id of ids)this.id(id)
  }
  if(input.session_id)this.id(input.session_id)
  const credentials=await this.providers.researchCredentials(input.profile_id)
  const prefs=ids?.length?undefined:await retrievalConsent(this.backend)
  const body={
   selected_document_ids:ids,question:input.question,request_id:input.request_id,
   session_id:input.session_id??null,scope:input.scope,
   profile_id:credentials.profile_id,config_version:credentials.config_version
  }
  const path='/v1/research/ask'
  const memoryChoice=ids?.length?undefined:await this.backend.request('/v1/research-memory/semantic')
  if(!(prefs?.semantic_enabled&&prefs.semantic_decided)&&!memoryChoice?.enabled)
   return this.backend.request(path,'POST',body,credentials.key)
  const embedding=await this.providers.embeddingCredentials()
  return this.backend.request(path,'POST',body,credentials.key,{chat:{key:'',version:0},embedding})
 }
 edit(input:any){if(input.title!==undefined&&(typeof input.title!=='string'||!input.title.trim()||input.title.length>80))throw new Error('INVALID_INPUT');if(input.partition!==undefined&&(typeof input.partition!=='string'||input.partition.length>40))throw new Error('INVALID_INPUT');return this.backend.request(`/v1/research/sessions/${this.id(input.id)}`,'PATCH',{version:input.version,...(input.scope?{scope:input.scope}:{}),...(input.archived!==undefined?{archived:input.archived}:{}),...(input.title!==undefined?{title:input.title.trim()}:{}),...(input.partition!==undefined?{partition:input.partition.trim()}:{})})}
 remove(input:{id:string;version:number}){if(!Number.isSafeInteger(input.version)||input.version<1)throw new Error('INVALID_INPUT');return this.backend.request(`/v1/research/sessions/${this.id(input.id)}?version=${input.version}`,'DELETE')}
 cancel(id:string){return this.backend.request(`/v1/research/tasks/${this.id(id)}/cancel`,'POST',{})}
 events(input:{id:string;after:number}){if(!Number.isSafeInteger(input.after)||input.after<0)throw new Error('INVALID_INPUT');return this.backend.request(`/v1/research/sessions/${this.id(input.id)}/events?after=${input.after}`)}
}

/** Background maintenance uses a dedicated connection; it never occupies the foreground slot. */
export class ResearchMemory {
 private scanning=false
 constructor(private backend:Backend,private providers:Providers){}
 private key(value:string){if(value==='global'||/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))return value;throw new Error('INVALID_INPUT')}
 semantic(){return this.backend.request('/v1/research-memory/semantic')}
 saveSemantic(input:unknown){return this.backend.request('/v1/research-memory/semantic','PUT',input)}
 view(key:string){return this.backend.request(`/v1/research-memory/${this.key(key)}`)}
 edit(input:any){const {scope_key,...value}=input;return this.backend.request(`/v1/research-memory/${this.key(scope_key)}`,'PATCH',value)}
 preferences(input:unknown){return this.backend.request('/v1/research-memory/preferences','PUT',input)}
 export(key:string){return this.backend.request(`/v1/research-memory/${this.key(key)}/export`,'POST',{})}
 async scan(){
  if(this.scanning)return
  this.scanning=true
  try{
   const pending=await this.backend.request('/v1/research-memory/pending') as {items:{scope_key:string}[]}
   for(const item of pending.items){
    let credentials
    try{const profiles=await this.providers.profileList();credentials=await this.providers.researchCredentials(profiles.defaults.memory_id??profiles.defaults.research_id??undefined)}
    catch{await this.backend.request(`/v1/research-memory/${this.key(item.scope_key)}/local`,'POST',{});continue}
    await this.backend.request(`/v1/research-memory/${this.key(item.scope_key)}/compress`,'POST',{profile_id:credentials.profile_id,config_version:credentials.config_version},credentials.key)
   }
  }catch{/* Maintenance failures do not affect foreground questions; journal remains durable. */}
  finally{this.scanning=false}
 }
}
