import {randomUUID} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import type {BrowserWindow} from 'electron'

export type RecallCapture={question:string;guide:string;memory:string}

type HouseFixture={topicId:string;topicTitle:string;documentId:string;documentTitle:string}

const delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))

/** Seed states that the public API intentionally cannot author: candidate review, auto-organized and unavailable-source entries. */
export async function seedHouseMemoryFixtures(folder:string,documentId:string,topicId:string){
 const getBuiltin=(process as unknown as {getBuiltinModule?:(name:string)=>unknown}).getBuiltinModule
 const sqlite=getBuiltin?.('node:sqlite') as {DatabaseSync?:new(path:string)=>any}|undefined
 if(!sqlite?.DatabaseSync)throw Error('SQLITE_SEED_UNAVAILABLE')
 const db=new sqlite.DatabaseSync(join(folder,'workspace','yorw.sqlite3'))
 try{
  db.exec('PRAGMA busy_timeout=5000')
  const now=new Date().toISOString()
  const addActivity=db.prepare('INSERT INTO research_activity(event_key,kind,object_id,object_version,document_id,topic_id,summary,payload_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
  const addEntry=db.prepare('INSERT INTO research_memory_entries(id,scope_key,text_md,certainty,event_ids_json,source_refs_json,task_json,pinned,forgotten,created_at,revision_kind) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
  const docEventKey=randomUUID()
  const docEvent=Number(addActivity.run('seed-doc-'+docEventKey,'owned_fixture',docEventKey,'1',documentId,null,'文档关联验证活动 DocLinkEvent',JSON.stringify({question:'文档关联验证活动 DocLinkEvent',document_id:documentId}),now).lastInsertRowid)
  const topicEventKey=randomUUID()
  const topicEvent=Number(addActivity.run('seed-topic-'+topicEventKey,'owned_fixture',topicEventKey,'1',null,topicId,'专题验证活动 TopicFixtureEvent',JSON.stringify({question:'专题验证事件 TopicFixtureEvent'}),now).lastInsertRowid)
  const candidateId=randomUUID(),docEntryId=randomUUID(),invalidId=randomUUID(),topicEntryId=randomUUID()
  addEntry.run(candidateId,'global','PendingCandidateKeyword 原始候选结论','candidate','[]','[]','{}',0,0,now,'ordinary')
  addEntry.run(docEntryId,'global','DocLinkKeyword 文档关联背景','fact',JSON.stringify([docEvent]),'[]','{}',0,0,now,'ordinary')
  addEntry.run(invalidId,'global','InvalidSourceKeyword 来源失效背景','fact','[]',JSON.stringify([{kind:'document',object_id:randomUUID(),version:'1',start:0,end:20,hash:'0'.repeat(64)}]),'{}',0,0,now,'ordinary')
  addEntry.run(topicEntryId,topicId,'专题自动整理背景 TopicAutoKeyword','fact',JSON.stringify([topicEvent]),'[]','{}',0,0,now,'ordinary')
 }finally{db.close()}
}

function measureScript(panelSelector:string){
 return `(()=>{
  const panel=document.querySelector(${JSON.stringify(panelSelector)});
  if(!panel)return {missing:true};
  const rect=panel.getBoundingClientRect();
  const numbers=c=>(c.match(/[0-9.]+/g)||[]).map(Number);
  const parse=c=>numbers(c).slice(0,3);
  const alpha=c=>{const n=numbers(c);return n.length>3?n[3]:1};
  const luminance=rgb=>{const f=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)};return 0.2126*f(rgb[0])+0.7152*f(rgb[1])+0.0722*f(rgb[2])};
  const background=el=>{let node=el;while(node){const c=getComputedStyle(node).backgroundColor;if(alpha(c)>0)return c;node=node.parentElement}return getComputedStyle(document.body).backgroundColor};
  const contrast=selector=>{const el=panel.querySelector(selector);if(!el)return null;const fg=getComputedStyle(el).color;const bg=background(el);const l1=luminance(parse(fg)),l2=luminance(parse(bg));const hi=Math.max(l1,l2),lo=Math.min(l1,l2);return Math.round(((hi+0.05)/(lo+0.05))*100)/100};
  return {theme:document.documentElement.dataset.theme,overflow:document.documentElement.scrollWidth>innerWidth,panelOverflow:panel.scrollWidth>panel.clientWidth+1,panelLeft:Math.round(rect.left),panelRight:Math.round(rect.right),panelTop:Math.round(rect.top),panelBottom:Math.round(rect.bottom),textContrast:contrast('.memory-content article p'),headingContrast:contrast('.memory-content h3'),metaContrast:contrast('.memory-meta span')};
 })()`
}

export async function runHouseMemorySmoke(window:BrowserWindow,backend:any,folder:string,fixture:HouseFixture,getRecall:()=>RecallCapture|null){
 const wc=window.webContents
 const waitFor=async(fn:()=>Promise<boolean>,label:string,timeout=30000)=>{
  const end=Date.now()+timeout
  while(Date.now()<end){try{if(await fn())return}catch{/* The renderer may be between navigations. */}await delay(100)}
  throw Error(label)
 }
 const setTheme=async(mode:'light'|'dark')=>{
  await wc.executeJavaScript(`(()=>{const picker=document.querySelector('.theme-picker');if(!picker)throw Error('THEME_PICKER');picker.querySelector('summary').click();const option=picker.querySelector('[data-mode="${mode}"]');if(!option)throw Error('THEME_OPTION');option.click()})()`)
  await waitFor(async()=>await wc.executeJavaScript(`document.documentElement.dataset.theme==='${mode}'`),'THEME_'+mode)
 }
 const proof=await wc.executeJavaScript(`(async()=>{
  const fixture=${JSON.stringify(fixture)}
  const wait=async(fn,label,timeout=30000)=>{const end=Date.now()+timeout;while(Date.now()<end){try{const value=await fn();if(value)return value}catch{}await new Promise(r=>setTimeout(r,100))}throw Error(label)}
  const visible=el=>!!el&&el.getClientRects().length>0
  const button=(text,root=document)=>{const b=[...root.querySelectorAll('button')].find(b=>b.textContent===text&&visible(b));return b||null}
  const click=(text,root=document)=>{const b=button(text,root);if(!b)throw Error('BUTTON_'+text);b.click();return b}
  const setInput=(el,value)=>{const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}))}
  const setSelect=(el,value)=>{Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('change',{bubbles:true}))}
  const panel=()=>document.querySelector('.memory-panel-embedded')
  const overlay=()=>document.querySelector('.memory-overlay .memory-panel')
  const scopeSelect=()=>document.querySelector('.house-memory select[aria-label="记忆范围"]')
  const docSelect=()=>document.querySelector('.house-memory select[aria-label="文献关联范围"]')
  const searchInput=()=>document.querySelector('.house-memory input[aria-label="搜索研究记忆"]')
  const guideInput=()=>document.querySelector('.house-memory textarea[aria-label="用户研究指引"]')
  const tab=(name,root=panel())=>{const b=[...root.querySelectorAll('nav button')].find(b=>b.textContent===name);if(!b)throw Error('TAB_'+name);b.click()}
  const article=(text,root=panel())=>{const scope=root||document;return [...scope.querySelectorAll('.memory-content article')].find(a=>a.textContent.includes(text))}
  const apiView=async(key='global')=>{const r=await window.yorw.researchMemory.view(key);if(!r.ok)throw Error('API_VIEW_'+r.code);return r.value}
  const versionOf=root=>root&&root.querySelector('.memory-version')?root.querySelector('.memory-version').textContent:''
  window.confirm=()=>true
  // Enter House memory management directly, without a research session.
  click('House')
  await wait(()=>[...document.querySelectorAll('.house-entries button')].find(b=>b.querySelector('strong')?.textContent==='研究记忆'&&visible(b)),'HOUSE_NAV')
  ;[...document.querySelectorAll('.house-entries button')].find(b=>b.querySelector('strong')?.textContent==='研究记忆'&&visible(b)).click()
  await wait(()=>document.querySelector('[data-tab-key="settings:memory"]')&&visible(panel())&&guideInput()&&!guideInput().disabled,'HOUSE_MEMORY')
  if(document.querySelector('.house-memory h1')?.textContent!=='研究记忆')throw Error('HOUSE_HEADING')
  const host=document.querySelector('.research-host');if(host&&visible(host))throw Error('HOUSE_SESSION_VISIBLE')
  const semanticSection=document.querySelector('.house-memory [aria-label="研究记忆语义召回"]');const housePanel=panel()
  if(!semanticSection||!housePanel||(semanticSection.compareDocumentPosition(housePanel)&Node.DOCUMENT_POSITION_FOLLOWING)===0)throw Error('SEMANTIC_ABOVE_PANEL')
  if(housePanel.hasAttribute('role')||housePanel.hasAttribute('aria-modal')||housePanel.getAttribute('aria-label')!=='研究记忆管理')throw Error('EMBEDDED_SEMANTICS')
  const semanticBox=()=>document.querySelector('[aria-label="允许研究记忆语义召回"]')
  const semanticState=async()=>(await window.yorw.researchMemory.semantic()).value
  await wait(()=>semanticBox()&&!semanticBox().disabled,'SEMANTIC_READY')
  const initialSemantic=await semanticState()
  if(semanticBox().checked!==initialSemantic.enabled)throw Error('SEMANTIC_SYNC')
  semanticBox().click();await wait(async()=>{const s=await semanticState();return s.enabled===!initialSemantic.enabled&&semanticBox().checked===s.enabled},'SEMANTIC_TOGGLE')
  semanticBox().click();await wait(async()=>{const s=await semanticState();return s.enabled===initialSemantic.enabled&&semanticBox().checked===s.enabled},'SEMANTIC_RESTORE')
  await wait(()=>[...scopeSelect().options].some(o=>o.value===fixture.topicId&&o.textContent===fixture.topicTitle),'TOPIC_OPTION')
  await wait(async()=>versionOf(panel()).includes('内容版本 '+String((await apiView()).content_version)),'HOUSE_VERSION')
  const stateOf=text=>{const a=article(text);return a?a.querySelector('.memory-state')?.dataset.state||null:null}
  const initialStates={pending_review:stateOf('PendingCandidateKeyword'),auto_organized:stateOf('DocLinkKeyword'),source_invalid:stateOf('InvalidSourceKeyword'),user_confirmed:null}
  if(initialStates.pending_review!=='pending_review')throw Error('STATE_PENDING')
  if(initialStates.auto_organized!=='auto_organized')throw Error('STATE_AUTO')
  if(initialStates.source_invalid!=='source_invalid')throw Error('STATE_INVALID')
  const invalidSection=panel().querySelector('section[aria-label="来源失效背景"]')
  const invalidArticle=article('InvalidSourceKeyword')
  if(!invalidSection||!invalidArticle||!invalidSection.contains(invalidArticle))throw Error('INVALID_SECTION')
  if(!invalidArticle.querySelector('.memory-state')?.textContent.includes('依据片段已不可用'))throw Error('INVALID_REASON')
  if([...invalidArticle.querySelectorAll('button')].some(b=>b.textContent==='置顶'||b.textContent==='取消置顶'))throw Error('INVALID_PIN')
  if(![...invalidArticle.querySelectorAll('button')].some(b=>b.textContent==='忘记')||![...invalidArticle.querySelectorAll('button')].some(b=>b.textContent==='纠正'))throw Error('INVALID_ACTIONS')
  // Document scope and keyword search.
  await wait(()=>[...docSelect().options].some(o=>o.value===fixture.documentId),'DOC_OPTION')
  setSelect(docSelect(),fixture.documentId)
  await wait(()=>panel().querySelector('.memory-meta')?.textContent.includes('文献范围：'+fixture.documentTitle),'DOC_META')
  await wait(()=>article('DocLinkKeyword')&&!article('PendingCandidateKeyword')&&!article('InvalidSourceKeyword')&&!article('Owned candidate'),'DOC_FILTER')
  tab('活动记录')
  await wait(()=>article('DocLinkEvent'),'DOC_JOURNAL')
  if(article('研究记忆：'))throw Error('DOC_JOURNAL_LEAK')
  tab('背景与指引')
  setSelect(docSelect(),'')
  await wait(()=>panel().querySelector('.memory-meta')?.textContent.includes('文献范围：')===false&&article('PendingCandidateKeyword')&&article('InvalidSourceKeyword'),'DOC_RESET')
  setInput(searchInput(),'PendingCandidateKeyword')
  await wait(()=>panel().querySelector('.memory-meta')?.textContent.includes('关键词：PendingCandidateKeyword'),'SEARCH_META')
  await wait(()=>article('PendingCandidateKeyword')&&!article('DocLinkKeyword')&&!article('InvalidSourceKeyword'),'SEARCH_FILTER')
  setInput(searchInput(),'')
  await wait(()=>!panel().querySelector('.memory-meta')?.textContent.includes('关键词：')&&article('DocLinkKeyword')&&article('InvalidSourceKeyword'),'SEARCH_RESET')
  // Topic scope.
  setSelect(scopeSelect(),fixture.topicId)
  await wait(async()=>{const r=await window.yorw.researchMemory.view(fixture.topicId);return r.ok&&panel().querySelector('.memory-meta')?.textContent.includes('内容版本 '+String(r.value.content_version))&&article('TopicAutoKeyword')},'TOPIC_VIEW')
  if(article('PendingCandidateKeyword')||article('DocLinkKeyword'))throw Error('TOPIC_LEAK')
  setSelect(scopeSelect(),'global')
  await wait(async()=>versionOf(panel()).includes('内容版本 '+String((await apiView()).content_version))&&article('PendingCandidateKeyword'),'GLOBAL_BACK')
  // Correction in House: user confirmed state, and the original candidate becomes forgotten.
  const candidate=article('PendingCandidateKeyword')
  const correctBtn=[...candidate.querySelectorAll('button')].find(b=>b.textContent==='纠正');if(!correctBtn)throw Error('CORRECT_MISSING');correctBtn.click()
  await wait(()=>panel().querySelector('textarea[aria-label="纠正研究背景"]'),'CORRECTION_OPEN')
  setInput(panel().querySelector('textarea[aria-label="纠正研究背景"]'),'HouseCorrectedKeyword 已按 House 修订')
  const saveCorr=await wait(()=>{const b=button('保存纠正',panel());return b&&!b.disabled?b:null},'CORRECTION_READY');saveCorr.click()
  await wait(async()=>{const v=await apiView();return v.entries.some(e=>e.text_md.includes('HouseCorrectedKeyword'))&&v.forgotten.some(f=>f.text_md.includes('PendingCandidateKeyword'))},'CORRECTED_API')
  await wait(()=>{const a=article('HouseCorrectedKeyword');return a&&a.querySelector('.memory-state')?.dataset.state==='user_confirmed'},'CORRECTED_UI')
  initialStates.user_confirmed=stateOf('HouseCorrectedKeyword')
  if(panel().querySelector('textarea[aria-label="纠正研究背景"]'))throw Error('CORRECTION_NOT_CLOSED')
  // Forgotten entry can be reviewed and explicitly reintroduced, then forgotten again.
  tab('排除管理')
  await wait(()=>article('PendingCandidateKeyword'),'FORGOTTEN_VIEW')
  const forgotten=article('PendingCandidateKeyword')
  if(!forgotten.textContent.includes('忘记时间'))throw Error('FORGOTTEN_TIME')
  click('重新引入',forgotten)
  await wait(async()=>{const v=await apiView();return v.entries.some(e=>e.text_md.includes('PendingCandidateKeyword'))&&!v.forgotten.some(f=>f.text_md.includes('PendingCandidateKeyword'))},'REINTRODUCED_API')
  await wait(()=>!article('PendingCandidateKeyword'),'REINTRODUCED_UI')
  tab('背景与指引')
  await wait(()=>article('PendingCandidateKeyword'),'CANDIDATE_VISIBLE')
  const back=article('PendingCandidateKeyword')
  if(back.querySelector('.memory-state')?.dataset.state!=='pending_review')throw Error('REINTRODUCE_STATE')
  click('忘记',back)
  await wait(async()=>{const v=await apiView();return !v.entries.some(e=>e.text_md.includes('PendingCandidateKeyword'))&&v.forgotten.some(f=>f.text_md.includes('PendingCandidateKeyword'))},'FORGOTTEN_AGAIN_API')
  await wait(()=>!article('PendingCandidateKeyword'),'FORGOTTEN_AGAIN_UI')
  // Journal exclusion records.
  tab('活动记录')
  const memoryEvent=()=>[...panel().querySelectorAll('.memory-content article')].find(a=>a.textContent.includes('研究记忆：')&&[...a.querySelectorAll('button')].some(b=>b.textContent==='忘记活动'&&!b.disabled))
  await wait(()=>memoryEvent(),'JOURNAL_EVENT')
  click('忘记活动',memoryEvent())
  await wait(async()=>{const r=await window.yorw.researchMemory.view('global');return r.ok&&r.value.exclusions.some(e=>e.object_kind==='event'&&e.label.startsWith('研究记忆：'))},'EXCLUSION_API')
  tab('排除管理')
  const exclusionRow=()=>[...panel().querySelectorAll('.memory-content p')].find(p=>p.textContent.includes('研究记忆：')&&[...p.querySelectorAll('button')].some(b=>b.textContent==='重新引入记录'))
  await wait(()=>exclusionRow(),'EXCLUSION_VIEW')
  click('重新引入记录',exclusionRow())
  await wait(async()=>{const r=await window.yorw.researchMemory.view('global');return r.ok&&!r.value.exclusions.some(e=>e.label.startsWith('研究记忆：'))},'EXCLUSION_CLEARED_API')
  await wait(()=>!exclusionRow(),'EXCLUSION_CLEARED_UI')
  // Version conflict keeps local drafts and offers reload.
  tab('背景与指引')
  await wait(()=>guideInput()&&!guideInput().disabled,'GUIDE_READY')
  setInput(guideInput(),'House 本地冲突草稿未保存')
  await wait(()=>button('保存指引',panel())&&!button('保存指引',panel()).disabled,'GUIDE_DIRTY')
  await wait(()=>{const ev=new Event('beforeunload',{cancelable:true});return window.dispatchEvent(ev)===false},'REFRESH_GUARD')
  const beforeConflict=await apiView()
  const external=await window.yorw.researchMemory.edit({scope_key:'global',version:beforeConflict.content_version,guide:'External latest House guide'})
  if(!external.ok)throw Error('EXTERNAL_EDIT')
  const saveGuide=button('保存指引',panel());await wait(()=>!saveGuide.disabled,'GUIDE_SAVE_ENABLED');saveGuide.click()
  await wait(()=>panel().querySelector('.memory-stale'),'STALE_BANNER')
  if(!(panel().querySelector('[role=status]')?.textContent||'').includes('研究记忆已变化，请重新载入后修改'))throw Error('CONFLICT_NOTICE')
  if(guideInput().value!=='House 本地冲突草稿未保存')throw Error('DRAFT_LOST')
  const reload=button('重新加载最新版本',panel());if(!reload)throw Error('RELOAD_LINK');reload.click()
  await wait(async()=>{const v=await apiView();return v.guide==='External latest House guide'&&guideInput().value===v.guide&&!panel().querySelector('.memory-stale')},'CONFLICT_RELOAD')
  await wait(()=>{const ev=new Event('beforeunload',{cancelable:true});return window.dispatchEvent(ev)!==false},'REFRESH_RELEASED')
  // Save in House, verify in Garden, then edit in Garden and verify hidden House refreshes by event.
  setInput(guideInput(),'House 保存指引同步验证')
  const saveHouse=button('保存指引',panel());await wait(()=>!saveHouse.disabled,'HOUSE_GUIDE_DIRTY');saveHouse.click()
  await wait(async()=>{const v=await apiView();return v.guide==='House 保存指引同步验证'&&guideInput().value===v.guide},'HOUSE_GUIDE_SAVED')
  const vHouse=await apiView()
  if(!versionOf(panel()).includes('内容版本 '+vHouse.content_version))throw Error('HOUSE_VERSION_AFTER_SAVE')
  const assistantTab=document.querySelector('[data-tab-key^="assistant:"]');if(!assistantTab)throw Error('ASSISTANT_TAB');assistantTab.click()
  await wait(()=>{const h=document.querySelector('.research-host');return h&&visible(h)},'ASSISTANT_VISIBLE')
  click('研究记忆')
  await wait(()=>{const ov=overlay();const t=ov&&ov.querySelector('textarea[aria-label="用户研究指引"]');return t&&!t.disabled&&t.value==='House 保存指引同步验证'},'GARDEN_OVERLAY')
  const ov=overlay()
  if(!versionOf(ov).includes('内容版本 '+vHouse.content_version))throw Error('GARDEN_SYNC_VERSION')
  if(!versionOf(panel()).includes('内容版本 '+vHouse.content_version))throw Error('HOUSE_HIDDEN_VERSION')
  if(ov.getAttribute('aria-modal')!=='true'||ov.getAttribute('role')!=='dialog')throw Error('OVERLAY_ARIA')
  if(!ov.contains(document.activeElement))throw Error('OVERLAY_FOCUS')
  if(!article('HouseCorrectedKeyword',ov)||!article('InvalidSourceKeyword',ov))throw Error('GARDEN_CONTENT_SYNC')
  const focusables=()=>[...ov.querySelectorAll('button:not(:disabled),select,textarea,input,summary')].filter(n=>n.offsetParent!==null)
  let nodes=focusables();nodes[nodes.length-1].focus()
  ov.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}))
  if(document.activeElement!==nodes[0])throw Error('TAB_TRAP_FORWARD')
  nodes[0].focus()
  ov.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true,shiftKey:true}))
  if(document.activeElement!==nodes[nodes.length-1])throw Error('TAB_TRAP_BACKWARD')
  const gardenGuide=ov.querySelector('textarea[aria-label="用户研究指引"]');setInput(gardenGuide,'Garden 编辑同步验证')
  const gardenSave=await wait(()=>{const b=button('保存指引',ov);return b&&!b.disabled?b:null},'GARDEN_GUIDE_DIRTY');gardenSave.click()
  await wait(async()=>{const v=await apiView();return v.guide==='Garden 编辑同步验证'&&ov.querySelector('textarea[aria-label="用户研究指引"]').value===v.guide},'GARDEN_GUIDE_SAVED')
  const vGarden=await apiView()
  if(!versionOf(ov).includes('内容版本 '+vGarden.content_version))throw Error('GARDEN_VERSION')
  await wait(()=>versionOf(panel()).includes('内容版本 '+vGarden.content_version)&&panel().querySelector('textarea[aria-label="用户研究指引"]')?.value==='Garden 编辑同步验证','HOUSE_EVENT_SYNC')
  ov.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
  await wait(()=>!document.querySelector('.memory-overlay'),'OVERLAY_ESCAPE')
  const houseTab=document.querySelector('[data-tab-key="settings:memory"]');if(!houseTab)throw Error('HOUSE_TAB');houseTab.click()
  await wait(()=>visible(panel())&&panel().querySelector('textarea[aria-label="用户研究指引"]')?.value==='Garden 编辑同步验证','HOUSE_ACTIVE_SYNC')
  if(!versionOf(panel()).includes('内容版本 '+vGarden.content_version))throw Error('HOUSE_ACTIVE_VERSION')
  // Next eligible question uses the correction and never recalls forgotten or invalid entries.
  document.querySelector('[data-tab-key^="assistant:"]').click()
  await wait(()=>{const h=document.querySelector('.research-host');return h&&visible(h)},'RECALL_ASSISTANT')
  const fresh=await wait(()=>button('新会话'),'RECALL_NEW');fresh.click()
  const composer=await wait(()=>{const el=document.querySelector('[aria-label="研究问题"]');return el&&!el.disabled?el:null},'RECALL_INPUT')
  setInput(composer,'House recall fixture question');await new Promise(r=>setTimeout(r,150));composer.closest('form').requestSubmit()
  await wait(()=>document.querySelector('.research-messages')?.textContent.includes('House recall fixture acknowledged.'),'RECALL_ANSWER')
  document.querySelector('[data-tab-key="settings:memory"]').click()
  await wait(()=>visible(panel())&&guideInput()&&!guideInput().disabled&&article('HouseCorrectedKeyword'),'HOUSE_FINAL')
  tab('背景与指引')
  return {
   detachedFromSession:true,embeddedDialogSemantics:true,semanticAbovePanel:true,semanticToggle:true,topicScope:true,documentScope:true,keywordSearch:true,
   states:initialStates,
   sourceInvalidSection:true,correctInHouse:true,forgottenReviewed:true,reintroducedThenForgotten:true,exclusionRecordVisible:true,exclusionRecordReintroduced:true,
   conflictDraftKept:true,reloadLatestEntry:true,refreshGuard:true,refreshReleased:true,houseToGardenSync:true,gardenToHouseEventSync:true,versionsMatch:true,recallQuestionSubmitted:true
  }
 })()`)
 const recall=getRecall()
 if(!recall)throw Error('RECALL_CAPTURE')
 if(!recall.question.includes('House recall fixture question'))throw Error('RECALL_QUESTION')
 if(!recall.guide.includes('Garden 编辑同步验证'))throw Error('RECALL_GUIDE')
 if(!recall.memory.includes('HouseCorrectedKeyword'))throw Error('RECALL_CORRECTION')
 for(const forbidden of ['PendingCandidateKeyword','Owned candidate','Corrected owned candidate','InvalidSourceKeyword']){
  if(recall.memory.includes(forbidden))throw Error('RECALL_LEAK_'+forbidden)
 }
 // Real keyboard navigation in House.
 let houseKeyboard:{tabMoves:boolean;enterActivates:boolean;activatedBy:string}
 wc.debugger.attach()
 try{
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
  await wc.executeJavaScript(`(()=>{const p=document.querySelector('.memory-panel-embedded');const b=[...p.querySelectorAll('nav button')].find(b=>b.textContent==='背景与指引');b.focus();return document.activeElement===b})()`)
  wc.sendInputEvent({type:'keyDown',keyCode:'Tab'});wc.sendInputEvent({type:'keyUp',keyCode:'Tab'});await delay(150)
  const tabMoves=await wc.executeJavaScript(`document.activeElement?.textContent==='活动记录'`)
  const tabbed=()=>wc.executeJavaScript(`!!document.querySelector('.memory-panel-embedded .memory-content')?.textContent.includes('最近 200 条活动')`)
  let enterActivates=false,activatedBy=''
  for(const keyCode of ['Return','Enter']){
   wc.sendInputEvent({type:'rawKeyDown',keyCode});wc.sendInputEvent({type:'char',keyCode});wc.sendInputEvent({type:'keyUp',keyCode});await delay(250)
   if(await tabbed()){enterActivates=true;activatedBy=keyCode;break}
  }
  if(!enterActivates){
   wc.sendInputEvent({type:'keyDown',keyCode:'Space'});wc.sendInputEvent({type:'keyUp',keyCode:'Space'});await delay(250)
   if(await tabbed()){enterActivates=true;activatedBy='Space'}
  }
  await wc.executeJavaScript(`(()=>{const p=document.querySelector('.memory-panel-embedded');[...p.querySelectorAll('nav button')].find(b=>b.textContent==='背景与指引').click()})()`)
  await delay(150)
  houseKeyboard={tabMoves,enterActivates,activatedBy}
 }finally{wc.debugger.detach()}
 if(!houseKeyboard.tabMoves)throw Error('HOUSE_KEYBOARD_TAB')
 // Light and dark screenshots for House plus layout/contrast measurements.
 const layouts:any[]=[]
 for(const mode of ['light','dark'] as const){
  await setTheme(mode)
  for(const width of [1024,1440]){
   window.setSize(width,800);await delay(300)
   const metrics=await wc.executeJavaScript(measureScript('.memory-panel-embedded'))
   if(metrics.missing||metrics.theme!==mode||metrics.overflow||metrics.panelOverflow||metrics.panelLeft<0||metrics.panelRight>width+1)throw Error('HOUSE_LAYOUT_'+mode+'_'+width)
   if(metrics.textContrast!=null&&metrics.textContrast<4.5)throw Error('HOUSE_CONTRAST_'+mode+'_'+width)
   layouts.push({mode,width,...metrics})
   await writeFile(join(folder,`research-memory-house-${mode}-${width}.png`),(await wc.capturePage()).toPNG())
  }
 }
 await setTheme('light')
 // Garden overlay in dark theme: focus starts inside, real Tab/Shift+Tab stay trapped, Esc closes.
 await wc.executeJavaScript(`(async()=>{
  const wait=async(fn,label)=>{for(let i=0;i<150;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}throw Error(label)}
  document.querySelector('[data-tab-key^="assistant:"]').click()
  await wait(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='研究记忆'&&b.getClientRects().length>0),'GARDEN_TAB')
  ;[...document.querySelectorAll('button')].find(b=>b.textContent==='研究记忆'&&b.getClientRects().length>0).click()
  await wait(()=>{const ov=document.querySelector('.memory-overlay .memory-panel');return ov&&ov.contains(document.activeElement)&&document.activeElement!==document.body},'GARDEN_OVERLAY')
 })()`)
 await setTheme('dark')
 const gardenLayouts:any[]=[]
 for(const width of [1024,1440]){
  window.setSize(width,800);await delay(300)
  const metrics=await wc.executeJavaScript(measureScript('.memory-overlay .memory-panel'))
  if(metrics.missing||metrics.theme!=='dark'||metrics.overflow||metrics.panelOverflow||metrics.panelLeft<0||metrics.panelRight>width+1||metrics.panelTop<0||metrics.panelBottom>800+1)throw Error('GARDEN_LAYOUT_'+width)
  if(metrics.textContrast!=null&&metrics.textContrast<4.5)throw Error('GARDEN_CONTRAST_'+width)
  gardenLayouts.push({mode:'dark',width,...metrics})
  await writeFile(join(folder,`research-memory-garden-dark-${width}.png`),(await wc.capturePage()).toPNG())
 }
 let overlayKeyboard:{trapForward:boolean;trapBackward:boolean;escapeCloses:boolean}
 const focusables=`(()=>{const ov=document.querySelector('.memory-overlay .memory-panel');return [...ov.querySelectorAll('button:not(:disabled),select,textarea,input,summary')].filter(n=>n.offsetParent!==null)})()`
 wc.debugger.attach()
 try{
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
  await wc.executeJavaScript(`(()=>{const nodes=${focusables};nodes[nodes.length-1].focus()})()`)
  wc.sendInputEvent({type:'keyDown',keyCode:'Tab'});wc.sendInputEvent({type:'keyUp',keyCode:'Tab'});await delay(150)
  const trapForward=await wc.executeJavaScript(`(()=>{const nodes=${focusables};return document.activeElement===nodes[0]})()`)
  wc.sendInputEvent({type:'keyDown',keyCode:'Tab',modifiers:['shift']});wc.sendInputEvent({type:'keyUp',keyCode:'Tab',modifiers:['shift']});await delay(150)
  const trapBackward=await wc.executeJavaScript(`(()=>{const nodes=${focusables};return document.activeElement===nodes[nodes.length-1]})()`)
  wc.sendInputEvent({type:'keyDown',keyCode:'Escape'});wc.sendInputEvent({type:'keyUp',keyCode:'Escape'});await delay(250)
  const escapeCloses=await wc.executeJavaScript(`!document.querySelector('.memory-overlay')`)
  overlayKeyboard={trapForward,trapBackward,escapeCloses}
 }finally{wc.debugger.detach()}
 if(!overlayKeyboard.trapForward||!overlayKeyboard.trapBackward||!overlayKeyboard.escapeCloses)throw Error('GARDEN_KEYBOARD')
 await setTheme('light');window.setSize(1280,800);await delay(200)
 const evidence={...proof,houseKeyboard,layouts,recall:{question:recall.question,guideHasEditedGuide:true,correctionRecalled:true,forgottenNotRecalled:true},gardenOverlayDark:gardenLayouts,overlayKeyboard}
 await writeFile(join(folder,'research-memory-house-smoke.json'),JSON.stringify(evidence,null,2))
 return evidence
}
