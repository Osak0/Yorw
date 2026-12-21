import type {BrowserWindow} from 'electron'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import type {Backend} from './backend'

export async function mcpComposerSmoke(window:BrowserWindow,backend:Backend,folder:string){
 for(const endpoint of ['web','metadata'])await backend.request(`/v1/research/${endpoint}/settings`,'PUT',{version:1,enabled:true})
 const wc=window.webContents
 wc.debugger.attach()
 try{
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
  await wc.executeJavaScript(`(async()=>{
   const pause=()=>new Promise(r=>setTimeout(r,90));
   window.mcpSmokeWait=async(fn,label)=>{for(let n=0;n<100;n++){const value=await fn();if(value)return value;await pause()}throw Error(label)};
   window.mcpSmokeVisible=selector=>[...document.querySelectorAll(selector)].find(e=>e.getClientRects().length);
   const garden=[...document.querySelectorAll('nav button')].find(b=>b.textContent==='Garden');garden.click();
   await mcpSmokeWait(()=>document.querySelector('#research-home-input'),'MCP_HOME');
   window.dispatchEvent(new Event('web-settings-updated'));
   const button=await mcpSmokeWait(()=>mcpSmokeVisible('button[aria-label="MCP 服务，2 项"]'),'MCP_INHERITED');button.focus();
   if(document.activeElement!==button)throw Error('MCP_FOCUS');
   window.mcpKeyTrace=[];
   for(const name of ['keydown','keyup','click'])button.addEventListener(name,event=>mcpKeyTrace.push(event.type+':'+(event.key??'')));
  })()`)
  const key=async(name:string,windowsVirtualKeyCode:number)=>{
   const fields={key:name,code:name===' '?'Space':name,windowsVirtualKeyCode}
   await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',...fields,...(name===' '?{text:' '}: {})})
   await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',...fields})
  }
  await key(' ',32)
  await wc.executeJavaScript(`mcpSmokeWait(()=>!!document.querySelector('[role="dialog"][aria-label="MCP 服务"]'),'MCP_KEYBOARD '+mcpKeyTrace.join(','))`)
  const tree=await wc.debugger.sendCommand('Accessibility.getFullAXTree')
  const hasDialog=tree.nodes.some((node:{role?:{value?:string};name?:{value?:string}})=>node.role?.value==='dialog'&&node.name?.value==='MCP 服务')
  const hasCheckbox=tree.nodes.some((node:{role?:{value?:string};name?:{value?:string}})=>node.role?.value==='checkbox'&&node.name?.value==='Exa')
  if(!hasDialog||!hasCheckbox)throw Error('MCP_AX_TREE')
  await key('Escape',27)
  const result=await wc.executeJavaScript(`(async()=>{
   const wait=mcpSmokeWait,visible=mcpSmokeVisible;
   const body=()=>document.querySelector('[role="dialog"][aria-label="MCP 服务"]');
   const button=()=>visible('.research-mcp-trigger');
   const find=(selector,text)=>[...document.querySelectorAll(selector)].find(e=>e.textContent.trim()===text&&e.getClientRects().length);
   const value=(input,text)=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,text);input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste'}))};
   const expand=()=>visible('button[aria-label="在研究助理中继续编辑"]');
   const editor=()=>visible('.research-host textarea');
   const home=document.querySelector('#research-home-input');
   await wait(()=>!body()&&document.activeElement===button(),'MCP_ESCAPE');
   button().click();await wait(body,'MCP_OPEN');
   body().querySelector('details summary').click();
   if(!body().textContent.includes('材料范围')||!body().querySelector('details[open] li'))throw Error('MCP_LOCAL_TOOLS');
   body().querySelectorAll('input[type=checkbox]')[1].click();await wait(()=>button().getAttribute('aria-label').includes('1 项'),'MCP_HOME_CHOICE');
   home.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));await wait(()=>!body(),'MCP_OUTSIDE');
   if(expand())throw Error('MCP_EMPTY_EXPANSION');value(home,'短提示');await new Promise(r=>setTimeout(r,120));if(expand())throw Error('MCP_SHORT_EXPANSION');
   value(home,Array(6).fill('字体变化').join(String.fromCharCode(10)));
   home.style.fontSize='26px';home.style.lineHeight='40px';document.fonts.dispatchEvent(new Event('loadingdone'));
   await wait(expand,'MCP_FONT_OVERFLOW');
   home.style.fontSize='';home.style.lineHeight='';document.fonts.dispatchEvent(new Event('loadingdone'));
   await wait(()=>!expand(),'MCP_FONT_RESTORE');
   const long=('需要保留一段研究草稿。'+String.fromCharCode(10)).repeat(24);value(home,long);
   (await wait(expand,'MCP_LONG_EXPANSION')).click();
   await wait(()=>editor()?.value===long&&visible('button[aria-label="收起输入"]'),'MCP_HANDOFF');
   await wait(()=>button()?.getAttribute('aria-label').includes('1 项'),'MCP_CHOICE_HANDOFF');
   value(editor(),'7J fixture only Crossref');await wait(()=>!visible('button[aria-label="收起输入"]'),'MCP_SHRINK');
   editor().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中文'}));
   editor().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));
   editor().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中文'}));
   await new Promise(r=>setTimeout(r,150));if((await window.yorw.research.list()).value.items.length)throw Error('MCP_IME_SEND');
   editor().closest('form').requestSubmit();
   const session=await wait(async()=>{const r=await window.yorw.research.list();return r.ok&&r.value.items[0]},'MCP_SESSION');
   const reply=await wait(()=>visible('.research-turn .markdown-preview')?.textContent.includes('7J fixture accepted'),'MCP_MODEL_ROSTER');
   if(session.web_providers?.join()!=='Crossref')throw Error('MCP_SAVED_CHOICE');
   button().click();await wait(body,'MCP_SAVED_MENU');
   find('[role="dialog"] button','在 House 管理').click();
   await wait(()=>find('.house-settings-header h1','研究助理工具'),'MCP_HOUSE_LINK');
   const budget='[aria-label="任务预算"]';
   const model=await wait(()=>visible(budget+' input[name=model_calls]'),'BUDGET_FORM');
   const history=visible(budget+' input[name=history_turns]');
   if(model.placeholder!=='30'||history.placeholder!=='3')throw Error('BUDGET_DEFAULTS');
   const setNumber=(input,number)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,number);input.dispatchEvent(new Event('input',{bubbles:true}))};
   setNumber(model,'99');if(model.checkValidity())throw Error('BUDGET_RANGE');
   setNumber(model,'6');setNumber(history,'0');
   find(budget+' button','保存预算').click();
   await wait(()=>visible(budget+' [role=status]')?.textContent.includes('已保存'),'BUDGET_SAVE');
   return {session:session.id,outside:true,escape:true,homeChoice:true,expanded:true,shrank:true,font:true,ime:true,modelRoster:reply,houseLink:true,budgetSaved:true};
  })().catch(error=>({error:String(error.message)}))`)
  if(result.error){await writeFile(join(folder,'mcp-composer-smoke.json'),JSON.stringify(result));throw Error(result.error)}
  await new Promise<void>(resolve=>{wc.once('did-finish-load',()=>resolve());wc.reload()})
  const restored=await backend.request(`/v1/research/sessions/${result.session}`)
  if(restored.session.web_providers?.join()!=='Crossref')throw Error('MCP_RESTORED_PREF')
  for(const mode of ['light','dark']){
   window.setSize(mode==='dark'?900:1280,760)
   wc.setZoomFactor(mode==='dark'?1.15:1)
   await delay(350)
   await wc.executeJavaScript(`(async()=>{
    for(let n=0;n<90;n++){
     const button=document.querySelector('.theme-picker [data-mode="${mode}"]');
     const tab=document.querySelector('[data-tab-key^="assistant:"]');
     if(button&&tab){document.querySelector('.theme-picker summary').click();button.click();tab.click();break}
     await new Promise(r=>setTimeout(r,90))
    }
    for(let n=0;n<90;n++){
     const trigger=[...document.querySelectorAll('.research-mcp-trigger')].find(el=>el.getClientRects().length);
     if(trigger){trigger.click();return}await new Promise(r=>setTimeout(r,90))
    }throw Error('MCP_SCREENSHOT')
   })()`)
   const fits=await wc.executeJavaScript(`(()=>{const el=document.querySelector('.research-mcp-popover');const r=el?.getBoundingClientRect();return document.documentElement.dataset.theme==='${mode}'&&r?.left>=0&&r?.right<=innerWidth&&r?.top>=0&&r?.bottom<=innerHeight+1})()`)
   if(!fits)throw Error('MCP_POPOVER_FITS')
   await delay(350)
   try{
    const image=await wc.capturePage()
    await writeFile(join(folder,`mcp-composer-${mode}.png`),image.toPNG())
   }catch(error){
    const image=await wc.debugger.sendCommand('Page.captureScreenshot',{format:'png',captureBeyondViewport:false}).catch(()=>{throw error})
    await writeFile(join(folder,`mcp-composer-${mode}.png`),Buffer.from(image.data,'base64'))
   }
   await key('Escape',27)
  }
  await writeFile(join(folder,'mcp-composer-smoke.json'),JSON.stringify({...result,accessibilityTree:true,restored:true,zoom:true,themes:['light','dark']},null,2))
 }finally{wc.debugger.detach()}
}

