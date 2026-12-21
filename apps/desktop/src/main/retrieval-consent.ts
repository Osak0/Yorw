import type { Backend } from './backend'
import type { AiPreferences } from '../shared/status'

let pending: Promise<AiPreferences> | undefined

async function decide(backend: Backend): Promise<AiPreferences> {
  const prefs = await backend.request('/v1/ai/preferences')
  if (prefs.semantic_decided) return prefs
  const config = (await backend.request('/v1/providers')).items.find((item: {kind:string}) => item.kind === 'embedding')
  if (!config) return prefs
  const {dialog} = await import('electron')
  const {response} = await dialog.showMessageBox({
    type: 'question', title: '语义检索', message: '允许 Yorw 使用 Embedding 服务吗？',
    detail: '检索、问答、专题草稿和 Garden 助手会将查询及当前范围内的文献、笔记正文分段发送至 House 配置的服务，可能产生费用。向量保存在本机。可随时在 House 撤销。仅使用文字匹配不会发送 Embedding 请求。',
    buttons: ['仅使用文字匹配', '允许语义检索'], defaultId: 0, cancelId: 0
  })
  return backend.request('/v1/ai/preferences', 'PUT', {...prefs, semantic_decided:true, semantic_enabled: response === 1})
}

export function retrievalConsent(backend: Backend) {
  pending ??= decide(backend).finally(() => { pending = undefined })
  return pending
}
