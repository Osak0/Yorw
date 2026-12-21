import React from 'react'
import Markdown from 'react-markdown'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import remarkGfm from 'remark-gfm'

export function MarkdownPreview({ body,citations }: {body: string;citations?:string[]}) {
  function inline(children:React.ReactNode){
    if(!citations?.length)return children
    return React.Children.map(children,child=>typeof child!=='string'?child:
      child.split(/(\[(?:S|W)\d+\])/g).map((part,index)=>{
        const id=part.slice(1,-1)
        if(!index || index%2===0 || !citations.includes(id))return part
        return <button type="button" key={index} className="inline-citation" onClick={event=>{
          const turn=event.currentTarget.closest('.research-turn')
          const target=turn?.querySelector<HTMLButtonElement>('[data-citation="'+id+'"]')
          if(!target)return
          const details=target.closest('details')
          if(details)details.open=true
          target.scrollIntoView({block:'nearest'})
          if(!target.disabled)target.focus({preventScroll:true})
        }}>{part}</button>
      }))
  }
  // No raw HTML, fetched images, executable links or remote resources in notes.
  return <div className="markdown-preview" aria-label="Markdown 预览"><Markdown skipHtml remarkPlugins={citations?[remarkGfm,remarkMath]:[remarkGfm]} rehypePlugins={citations?[[rehypeKatex,{trust:false,maxExpand:200,maxSize:12}]]:[]} components={{
    p:({children})=><p>{inline(children)}</p>,
    li:({children})=><li>{inline(children)}</li>,
    td:({children})=><td>{inline(children)}</td>,
    a: ({ children }) => <span className="preview-link">{children}</span>,
    img: ({ alt }) => <span>[图片：{alt || '未加载'}]</span>
  }}>{body || '*尚无笔记内容。*'}</Markdown></div>
}
