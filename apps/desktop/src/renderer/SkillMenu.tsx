import React,{useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {BookOpen} from 'lucide-react'
import {builtins,parseSkill,type ResearchSkill} from './research-skills'
import './skill-menu.css'

const key='yorw.research.skills.v1'
function installed():ResearchSkill[]{
  const saved:ResearchSkill[]=JSON.parse(localStorage.getItem(key)??'[]')
  if(!Array.isArray(saved)||!saved.every(s=>s&&typeof s.name==='string'&&typeof s.description==='string'&&typeof s.instructions==='string'))throw Error()
  return saved
}

export function SkillMenu({value,onChange,disabled}:{value:ResearchSkill|null;onChange:(skill:ResearchSkill|null)=>void;disabled?:boolean}){
 const dialog=useRef<HTMLDialogElement>(null)
 const [custom,setCustom]=useState<ResearchSkill[]>([])
 const [notice,setNotice]=useState('')
 useEffect(()=>{
  if(!value)return
  const removed=(event:Event)=>{
   if((event as CustomEvent<string>).detail===value.name)onChange(null)
  }
  window.addEventListener('research-skill-removed',removed)
  return()=>window.removeEventListener('research-skill-removed',removed)
 },[value,onChange])
 function open(){
  setNotice('')
  try{setCustom(installed())}catch{setNotice('本机技能库无法读取，请检查浏览器存储。')}
  dialog.current?.showModal()
 }
 function choose(skill:ResearchSkill|null){onChange(skill);dialog.current?.close()}
 return <>
  <button type="button" className="skill-trigger" aria-haspopup="dialog" disabled={disabled} onClick={open} title={value?.name??'选择本轮技能'}>
   <BookOpen size={15} aria-hidden="true"/><span>{value?.name??'技能'}</span>
  </button>
  {typeof document!=='undefined'&&createPortal(<dialog ref={dialog} className="skill-library" aria-label="研究技能">
   <header><h2>研究技能</h2><button type="button" onClick={()=>dialog.current?.close()}>关闭</button></header>
   <p>选择一项用于本轮。在 House 的「研究技能」中安装或卸载。技能正文将随问题发送给模型，仅加载文本，不运行脚本。</p>
   {value&&<button type="button" onClick={()=>choose(null)}>取消本轮技能</button>}
   {[...builtins,...custom].map(skill=><div className="skill-row" key={skill.name}>
    <button type="button" aria-pressed={value?.name===skill.name} onClick={()=>choose(skill)}>
     <strong>{skill.name}</strong><span>{skill.description}</span>
    </button>
   </div>)}
   <p role="status">{notice}</p>
  </dialog>,document.body)}
 </>
}

export function SkillManager(){
 const [custom,setCustom]=useState<ResearchSkill[]>([])
 const [preview,setPreview]=useState<ResearchSkill|null>(null)
 const [notice,setNotice]=useState('')
 useEffect(()=>{
  try{setCustom(installed())}catch{setNotice('本机技能库无法读取。')}
 },[])
 function update(skill:ResearchSkill,remove=false){
  try{
   const saved=installed()
   if(!remove&&[...builtins,...saved].some(s=>s.name===skill.name)){setNotice('已存在同名技能。请先移除原版本。');return}
   const next=remove?saved.filter(s=>s.name!==skill.name):[...saved,skill]
   localStorage.setItem(key,JSON.stringify(next))
   setCustom(next);setPreview(null);setNotice(remove?'已移除':'已安装，请在研究助理输入栏选择调用。')
   if(remove)window.dispatchEvent(new CustomEvent('research-skill-removed',{detail:skill.name}))
  }catch{setNotice('保存失败，原技能库已保留。')}
 }
 async function inspect(file:File){
  setPreview(null);setNotice('')
  if(file.name.toLowerCase()!=='skill.md'||file.size>65536){setNotice('请选择不超过 64 KB 的 SKILL.md。');return}
  try{setPreview(parseSkill(await file.text()))}
  catch(error){setNotice(error instanceof Error?error.message:'无法读取技能文件。')}
 }
 return <section className="house-settings-page">
  <header className="house-settings-header"><h1>研究技能</h1></header>
  <div className="skill-library">
   <p>仅安装可信文本。调用时技能正文会发送给当前模型，不运行脚本。</p>
   {[...builtins,...custom].map(skill=><div className="skill-row" key={skill.name}>
    <details><summary>{skill.name}</summary><p>{skill.description}</p><pre>{skill.instructions}</pre></details>
    {custom.includes(skill)?<button type="button" aria-label={'卸载 '+skill.name} onClick={()=>update(skill,true)}>卸载</button>:<span>内置</span>}
   </div>)}
   <label>从本机安装 SKILL.md<input type="file" accept=".md" onChange={e=>{
    const file=e.target.files?.[0];e.target.value='';if(file)void inspect(file)
   }}/></label>
   {preview&&<section><h3>{preview.name}</h3><p>{preview.description}</p><pre>{preview.instructions}</pre>
    <button type="button" className="primary" onClick={()=>update(preview)}>确认安装</button></section>}
   <p role="status">{notice}</p>
  </div>
 </section>
}
