import type {BrowserWindow} from 'electron'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import type {Backend} from './backend'

export async function documentResearchSmoke(window:BrowserWindow,backend:Backend,folder:string){
 const documents:string[]=[]
 for(const [name,body] of [['Owned Alpha.txt','Owned alpha retrieval evidence belongs exclusively to the first document.'],
                           ['Owned Beta.txt','A separate owned research document.']]){
  const form=new FormData()
  form.append('file',new Blob([body],{type:'text/plain'}),name)
  const {document}=await backend.request('/v1/documents/import','POST',form)
  documents.push(document.id)
  for(let poll=0;;poll++){
   if((await backend.request('/v1/documents/'+document.id)).extraction_status==='ready')break
   if(poll>90)throw new Error('DOCUMENT_FIXTURE_PARSE')
   await new Promise(resolve=>setTimeout(resolve,100))
  }
 }
 const wc=window.webContents
 const [initialWidth,initialHeight]=window.getSize(),initialZoom=wc.getZoomFactor()
 await new Promise<void>(resolve=>{wc.once('did-finish-load',()=>resolve());wc.reload()})
 wc.debugger.attach()
 try{
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
  const result=await wc.executeJavaScript(`(async()=>{
   let step='storage';const ids=${JSON.stringify(documents)}
   const pause=()=>new Promise(resolve=>setTimeout(resolve,100))
   const wait=async(fn)=>{for(let i=0;i<130;i++){const value=await fn();if(value)return value;await pause()};throw Error(step)}
   const visible=selector=>[...document.querySelectorAll(selector)].find(el=>el.getClientRects().length)
   const text=(selector,value)=>[...document.querySelectorAll(selector)].find(el=>el.textContent.trim()===value&&el.getClientRects().length)
   const editor=()=>visible('textarea[aria-label="研究问题"]')
   async function openDocument(name,id){(await wait(()=>text('nav button','Storage'))).click();
    const row=await wait(()=>[...document.querySelectorAll('.directory-file')].find(el=>el.textContent.includes(name)&&el.getClientRects().length));row.click();
    await wait(()=>document.querySelector('[aria-selected=true]')?.dataset.tabKey===('document:'+id));
    if(!editor())(await wait(()=>text('.reader-toolbar button','问答'))).click();await wait(editor)
   }
   function fill(value){const el=editor();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,value);
    el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();return el}
   const session=async id=>(await window.yorw.research.document(id)).value?.session_id
   const view=async sid=>(await window.yorw.research.get({id:sid})).value
   await openDocument('Owned Alpha.txt',ids[0])
   if(await session(ids[0]))throw Error('OPEN_CREATED_SESSION')
   async function verifyMcp(){
    const trigger=await wait(()=>visible('.document-research .research-mcp-trigger'));trigger.click();
    const menu=await wait(()=>visible('[role="dialog"][aria-label="MCP 服务"]'));
    menu.querySelector('details summary').click();
    if(!menu.textContent.includes('本文与阅读笔记')||menu.textContent.includes('浏览目录'))throw Error('DOCUMENT_MCP_SCOPE');
    trigger.click();await wait(()=>!visible('.research-mcp-popover'));
   }
   step='sidebar MCP';await verifyMcp();
   step='skill picker'
   visible('.document-research .skill-trigger').click()
   const picker=await wait(()=>visible('dialog.skill-library[open]'))
   if(picker.querySelector('input[type=file]'))throw Error('MANAGEMENT_IN_COMPOSER')
   picker.querySelector('.skill-row button').click()
   await wait(()=>visible('.document-research .skill-trigger').textContent==='paper-review')
   step='sidebar send';fill('Find owned alpha evidence').closest('form').requestSubmit();const sid=await wait(()=>session(ids[0]));
   const task=await wait(async()=>{const task=(await view(sid))?.items.at(-1);return task?.status!=='running'&&task})
   if(task.skill_name!=='paper-review'||task.status!=='completed'||task.sources[0]?.document_id!==ids[0]||task.tool_calls.length!==2)throw Error('DOCUMENT_TOOL_LOOP')
   step='source navigation';await wait(()=>visible('.research-sources summary'));visible('.research-sources summary').click();
   (await wait(()=>visible('.research-sources button[data-citation="S1"]'))).click();await wait(()=>visible('mark[id^="original-hit-"]'));
   step='independent tab';(await wait(()=>visible('button[title="展开为标签"]'))).click();
   await wait(()=>document.querySelector('[aria-selected=true]')?.dataset.tabKey===('chat:'+ids[0]));await wait(()=>visible('.document-research .research-turn'));
   step='independent MCP';await verifyMcp();
   if(!(await session(ids[0])===sid))throw Error('INDEPENDENT_SESSION')
   fill('Draft bound to Alpha')
   step='other document';await openDocument('Owned Beta.txt',ids[1]);if(editor().value)throw Error('OTHER_DOCUMENT_DRAFT')
   fill('你可以联网搜索吗？').closest('form').requestSubmit();const beta=await wait(()=>session(ids[1]));
   const capability=await wait(async()=>{const task=(await view(beta))?.items.at(-1);return task?.status!=='running'&&task});
   if(beta===sid||capability.status!=='completed'||capability.tool_calls.length)throw Error('CAPABILITY_TOOL_LEAK')
   step='Garden handoff';await openDocument('Owned Alpha.txt',ids[0]);await wait(()=>editor().value==='Draft bound to Alpha');
   (await wait(()=>text('button','在 Garden 继续'))).click();await wait(()=>visible('[aria-label="研究助理会话"] .research-turn'));
   if(!editor().value.includes('Draft bound to Alpha'))throw Error('GARDEN_DRAFT')
   step='Garden follow-up';fill('请你带我梳理这篇论文的研究思路').closest('form').requestSubmit();
   const follow=await wait(async()=>{const items=(await view(sid))?.items;return items?.length===2&&items[1].status!=='running'&&items[1]});
   if(follow.status!=='completed'||!follow.sources.length||follow.sources.some(source=>source.document_id!==ids[0]))throw Error('GARDEN_FOLLOW_UP_SCOPE');
   const headings=await wait(()=>{const turns=[...document.querySelectorAll('.research-host .research-turn')];return turns.at(-1)?.querySelectorAll('.markdown-preview h2').length===3});
   if(follow.usage.turns!==4||follow.body_md.includes('我会先通读论文')||!headings)throw Error('GARDEN_REVIEW_COMPLETION');
   const note=await window.yorw.research.saveNote(task.id)
   if(!note.ok)throw Error('SAVE_NOTE')
   step='keyboard focus';const input=visible('input[aria-label="搜索当前文献问答"]');if(!input)throw Error('SEARCH_ABSENT');input.focus()
   return {documentSkill:true,sidebar:true,independent:true,garden:true,gardenFollowUp:true,reviewRecovered:true,notes:true,sourceHighlight:true,documentIsolation:true,capabilityWithoutTools:true,searchFocus:document.activeElement===input,documentId:ids[0],sessionId:sid,sourceIds:[task.id,follow.id]}
  })().catch(error=>({error:String(error.message)}))`)
  await writeFile(join(folder,'document-research-smoke.json'),JSON.stringify(result,null,2))
  if(result.error||!result.searchFocus)throw new Error(result.error||'DOCUMENT_SEARCH_FOCUS')
  wc.sendInputEvent({type:'keyDown',keyCode:'Tab'})
  wc.sendInputEvent({type:'keyUp',keyCode:'Tab'})
  await new Promise(resolve=>setTimeout(resolve,120))
  result.keyboard=await wc.executeJavaScript('document.activeElement?.getAttribute("aria-label")!=="搜索当前文献问答"&&document.activeElement!==document.body')
  await writeFile(join(folder,'document-research-smoke.json'),JSON.stringify(result,null,2))
  if(!result.keyboard)throw new Error('DOCUMENT_SEARCH_KEYBOARD')

  for(const mode of ['light','dark']){
   await wc.executeJavaScript(`document.querySelector('.theme-picker summary').click();document.querySelector('.theme-picker [data-mode="${mode}"]').click()`)
   if(await wc.executeJavaScript('document.documentElement.dataset.theme')!==mode)throw new Error('DOCUMENT_THEME')
   await writeFile(join(folder,`document-research-${mode}.png`),(await wc.capturePage()).toPNG())
  }
  window.setSize(900,760)
  wc.setZoomFactor(1.55)
  await delay(350)
  result.narrow=await wc.executeJavaScript(`(async()=>{
   const wait=async(fn)=>{for(let i=0;i<100;i++){const value=fn();if(value)return value;await new Promise(r=>setTimeout(r,100))}throw Error('NARROW_DOCUMENT_TIMEOUT')};
   const tab=await wait(()=>[...document.querySelectorAll('[data-tab-key]')].find(el=>el.dataset.tabKey==='document:'+${JSON.stringify(result.documentId)}));
   tab.click();
   const overlay=await wait(()=>document.querySelector('dialog.notes-overlay[open]'));
   overlay.querySelector('.attach-open').click();
   const option=await wait(()=>[...document.querySelectorAll('dialog.attach-dialog[open] .attach-option')].find(b=>b.textContent.includes('Owned Beta')));
   if(document.querySelector('dialog.attach-dialog[open]').textContent.includes('Owned Alpha'))throw Error('DUPLICATE_ANCHOR')
   option.click();
   await wait(()=>option.getAttribute('aria-pressed')==='true');
   document.querySelector('dialog.attach-dialog[open] .attach-done').click();
   (await wait(()=>overlay.querySelector('.attach-chips button'))).click();
   await wait(()=>!overlay.querySelector('.attach-chips button'));
   const trigger=overlay.querySelector('.research-mcp-trigger');trigger.click();
   const menu=await wait(()=>overlay.querySelector('.research-mcp-popover'));
   menu.querySelector('details summary').click();
   const {left,right,top,bottom}=menu.getBoundingClientRect();
   const controls=['研究模型','发送'].every(label=>overlay.querySelector('[aria-label="'+label+'"]').getClientRects().length);
   return {inViewport:left>=0&&right<=innerWidth&&top>=0&&bottom<=innerHeight+1,
           localScope:menu.textContent.includes('本文与阅读笔记'),controls,theme:document.documentElement.dataset.theme};
  })()`)
  await writeFile(join(folder,'document-research-smoke.json'),JSON.stringify(result,null,2))
  if(!result.narrow.inViewport||!result.narrow.localScope||!result.narrow.controls)throw Error('DOCUMENT_NARROW_LAYOUT')
  const screenshot=await wc.debugger.sendCommand('Page.captureScreenshot',{format:'png'})
  await writeFile(join(folder,'document-research-narrow.png'),Buffer.from(screenshot.data,'base64'))
  result.narrow.houseLink=await wc.executeJavaScript(`(async()=>{
   const button=[...document.querySelectorAll('dialog[open] .research-mcp-popover button')].find(el=>el.textContent==='在 House 管理');
   button.click();
   for(let i=0;i<100;i++){
    const house=document.querySelector('#house-panel:not([hidden]) .house-settings-header h1');
    if(house?.textContent==='研究助理工具'&&!document.querySelector('dialog.notes-overlay[open]'))return true;
    await new Promise(r=>setTimeout(r,100));
   }
   return false;
  })()`)
  if(!result.narrow.houseLink)throw Error('DOCUMENT_NARROW_HOUSE_LINK')
  result.skillManager=await wc.executeJavaScript(`(async()=>{
   const wait=async(fn)=>{for(let i=0;i<60;i++){const value=fn();if(value)return value;await new Promise(r=>setTimeout(r,100))}throw Error('HOUSE_SKILL_TIMEOUT')};
   const button=label=>[...document.querySelectorAll('button')].find(el=>el.getClientRects().length&&el.textContent.trim()===label);
   button('House').click();
   (await wait(()=>button('研究技能'))).click();
   const input=await wait(()=>document.querySelector('.house-settings-page .skill-library input[type=file]'));
   const data=new DataTransfer();
   data.items.add(new File([['---','name: test-local','description: sample','---','Read carefully'].join(String.fromCharCode(10))],'SKILL.md'));
   input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));
   (await wait(()=>button('确认安装'))).click();
   (await wait(()=>document.querySelector('[aria-label="卸载 test-local"]'))).click();
   return await wait(()=>!document.querySelector('[aria-label="卸载 test-local"]'));
  })()`)
  await writeFile(join(folder,'document-research-smoke.json'),JSON.stringify(result,null,2))
 }finally{
  wc.setZoomFactor(initialZoom)
  window.setSize(initialWidth,initialHeight)
  wc.debugger.detach()
 }
}