export async function mcpPreferencesResume(window:BrowserWindow,backend:Backend,folder:string){
 const saved=JSON.parse(await readFile(join(folder,'mcp-composer-smoke.json'),'utf8'))
 const {session,items}=await backend.request(`/v1/research/sessions/${saved.session}`)
 if(session.web_providers?.join()!=='Crossref'||items.length!==1)throw Error('MCP_RESTART_PREFERENCE')
 const budget=await backend.request('/v1/research/budget')
 if(budget.overrides.model_calls!==6||budget.overrides.history_turns!==0)throw Error('BUDGET_RESTART')
 const checked=await window.webContents.executeJavaScript(`(async()=>{
  const visible=selector=>[...document.querySelectorAll(selector)].find(el=>el.getClientRects().length);
  const wait=async(fn,label)=>{for(let i=0;i<100;i++){const value=await fn();if(value)return value;await new Promise(r=>setTimeout(r,90))};throw Error(label)};
  (await wait(()=>visible('[data-tab-key^="assistant:"]'),'MCP_RESTORED_TAB')).click();
  (await wait(()=>[...document.querySelectorAll('.research-session-open')].find(el=>el.textContent.includes('7J fixture only Crossref')),'MCP_RESTORED_SESSION')).click();
  (await wait(()=>visible('.research-host button[aria-label="MCP 服务，1 项"]'),'MCP_RESTORED_TRIGGER')).click();
  const menu=await wait(()=>visible('.research-mcp-popover'),'MCP_RESTORED_MENU');
  return [...menu.querySelectorAll('input[type=checkbox]')].map(input=>input.checked);
 })()`)
 if(JSON.stringify(checked)!=='[true,false]')throw Error('MCP_RESTART_MENU')
 await writeFile(join(folder,'mcp-composer-resume.json'),JSON.stringify({restored:true,budgetRestored:true,requestCount:items.length}))
}
