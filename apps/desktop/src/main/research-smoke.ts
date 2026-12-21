import {decodeToolFixture} from './model-tool-fixture'
import {createServer} from 'node:http'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import type {BrowserWindow} from 'electron'
import type {Backend} from './backend'
import type {Providers} from './providers'
import {runHouseMemorySmoke,seedHouseMemoryFixtures} from './research-memory-smoke'
export async function runResearchSmoke(window:BrowserWindow,backend:Backend,providers:Providers,folder:string){
 let requests=0,embeddingCalls=0,webDecisions=0
 let recallCapture:{question:string;guide:string;memory:string}|null=null
 const server=createServer(async(req,res)=>{const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const data=JSON.parse(Buffer.concat(chunks).toString());requests++
  if(req.url?.endsWith('/embeddings')){
   embeddingCalls++
   res.writeHead(200,{'Content-Type':'application/json'})
   res.end(JSON.stringify({data:data.input.map((_:string,index:number)=>({index,embedding:[1,0]}))}))
   return
  }
  const lastUser=[...(data.messages??[])].reverse().find((m:any)=>m.role==='user')?.content
  if(typeof lastUser==='string'&&lastUser.includes('House recall fixture question')){
   const text=(m:any)=>typeof m.content==='string'?m.content:''
   recallCapture={
    question:lastUser,
    guide:data.messages.filter((m:any)=>m.role==='system'&&text(m).startsWith('用户研究指引')).map(text).join('\n'),
    memory:data.messages.filter((m:any)=>m.role==='user'&&text(m).startsWith('[自动召回的历史背景')).map(text).join('\n')
   }
   res.writeHead(200,{'Content-Type':'text/event-stream'})
   res.write('data: '+JSON.stringify({choices:[{delta:{content:'House recall fixture acknowledged.'},finish_reason:'stop'}]})+'\n\n')
   res.end('data: [DONE]\n\n')
   return
  }
  const results=data.messages.filter((m:any)=>m.role==='tool'),actual=!!data.tools.find((t:any)=>t.function.name==='read_local').function.parameters.properties.handle
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  const emit=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\n')
  if(data.messages.some((m:any)=>m.role==='user'&&m.content==='Crossref approval fixture')){
   if(!results.length){
    const calls=[['search_papers',{query:'public fixture',year_from:2020,limit:3}],['lookup_doi',{doi:'https://doi.org/10.18653/v1/N19-1423'}]]
    emit({tool_calls:calls.map(([name,args],index)=>({index,id:'metadata-'+index,type:'function',
      function:{name,arguments:JSON.stringify(args)}}))},'tool_calls')
   }else{
    emit({content:results.every((r:any)=>decodeToolFixture(r.content).code==='WEB_DENIED')?'Local fallback only':'Unexpected response'},'stop')
   }
   res.end('data: [DONE]\n\n')
   return
  }
  if(data.messages.some((m:any)=>m.role==='user'&&m.content==='Public web approval fixture')){
   if(!results.length){
    const args=[{query:'Python pathlib official documentation'},{url:'https://example.org/source'}]
    emit({tool_calls:args.map((value,index)=>({index,id:'web-fixture-'+index,type:'function',
     function:{name:index?'web_fetch':'web_search',arguments:JSON.stringify(value)}}))},'tool_calls')
   }else{
    webDecisions=results.filter((r:any)=>decodeToolFixture(r.content).code==='WEB_DENIED').length
    emit({content:'Both public requests declined.'},'stop')
   }
   res.end('data: [DONE]\n\n')
   return
  }
  if(results.length<2){const name=results.length?'read_local':'search_local';let args:any={query:'fixture'}
   if(results.length){const found=decodeToolFixture(results[0].content).items[0];args=actual?{handle:found.handle}:{id:found.id}}
   const raw=JSON.stringify(args);emit({tool_calls:[{index:0,id:'call-'+results.length,type:'function',function:{name,arguments:raw.slice(0,3)}}]});emit({tool_calls:[{index:0,function:{arguments:raw.slice(3)}}]},'tool_calls')
  }else{emit({content:actual?'The folder 验收目录 holds the fixture.pdf evidence ':'violet-42 '});await new Promise(r=>setTimeout(r,actual?2200:180));emit({content:'[S1].'},'stop')}
  res.end('data: [DONE]\n\n')
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
 try{
  const addr=server.address() as {port:number};const profile=await providers.profileSave({id:randomUUID(),name:'研究协议夹具',provider:'compatible',base_url:`http://127.0.0.1:${addr.port}`,model:'research-fixture',version:0,key:'owned-fixture'})
  await providers.save({kind:'embedding',version:0,base_url:`http://127.0.0.1:${addr.port}`,model:'retrieval-fixture',key:'owned-fixture'})
  const initial=await backend.request('/v1/ai/preferences')
  if(initial.semantic_enabled||initial.semantic_decided)throw Error('CONSENT_DEFAULT')
  await backend.request('/v1/ai/preferences','PUT',{...initial,semantic_enabled:true})
  const check=await providers.profileTest({id:profile.id,kind:'tools'})
  for(let i=0;i<100;i++){const job=await providers.profileCheck(check.id);if(job.status!=='running'){if(job.status!=='completed')throw Error('CAPABILITY');break}await new Promise(r=>setTimeout(r,100))}
  await providers.profileDefaults({...((await providers.profileList()).defaults),research_id:profile.id})
  await backend.request('/v1/library-folders','POST',{name:'验收目录',parent_id:null,version:0})
  const form=new FormData();form.append('file',new Blob([new Uint8Array(await readFile(join(folder,'fixture.pdf')))]),'fixture.pdf')
  const imported=await backend.request('/v1/documents/import','POST',form)
  for(let i=0;i<100;i++){const task=await backend.request('/v1/tasks/'+imported.task.id);if(!['queued','running'].includes(task.status))break;await new Promise(r=>setTimeout(r,100))}
  const proof=await window.webContents.executeJavaScript(`(async()=>{
   const wait=async(fn,label)=>{const end=Date.now()+30000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,100))}throw Error(label)}
   const click=text=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent===text);if(!b)throw Error('BUTTON_'+text);b.click()}
   const set=(el,value)=>{Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}))}
   click('Garden');await wait(()=>document.querySelector('#research-home-input'),'HOME')
   const before=(await window.yorw.research.list()).value.items.length
   const input=document.querySelector('#research-home-input');input.closest('form').requestSubmit();await new Promise(r=>setTimeout(r,200))
   if((await window.yorw.research.list()).value.items.length!==before)throw Error('EMPTY_CREATED')
   set(input,'Explain the original fixture evidence');await new Promise(r=>setTimeout(r,100));input.closest('form').requestSubmit()
   await wait(()=>document.querySelector('[aria-label="研究助理会话"]'),'ASSISTANT')
   await wait(()=>document.querySelector('.research-host [aria-label="停止"]'),'STREAM_STARTED')
   const splitter=document.querySelector('[aria-label="调整历史会话宽度"]')
   const prior=Number(splitter.getAttribute('aria-valuenow'))
   splitter.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))
   await wait(()=>Number(splitter.getAttribute('aria-valuenow'))>prior,'STREAM_RESIZE')
   if(!document.querySelector('.research-host [aria-label="停止"]'))throw Error('STREAM_INTERRUPTED')
   let sid
   await wait(async()=>{const r=await window.yorw.research.list();sid=r.value.items[0]?.id;if(!sid)return false;const v=await window.yorw.research.get({id:sid});return v.ok&&v.value.items[0]?.status==='completed'},'COMPLETE')
   await wait(()=>document.querySelector('.research-sources button'),'SOURCE')
   const completed=(await window.yorw.research.get({id:sid})).value.items[0]
   const tools=completed.tool_calls.filter(c=>['search_local','read_local'].includes(c.name))
   if(tools.length!==2||tools.some(c=>c.transport!=='mcp'||c.permission!=='read'))throw Error('WORKSPACE_TRANSPORT')
   const view=(await window.yorw.research.get({id:sid})).value
   if(view.items[0].usage.tool_calls!==2||!view.items[0].sources[0].available)throw Error('READ_PROOF')
   await wait(()=>document.querySelectorAll('.reply-reference').length>=2,'REPLY_RESOURCE_CARDS')
   const card=label=>[...document.querySelectorAll('.reply-reference')].find(b=>b.querySelector('small')?.textContent===label&&b.textContent.includes('验收目录'))??[...document.querySelectorAll('.reply-reference')].find(b=>b.querySelector('small')?.textContent===label)
   const folderCard=card('Storage 目录');if(!folderCard)throw Error('REPLY_FOLDER_CARD');folderCard.click()
   await wait(()=>document.querySelector('.library-current-path')?.textContent.includes('验收目录'),'REPLY_FOLDER_OPEN')
   document.querySelector('[data-tab-key^="assistant:"]').click();await wait(()=>!document.querySelector('.research-host').hidden,'BACK_FROM_FOLDER')
   const documentCard=card('文献');if(!documentCard)throw Error('REPLY_DOCUMENT_CARD');documentCard.click()
   await wait(()=>document.querySelector('.reading-workspace'),'REPLY_RESOURCE_OPEN');document.querySelector('[data-tab-key^="assistant:"]').click();
   document.querySelector('.research-sources button').click();await wait(()=>document.querySelector('.pdf-evidence-highlight'),'HIGHLIGHT')
   document.querySelector('[data-tab-key^="assistant:"]').click();await wait(()=>!document.querySelector('.research-host').hidden,'BACK')
   const visitable=()=>{const menu=document.querySelector('.research-session-menu');if(!menu)return false;const rect=menu.getBoundingClientRect();if(!rect.width||!rect.height||rect.top<0||rect.left<0||rect.bottom>innerHeight||rect.right>innerWidth)return false;const hit=document.elementFromPoint(rect.left+12,rect.top+12);return !!hit&&menu.contains(hit)}
   document.querySelector('.research-session-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:320,clientY:240}))
   await wait(()=>visitable(),'CONTEXT_MENU_VISIBLE')
   document.querySelector('.research-session-menu').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
   await wait(()=>!document.querySelector('.research-session-menu'),'CONTEXT_MENU_CLOSED')
   const more=document.querySelector('.research-session-row.current .research-session-more')||document.querySelector('.research-session-more');more.click()
   await wait(()=>[...document.querySelectorAll('.research-session-menu button')].some(b=>b.textContent==='重命名')&&visitable(),'SESSION_MENU_VISIBLE')
   ;[...document.querySelectorAll('.research-session-menu button')].find(b=>b.textContent==='重命名').click()
   await wait(()=>document.querySelector('[aria-label="会话名称"]'),'RENAME_INPUT')
   const rename=document.querySelector('[aria-label="会话名称"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(rename,'验收会话');rename.dispatchEvent(new Event('input',{bubbles:true}));rename.closest('form').requestSubmit()
   await wait(async()=>{const r=await window.yorw.research.list();return r.ok&&r.value.items.some(s=>s.title==='验收会话')},'SESSION_RENAMED')
   await wait(()=>document.querySelector('.research-session-row.current .research-session-open')?.textContent.includes('验收会话'),'RENAMED_RENDERED')
   ;(document.querySelector('.research-session-row.current .research-session-more')||more).click();await wait(()=>[...document.querySelectorAll('.research-session-menu button')].some(b=>b.textContent==='移动到分区…'),'PARTITION_MENU')
   ;[...document.querySelectorAll('.research-session-menu button')].find(b=>b.textContent==='移动到分区…').click()
   await wait(()=>document.querySelector('[aria-label="新分区名称"]'),'PARTITION_INPUT')
   const partition=document.querySelector('[aria-label="新分区名称"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(partition,'验收分区');partition.dispatchEvent(new Event('input',{bubbles:true}));await wait(()=>!partition.closest('form').querySelector('button').disabled,'PARTITION_FORM_READY');partition.closest('form').requestSubmit()
   await wait(async()=>{const r=await window.yorw.research.list();return r.ok&&r.value.items.some(s=>s.title==='验收会话'&&s.partition==='验收分区')},'SESSION_PARTITIONED')
   await wait(()=>[...document.querySelectorAll('.research-session-group[aria-label="验收分区"]')].some(node=>node.getClientRects().length>0&&node.textContent.includes('验收分区')),'PARTITION_GROUP')
   const count=(await window.yorw.research.list()).value.items.length
   click('Storage');document.querySelector('[data-tab-key^="assistant:"]').click();await new Promise(r=>setTimeout(r,200))
   if((await window.yorw.research.list()).value.items.length!==count)throw Error('AUTO_SWITCH')
   const newButton=[...document.querySelectorAll('.research-history-toolbar button,.research-toolbar button')].find(b=>b.textContent==='新会话');newButton.click();await new Promise(r=>setTimeout(r,200))
   if(document.querySelector('.research-turn'))throw Error('NEW_NOT_EMPTY')
   document.querySelector('.research-session-open').click();await wait(()=>document.querySelector('.research-turn'),'RESTORE')
   const countBeforeClose=(await window.yorw.research.list()).value.items.length
   const tab=document.querySelector('[data-tab-key^="assistant:"]');tab.closest('.workspace-tab-item').querySelector('.workspace-tab-close').click()
   click('Garden');await wait(()=>document.querySelector('#research-home-input'),'HOME_AGAIN')
   ;[...document.querySelectorAll('.research-entry button')].find(b=>b.textContent==='历史会话').click();await wait(()=>document.querySelector('.research-host'),'REOPEN')
   await new Promise(r=>setTimeout(r,900))
   if((await window.yorw.research.list()).value.items.length!==countBeforeClose||document.querySelector('.research-turn'))throw Error('CLOSE_REPLAY')
   document.querySelector('.research-session-open').click();await wait(()=>document.querySelector('.research-turn'),'HISTORY_AGAIN')
   return {streamResize:true,emptyNoSession:true,searchReadCite:true,workspaceMcp:true,highlight:true,folderCardNavigation:true,documentCardNavigation:true,sessionManagement:true,userControlledHistory:true,noCloseReplay:true,sessionId:sid}
  })()`)
  if(embeddingCalls!==2)throw Error('GARDEN_EMBEDDING_COUNT')
  const retrievalProof=await window.webContents.executeJavaScript(`(async()=>{
   const run=async(semantic)=>{
    const submitted=await window.yorw.ai.run({kind:'search',semantic,target_id:${JSON.stringify(imported.document.id)},text:'fixture',request_id:crypto.randomUUID()})
    if(!submitted.ok)throw Error('SEARCH_SUBMIT')
    for(let i=0;i<100;i++){
     const task=await window.yorw.ai.get(submitted.value.id)
     if(task.ok&&task.value.status==='succeeded'&&task.value.result.items.length)return task.value.result.mode
     await new Promise(r=>setTimeout(r,100))
    }
    throw Error('SEARCH_TIMEOUT')
   }
   const local=await run(false),hybrid=await run(true)
   const prefs=await window.yorw.ai.preferences()
   const revoked=await window.yorw.ai.savePreferences({...prefs.value,semantic_enabled:false})
   if(!revoked.ok||revoked.value.semantic_enabled)throw Error('REVOKE')
   const after=await run(true)
   if(local!=='keyword'||hybrid!=='hybrid'||after!=='keyword')throw Error('SEARCH_MODE')
   return {local,hybrid,after}
  })()`)
  if(Number(embeddingCalls)!==3)throw Error('SHARED_CACHE')
  const memoryProof=await window.webContents.executeJavaScript(`(async()=>{
   const wait=async(fn,label)=>{for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}throw Error(label)}
   const click=text=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent===text);if(!b)throw Error(text);b.click()}
   click('研究记忆');await wait(()=>document.querySelector('[aria-label="用户研究指引"]'),'MEMORY_OPEN')
   const input=document.querySelector('[aria-label="用户研究指引"]');await wait(()=>!input.disabled,'MEMORY_READY');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Prefer owned controlled experiments');input.dispatchEvent(new Event('input',{bubbles:true}));await wait(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent==='保存指引');return b&&!b.disabled},'SAVE_GUIDE_READY');click('保存指引')
   await wait(async()=>{const r=await window.yorw.researchMemory.view('global');return r.ok&&r.value.guide==='Prefer owned controlled experiments'},'SAVE_MEMORY')
   let memory=(await window.yorw.researchMemory.view('global')).value
   await window.yorw.researchMemory.edit({scope_key:'global',version:memory.content_version,text:'Owned candidate to correct'})
   click('重新载入');await wait(()=>[...document.querySelectorAll('.memory-content article')].some(e=>e.textContent.includes('Owned candidate')),'PIN')
   const owned=[...document.querySelectorAll('.memory-content article')].find(e=>e.textContent.includes('Owned candidate to correct'))
   const correctOwned=owned&&[...owned.querySelectorAll('button')].find(b=>b.textContent==='纠正');if(!correctOwned)throw Error('CORRECT_BUTTON');correctOwned.click();await wait(()=>document.querySelector('[aria-label="纠正研究背景"]'),'CORRECTION')
   const correction=document.querySelector('[aria-label="纠正研究背景"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(correction,'Corrected owned candidate');correction.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,100));click('保存纠正')
   await wait(async()=>{const r=await window.yorw.researchMemory.view('global');return r.value.entries.some(e=>e.text_md==='Corrected owned candidate')},'CORRECTED')
   window.confirm=()=>true;await wait(()=>[...document.querySelectorAll('.memory-content article')].some(e=>e.textContent.includes('Corrected owned candidate')),'CORRECT_RENDERED')
   const present=async()=>{const r=await window.yorw.researchMemory.view('global');return !!(r.ok&&r.value.entries.some(e=>e.text_md==='Corrected owned candidate'))}
   for(let attempt=0;attempt<3&&await present();attempt++){
    const article=[...document.querySelectorAll('.memory-content article')].find(e=>e.textContent.includes('Corrected owned candidate'));if(!article)break
    const forget=[...article.querySelectorAll('button')].find(b=>b.textContent==='忘记');if(!forget)throw Error('FORGET_BUTTON')
    await wait(()=>!forget.disabled,'FORGET_READY');forget.click();await new Promise(r=>setTimeout(r,400))
    if(await present()){const reload=[...document.querySelectorAll('.memory-panel button')].find(b=>b.textContent==='重新载入');await wait(()=>reload&&!reload.disabled,'FORGET_RELOAD_READY');reload.click();await wait(()=>[...document.querySelectorAll('.memory-content article')].some(e=>e.textContent.includes('Corrected owned candidate')),'FORGET_RELOAD')}
   }
   await wait(async()=>!await present(),'FORGOTTEN')
   click('活动记录');await wait(()=>document.querySelector('.memory-content article'),'JOURNAL')
   click('自动维护设置');await wait(()=>document.querySelector('[aria-label="每日模型摘要调用上限"]'),'SETTINGS')
   document.querySelector('.memory-content input[type=checkbox]').click();await new Promise(r=>setTimeout(r,100));click('保存自动维护设置');await wait(async()=>{const r=await window.yorw.researchMemory.view('global');return r.ok&&!r.value.preferences.enabled},'PAUSE')
   const exported=await window.yorw.researchMemory.export('global');if(!exported.ok)throw Error('EXPORT')
   return {guideSaved:true,corrected:true,forgotten:true,journalVisible:true,settingsVisible:true,exported:true}
  })()`)
  await window.webContents.executeJavaScript(`[...document.querySelectorAll('.memory-panel nav button')].find(b=>b.textContent==='背景与指引').click()`)
  await new Promise(r=>setTimeout(r,200))
  for(const width of [1024,1440]){window.setSize(width,800);await new Promise(r=>setTimeout(r,250));await writeFile(join(folder,`research-memory-${width}.png`),(await window.webContents.capturePage()).toPNG())}
  await window.webContents.executeJavaScript(`[...document.querySelectorAll('.memory-panel button')].find(b=>b.textContent==='关闭').click()` )
  await writeFile(join(folder,'research-memory-smoke.json'),JSON.stringify(memoryProof,null,2))
  for(const width of [1024,1280,1440]){window.setSize(width,800);await new Promise(r=>setTimeout(r,250));const metrics=await window.webContents.executeJavaScript(`({overflow:document.documentElement.scrollWidth>innerWidth,height:document.querySelector('.research-messages').clientHeight})`);if(metrics.overflow||metrics.height<180)throw Error('LAYOUT');await writeFile(join(folder,`research-${width}.png`),(await window.webContents.capturePage()).toPNG())}
  const houseTopicId=randomUUID()
  const houseTopic=await backend.request('/v1/topics','POST',{id:houseTopicId,title:'House 研究专题夹具',parent_id:null})
  if(houseTopic?.topic?.id!==houseTopicId)throw Error('HOUSE_TOPIC_FIXTURE')
  await seedHouseMemoryFixtures(folder,imported.document.id,houseTopicId)
  const seededView=await backend.request('/v1/research-memory/global')
  const houseDocumentTitle=seededView.documents?.find((doc:any)=>doc.id===imported.document.id)?.title||imported.document.title||'fixture.pdf'
  await runHouseMemorySmoke(window,backend,folder,{topicId:houseTopicId,topicTitle:'House 研究专题夹具',documentId:imported.document.id,documentTitle:houseDocumentTitle},()=>recallCapture)
  const webProof=await window.webContents.executeJavaScript(`(async()=>{
   const visible=element=>element.getClientRects().length>0
   const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent===text&&visible(b))
   const wait=async(fn,code)=>{for(let i=0;i<130;i++){const result=await fn();if(result)return result;await new Promise(r=>setTimeout(r,100))}throw Error(code)}
   button('House').click()
   await wait(()=>document.querySelector('.house-entries'),'HOUSE')
   const webEntry=[...document.querySelectorAll('.house-entries button')].find(b=>b.querySelector('strong')?.textContent==='联网检索'&&visible(b))
   webEntry.click()
   const checkbox=await wait(()=>{const box=document.querySelector('[aria-label="启用联网"]');return box&&!box.disabled?box:null},'WEB_SETTINGS')
   if(checkbox.checked)throw Error('WEB_DEFAULT')
   checkbox.click()
   button('保存联网设置').click()
   await wait(async()=>{const r=await window.yorw.research.webSettings();return r.ok&&r.value.enabled},'WEB_ENABLE')
   document.querySelector('[data-tab-key^="assistant:"]').click()
   await wait(()=>button('新会话'),'WEB_ASSISTANT')
   button('新会话').click()
   const input=await wait(()=>document.querySelector('[aria-label="研究问题"]'),'WEB_INPUT')
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Public web approval fixture')
   input.dispatchEvent(new Event('input',{bubbles:true}))
   await new Promise(r=>setTimeout(r,150))
   input.closest('form').requestSubmit()
   const panel=await wait(()=>document.querySelector('[aria-label="待确认联网请求"]'),'WEB_APPROVAL')
   if(!panel.textContent.includes('Exa')||!panel.textContent.includes('Python pathlib official documentation')||!panel.textContent.includes('https://example.org/source'))throw Error('WEB_ARGS')
   const deny=()=>[...document.querySelectorAll('.research-web button')].filter(b=>b.textContent==='拒绝此请求')
   if(deny().length!==2)throw Error('WEB_BATCH')
   deny()[0].click()
   await wait(()=>deny().length===1&&!deny()[0].disabled,'WEB_FIRST_DECISION')
   deny()[0].click()
   const task=await wait(async()=>{
    const all=await window.yorw.research.list()
    const session=all.value.items.find(item=>item.title==='Public web approval fixture')
    if(!session)return false
    const view=await window.yorw.research.get({id:session.id})
    const item=view.value.items[0]
    return item.status==='completed'&&item
   },'WEB_FALLBACK')
   return {defaultOff:true,exactArguments:true,independentRefusal:true,noWebSources:task.web_sources.length===0}
  })()`)
  if(webDecisions!==2||!webProof.noWebSources)throw Error('WEB_DECLINE_NOT_HONORED')
  await writeFile(join(folder,'web-research-smoke.json'),JSON.stringify(webProof,null,2))
  if(process.argv.includes('--metadata-smoke')){
   const evaluate=(code:string)=>window.webContents.executeJavaScript(`(async()=>{
    const wait=async fn=>{for(let i=0;i<120;i++){const value=await fn();if(value)return value;await new Promise(r=>setTimeout(r,100))}throw Error('METADATA_TIMEOUT')}
    const button=text=>[...document.querySelectorAll('button')].find(b=>b.getClientRects().length&&b.textContent===text&&!b.disabled)
    ${code}
   })()`)
   await evaluate(`
    button('House').click()
    ;(await wait(()=>[...document.querySelectorAll('.house-entries button')].find(b=>b.querySelector('strong')?.textContent==='研究助理工具'))).click()
    ;(await wait(()=>button('启用学术检索'))).click()
    await wait(()=>button('关闭学术检索'))
   `)
   await writeFile(join(folder,'metadata-house.png'),(await window.webContents.capturePage()).toPNG())
   await evaluate(`
    document.querySelector('[data-tab-key^="assistant:"]').click()
    ;(await wait(()=>button('新会话'))).click()
    const input=document.querySelector('[aria-label="研究问题"]')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Crossref approval fixture')
    input.dispatchEvent(new Event('input',{bubbles:true}))
    await new Promise(r=>setTimeout(r,150))
    input.closest('form').requestSubmit()
    const panel=await wait(()=>document.querySelector('[aria-label="待确认联网请求"]'))
    if(!['Crossref','public fixture','2020','最多 3 条','10.18653/v1/n19-1423'].every(t=>panel.textContent.includes(t)))throw Error('METADATA_ARGS')
   `)
   await writeFile(join(folder,'metadata-approval.png'),(await window.webContents.capturePage()).toPNG())
   await evaluate(`
    const deny=()=>[...document.querySelectorAll('.research-web button')].filter(b=>b.textContent==='拒绝此请求')
    if(deny().length!==2)throw Error('METADATA_COUNT')
    deny()[0].click()
    ;(await wait(()=>deny().length===1&&button('拒绝此请求'))).click()
    await wait(()=>document.querySelector('.research-turn')?.textContent.includes('Local fallback only'))
   `)
  }
  const draftRequestCount=requests
  const draftProof=await window.webContents.executeJavaScript(`(async()=>{
   const wait=async(fn,code)=>{for(let i=0;i<120;i++){const ok=await fn();if(ok)return ok;await new Promise(r=>setTimeout(r,100))}throw Error(code)}
   const input=()=>document.querySelector('[aria-label="研究问题"]')
   const button=(label)=>[...document.querySelectorAll('button')].find(b=>b.textContent===label&&b.getClientRects().length>0)
   button('新会话').click()
   const composer=await wait(input,'DRAFT_INPUT')
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(composer,'未发送的研究草稿')
   composer.dispatchEvent(new Event('input',{bubbles:true}))
   await wait(()=>input().value==='未发送的研究草稿','DRAFT_TYPED')
   document.querySelector('.research-conversation .attach-open').click()
   const option=await wait(()=>[...document.querySelectorAll('dialog[open] .attach-option')].find(b=>b.textContent.includes('fixture.pdf')&&!b.disabled),'DRAFT_ATTACHMENT')
   option.click()
   await wait(()=>option.getAttribute('aria-pressed')==='true','DRAFT_PICKED')
   document.querySelector('dialog[open] .attach-done').click()
   const hasAttachment=()=>!!document.querySelector('.research-conversation .attach-chips button[aria-label="移除 fixture.pdf"]')
   await wait(hasAttachment,'DRAFT_CHIP')
   document.querySelector('.research-session-open').click()
   await wait(()=>input()?.value!=='未发送的研究草稿','DRAFT_OTHER_SESSION')
   button('新会话').click()
   await wait(()=>input()?.value==='未发送的研究草稿'&&hasAttachment(),'DRAFT_SWITCH_RECOVERY')
   return {text:true,attachment:true,sessionSwitch:true}
  })()`)
  const restarted=new Promise<void>(resolve=>window.webContents.once('did-finish-load',()=>resolve()))
  window.webContents.reload()
  await restarted
  const restored=await readResearchDraft(window)
  if(requests!==draftRequestCount)throw Error('DRAFT_REPLAY')
  await writeFile(join(folder,'research-draft-smoke.json'),JSON.stringify({...draftProof,...restored,noSend:true},null,2))
  await writeFile(join(folder,'research-smoke.json'),JSON.stringify({...proof,retrievalProof,embeddingCalls,requests,ownedOnly:true},null,2))
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
}


export async function readResearchDraft(window:BrowserWindow) {
 return window.webContents.executeJavaScript(`(async()=>{
  const wait=async(fn,code)=>{for(let i=0;i<150;i++){const ok=await fn();if(ok)return ok;await new Promise(r=>setTimeout(r,100))}throw Error(code)}
  const visible=element=>element&&element.getClientRects().length>0
  const garden=await wait(()=>[...document.querySelectorAll('nav button')].find(b=>b.textContent==='Garden'&&visible(b)),'DRAFT_GARDEN')
  garden.click()
  const research=()=>document.querySelector('[aria-label="研究助理会话"]')
  let opened=false
  await wait(()=>{
   if(visible(research()))return true
   const assistant=[...document.querySelectorAll('[data-tab-key^="assistant:"]')].find(visible)
   if(assistant&&!opened){opened=true;assistant.click();return false}
   const history=[...document.querySelectorAll('.research-entry button')].find(b=>b.textContent==='历史会话'&&visible(b))
   if(history&&!opened){opened=true;history.click()}
   return false
  },'DRAFT_ENTRY')
  const composer=()=>document.querySelector('[aria-label="研究问题"]')
  if(composer()?.value!=='未发送的研究草稿'){
   const fresh=await wait(()=>[...document.querySelectorAll('.research-history-toolbar button,.research-toolbar button')].find(b=>b.textContent==='新会话'),'DRAFT_NEW')
   fresh.click()
  }
  await wait(()=>composer()?.value==='未发送的研究草稿'&&!!document.querySelector('.research-conversation .attach-chips button[aria-label="移除 fixture.pdf"]'),'DRAFT_RESTORE')
  return {restored:true}
 })()`)
}