export async function resumeDocumentResearch(window:BrowserWindow,backend:Backend,folder:string){
 const evidence=JSON.parse(await readFile(join(folder,'document-research-smoke.json'),'utf8'))
 const {items}=await backend.request(`/v1/research/sessions/${evidence.sessionId}`)
 const sourceIds=items.filter((task:{status:string;sources:{available:boolean;document_id:string}[]})=>
  task.status==='completed'&&task.sources.some(source=>source.available&&source.document_id===evidence.documentId))
  .map((task:{id:string})=>task.id)
 if(JSON.stringify(sourceIds)!==JSON.stringify(evidence.sourceIds))throw Error('DOCUMENT_RESTART_SOURCES')
 const sourceNavigation=await window.webContents.executeJavaScript(`(async()=>{
  const wait=async(fn)=>{for(let i=0;i<100;i++){const value=fn();if(value)return value;await new Promise(r=>setTimeout(r,100))}throw Error('DOCUMENT_RESTART_WINDOW')};
  const visible=selector=>[...document.querySelectorAll(selector)].find(el=>el.getClientRects().length);
  const independent=await wait(()=>[...document.querySelectorAll('[data-tab-key]')].find(el=>el.dataset.tabKey==='chat:'+${JSON.stringify(evidence.documentId)}));
  independent.click();
  const summary=await wait(()=>visible('.research-sources summary'));summary.click();
  (await wait(()=>visible('.research-sources button[data-citation="S1"]'))).click();
  return !!await wait(()=>visible('mark[id^="original-hit-"]'));
 })()`)
 await writeFile(join(folder,'document-research-resume.json'),JSON.stringify({sessionRestored:true,sourceTurns:sourceIds.length,sourceNavigation}))
}
