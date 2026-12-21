import type {Attachment,ResearchScope,WebProvider} from '../shared/status'
import type {ResearchSkill} from './research-skills'
export const RESEARCH_TAB_ID='00000000-0000-4000-8000-000000000002'
type LaunchMode='default'|'send-home'|'edit-home'
let pending={skill:null as ResearchSkill|null,mode:'default' as LaunchMode,attachments:[] as Attachment[],sequence:0,question:'',scope:{mode:'workspace'} as ResearchScope,sessionId:null as string|null,webProviders:null as WebProvider[]|null}
let consumed=0
export function researchLaunch(){
 if(pending.sequence<=consumed)return null
 consumed=pending.sequence
 return pending
}
export function openResearch(question='',scope:ResearchScope={mode:'workspace'},attachments:Attachment[]=[],mode:LaunchMode='default',sessionId:string|null=null,webProviders:WebProvider[]|null=null,skill:ResearchSkill|null=null){pending={skill,mode,attachments,sequence:pending.sequence+1,question,scope,sessionId,webProviders};window.dispatchEvent(new Event('research-open'))}
