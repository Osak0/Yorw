import {expect, test, vi} from 'vitest'
import {retrievalConsent} from '../src/main/retrieval-consent'
import {Intelligence} from '../src/main/intelligence'
import {Research} from '../src/main/research'
import type {Backend} from '../src/main/backend'
import type {Providers} from '../src/main/providers'

const prompt = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({dialog:{showMessageBox:prompt}}))
const id = '12345678-1234-4234-8234-123456789abc'

function fixture() {
  let prefs = {semantic_decided:false, semantic_enabled:false, metadata_enabled:false, version:1}
  const request = vi.fn(async (path:string, method?:string, body?:any) => {
    if(path==='/v1/ai/preferences'){
      if(method==='PUT') prefs = {...body,version:prefs.version+1}
      return prefs
    }
    if(path==='/v1/providers')return {items:[{kind:'embedding',version:2}]}
    return {}
  })
  const embeddingCredentials = vi.fn(async()=>({key:'fixture',version:2}))
  const providers = {embeddingCredentials,researchCredentials:async()=>({profile_id:id,config_version:1,key:'chat-fixture'})} as unknown as Providers
  const backend = {request} as unknown as Backend
  return {backend,request,embeddingCredentials,ai:new Intelligence(backend,providers),agent:new Research(backend,providers)}
}

test('the first two concurrent uses share a default-local decision, remembered after refusal',async()=>{
  prompt.mockReset().mockResolvedValue({response:0})
  const {backend,ai,embeddingCredentials} = fixture()
  const choices = await Promise.all([retrievalConsent(backend),retrievalConsent(backend)])
  expect(choices.every(p=>p.semantic_decided&&!p.semantic_enabled)).toBe(true)
  await ai.run({kind:'search',text:'query',request_id:id,target_id:id})
  expect(prompt).toHaveBeenCalledTimes(1)
  expect(prompt.mock.calls[0][0]).toMatchObject({cancelId:0,defaultId:0})
  expect(embeddingCredentials).not.toHaveBeenCalled()
})

test('Storage opt-out and House revocation prevent credential reads, Garden uses private headers',async()=>{
  prompt.mockReset().mockResolvedValue({response:1})
  const {backend,request,ai,agent,embeddingCredentials} = fixture()
  const prefs = await retrievalConsent(backend)
  expect(prefs.semantic_enabled).toBe(true)
  await ai.run({kind:'search',text:'query',request_id:id,target_id:id,semantic:false})
  expect(embeddingCredentials).not.toHaveBeenCalled()
  const ask = {question:'query',scope:{mode:'workspace' as const},request_id:id}
  await agent.ask(ask)
  expect(request).toHaveBeenLastCalledWith('/v1/research/ask','POST',expect.objectContaining(ask),'chat-fixture',
    {chat:{key:'',version:0},embedding:{key:'fixture',version:2}})
  await ai.savePreferences({...prefs,semantic_enabled:false})
  await agent.ask(ask)
  expect(embeddingCredentials).toHaveBeenCalledTimes(1)
  expect(prompt).toHaveBeenCalledTimes(1)
})
