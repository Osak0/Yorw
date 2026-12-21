import {expect,test,vi} from 'vitest'
import {decodeDrafts} from '../src/renderer/research-drafts'
import {researchStage} from '../src/renderer/research-events'
const id='12345678-1234-4234-8234-123456789abc'

test('restores only bounded workspace drafts and eligible attachment shape',()=>{
 const drafts=decodeDrafts(JSON.stringify([
  ['new',{text:'owned draft',scope:{mode:'topic',topic_id:id},attachments:[
   {id,original_name:'Owned.txt'},{id:'x',original_name:'Invalid.txt'}
  ]}],
  ['../../unsafe',{text:'out of namespace',attachments:[]}],
  [id,{text:'x'.repeat(4096),scope:{mode:'topic',topic_id:'bad'},attachments:[]}],
 ]))
 expect([...drafts.keys()]).toEqual(['new',id])
 expect(drafts.get('new')).toEqual({text:'owned draft',scope:{mode:'topic',topic_id:id},attachments:[{id,original_name:'Owned.txt'}]})
 expect(drafts.get(id)?.text).toHaveLength(4000)
 expect(drafts.get(id)?.scope.mode).toBe('workspace')
 expect(decodeDrafts('{').size).toBe(0)
})

test('incremental status describes approvals, source reads and pending proposals',()=>{
 expect(researchStage('web_pending',{})).toContain('等待')
 expect(researchStage('tool',{status:'ok',name:'read_local'})).toContain('原文')
 expect(researchStage('tool',{status:'ok',name:'propose_changes'})).toContain('待采纳')
 expect(researchStage('agent_progress',{})).toBeUndefined()
 expect(researchStage('stopped',{})).toBe('')
})

test('a draft distinguishes House inheritance from explicitly local research',()=>{
 const drafts=decodeDrafts(JSON.stringify([
  ['home',{text:'',attachments:[],webProviders:[]}],
  ['new',{text:'',attachments:[],webProviders:['Exa','Crossref','Untrusted','Exa']}],
  [id,{text:'draft',attachments:[]}],
 ]))
 expect(drafts.get('home')?.webProviders).toEqual([])
 expect(drafts.get('new')?.webProviders).toEqual(['Crossref','Exa'])
 expect(drafts.get(id)?.webProviders).toBeUndefined()
})


test('memory embedding authorization is separate from document retrieval and skipped for attachments',async()=>{
 const {Research}=await import('../src/main/research')
 const request=vi.fn(async(path:string)=>{
  if(path==='/v1/ai/preferences')return {semantic_enabled:false,semantic_decided:true}
  if(path==='/v1/research-memory/semantic')return {enabled:true,provider_version:1}
  return {session_id:id,task_id:id}
 })
 const embeddingCredentials=vi.fn(async()=>({key:'fixture-secret',version:1}))
 const service=new Research({request} as never,{
  researchCredentials:async()=>({profile_id:id,config_version:1,key:'chat-fixture'}),
  embeddingCredentials
 } as never)
 const input={question:'Owned case',request_id:id,scope:{mode:'workspace' as const}}
 await service.ask(input)
 expect(request).toHaveBeenLastCalledWith('/v1/research/ask','POST',expect.not.objectContaining({key:'fixture-secret'}),
  'chat-fixture',{chat:{key:'',version:0},embedding:{key:'fixture-secret',version:1}})
 await service.ask({...input,selected_document_ids:[id]})
 expect(embeddingCredentials).toHaveBeenCalledTimes(1)
})
