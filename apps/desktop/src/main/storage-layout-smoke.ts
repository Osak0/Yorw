import {type BrowserWindow} from 'electron'
import {readFile, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import type {Backend} from './backend'

const SIZES = [
  {width:900,height:640},
  {width:1024,height:768},
  {width:1200,height:800},
  {width:1440,height:900},
  {width:1920,height:1080}
]
const LONG_FOLDER = '这是一个用于验证长目录名称省略与完整名称提示的研究方向文件夹'
const PANES = {
  storageDirectory: {label:'调整文献目录宽度',side:'start' as const,min:180,max:560,default:260,step:80},
  readerSidebar: {label:'调整笔记侧栏宽度',side:'end' as const,min:280,max:720,default:380,step:40}
}

/** 7B isolated window smoke: Storage directory and reader sidebar sizing, themes and persistence. */
export async function runStorageLayoutSmoke(window:BrowserWindow,backend:Backend,folder:string){
  const wc=window.webContents
  const resume=process.argv.includes('--storage-layout-resume')
  const pause=(ms=350)=>new Promise(resolve=>setTimeout(resolve,ms))
  const run=(code:string)=>wc.executeJavaScript(code)
  const shot=async(name:string)=>{await writeFile(join(folder,name+'.png'),(await wc.capturePage()).toPNG())}
  const waitUntil=async(code:string,timeout=25000)=>{
    const end=Date.now()+timeout
    while(Date.now()<end){if(await run(`!!(${code})`))return;await pause(100)}
    throw new Error('WAIT_'+code)
  }
  const clickText=async(text:string)=>{
    await run(`(()=>{const n=[...document.querySelectorAll('button')].find(b=>b.getClientRects().length&&b.textContent.trim()===${JSON.stringify(text)});if(!n)throw new Error('BUTTON_${text}');n.click()})()`)
    await pause(200)
  }
  const setSize=async(width:number,height:number)=>{
    window.setSize(width,height)
    await pause(450)
  }
  const setTheme=async(mode:'light'|'dark')=>{
    await run(`document.querySelector('.theme-picker summary').click();document.querySelector('.theme-picker [data-mode="${mode}"]').click()`)
    await waitUntil(`document.documentElement.dataset.theme===${JSON.stringify(mode)}`)
    await pause(250)
  }
  const drag=async(spec:typeof PANES[keyof typeof PANES])=>{
    const info=await run(`(()=>{
      const el=document.querySelector('[aria-label=${JSON.stringify(spec.label)}]')
      if(!el)throw new Error('NO_SPLITTER')
      const value=Number(el.getAttribute('aria-valuenow'))
      const min=Number(el.getAttribute('aria-valuemin'))
      const max=Number(el.getAttribute('aria-valuemax'))
      const target=value+${spec.step}<=max?value+${spec.step}:value-${spec.step}
      const rect=el.getBoundingClientRect()
      return {x:Math.round(rect.x+rect.width/2),y:Math.round(rect.y+90),value,min,max,target}
    })()`)
    if(info.min!==spec.min||info.max>spec.max||info.max<info.min||info.target<info.min||info.target>info.max)throw new Error('PANE_BOUNDS_'+spec.label+' '+JSON.stringify(info))
    const dx=spec.side==='start'?info.target-info.value:info.value-info.target
    wc.sendInputEvent({type:'mouseMove',x:info.x,y:info.y})
    await pause(80)
    wc.sendInputEvent({type:'mouseDown',x:info.x,y:info.y,button:'left',clickCount:1})
    await pause(80)
    wc.sendInputEvent({type:'mouseMove',x:info.x+dx,y:info.y,modifiers:['leftbuttondown']})
    await pause(80)
    wc.sendInputEvent({type:'mouseUp',x:info.x+dx,y:info.y,button:'left',clickCount:1})
    await pause(300)
    const after=await run(`Number(document.querySelector('[aria-label=${JSON.stringify(spec.label)}]').getAttribute('aria-valuenow'))`)
    if(after!==info.target)throw new Error('PANE_DRAG_'+spec.label+' '+after+'!='+info.target)
    return {before:info.value,after,min:info.min,max:info.max,target:info.target}
  }
  const overflow=()=>run(`(()=>{
    const app=document.querySelector('.app-main')
    return Math.max(document.documentElement.scrollWidth-document.documentElement.clientWidth,app?app.scrollWidth-app.clientWidth:0)
  })()`)
  const snapshot=()=>run(`(()=>{
    const dir=document.querySelector('.storage-directory')
    const sep=document.querySelector('[aria-label="调整文献目录宽度"]')
    return {
      directory:dir?Math.round(dir.getBoundingClientRect().width):null,
      splitter:sep?{value:Number(sep.getAttribute('aria-valuenow')),min:Number(sep.getAttribute('aria-valuemin')),max:Number(sep.getAttribute('aria-valuemax'))}:null
    }
  })()`)
  const readerWidth=()=>run(`(()=>{
    const aside=document.querySelector('.notes-sidebar')
    const primary=document.querySelector('.reading-primary')
    const sep=document.querySelector('[aria-label="调整笔记侧栏宽度"]')
    const overlay=document.querySelector('.notes-overlay')
    return {sidebar:aside?Math.round(aside.getBoundingClientRect().width):null,primary:primary?Math.round(primary.getBoundingClientRect().width):null,overlay:!!overlay,splitter:sep?{value:Number(sep.getAttribute('aria-valuenow')),max:Number(sep.getAttribute('aria-valuemax'))}:null}
  })()`)
  const openReader=async(requirePanel=true)=>{
    await run(`(()=>{const file=[...document.querySelectorAll('.directory-file')].find(n=>n.title==='fixture.pdf');if(!file)throw new Error('FIXTURE_ROW_MISSING');file.click()})()`)
    await waitUntil(`document.querySelector('.reader')`)
    if(requirePanel){
      try{await waitUntil(`document.querySelector('.notes-heading')||document.querySelector('.notes-overlay')`,8000)}
      catch{
        const diag=await run(`({width:innerWidth,expanded:document.querySelector('.note-toggle')?.getAttribute('aria-expanded'),sidebar:!!document.querySelector('.notes-sidebar'),overlay:!!document.querySelector('.notes-overlay'),heading:!!document.querySelector('.notes-heading'),feedback:document.querySelector('.reader-feedback')?.textContent})`)
        throw new Error('PANEL_MISSING_'+JSON.stringify(diag))
      }
    }
    await waitUntil(`document.querySelector('.pdf-page .textLayer')?.textContent.includes('Yorw fixed English fixture evidence')`,30000)
  }
  const backToLibrary=async()=>{
    await clickText('返回文献库')
    await waitUntil(`document.querySelector('[aria-label="搜索文献"]')`)
  }
  const layoutFile=join(folder,'workspace-layout.json')
  const savedLayout=async()=>JSON.parse(await readFile(layoutFile,'utf8'))

  if(!resume){
    const fixture=await readFile(join(folder,'fixture.pdf'))
    const upload=new FormData()
    upload.append('file',new Blob([fixture]),'fixture.pdf')
    await backend.request('/v1/documents/import','POST',upload)
    const existing=(await backend.request('/v1/library-folders')).items
    if(!existing.some((item:any)=>item.name===LONG_FOLDER))await backend.request('/v1/library-folders','POST',{name:LONG_FOLDER})
    for(let attempt=0;attempt<100;attempt++){
      const documents=(await backend.request('/v1/documents')).items
      if(documents.length&&documents.every((item:any)=>!['pending','running'].includes(item.extraction_status)))break
      await pause(150)
    }
    await run('location.reload()')
    await pause(1800)
    await clickText('Storage')
    await waitUntil(`document.querySelector('[aria-label="搜索文献"]')`)
    const folderRow=(await run(`(()=>{const n=document.querySelector('.directory-folder[title=${JSON.stringify(LONG_FOLDER)}]');return n?{title:n.title,ellipsis:(()=>{const s=n.querySelector('span:last-child');return s.scrollWidth>s.clientWidth})(),width:Math.round(n.getBoundingClientRect().width)}:null})()`))
    if(!folderRow?.ellipsis)throw new Error('LONG_FOLDER_ELLIPSIS')
    await setSize(900,640)
    const proof:any={schema:(await backend.request('/v1/health')).schema_version,longFolder:folderRow,sizes:[],themes:['light','dark'],overlay:false,selectionBar:false,adaptive:false,persistence:null}
    for(const theme of ['light','dark'] as const){
      await setTheme(theme)
      for(const size of SIZES){
        await setSize(size.width,size.height)
        if(await run(`!!document.querySelector('.reader')`))throw new Error('READER_STILL_OPEN')
        const start=await snapshot()
        if(start.directory===null||!start.splitter)throw new Error('STORAGE_DIRECTORY_MISSING')
        if(start.splitter.value!==start.directory)throw new Error('DIRECTORY_WIDTH_MISMATCH')
        if(start.splitter.max>PANES.storageDirectory.max||start.splitter.max<PANES.storageDirectory.min)throw new Error('DIRECTORY_MAX_'+start.splitter.max)
        if(size.width===900&&start.splitter.max>=PANES.storageDirectory.max)throw new Error('DIRECTORY_MAX_NOT_ADAPTIVE')
        const dragged=await drag(PANES.storageDirectory)
        const collapsedStart=await snapshot()
        await clickText('收起目录')
        await waitUntil(`!document.querySelector('.storage-directory')`)
        await clickText('展开目录')
        await waitUntil(`document.querySelector('.storage-directory')`)
        const restored=await snapshot()
        if(restored.directory===null||Math.abs(restored.directory-dragged.after)>1)throw new Error('DIRECTORY_RESTORE_'+restored.directory+'!='+dragged.after)
        if(await overflow()>1)throw new Error('DIRECTORY_OVERFLOW_'+size.width)
        await shot(`storage-layout-${theme}-${size.width}x${size.height}`)
        await openReader()
        const readerStart=await readerWidth()
        if(readerStart.overlay||readerStart.sidebar===null||readerStart.splitter===null)throw new Error('READER_NOT_SIDE_BY_SIDE_'+size.width)
        if(readerStart.primary===null||readerStart.primary<479)throw new Error('READER_PRIMARY_'+size.width+'_'+readerStart.primary)
        if(readerStart.sidebar!==readerStart.splitter.value||readerStart.sidebar>readerStart.splitter.max)throw new Error('READER_CLAMP_'+size.width)
        const readerDrag=await drag(PANES.readerSidebar)
        await run(`document.querySelector('[aria-label="关闭文献侧栏"]').click()`)
        await waitUntil(`!document.querySelector('.notes-sidebar')&&!document.querySelector('.notes-overlay')`)
        await run(`document.querySelector('.note-toggle').click()`)
        await waitUntil(`document.querySelector('.notes-sidebar')`)
        const readerRestored=await readerWidth()
        if(readerRestored.sidebar===null||Math.abs(readerRestored.sidebar-readerDrag.after)>1)throw new Error('READER_RESTORE_'+readerRestored.sidebar+'!='+readerDrag.after)
        if(await overflow()>1)throw new Error('READER_OVERFLOW_'+size.width)
        const pdf=await run(`(()=>{
          const canvas=document.querySelector('.pdf-page canvas')
          if(!canvas)throw new Error('NO_CANVAS')
          const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
          let dark=0
          for(let i=0;i<pixels.length;i+=4)if(pixels[i]<150&&pixels[i+1]<150&&pixels[i+2]<150&&pixels[i+3]>0)dark++
          return {width:canvas.width,height:canvas.height,dark}
        })()`)
        if(!pdf.dark)throw new Error('EMPTY_CANVAS_'+size.width)
        await shot(`reader-layout-${theme}-${size.width}x${size.height}`)
        if(size.width===1200&&theme==='light'){
          const next=await run(`(()=>{const n=document.querySelector('[aria-label="下一页"]');if(n.disabled)return {skipped:true};n.click();return {skipped:false}})()`)
          if(!next.skipped){
            await waitUntil(`document.querySelector('[aria-label="物理页码"]').value==='2'`)
            await run(`document.querySelector('[aria-label="上一页"]').click()`)
            await waitUntil(`document.querySelector('[aria-label="物理页码"]').value==='1'`)
          }
        }
        await backToLibrary()
        if(size.width===1200){
          await run(`document.querySelector('.document-select input').click()`)
          await waitUntil(`document.querySelector('.library-batch')`)
          const batch=await run(`(()=>{const bar=document.querySelector('.library-batch');return {text:bar.textContent,options:bar.querySelectorAll('option').length,longFolder:[...bar.querySelectorAll('option')].some(o=>o.textContent===${JSON.stringify(LONG_FOLDER)})}})()`)
          if(!batch.text.includes('已选 1 篇')||batch.options<2||!batch.longFolder)throw new Error('BATCH_BAR')
          await shot(`storage-selection-${theme}-1200x800`)
          await clickText('取消选择')
          await waitUntil(`!document.querySelector('.library-batch')`)
          proof.selectionBar=true
        }
        proof.sizes.push({theme,...size,directory:dragged,reader:readerDrag,restored:{directory:restored.directory,reader:readerRestored.sidebar},pdf:{width:pdf.width,height:pdf.height,dark:pdf.dark}})
        if(size.width===900)if(start.splitter.max!==collapsedStart.splitter?.max)throw new Error('DIRECTORY_MAX_CHANGED')
      }
      if(theme==='light'){
        await setSize(1920,1080)
        await openReader()
        const wide=await readerWidth()
        if(wide.sidebar===null||wide.overlay)throw new Error('ADAPTIVE_WIDE')
        await setSize(900,640)
        const narrow=await readerWidth()
        if(narrow.overlay||narrow.sidebar===null||narrow.primary===null||narrow.primary<479)throw new Error('ADAPTIVE_NARROW_'+JSON.stringify(narrow))
        if(narrow.splitter===null||narrow.sidebar!==narrow.splitter.max||narrow.sidebar>=wide.sidebar)throw new Error('ADAPTIVE_NARROW_CLAMP_'+JSON.stringify(narrow))
        await setSize(1920,1080)
        const restoredWide=await readerWidth()
        if(restoredWide.sidebar===null||Math.abs(restoredWide.sidebar-wide.sidebar)>1)throw new Error('ADAPTIVE_RESTORE_'+restoredWide.sidebar+'!='+wide.sidebar)
        proof.adaptive=true
        await backToLibrary()
        await setSize(900,640)
        wc.setZoomFactor(1.25)
        await pause(500)
        await openReader(false)
        await pause(350)
        const panelBefore=await run(`({sidebar:!!document.querySelector('.notes-sidebar'),overlay:!!document.querySelector('.notes-overlay'),width:innerWidth,expanded:document.querySelector('.note-toggle')?.getAttribute('aria-expanded')})`)
        if(!panelBefore.sidebar&&!panelBefore.overlay){
          await run(`document.querySelector('.note-toggle').click()`)
          await pause(400)
        }
        const panelAfter=await run(`({sidebar:!!document.querySelector('.notes-sidebar'),overlay:!!document.querySelector('.notes-overlay'),width:innerWidth,expanded:document.querySelector('.note-toggle')?.getAttribute('aria-expanded')})`)
        proof.overlayDebug={before:panelBefore,after:panelAfter}
        try{await waitUntil(`document.querySelector('.notes-overlay')`,8000)}catch{throw new Error('OVERLAY_MISSING_'+JSON.stringify({panelBefore,panelAfter}))}
        const overlay=await run(`(()=>{const dialog=document.querySelector('.notes-overlay');return {open:dialog.open,label:dialog.getAttribute('aria-label')}})()`)
        if(!overlay.open||overlay.label!=='文献笔记与检索')throw new Error('OVERLAY_DIALOG_'+JSON.stringify({panelBefore,panelAfter,overlay}))
        await shot(`reader-overlay-${theme}-900x640`)
        wc.sendInputEvent({type:'keyDown',keyCode:'Escape'})
        wc.sendInputEvent({type:'keyUp',keyCode:'Escape'})
        await waitUntil(`!document.querySelector('.notes-overlay')`)
        await run(`document.querySelector('.note-toggle').click()`)
        await waitUntil(`document.querySelector('.notes-overlay')`)
        await run(`document.querySelector('[aria-label="关闭文献侧栏"]').click()`)
        await waitUntil(`!document.querySelector('.notes-overlay')`)
        await run(`document.querySelector('.note-toggle').click()`)
        await waitUntil(`document.querySelector('.notes-overlay')`)
        wc.setZoomFactor(1)
        await pause(500)
        await backToLibrary()
        proof.overlay=true
      }
    }
    await setSize(1200,800)
    const secondFixture=await readFile(join(folder,'SyntheticStudyB.pdf'))
    const secondUpload=new FormData()
    secondUpload.append('file',new Blob([secondFixture]),'fixture2.pdf')
    await backend.request('/v1/documents/import','POST',secondUpload)
    for(let attempt=0;attempt<100;attempt++){
      const documents=(await backend.request('/v1/documents')).items
      if(documents.length>=2&&documents.every((item:any)=>!['pending','running'].includes(item.extraction_status)))break
      await pause(150)
    }
    await run('location.reload()')
    await pause(1800)
    await clickText('Storage')
    await waitUntil(`document.querySelector('[aria-label="搜索文献"]')`)
    await setSize(1200,800)
    await openReader()
    await run(`[...document.querySelectorAll('.workspace-panel-tabs button')].find(b=>b.textContent==='笔记').click()`)
    await waitUntil(`document.querySelector('.notes-panel')`)
    await clickText('新建笔记')
    await waitUntil(`document.querySelector('.note-editor-view .cm-content')`)
    await run(`document.querySelector('.note-editor-view .cm-content').focus()`)
    await wc.insertText('7B 未保存阅读笔记草稿')
    await waitUntil(`document.querySelector('.note-status')?.textContent.includes('未保存')`)
    await run(`[...document.querySelectorAll('.workspace-panel-tabs button')].find(b=>b.textContent==='检索').click()`)
    await waitUntil(`document.querySelector('input[aria-label="文献内检索"]')`)
    await run(`(()=>{const input=document.querySelector('input[aria-label="文献内检索"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Yorw');input.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await clickText('搜索')
    await waitUntil(`document.querySelector('.search-hit')`,20000)
    const searchHit=await run(`document.querySelector('.search-hit')?.textContent??''`)
    await run(`document.querySelector('.search-hit .source-title').click()`)
    await waitUntil(`document.querySelector('.pdf-evidence-highlight')`,20000)
    const highlightPage=await run(`document.querySelector('[aria-label="物理页码"]').value`)
    await run(`[...document.querySelectorAll('.workspace-panel-tabs button')].find(b=>b.textContent==='问答').click()`)
    await waitUntil(`document.querySelector('.chat-panel')`)
    const chatReady=await run(`!!document.querySelector('[aria-label="研究问题"]')`)
    if(!chatReady)throw new Error('CHAT_PANEL_INPUT_MISSING')
    await run(`[...document.querySelectorAll('.workspace-panel-tabs button')].find(b=>b.textContent==='笔记').click()`)
    await waitUntil(`document.querySelector('.note-editor-view .cm-content')?.textContent.includes('7B')`)
    const tabCountBefore=await run(`document.querySelectorAll('.workspace-tab').length`)
    await clickText('展开为标签')
    await waitUntil(`document.querySelector('.document-tool-view .notes-panel')`)
    const tabCountAfter=await run(`document.querySelectorAll('.workspace-tab').length`)
    if(tabCountAfter<=tabCountBefore)throw new Error('EXPAND_TAB_COUNT_'+tabCountBefore+'->'+tabCountAfter)
    await clickText('返回阅读侧栏')
    await waitUntil(`document.querySelector('.reader')&&document.querySelector('.notes-sidebar')`)
    await waitUntil(`document.querySelector('.note-editor-view .cm-content')?.textContent.includes('7B')`)
    const pageNow=await run(`document.querySelector('[aria-label="物理页码"]').value`)
    const dragPage=pageNow==='1'?'2':'1'
    await run(`document.querySelector('[aria-label=${JSON.stringify(dragPage==='2'?'下一页':'上一页')}]').click()`)
    await waitUntil(`document.querySelector('[aria-label="物理页码"]').value===${JSON.stringify(dragPage)}`)
    await drag(PANES.readerSidebar)
    await pause(600)
    const pageAfterDrag=await run(`document.querySelector('[aria-label="物理页码"]').value`)
    if(pageAfterDrag!==dragPage)throw new Error('DRAG_MOVED_PAGE_'+pageAfterDrag)
    const canvasWidthBefore=await run(`document.querySelector('.pdf-page canvas').width`)
    await run(`(()=>{const s=document.querySelector('select[aria-label="缩放"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'1.25');s.dispatchEvent(new Event('change',{bubbles:true}))})()`)
    await waitUntil(`document.querySelector('select[aria-label="缩放"]').value==='1.25'`)
    await pause(500)
    const canvasWidthZoom=await run(`document.querySelector('.pdf-page canvas').width`)
    if(!(canvasWidthZoom>canvasWidthBefore))throw new Error('ZOOM_CANVAS_'+canvasWidthBefore+'->'+canvasWidthZoom)
    const scrolled=await run(`(()=>{const v=document.querySelector('.pdf-viewport');v.scrollTop=240;v.dispatchEvent(new Event('scroll'));return v.scrollTop})()`)
    if(!(scrolled>0))throw new Error('PDF_SCROLL')
    await run(`(()=>{const s=document.querySelector('select[aria-label="缩放"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'fit');s.dispatchEvent(new Event('change',{bubbles:true}));const v=document.querySelector('.pdf-viewport');v.scrollTop=0;v.dispatchEvent(new Event('scroll'))})()`)
    await waitUntil(`document.querySelector('select[aria-label="缩放"]').value==='fit'`)
    await backToLibrary()
    await run(`(()=>{const file=[...document.querySelectorAll('.directory-file')].find(n=>n.title==='fixture2.pdf');if(!file)throw new Error('FIXTURE2_ROW_MISSING');file.click()})()`)
    await waitUntil(`document.querySelector('.reader')`)
    await waitUntil(`document.querySelector('.pdf-page .textLayer')?.textContent.trim().length>0`,30000)
    await run(`[...document.querySelectorAll('.workspace-tab')].find(t=>t.textContent.includes('Reader fixture')).click()`)
    await waitUntil(`document.querySelector('.note-editor-view .cm-content')?.textContent.includes('7B')`,15000)
    const noteStatus=await run(`document.querySelector('.note-status')?.textContent??''`)
    if(!noteStatus.includes('未保存'))throw new Error('NOTE_DRAFT_LOST')
    proof.interactions={searchHit:searchHit.slice(0,80),highlightPage,zoom:{before:canvasWidthBefore,zoomed:canvasWidthZoom},scrollTop:scrolled,chatReady,independentTab:tabCountAfter>tabCountBefore,notePreserved:true,documentSwitch:true,dragKeepsPage:Number(dragPage)}
    await backToLibrary()
    await pause(700)
    const saved=await savedLayout()
    if(saved.panes?.storageDirectory<PANES.storageDirectory.min||saved.panes?.storageDirectory>PANES.storageDirectory.max)throw new Error('SAVED_DIRECTORY_'+saved.panes?.storageDirectory)
    if(saved.panes?.readerSidebar<PANES.readerSidebar.min||saved.panes?.readerSidebar>PANES.readerSidebar.max)throw new Error('SAVED_READER_'+saved.panes?.readerSidebar)
    if(saved.sidebar?.width!==saved.panes?.readerSidebar)throw new Error('SAVED_SIDEBAR_MISMATCH')
    proof.persistence={file:'workspace-layout.json',storageDirectory:saved.panes.storageDirectory,readerSidebar:saved.panes.readerSidebar}
    await writeFile(join(folder,'storage-layout-smoke.json'),JSON.stringify(proof,null,2))
    return proof
  }

  await pause(1200)
  await clickText('Storage')
  await waitUntil(`document.querySelector('[aria-label="搜索文献"]')`)
  await setSize(1920,1080)
  const saved=await savedLayout()
  if(typeof saved.panes?.storageDirectory!=='number'||typeof saved.panes?.readerSidebar!=='number')throw new Error('LAYOUT_MISSING_PANES')
  const expanded=await snapshot()
  if(expanded.directory===null||Math.abs(expanded.directory-saved.panes.storageDirectory)>1)throw new Error('DIRECTORY_NOT_RESTORED_'+expanded.directory+'!='+saved.panes.storageDirectory)
  await openReader()
  const reading=await readerWidth()
  if(reading.sidebar===null||reading.overlay||Math.abs(reading.sidebar-saved.panes.readerSidebar)>1)throw new Error('READER_NOT_RESTORED_'+reading.sidebar+'!='+saved.panes.readerSidebar)
  await shot('storage-layout-resume-reader')
  await backToLibrary()
  await run(`document.querySelector('input[aria-label="选择 Reader fixture"]').click()`)
  await waitUntil(`document.querySelector('.library-batch')`)
  const target=(await backend.request('/v1/library-folders')).items.find((item:any)=>item.name===LONG_FOLDER)
  if(!target)throw new Error('LONG_FOLDER_MISSING')
  await run(`(()=>{
    const select=document.querySelector('[aria-label="批量移动到文件夹"]')
    const option=[...select.options].find(o=>o.value===${JSON.stringify(target.id)})
    if(!option)throw new Error('BATCH_OPTION_MISSING')
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,option.value)
    select.dispatchEvent(new Event('change',{bubbles:true}))
  })()`)
  await pause(150)
  await clickText('移动')
  await waitUntil(`[...document.querySelectorAll('[role="status"]')].some(n=>n.textContent.includes('已将 1 篇文献移动到'))`)
  const documents=(await backend.request('/v1/documents')).items
  const moved=documents.find((item:any)=>item.original_name==='fixture.pdf')
  if(!moved||moved.folder_id!==target.id)throw new Error('BATCH_MOVE_FAILED')
  await waitUntil(`!document.querySelector('.library-batch')`)
  await shot('storage-layout-resume')
  const proof={resumed:true,storageDirectory:expanded.directory,readerSidebar:reading.sidebar,batchMove:moved.folder_id===target.id}
  await writeFile(join(folder,'storage-layout-resume.json'),JSON.stringify(proof,null,2))
  return proof
}
