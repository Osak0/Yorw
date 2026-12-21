export type ResearchSkill = {name:string;description:string;instructions:string}

export const builtins:ResearchSkill[]=[
  {name:'paper-review',description:'论文精读',instructions:'按研究问题、方法、实验、结论和局限组织精读。逐项注明依据，区分论文原话与推断，列出最值得复验的一项结论。'},
  {name:'compare-evidence',description:'对比文献证据',instructions:'按研究假设、数据、评价口径和关键结果对照已有文献。仅比较条件相近的指标，单列冲突与缺失证据，逐项给出本轮来源。'},
  {name:'experiment-plan',description:'设计对照实验',instructions:'将当前问题转成可证伪假设，依次给出最小实验、对照与混杂、指标、判定规则及复现记录。不要将预期结果当成实测。'}
]

// A deliberately small frontmatter subset. No embedded resources, YAML tags or code.
export function parseSkill(source:string):ResearchSkill {
  const match=/^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n([\s\S]+)$/.exec(source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'))
  if(!match)throw Error('文件需要以 --- 包围的 name、description 和后续正文。')
  const field=(key:string)=>{
    const lines=match[1].split('\n')
    const indices=lines.flatMap((line,i)=>line.startsWith(key+':')?[i]:[])
    if(indices.length!==1)return ''
    const start=indices[0]
    const value=lines[start].slice(key.length+1).trim()
    if(key==='description'&&/^[>|][-+]?$/.test(value)){
      const parts:string[]=[]
      for(const line of lines.slice(start+1)){
        if(line.trim()&&!/^\s/.test(line))break
        if(line.trim())parts.push(line.trim())
      }
      return parts.join(' ')
    }
    return value.replace(/^(['"])(.*)\1$/,'$2').trim()
  }
  const name=field('name'),description=field('description'),instructions=match[2].trim()
  if(!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)||name.length>64)throw Error('name 请使用小写英文、数字与单个连字符，最多 64 字符。')
  if(!description||description.length>1024||/^[>|]/.test(description))throw Error('description 需要有效描述，最多 1024 字符。')
  if(!instructions||instructions.length>12000||instructions.includes('\0'))throw Error('技能正文应为 1 至 12000 字符的文本。')
  return {name,description,instructions}
}
