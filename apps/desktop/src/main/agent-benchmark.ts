import {safeStorage} from 'electron'
import {spawn} from 'node:child_process'
import {readFile,mkdir} from 'node:fs/promises'
import {join,resolve} from 'node:path'

/** Developer-only dry-window entry, with an isolated profile and synthetic corpus. */
export async function runAgentBenchmark(report:string){
 const keyFile=process.argv.find(arg=>arg.startsWith('--live-key-file='))?.slice(16)
 const configFile=process.argv.find(arg=>arg.startsWith('--live-config='))?.slice(14)
 if(!keyFile||!configFile)throw new Error('BENCHMARK_PROFILE_REQUIRED')
 const {base_url,model}=JSON.parse(await readFile(configFile,'utf8'))
 if(base_url!=='https://api.deepseek.com'||model!=='deepseek-flash')throw new Error('BENCHMARK_PROFILE_MISMATCH')
 const root=resolve(process.cwd(),'../..')
 const output=join(report,'evaluation')
 await mkdir(output)
 let key=(await safeStorage.decryptStringAsync(await readFile(keyFile))).result
 try{
  const paired=process.argv.includes('--7l-paired')
  const scoped=process.argv.includes('--7l-scoped')
  const args=[join(root,paired||scoped?'scripts/evaluate-7l.py':'scripts/evaluate-agent.py'),'--report-dir',output]
  if(paired){
   const baseline=process.argv.find(arg=>arg.startsWith('--baseline-root='))?.slice(16)
   if(!baseline)throw new Error('BASELINE_REQUIRED')
   args.push('--baseline-root',baseline)
  }else if(scoped)args.push('--scoped')
  else if(process.argv.includes('--agent-benchmark-pilot'))args.push('--repetitions','1','--only','A01','A09','A10')
  await new Promise<void>((resolve,reject)=>{
   const job=spawn(join(root,'services/api/.venv/Scripts/python.exe'),args,{windowsHide:true,stdio:['pipe','ignore','ignore']})
   job.once('error',()=>reject(new Error('BENCHMARK_START_FAILED')))
   job.once('exit',code=>code===0?resolve():reject(new Error('BENCHMARK_FAILED')))
   job.stdin.once('error',()=>reject(new Error('BENCHMARK_INPUT_FAILED')))
   job.stdin.end(JSON.stringify({base_url,model,key}))
  })
 }finally{key=''}
}
