const descriptions:Record<string,string>={
 search_local:'已检索本地资料',read_local:'已读取原文片段',read_document:'已浏览文献正文',
 browse_library:'已查看目录',search_library:'已搜索目录',list_selected_documents:'已核对所选文献',
 inspect_document:'已查看文献',inspect_topic:'已查看专题',inspect_proposals:'已查看方案状态',
 inspect_workspace:'已查看工作区结构',browse_garden:'已查看专题结构',propose_changes:'已生成待采纳方案',
 search_papers:'已处理学术检索',lookup_doi:'已处理 DOI 核验',web_search:'已处理网页搜索',web_fetch:'已处理网页读取'
}
export function researchStage(kind:string,data:Record<string,unknown>):string|undefined {
 if(kind==='started')return '正在理解研究问题'
 if(kind==='web_pending')return '等待逐项确认联网请求'
 if(kind==='web_decision'||kind==='web_pending_closed')return '正在处理已确认的请求'
 if(['completed','stopped','error'].includes(kind))return ''
 if(kind==='agent_progress')return undefined
 if(kind!=='tool')return undefined
 if(data.status!=='ok')return data.correctable?'工具参数有误，正在尝试纠正':'工具调用未完成'
 if(data.name==='search_local'&&data.reason)return '语义检索不可用，已使用本地关键词'
 return descriptions[String(data.name)]??'已处理本地资料'
}
