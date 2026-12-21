import type { Backend } from './backend'
import type { Providers } from './providers'
import type { ChatInput } from '../shared/status'
const id = (value: unknown): string => { if(typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw new Error('INVALID_INPUT');return value }
export class Chat {
  constructor(private backend: Backend, private providers: Providers) {}
  list(value: unknown) { return this.backend.request(`/v1/documents/${id(value)}/chat`) }
  history(value:unknown) { return this.backend.request(`/v1/documents/${id(value)}/chat/history`) }
  cancel(value: unknown) { return this.backend.request(`/v1/chat/${id(value)}/cancel`,'POST',{}) }
  note(value: unknown) { return this.backend.request(`/v1/chat/${id(value)}/note`,'POST',{}) }
  async ask(input: ChatInput) {
    if(!input || typeof input.question !== 'string' || !input.question.trim() || input.question.length>4000 || !Array.isArray(input.segment_ids) || !input.segment_ids.length || input.segment_ids.length>8 || !Number.isSafeInteger(input.config_version)) throw new Error('INVALID_INPUT')
    const identity=id(input.document_id), segments=input.segment_ids.map(id)
    const {profile_id,config_version,key}=await this.providers.researchCredentials()
    if(config_version!==input.config_version) throw new Error('CONFIG_CHANGED')
    return this.backend.request(`/v1/documents/${identity}/chat`,'POST',
      {question:input.question.trim(),segment_ids:segments,config_version},undefined,
      {chat:{profile_id,version:config_version,key},embedding:{version:0,key:''}})
  }
}
