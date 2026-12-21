import type {BrowserWindow} from 'electron'
import type {Backend} from './backend'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'

export async function runSelectionSmoke(window:BrowserWindow, backend:Backend, folder:string) {
 const fixtures=[
  '短期记忆实验。我们对话结束后按实体召回历史片段，用蓝杉作为实体，十次查询命中七次。',
  '长期记忆实验。我们用青松测试跨会话时间衰减，删除失效记忆使过期回答从六次下降为两次。',
  '图像证据实验。对灰塔图像遮挡局部区域后，模型仍报告已遮挡的圆环，提示视觉幻觉。'
 ]
 for(const [i,text] of fixtures.entries()){
  const form=new FormData()
  form.append('file',new Blob([text],{type:'text/plain'}),'研究记录'+(i+1)+'.txt')
  const {document}=await backend.request('/v1/documents/import','POST',form)
  for(let attempt=0;;attempt++){
   if((await backend.request('/v1/documents/'+document.id)).extraction_status==='ready')break
   if(attempt>100)throw Error('PARSE_TIMEOUT')
   await new Promise(resolve=>setTimeout(resolve,100))
  }
 }
 const prefs=await backend.request('/v1/research-memory/preferences')
 await backend.request('/v1/research-memory/preferences','PUT',{...prefs,enabled:false})
 const proof=await window.webContents.executeJavaScript(`(async()=>{
   const pause=()=>new Promise(r=>setTimeout(r,150))
   const wait=async(fn,label)=>{const end=Date.now()+(label==='TASK'?190000:10000);while(Date.now()<end){if(await fn())return;await pause()}throw Error(label)}
   const find=s=>document.querySelector(s)
   await wait(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Garden'),'GARDEN')
   ;[...document.querySelectorAll('button')].find(b=>b.textContent==='Garden').click()
   await wait(()=>find('#research-home-input'),'HOME')
   {
    find('.research-entry .attach-open').click()
    await wait(()=>document.querySelectorAll('.attach-option').length===3,'PICK')
    for(const option of [...document.querySelectorAll('.attach-option')].sort((a,b)=>a.textContent.localeCompare(b.textContent))){option.click();await pause()}
    find('.attach-done').click();await pause()
    find('.research-entry .attach-chips button').click();await pause()
    if(document.querySelectorAll('.research-entry .attach-chips button').length!==2)throw Error('REMOVE')
    find('.research-entry .attach-open').click()
    await wait(()=>find('.attach-option[aria-pressed=false]'),'RESELECT')
    find('.attach-option[aria-pressed=false]').click();await pause()
    find('.attach-done').click();await pause()
    if(document.querySelectorAll('.research-entry .attach-chips button').length!==3)throw Error('COUNT')
   }
   const openDraft=()=>find('.research-entry [aria-label="在研究助理中继续编辑"]').click()
   const editor=()=>find('.research-host textarea[aria-label="研究问题"]')
   if(find('.research-entry [aria-label="在研究助理中继续编辑"]'))throw Error('EMPTY_EXPANSION')
   const input=find('#research-home-input')
   const question='根据这几篇文件创建相关专题'+('\\n请保留原文依据。').repeat(18)
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,question)
   input.dispatchEvent(new Event('input',{bubbles:true}))
   await wait(()=>find('.research-entry [aria-label="在研究助理中继续编辑"]'),'OVERFLOW')
   openDraft()
   await wait(()=>editor()?.getClientRects().length&&editor().value===question&&document.querySelectorAll('.research-host .attach-chips button').length===3,'HANDOFF')
   if((await window.yorw.research.list()).value.items.length)throw Error('AUTO_SEND')
   for(const mode of ['dark','light']){
    find('.theme-picker summary').click()
    find('.theme-picker [data-mode="'+mode+'"]').click()
    await pause()
    if(!editor().value||document.querySelectorAll('.research-host .attach-chips button').length!==3)throw Error('HANDOFF_DRAFT')
    if((await window.yorw.research.list()).value.items.length)throw Error('AUTO_SEND')
   }
   find('.research-host .skill-trigger').click()
   await wait(()=>find('.skill-library[open] .skill-row button'),'SKILL_OPEN')
   find('.skill-library[open] .skill-row button').click()
   await pause()
   editor().closest('form').requestSubmit()
   let task
   await wait(async()=>{const sid=(await window.yorw.research.list()).value.items[0]?.id
    if(!sid)return false
    task=(await window.yorw.research.get({id:sid})).value.items.at(-1)
    return task&&task.status!=='running'},'TASK')
   await pause()
   if(task.related_proposal_ids.length)await wait(()=>find('.proposal-summary-open')&&find('.research-sources button'),'CARD')
   const clearedAfterSend=!editor().value&&!find('.research-host .attach-chips button')
   if(!clearedAfterSend)throw Error('STALE_ATTACHMENTS')
   if(task.skill_name!=='paper-review'||find('.research-host .skill-trigger').textContent!=='技能')throw Error('SKILL_ONCE')
   find('.research-host .attach-open').click();await pause()
   await wait(()=>find('dialog[open] .attach-option'),'REOPEN')
   find('dialog[open] .attach-option').click();await pause()
   find('dialog[open] .attach-done').click();await pause()
   find('.research-host .attach-open').click();await pause()
   await wait(()=>find('dialog[open] .attach-option[aria-pressed=true]'),'REOPEN_SELECTED')
   const control=label=>[...document.querySelectorAll('dialog[open] footer button')].find(b=>b.textContent===label)
   await wait(()=>control('清空选择')&&!control('清空选择').disabled,'CLEAR_READY')
   control('清空选择').click();await pause()
   await wait(()=>control('取消'),'CANCEL_READY')
   control('取消').click();await pause()
   if(!find('.research-host .attach-chips button'))throw Error('CANCEL_CHANGED_SELECTION')
   find('.research-host .attach-chips button').click();await pause()
   if(find('.research-host .attach-chips button'))throw Error('REMOVE_AGAIN')
   find('.research-host .attach-open').click();await pause()
   await wait(()=>find('dialog[open] .attach-option'),'CLEAR_REOPEN')
   find('dialog[open] .attach-option').click();await pause()
   await wait(()=>control('清空选择')&&!control('清空选择').disabled,'CLEAR_READY')
   control('清空选择').click();await pause()
   find('dialog[open] .attach-done').click();await pause()
   if(find('.research-host .attach-chips button'))throw Error('CLEAR_ALL')
   return {attachmentsOnly:true,draftAfterThemeChange:true,noAutomaticSend:true,clearedAfterSend,reselectAndRemove:true,clearAndCancel:true,skillOnce:true,model:task.profile.model,status:task.status,error:task.error_code,usage:task.usage,tools:task.tool_calls.map(({name,status,transport})=>({name,status,transport})),sources:task.sources.length,plans:task.related_proposal_ids.length}
 })().catch(e=>({failed:/^[A-Z_]+$/.test(e.message)?e.message:'WINDOW'}))`)
 await writeFile(join(folder,'selection.json'),JSON.stringify(proof,null,2))
 await writeFile(join(folder,'selection.png'),(await window.webContents.capturePage()).toPNG())
 if(process.argv.some(a=>a.startsWith('--live-config='))&&proof.model==='owned-fixture')throw Error('WRONG_MODEL')
 if(proof.failed||proof.status!=='completed'||proof.plans!==1||proof.sources!==3)throw Error('SELECTION_FAILED')
 const step=async(name:string,js:string)=>{
  const result=await window.webContents.executeJavaScript(`(async()=>{
   const find=s=>document.querySelector(s)
   const wait=async fn=>{for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,80))}throw Error('TIMEOUT')}
   const click=text=>[...document.querySelectorAll('.proposal-dossier button')].find(b=>b.textContent===text).click()
   ${js}
   return true
  })().catch(()=>false)`)
  await new Promise(resolve=>setTimeout(resolve,300))
  await writeFile(join(folder,name+'.png'),(await window.webContents.capturePage()).toPNG())
  if(!result)throw Error('STEP_'+name)
 }
 if(process.argv.includes('--garden-ui-smoke')){
  await step('garden-dark',`
    find('.theme-picker summary').click()
    find('.theme-picker [data-mode=dark]').click()
    const search=find('[aria-label="搜索会话"]')
    const set=value=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,value);search.dispatchEvent(new Event('input',{bubbles:true}))}
    set('no-such-session-7c')
    await wait(()=>!find('.research-session-open'))
    set('')
    await wait(()=>find('.research-session-open'))
    const pane=find('[aria-label="调整历史会话宽度"]')
    const old=Number(pane.getAttribute('aria-valuenow'))
    pane.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))
    await wait(()=>Number(pane.getAttribute('aria-valuenow'))>old)
    find('.research-activity').open=true
    find('.research-sources').open=true
    find('.research-messages').scrollTop=0
  `)
 }
 await step('detail',`
   if((await window.yorw.garden.list()).value.items.length)throw Error()
   find('.proposal-summary-open').click()
   await wait(()=>find('.proposal-dossier .proposal-evidence'))
   find('.proposal-dossier .proposal-evidence').open=true
 `)
 await step('accepted',`
   const boxes=[...document.querySelectorAll('.proposal-dossier input[type=checkbox]')]
   for(const box of boxes)if(box.checked)box.click()
   const link=find('.proposal-op-relation').closest('article').querySelector('input')
   link.click()
   await wait(()=>document.querySelectorAll('.proposal-dossier input:checked').length===2)
   click('采纳所选')
   await wait(()=>document.querySelectorAll('.proposal-results li').length===2)
 `)
 await step('topic',`
   click('打开专题')
   await wait(()=>find('[data-tab-key^="topic:"]'))
 `)
 await step('undone',`
   find('[data-tab-key^="proposal:"]').click()
   await wait(()=>find('.proposal-results'))
   const confirm=window.confirm
   try{window.confirm=()=>true;click('撤回本次采纳')}finally{window.confirm=confirm}
   await wait(()=>find('.proposal-results')?.textContent.includes('已撤回'))
   if((await window.yorw.garden.list()).value.items.length)throw Error()
 `)
 await step('house-mcp',`
   const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent===text)
   button('House').click()
   await wait(()=>find('.house-entries'))
   ;[...document.querySelectorAll('.house-entries button')].find(b=>b.querySelector('strong')?.textContent==='研究助理工具').click()
   await wait(()=>button('关闭服务')&&!button('关闭服务').disabled)
   const confirm=window.confirm
   try{window.confirm=()=>true;button('关闭服务').click()}finally{window.confirm=confirm}
   await wait(()=>button('启用服务')&&!button('启用服务').disabled)
   if((await window.yorw.research.workspaceMcp('status')).value.enabled)throw Error()
   button('启用服务').click()
   await wait(()=>button('检测连接')&&!button('检测连接').disabled)
   button('检测连接').click()
   await wait(()=>find('[aria-label="本机文献服务"] [role=status]')?.textContent.includes('连接正常'))
   const catalog=[...document.querySelectorAll('.workspace-tool code')].map(item=>item.textContent).sort()
   const state=await window.yorw.research.workspaceMcp('status')
   const expected=['browse_garden','browse_library','find_relations','inspect_document','inspect_scope',
    'inspect_topic','inspect_workspace','list_selected_documents','read_document','read_local','search_library','search_local'].sort()
   if(!state.ok||JSON.stringify(catalog)!==JSON.stringify(expected)||JSON.stringify([...state.value.tools].sort())!==JSON.stringify(expected))throw Error()
 `)
 await writeFile(join(folder,'steps.json'),JSON.stringify({detail:true,partial:true,navigation:true,undo:true,house:true}))
}
