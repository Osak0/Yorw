import {useCallback,useEffect,useRef,useState} from 'react'
import {budgetFields,type BudgetKey,type BudgetOverrides,type BudgetSettings} from '../shared/research-budget'
import {houseForms} from './house-forms'

const labels:Record<BudgetKey,string> = {
  model_calls:'普通任务的模型调用次数', paper_model_calls:'整篇论文梳理的模型调用次数',
  tool_calls:'普通任务的工具调用次数', paper_tool_calls:'整篇论文梳理的工具调用次数',
  history_turns:'带入的历史问答轮数', input_tokens:'单次请求输入 Token', total_input_tokens:'单任务累计输入 Token',
  output_tokens:'单次请求输出 Token', total_output_tokens:'单任务累计输出 Token',
}
const fields=Object.keys(budgetFields) as BudgetKey[]
const tokenFields:BudgetKey[]=['input_tokens','total_input_tokens','output_tokens','total_output_tokens']

export function ResearchBudgetPanel(){
  const [settings,setSettings]=useState<BudgetSettings>()
  const [draft,setDraft]=useState<BudgetOverrides>({})
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const form=useRef<HTMLFormElement>(null)
  const pending=useRef(false)
  const dirty=!!settings&&fields.some(key=>draft[key]!==settings.overrides[key])

  const load=useCallback(async()=>{
    if(pending.current)return
    pending.current=true;setBusy(true);setNotice('')
    try{
      const result=await window.yorw.research.budget()
      if(!result.ok){setNotice('无法读取任务预算。');return}
      setSettings(result.value);setDraft(result.value.overrides)
    }catch{setNotice('无法读取任务预算。')}
    finally{pending.current=false;setBusy(false)}
  },[])

  useEffect(()=>{void load()},[load])

  const save=useCallback(async()=>{
    if(!settings||pending.current||!form.current?.reportValidity())return false
    if(!dirty)return true
    pending.current=true;setBusy(true);setNotice('')
    try{
      const result=await window.yorw.research.saveBudget({version:settings.version,overrides:draft})
      if(!result.ok){
        setNotice(result.code==='BUDGET_SETTINGS_CHANGED'?'预算已在其他入口更新。已保留当前编辑，可重新载入。':'保存失败，请核对数值并重试。')
        return false
      }
      setSettings(result.value);setDraft(result.value.overrides);setNotice('已保存，新任务将使用这份预算。')
      return true
    }catch{setNotice('保存失败，请重试。');return false}
    finally{pending.current=false;setBusy(false)}
  },[settings,dirty,draft])

  useEffect(()=>{
    houseForms.set('mcp',{dirty,save})
    return ()=>{houseForms.delete('mcp')}
  },[dirty,save])

  function update(key:BudgetKey,value:string){
    const next={...draft}
    if(value==='')delete next[key]
    else next[key]=Number(value)
    setDraft(next)
  }

  return <section className="workspace-mcp" aria-label="任务预算">
    <h2>任务预算</h2>
    <p>留空按所选模型的服务限额确定 Token 预算。未取得服务限额时使用各项标注的后备值。历史问答轮数决定新任务可参考几轮已完成的对话。</p>
    {settings&&<form ref={form} onSubmit={event=>{event.preventDefault();void save()}}>
      <fieldset className="research-budget-fields" disabled={busy}>
        {fields.map(key=>{
          const [min,max]=budgetFields[key]
          const automatic=tokenFields.includes(key)
          const inherited=settings.defaults[key]
          return <label key={key}>{labels[key]}
            <input name={key} type="number" min={min} max={max} step={1} value={draft[key]??''}
              placeholder={automatic?`自动（后备 ${inherited}）`:String(inherited)} onChange={event=>update(key,event.target.value)}/>
          </label>
        })}
      </fieldset>
      <footer>
        <button className="primary" disabled={busy||!dirty}>保存预算</button>
        <button type="button" disabled={busy||!Object.keys(draft).length} onClick={()=>setDraft({})}>恢复默认值</button>
        <button type="button" disabled={busy} onClick={()=>{if(!dirty||window.confirm('重新载入并放弃当前预算编辑？'))void load()}}>重新载入</button>
      </footer>
    </form>}
    {!settings&&!busy&&<button onClick={()=>void load()}>重试</button>}
    <p role="status">{notice}</p>
  </section>
}
