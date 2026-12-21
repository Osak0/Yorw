import type {ModelDiagnostics} from '../shared/status'

const categories:Record<string,string>={
 dns:'无法解析模型服务地址，请检查 House 中的地址。',
 tls:'无法与模型服务建立安全连接。',
 connection_refused:'模型服务拒绝连接，请检查地址和端口。',
 connection_reset:'模型服务连接已重置。',
 connect_timeout:'连接模型服务超时。',
 read_timeout:'等待模型服务响应超时。',
 request_incompatible:'模型服务拒绝了请求格式或参数，请检查该配置的能力检测。',
 context_limit:'请求超出模型上下文限制，请缩短输入或减少材料。',
 upstream_unavailable:'模型服务暂时异常。',
 truncated_response:'模型传输中断，已有内容已保留。',
}
export function modelFailureLabel(diagnostics:ModelDiagnostics|null|undefined){
 return categories[diagnostics?.category??'']
}

export function ModelFailureDetails({diagnostics}: {diagnostics?:ModelDiagnostics|null}){
 if(!diagnostics)return null
 return <details>
  <summary>模型请求诊断</summary>
  <dl>
   {diagnostics.round!=null&&<><dt>失败轮次</dt><dd>{diagnostics.round}</dd></>}
   {diagnostics.profile_version!=null&&<><dt>配置版本</dt><dd>{diagnostics.profile_version}</dd></>}
   {diagnostics.stage&&<><dt>失败阶段</dt><dd>{diagnostics.stage==='response'?'读取响应':'发出请求'}</dd></>}
   {diagnostics.http_status!=null&&<><dt>HTTP 状态</dt><dd>{diagnostics.http_status}</dd></>}
   {diagnostics.response_received!=null&&<><dt>收到响应</dt><dd>{diagnostics.response_received?'是':'否'}</dd></>}
   {diagnostics.tool_request_received!=null&&<><dt>收到工具请求</dt><dd>{diagnostics.tool_request_received?'是':'否'}</dd></>}
   {diagnostics.elapsed_ms!=null&&<><dt>请求耗时</dt><dd>{diagnostics.elapsed_ms} ms</dd></>}
   {diagnostics.request_bytes!=null&&<><dt>请求大小</dt><dd>{diagnostics.request_bytes} 字节</dd></>}
   {diagnostics.tools&&<><dt>注册工具</dt><dd>{diagnostics.tools.join('、')||'无'}</dd></>}
  </dl>
 </details>
}
