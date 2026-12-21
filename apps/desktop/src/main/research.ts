import {retrievalConsent} from './retrieval-consent'
import {webProviders,type ResearchAsk,type WebProvider} from '../shared/status'
import type {Backend} from './backend'
import type {Providers} from './providers'
import {budgetFields,type BudgetEdit,type BudgetKey} from '../shared/research-budget'
export class Research {
 constructor(private backend:Backend,private providers:Providers,
   private readonly webAccess?:()=>Promise<{version:number;key:string}>){}
 private id(value:string){if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw new Error('INVALID_INPUT');return value}
 private webChoice(value:WebProvider[]|null){
  if(value===null)return null
  if(!Array.isArray(value)||value.length>2||value.some(item=>!webProviders.includes(item)))throw new Error('INVALID_INPUT')
  return value
 }
 setMcp(input:{id:string;expected:WebProvider[]|null;providers:WebProvider[]|null}){
  return this.backend.request(`/v1/research/sessions/${this.id(input.id)}/mcp`,'PUT',{
   expected:this.webChoice(input.expected),providers:this.webChoice(input.providers)
  })
 }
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
 budget(){return this.backend.request('/v1/research/budget')}
 saveBudget(input:BudgetEdit){
  if(!input||!Number.isSafeInteger(input.version)||input.version<1||!input.overrides||
     typeof input.overrides!=='object'||Array.isArray(input.overrides))throw new Error('INVALID_INPUT')
  for(const [key,value] of Object.entries(input.overrides)){
   if(!Object.hasOwn(budgetFields,key))throw new Error('INVALID_INPUT')
   const [min,max]=budgetFields[key as BudgetKey]
   if(!Number.isSafeInteger(value)||value<min||value>max)throw new Error('INVALID_INPUT')
  }
  return this.backend.request('/v1/research/budget','PUT',{version:input.version,overrides:input.overrides})
 }
 list(){return this.backend.request('/v1/research/sessions')}
 document(id:string){return this.backend.request(`/v1/research/documents/${this.id(id)}`)}
 saveNote(id:string){return this.backend.request(`/v1/research/tasks/${this.id(id)}/note`,'POST',{})}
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
  const document=input.scope?.mode==='document'
  if(document)this.id(input.scope.document_id!)
  const credentials=await this.providers.researchCredentials(input.profile_id)
  const prefs=ids?.length?undefined:await retrievalConsent(this.backend)
  const body={
   ...(input.skill?{skill:{name:input.skill.name,instructions:input.skill.instructions}}:{}),
   selected_document_ids:ids,question:input.question,request_id:input.request_id,
   session_id:input.session_id??null,scope:input.scope,
   web_providers:input.web_providers===undefined?undefined:this.webChoice(input.web_providers),
   profile_id:credentials.profile_id,config_version:credentials.config_version
  }
  const path='/v1/research/ask'
  const memoryChoice=ids?.length?undefined:await this.backend.request('/v1/research-memory/semantic')
  const semantic=(prefs?.semantic_enabled&&prefs.semantic_decided)||memoryChoice?.enabled
  const auth=semantic?{chat:{key:'',version:0},embedding:await this.providers.embeddingCredentials()}:undefined
  if(this.webAccess){
   const web=input.web_providers&&!input.web_providers.includes('Exa')?{version:0,key:''}:await this.webAccess()
   return this.backend.request(path,'POST',body,credentials.key,auth,web)
  }
  return auth?this.backend.request(path,'POST',body,credentials.key,auth):this.backend.request(path,'POST',body,credentials.key)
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
 view(key:string,options?:unknown){
  const path=`/v1/research-memory/${this.key(key)}`
  if(options===undefined)return this.backend.request(path)
  if(options===null||typeof options!=='object'||Array.isArray(options))throw new Error('INVALID_INPUT')
  const input=options as Record<string,unknown>
  if(Object.keys(input).some(name=>name!=='q'&&name!=='document_id'))throw new Error('INVALID_INPUT')
  const query=new URLSearchParams()
  if(input.q!==undefined){
   if(typeof input.q!=='string'||input.q.length>200)throw new Error('INVALID_INPUT')
   if(input.q)query.set('q',input.q)
  }
  if(input.document_id!==undefined&&input.document_id!==null&&input.document_id!==''){
   if(typeof input.document_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.document_id))throw new Error('INVALID_INPUT')
   query.set('document_id',input.document_id)
  }
  const search=query.toString()
  return this.backend.request(path+(search?'?'+search:''))
 }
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
