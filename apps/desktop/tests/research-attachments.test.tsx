import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect,test,vi} from 'vitest'
import {Research} from '../src/main/research'
import type {Backend} from '../src/main/backend'
import type {Providers} from '../src/main/providers'
import type {CollaborationProposal,ResearchAsk} from '../src/shared/status'
import {ResearchAttachments,SelectionSummary} from '../src/renderer/ResearchAttachments'

const id='12345678-1234-4234-8234-123456789abc'
const doc={id,original_name:'Memory.txt'}

test('validate selection before loading credentials and forward only IDs',async()=>{
 const request=vi.fn().mockResolvedValue({semantic_decided:true,semantic_enabled:false})
 const researchCredentials=vi.fn().mockResolvedValue({profile_id:id,config_version:1,key:'fixture'})
 const research=new Research({request} as unknown as Backend,{researchCredentials} as unknown as Providers)
 const input:ResearchAsk={question:'Create topics',request_id:id,scope:{mode:'workspace'}}
 for(const ids of [['../outside'],Array(11).fill(id)]){
  await expect(research.ask({...input,selected_document_ids:ids})).rejects.toThrow('INVALID_INPUT')
 }
 expect(researchCredentials).not.toHaveBeenCalled()
 await research.ask({...input,selected_document_ids:[id]})
 expect(request).toHaveBeenCalledWith('/v1/research/ask','POST',
  {...input,profile_id:id,config_version:1,session_id:null,selected_document_ids:[id]},'fixture')
 await research.ask({...input,scope:{mode:'document',document_id:id}})
 expect(researchCredentials.mock.calls).toEqual([[undefined],[undefined]])
 expect(request).toHaveBeenLastCalledWith('/v1/research/ask','POST',
  {...input,scope:{mode:'document',document_id:id},profile_id:id,config_version:1,session_id:null},'fixture')
})

test('attachments are removable and unread evidence is explicit on the group summary',()=>{
 const chips=renderToStaticMarkup(<ResearchAttachments value={[doc]} onChange={()=>{}}/>)
 expect(chips).toContain('移除 Memory.txt')
 const item={selected_documents:[doc,{id:'2',original_name:'Unread.txt'}],sources:[{document_id:id}],
  operations:[{key:'group',action:'create_topic',title:'Recall'},{action:'link',first:id,second:'$group'}]} as CollaborationProposal
 const summary=renderToStaticMarkup(<SelectionSummary item={item}/>)
 expect(summary).toContain('1 个专题 · 1 篇拟关联文献')
 expect(summary).toContain('Recall（1 篇）')
 expect(summary).toContain('未读取原文，未纳入分组：Unread.txt')
})

test('workspace service IPC accepts only predefined operations',async()=>{
 const request=vi.fn()
 const research=new Research({request} as unknown as Backend,{} as Providers)
 for(const action of ['http://example.invalid','../sessions',{action:'check'},'','credentials']){
  expect(()=>research.workspaceMcp(action)).toThrow('INVALID_INPUT')
 }
 expect(request).not.toHaveBeenCalled()
 await research.workspaceMcp('status')
 expect(request).toHaveBeenLastCalledWith('/v1/research/workspace-mcp')
 for(const action of ['enable','disable','check','revoke']){
  await research.workspaceMcp(action)
  expect(request).toHaveBeenLastCalledWith('/v1/research/workspace-mcp/'+action,'POST',{})
 }
})
