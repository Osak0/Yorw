import {nativeTheme, type BrowserWindow} from 'electron'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import type {Backend} from './backend'

export async function themeSmoke(win: BrowserWindow, backend: Backend, folder: string) {
  const wc = win.webContents
  const pause = (ms=450) => new Promise(resolve=>setTimeout(resolve,ms))
  const run = (code:string) => wc.executeJavaScript(code)
  const click = async (text:string) => {
    await run(`[...document.querySelectorAll('button')].find(b=>b.getClientRects().length && b.textContent.trim()===${JSON.stringify(text)}).click()`)
    await pause()
  }
  const shot = async (name:string) => {
    await writeFile(join(folder,name+'.png'),(await wc.capturePage()).toPNG())
  }
  const matrix:{page:string;mode:string;width:number;viewport:number;overflow:boolean}[]=[]
  async function checkPage(page:string,mode:string){
    if(page==='garden'||page==='assistant'){
      const visible=await run(`(()=>{
        const input=document.querySelector('${page==='garden'?'#research-home-input':'.research-host textarea[aria-label="研究问题"]'}')
        input.blur()
        return input.clientHeight>=60&&parseFloat(getComputedStyle(input).borderTopWidth)>0
      })()`)
      if(!visible)throw Error('missing input border '+page)
    }
    await shot(mode+'-'+page)
    if(!process.argv.includes('--matrix-smoke'))return
    const original=win.getSize()
    for(const [width,height] of [[900,640],[1024,768],[1200,800],[1440,900],[1920,1080]]){
      win.setSize(width,height)
      await pause(200)
      const metrics=await run(`(()=>{
        const visible=[...document.querySelectorAll('.module-view,.research-host,.shared-composer,.house-nav,.house-settings-page,.house-home,.reading-workspace,.composer-toolbar')].filter(el=>el.getClientRects().length)
        return {viewport:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth+1||visible.some(el=>el.scrollWidth>el.clientWidth+1)}
      })()`)
      matrix.push({page,mode,width,...metrics})
      if(width===900)await shot(mode+'-'+page+'-900')
    }
    win.setSize(1440,900)
    for(const factor of [1.25,1.5]){
      win.webContents.setZoomFactor(factor)
      await pause(250)
      if(await run("document.documentElement.scrollWidth>innerWidth+1"))throw Error('zoom overflow '+page)
      await shot(mode+'-'+page+'-zoom-'+Math.round(100*factor))
    }
    win.webContents.setZoomFactor(1)
    win.setSize(original[0],original[1])
    await pause(250)
    await writeFile(join(folder,'matrix.json'),JSON.stringify(matrix,null,2))
  }
  await pause(1200)
  if(process.argv.includes('--theme-resume')){
    if(await run('document.documentElement.dataset.theme')!=='dark') throw Error('restore')
    if(process.argv.includes('--house-smoke')){
      await click('House')
      await click('检索')
      if(!await run("document.querySelector('.provider-fields label:nth-child(2) input').value==='house-fixture'"))throw Error('configuration restore')
    }
    await shot('restored')
    await click('Garden')
    await run("document.querySelector('.research-entry .skill-trigger').click()")
    await pause()
    if(!await run("!!document.querySelector('.skill-library[open] [aria-label=\"卸载 smoke-skill\"]')"))throw Error('skill restore')
    await run("document.querySelector('.skill-library[open] [aria-label=\"卸载 smoke-skill\"]').click()")
    await pause()
    if(await run("document.querySelector('.skill-library[open]').textContent.includes('smoke-skill')"))throw Error('skill uninstall')
    await shot('skill-removed')
    return
  }
  const form=new FormData()
  form.append('file',new Blob(['# 研究记忆与证据追踪\n\n## 实验设计\n\n固定检索预算，比较不同记忆粒度下的证据命中率。\n\n- 记录原始来源\n- 复核引用位置\n- 标记存在冲突的陈述\n\n| 任务 | 依据 |\n| --- | --- |\n| 召回 | 历史记录 |\n| 更正 | 用户反馈 |\n\n> 以下内容用于验证窄窗口内的换行。\n\n跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。跨会话来源追踪与证据版本校验。']),'研究记忆与证据追踪.md')
  const task=(await backend.request('/v1/documents/import','POST',form)).task
  for(let i=0;i<100;i++){
    if(!['queued','running'].includes((await backend.request('/v1/tasks/'+task.id)).status))break
    await pause(100)
  }
  await run('location.reload()')
  await pause(1800)
  const themed=await run('!!document.querySelector(".theme-picker")')
  if(!themed) throw Error('theme picker missing')
  await click('Garden')
  for(const mode of ['jade','indigo','wisteria']){
    await run(`document.querySelector('.theme-picker summary').click();document.querySelector('.theme-picker [data-mode="${mode}"]').click()`)
    await pause()
    if(!await run(`document.documentElement.dataset.palette==='${mode}'&&localStorage.getItem('yorw.appearance')==='${mode}'`))throw Error('palette '+mode)
    await shot(mode+'-garden')
    if(mode==='jade'){
      await click('House')
      await run("document.querySelector('.house-entries button').click()")
      await pause()
      await shot('jade-appearance')
      await click('Garden')
    }
  }
  await run(`document.querySelector('.research-entry .skill-trigger').click()`)
  await pause()
  await run(`(()=>{
    const input=document.querySelector('.skill-library[open] input')
    const data=new DataTransfer()
    data.items.add(new File(['---\\nname: smoke-skill\\ndescription: 证据复核\\n---\\n列出需要核验的问题。'],'SKILL.md'))
    input.files=data.files
    input.dispatchEvent(new Event('change',{bubbles:true}))
  })()`)
  await pause()
  await run("document.querySelector('.skill-library[open] .primary').click()")
  await pause()
  await shot('skill-library')
  await run("document.querySelector('.skill-library[open] .skill-row:last-of-type button').click()")
  await pause()
  if(!await run("document.querySelector('.research-entry .skill-trigger').textContent.includes('smoke-skill')"))throw Error('skill selection')
  const handoffText=('如何核对研究记忆中的引用来源？\n').repeat(18)
  for(const mode of ['light','dark']){
    {
      await run(`document.querySelector('.theme-picker summary').click();document.querySelector('.theme-picker [data-mode="${mode}"]').click()`)
      await pause()
    }
    if(await run('document.documentElement.dataset.theme')!==mode)throw Error('picker '+mode)
    await click('Storage')
    await checkPage('storage',mode)
    await run('document.querySelector(".directory-file").click()')
    await pause(2400); await checkPage('reader',mode)
    await click('Garden')
    await checkPage('garden',mode)
    if(mode==='dark')await run(`document.querySelector('[data-tab-key^="assistant:"]').click()`)
    else await run(`(async()=>{const el=document.querySelector('#research-home-input');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(handoffText)});el.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,150));document.querySelector('.research-entry [aria-label="在研究助理中继续编辑"]').click()})()`)
    await pause(850)
    if(!await run("!!document.querySelector('[aria-label=研究助理会话]')"))throw Error('assistant')
    if(!await run(`document.querySelector('.research-host textarea[aria-label="研究问题"]').value===${JSON.stringify(handoffText)}&& !document.querySelector('.research-notice')?.textContent`))throw Error('draft handoff')
    if(!await run("document.querySelector('.research-host .skill-trigger').textContent.includes('smoke-skill')"))throw Error('skill handoff')
    await checkPage('assistant',mode)
    await click('House')
    if(!await run("document.querySelectorAll('.house-entries button').length===10&&!document.querySelector('#house-panel > div:not([hidden])')"))throw Error('settings directory')
    await checkPage('house',mode)
  }
  {
    await run(`document.querySelector('.workspace-tab').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:80,clientY:65}))`)
    await pause()
    await shot('tab-menu')
    await run(`document.querySelector('.tab-actions summary').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
    if(await run("!!document.querySelector('.tab-actions details[open]')")) throw Error('escape')
    await click('House')
    await run("document.querySelector('.house-entries button').click()")
    await pause()
    await run(`document.querySelector('.house-appearance [data-mode="system"]').click()`)
    for(const mode of ['light','dark'] as const){
      nativeTheme.themeSource=mode
      await pause()
      if(await run('document.documentElement.dataset.theme')!==mode)throw Error('system')
    }
    await run(`document.querySelector('.house-appearance [data-mode="dark"]').click()`)
    await pause()
  }

  if(process.argv.includes('--house-smoke')){
    for(const mode of ['light','dark']){
      await click('House')
      await run(`document.querySelector('.theme-picker summary').click();document.querySelector('.theme-picker [data-mode="${mode}"]').click()`)
      const pages=await run("document.querySelectorAll('.house-entries button').length")
      for(let i=0;i<pages;i++){
        await click('House')
        if(await run("document.querySelector('.house-nav').scrollWidth>document.querySelector('.house-nav').clientWidth+1"))throw Error('nav overflow')
        await run(`document.querySelectorAll('.house-entries button')[${i}].click()`)
        await pause()
        const id=await run("document.querySelector('[aria-selected=true][data-tab-key]').dataset.tabKey.split(':')[1]")
        if(!await run("document.querySelector('#house-panel > div:not([hidden]) h1')?.textContent"))throw Error('Missing settings '+id)
        if(await run("!!document.querySelector('.house-nav')"))throw Error('unexpected nav')

        await shot(mode+'-settings-'+id)
      }
    }
    await click('House')
    await run(`{
      const first=document.querySelector('.house-nav button')
      first.focus()
      first.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))
    }`)
    if(!await run("document.activeElement===document.querySelectorAll('.house-entries button')[1]"))throw Error('navigation')
    await click('检索')
    await run(`{
      const field=document.querySelector('.provider-fields label:nth-child(2) input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'local-draft')
      field.dispatchEvent(new Event('input',{bubbles:true}))
    }`)
    for(const page of ['memory','retrieval']){
      await run(`document.querySelector('[data-tab-key="settings:${page}"]').click()`)
      await pause()
    }
    if(!await run("document.querySelector('.provider-fields label:nth-child(2) input').value==='local-draft'"))throw Error('draft lost')
    await run(`document.querySelector('[data-tab-key="settings:retrieval"]').parentElement.querySelector('.workspace-tab-close').click()`)
    await pause()
    await click('放弃并关闭')
    await click('House')
    await click('检索')
    await run(`{
      const fields=document.querySelectorAll('[aria-label="检索模型配置"] .provider-fields input')
      for(const [i,value] of ['http://127.0.0.1:18463','house-fixture'].entries()){
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(fields[i],value)
        fields[i].dispatchEvent(new Event('input',{bubbles:true}))
      }
    }`)
    await pause(150)
    await click('保存配置')
    if(!await run("document.querySelector('[aria-label=检索模型配置] .connection-state').textContent.includes('配置已保存')"))throw Error('save')
    await click('测试已保存配置')
    if(!await run("!!document.querySelector('[aria-label=检索模型配置] .failed')"))throw Error('missing key feedback')
    await shot('missing-key')
  }
  // Open actual settings tabs to exercise overflow without mutating the DOM.
  win.setSize(920,720)
  await click('House')
  const count = await run("document.querySelectorAll('.house-entries button').length")
  for(let i=0;i<count;i++){
    await click('House')
    await run(`document.querySelectorAll('.house-entries button')[${i}].click()`)
    await pause(250)
  }
  // Offscreen smoke windows cannot acquire OS foreground focus.
  wc.debugger.attach()
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
  await run("document.querySelector('.workspace-tab[aria-selected=true]').focus()")
  wc.sendInputEvent({type:'keyDown',keyCode:'Tab'})
  wc.sendInputEvent({type:'keyUp',keyCode:'Tab'})
  await pause(100)
  const result = await run(`(()=>{
    const list=document.querySelector('.workspace-tablist')
    const tab=list.querySelector('[aria-selected=true]').parentElement.getBoundingClientRect()
    if(!list.scrollLeft || tab.right > list.getBoundingClientRect().right+1)return 'overflow '+tab.right+' '+list.getBoundingClientRect().right
    const trigger=document.querySelector('.tab-actions summary')
    trigger.focus()
    if(!trigger.title || document.activeElement!==trigger || getComputedStyle(trigger).outlineStyle==='none')return 'focus '+[document.hasFocus(),trigger.matches(':focus'),trigger.title,getComputedStyle(trigger).outlineStyle]
    trigger.click()
  })()`)
  if(result)throw Error(result)
  await pause()
  await shot('overflow')
  wc.debugger.detach()
  if(matrix.some(item=>item.overflow))throw Error('matrix overflow')
  await click('关闭其他')
  if(await run("document.querySelectorAll('.workspace-tab').length")!==1)throw Error('close others')
}
