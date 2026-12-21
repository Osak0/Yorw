import {decodeToolFixture} from './model-tool-fixture'
import {runLiveMemoryRecall} from './memory-recall-smoke'
import {runSelectionSmoke} from './selection-smoke'
import {documentResearchSmoke} from './document-research-smoke'
import {mcpComposerSmoke} from './mcp-composer-smoke'
import {runLiveResearchSmoke} from './live-research-smoke'
import type {Backend} from './backend'
import {BrowserWindow,safeStorage} from 'electron'
import {createServer} from 'node:http'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import type {Providers} from './providers'
import type {ModelCheckKind} from '../shared/status'

export async function runModelProfilesSmoke(window:BrowserWindow,providers:Providers,reportDir:string,backend:Backend){
 let requests=0
 const gateway=process.argv.includes('--model-gateway-smoke')
 const server=createServer(async(req,res)=>{
  const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const payload=JSON.parse(Buffer.concat(chunks).toString());requests++
  if(!payload.stream){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:payload.response_format?' {"ok":true} ':'OK'}}]}));return}
  const results=payload.messages.filter((m:any)=>m.role==='tool')
  res.setHeader('Content-Type','text/event-stream')
  const emit=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\n')
  if(gateway&&!payload.tools){
   const paired=results.length===2&&results.every((result:any,index:number)=>result.tool_call_id===`multi-${index}`)
   emit({content:paired?'amber-17 violet-42':'OK'});emit({},'stop')
  }else if(gateway&&payload.messages.at(-1)?.content.includes('query amber')){
   emit({tool_calls:['amber','violet'].map((query,index)=>({index,id:`multi-${index}`,type:'function',function:{name:'search_local',arguments:JSON.stringify({query})}}))});emit({},'tool_calls')
  }else if(payload.messages.at(-1)?.content==='7J fixture only Crossref'){
   const names=new Set(payload.tools?.map((tool:any)=>tool.function.name))
   emit({content:names.has('lookup_doi')&&!names.has('web_fetch')?'7J fixture accepted':'Unexpected tool roster'});emit({},'stop')
  }else if(payload.messages[0]?.content.includes('本会话的本地证据仅限本文')){
   const values=results.map((r:any)=>decodeToolFixture(r.content))
   const review=payload.messages[0].content.includes('这是整篇论文梳理')
   if(review&&payload.messages.at(-1)?.content.includes('请继续完成刚才的整篇论文梳理')){
    emit({content:['## 一、背景与问题（Research Question）\n作者希望核实当前文献是否包含可独立定位的原文证据 [S1]。','## 二、方案与实验设计\n先按查询定位候选片段，再回读原文核对它在当前文献中的归属 [S1]。','## 三、结果与适用范围\n本次检索返回的原文属于本文，材料没有报告其它文献的实验结果。'].join('\n\n')});emit({},'stop')
   }else if(!payload.tools){emit({content:'当前按配置提供联网能力。'});emit({},'stop')}
   else if(values.length<2){
    const name=values.length?'read_local':'search_local'
    const argumentsValue=values.length?{handle:values[0]?.items[0]?.handle}:{query:'owned alpha evidence'}
    emit({tool_calls:[{index:0,id:`document-${values.length}`,type:'function',function:{name,arguments:JSON.stringify(argumentsValue)}}]});emit({},'tool_calls')
   }else{emit({content:review?'我会先通读论文，再按五个方面梳理。':'本文夹具证据 [S1]。'});emit({},'stop')}
  }else if(payload.tools?.some((t:any)=>t.function.name==='list_selected_documents')){
   const values=results.map((r:any)=>decodeToolFixture(r.content))
   const calls:[string,unknown][]=[]
   if(!values.length)calls.push(['list_selected_documents',{}])
   else if(values.length===1)for(const doc of values[0].items)calls.push(['read_document',{id:doc.id}])
   else if(values.length===4)for(const doc of values.slice(1))calls.push(['read_local',{handle:doc.items[0].handle}])
   else if(values.length===7){
    const sources=values.slice(4)
    const visual=(source:{text:string})=>source.text.includes('遮挡')
    const refs=(vision:boolean)=>sources.filter((s:any)=>visual(s)===vision).map((s:any)=>'['+s.citation+']').join(' ')
    calls.push(['propose_changes',{operations:[
     {key:'memory',action:'create_topic',title:'记忆召回',reason:'实体与时间衰减 '+refs(false)},
     {key:'vision',action:'create_topic',title:'视觉证据',reason:'遮挡实验 '+refs(true)},
     ...sources.map((s:any,i:number)=>({key:'doc'+i,action:'link',first:s.document_id,second:visual(s)?'$vision':'$memory',reason:'原文依据 ['+s.citation+']'}))
    ]}])
   }
   if(calls.length){emit({tool_calls:calls.map(([name,args],index)=>({index,id:'call-'+values.length+'-'+index,type:'function',function:{name,arguments:JSON.stringify(args)}}))});emit({},'tool_calls')}
   else{emit({content:'已依据三篇原文 [S1] [S2] [S3] 分组，请查看方案。'});emit({},'stop')}
  }else if(results.length<2){const name=results.length?'read_local':'search_local';const args=results.length?'["invalid"]':'{"query":"verification"}'
   const valid=results.length?'{"id":"fixture-1"}':args
   emit({reasoning_content:'fixture reasoning',tool_calls:[{index:0,id:'call-'+results.length,type:'function',function:{name,arguments:valid.slice(0,5)}}]})
   emit({tool_calls:[{index:0,function:{arguments:valid.slice(5)}}]});emit({},'tool_calls')
  }else{emit({content:'violet-42 [S1]'});emit({},'stop')}
  res.end('data: [DONE]\n\n')
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
 try{
  const address=server.address() as {port:number}
  const saved=await providers.profileSave({id:randomUUID(),name:'模型工具验证',provider:'compatible',base_url:`http://127.0.0.1:${address.port}`,model:'owned-fixture',version:0,key:'owned-fixture-key'})
  const generation=await providers.profileSave({id:randomUUID(),name:'文献整理验证',provider:'compatible',
   base_url:saved.base_url,model:'generation-fixture',version:0,key:'generation-fixture-key',
   context_window:32768,max_output_tokens:16384})
  const defaults=(await providers.profileList()).defaults
  await providers.profileDefaults({...defaults,research_id:saved.id,generation_id:generation.id})
  const [dialogue,organizer]=await Promise.all([providers.researchCredentials(),providers.generationCredentials()])
  if(dialogue.profile_id!==saved.id||dialogue.key!=='owned-fixture-key'||
     organizer.profile_id!==generation.id||organizer.key!=='generation-fixture-key')throw Error('WRONG_MODEL_ROLE')
  async function run(id:string,kind:ModelCheckKind){
   const job=await providers.profileTest({id,kind});const until=Date.now()+195000
   while(Date.now()<until){await new Promise(r=>setTimeout(r,200));const state=await providers.profileCheck(job.id);if(state.status!=='running')return state}
   throw new Error('CHECK_TIMEOUT')
  }
  const chat=await run(saved.id,'chat'),tools=await run(saved.id,'tools')
  if(chat.status!=='completed'||tools.status!=='completed'||tools.result?.tool_calls!==2)throw new Error('FIXTURE_PROOF_FAILED')
  const publicProfiles=JSON.stringify(await providers.profileList())
  const report:any={chat:true,tools:true,requests,independentModelRoles:true,
   secretNotReturned:!['owned-fixture-key','generation-fixture-key'].some(key=>publicProfiles.includes(key))}
  if(!report.secretNotReturned)throw Error('PROFILE_SECRET_RETURNED')
  if(gateway){
   const kinds=['stream','function','multi_tools','json'] as const
   for(const kind of kinds){if((await run(saved.id,kind)).status!=='completed')throw new Error(`CAPABILITY_NOT_VERIFIED_${kind}`)}
   const savedChecks=(await providers.profileList()).items.find((item:{id:string})=>item.id===saved.id)?.checks
   report.capabilities=Object.fromEntries([...kinds,'chat','tools'].map(kind=>[kind,savedChecks?.[kind]?.ok===true]))
   if(Object.values(report.capabilities).includes(false))throw new Error('CAPABILITY_NOT_PERSISTED')
   report.requests=requests
  }
  const selection=process.argv.includes('--selection-smoke')
  if(process.argv.includes('--mcp-composer-smoke'))await mcpComposerSmoke(window,backend,reportDir)
  if(process.argv.includes('--document-research-smoke'))await documentResearchSmoke(window,backend,reportDir)
  if(!selection){
  await window.webContents.executeJavaScript(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent==='House');b?.click()})()`)
  await new Promise(r=>setTimeout(r,300))
  await window.webContents.executeJavaScript(`(()=>{
   const entries=[...document.querySelectorAll('.house-entries button strong')];
   const models=entries.filter(n=>n.textContent==='研究助理模型');
   if(models.length!==1||entries.some(n=>n.textContent==='聊天模型'))throw Error('MODEL_ENTRY_NOT_UNIFIED');
   models[0].closest('button').click()
  })()`)
  await new Promise(r=>setTimeout(r,600))
  report.ui=await window.webContents.executeJavaScript(`!!document.querySelector('[aria-label="研究助理模型配置"]')`)
  report.roleUi=await window.webContents.executeJavaScript(`(()=>{
   const labels=[...document.querySelectorAll('[aria-label="研究助理模型配置"] label')];
   const selected=(title,id)=>labels.find(n=>n.textContent.startsWith(title))?.querySelector('select')?.value===id;
   return selected('默认研究模型',${JSON.stringify(saved.id)})&&selected('文献整理与笔记优化模型',${JSON.stringify(generation.id)});
  })()`)
  if(!report.roleUi)throw Error('MODEL_ROLE_UI_MISSING')
  if(!report.ui){await writeFile(join(reportDir,'missing-ui.txt'),await window.webContents.executeJavaScript('document.body.innerText'));throw new Error('PROFILE_UI_MISSING')}
  if(gateway){
   await window.webContents.executeJavaScript(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent?.includes('模型工具验证'))?.click()})()`)
   report.capabilityUi=await window.webContents.executeJavaScript(`(()=>{const section=document.querySelector('[aria-label="模型能力检测"]');return !!section&&section.querySelectorAll('button').length===6&&(section.textContent?.match(/通过/g)?.length??0)===6})()`)
   if(!report.capabilityUi)throw new Error('CAPABILITY_UI_MISSING')
   const first='[aria-label="模型能力检测"] button'
   const wc=window.webContents
   wc.debugger.attach()
   try{
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
    await wc.executeJavaScript(`document.querySelector(${JSON.stringify(first)}).focus()`)
    wc.sendInputEvent({type:'keyDown',keyCode:'Tab'})
    wc.sendInputEvent({type:'keyUp',keyCode:'Tab'})
    await new Promise(resolve=>setTimeout(resolve,100))
    report.keyboard=await wc.executeJavaScript(`document.activeElement===document.querySelectorAll(${JSON.stringify(first)})[1]`)
   }finally{wc.debugger.detach()}
   if(!report.keyboard)throw new Error('CAPABILITY_KEYBOARD_FOCUS')
   report.themes=[]
   for(const mode of ['light','dark']){
    await window.webContents.executeJavaScript(`document.querySelector('.theme-picker summary').click();document.querySelector('.theme-picker [data-mode="${mode}"]').click()`)
    if(await window.webContents.executeJavaScript('document.documentElement.dataset.theme')!==mode)throw new Error('CAPABILITY_THEME')
    await writeFile(join(reportDir,`model-checks-${mode}.png`),(await window.webContents.capturePage()).toPNG())
    report.themes.push(mode)
   }
  }
  report.layouts=[]
  for(const width of [1024,1280,1440]){window.setSize(width,800);await new Promise(r=>setTimeout(r,200));const overflow=await window.webContents.executeJavaScript('document.documentElement.scrollWidth>innerWidth');report.layouts.push({width,overflow});if(overflow)throw new Error('LAYOUT_OVERFLOW');await writeFile(join(reportDir,`models-${width}.png`),(await window.webContents.capturePage()).toPNG())}
  }
  const liveConfig=process.argv.find(a=>a.startsWith('--live-config='))?.slice(14)
  const liveKey=process.argv.find(a=>a.startsWith('--live-key-file='))?.slice(16)
  if(selection&&!!liveConfig!==!!liveKey)throw Error('INCOMPLETE_LIVE_CONFIG')
  if(selection&&!liveConfig&&!liveKey)await runSelectionSmoke(window,backend,reportDir)
  if(liveConfig&&liveKey){
   const config=JSON.parse(await readFile(liveConfig,'utf8'))
   let key=(await safeStorage.decryptStringAsync(await readFile(liveKey))).result
   try{
    const profile=await providers.profileSave({id:randomUUID(),name:'真实模型阶段一验证',provider:'deepseek',base_url:config.base_url,model:config.model,version:0,key})
    key=''
    const realChat=selection?{status:'not_requested'}:await run(profile.id,'chat')
    const realTools=await run(profile.id,'tools')
    report.live={model:config.model,base_url:config.base_url,chat:realChat,tools:realTools}
    if((!selection&&realChat.status!=='completed')||realTools.status!=='completed')throw new Error('LIVE_CHECK_FAILED')
    if(selection){
     const current=(await providers.profileList()).defaults
     await providers.profileDefaults({...current,research_id:profile.id})
     await runSelectionSmoke(window,backend,reportDir)
    }
    if(process.argv.includes('--live-memory'))await runLiveMemoryRecall(backend,providers,profile.id,reportDir)
    if(process.argv.includes('--live-business'))await runLiveResearchSmoke(window,backend,profile.id,reportDir)
   }
   finally{key='';await writeFile(join(reportDir,'model-profiles-smoke.json'),JSON.stringify(report,null,2))}
  }
  await writeFile(join(reportDir,'model-profiles-smoke.json'),JSON.stringify(report,null,2))
  return report
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
}
