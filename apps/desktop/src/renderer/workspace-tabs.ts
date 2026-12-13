import type { WorkspaceLayoutTab } from '../shared/status'

export type WorkspaceModule = 'Storage' | 'Garden' | 'House'
export type StorageTool = 'notes' | 'search' | 'chat' | 'resource' | 'metadata' | 'enrichment'
export type GardenTool = 'ai' | 'history' | 'materials' | 'topic-note' | 'notebooks' | 'note-scope' | 'linked-topics'
export type WorkspaceTabKind = 'assistant' | 'proposal' | 'settings' | 'document' | 'topic' | 'topic-create' | 'topic-manage' | StorageTool | GardenTool
export const CREATE_TOPIC_TAB_ID = 'new'
const STORAGE_KINDS: WorkspaceTabKind[] = ['document', 'notes', 'search', 'chat', 'resource', 'metadata', 'enrichment']

export type WorkspaceTab = {
  key: string
  kind: WorkspaceTabKind
  id: string
  title: string
}

function makeTab(kind: WorkspaceTabKind, id: string, title: string): WorkspaceTab {
  return { key: `${kind}:${id}`, kind, id, title }
}

export function documentTab(id: string, title: string): WorkspaceTab {
  return makeTab('document', id, title)
}

export function topicTab(id: string, title: string): WorkspaceTab {
  return makeTab('topic', id, title)
}

export function toolTab(tool: StorageTool, id: string, title: string): WorkspaceTab {
  return makeTab(tool === 'resource' ? 'metadata' : tool, id, title)
}

export function gardenToolTab(tool: GardenTool, id: string, title: string): WorkspaceTab {
  return makeTab(tool, id, title)
}

export function topicCreateTab(): WorkspaceTab {
  return makeTab('topic-create', CREATE_TOPIC_TAB_ID, '新建专题')
}

export function topicManageTab(id: string, title: string): WorkspaceTab {
  return makeTab('topic-manage', id, title)
}

export function isStorageTab(tab: WorkspaceTab): boolean {
  return STORAGE_KINDS.includes(tab.kind)
}

/** 同一页面类型与实体只保留一个标签；重复打开由调用方激活已有项。 */
export function addWorkspaceTab(tabs: WorkspaceTab[], tab: WorkspaceTab): WorkspaceTab[] {
  return tabs.some(item => item.key === tab.key) ? tabs : [...tabs, tab]
}

export function moduleForTab(tab: WorkspaceTab): WorkspaceModule {
  return tab.kind === 'settings' ? 'House' : isStorageTab(tab) ? 'Storage' : 'Garden'
}

export function tabKindLabel(tab: WorkspaceTab): string {
  return { 'topic-note':'笔记',notebooks:'全部笔记','note-scope':'笔记范围','linked-topics':'关联专题',assistant:'研究助理', proposal:'修改方案', settings:'设置', document: '文献', topic: '专题', 'topic-create': '新建专题', 'topic-manage': '专题管理', notes: '笔记', search: '检索', chat: '问答', resource: '编辑元数据', metadata: '编辑元数据', enrichment: 'AI 辅助文献整理', ai: 'AI 优化', history: '修订历史', materials: '关联材料' }[tab.kind]
}

/** Restores saved pages against the current workspace and reports pages that no longer exist. */
export function restoreTabs(items: WorkspaceLayoutTab[], documents: Map<string, string>, topics: Map<string, string>): { tabs: WorkspaceTab[]; skipped: number } {
  const tabs: WorkspaceTab[] = []
  for (const item of items) {
    if(item.kind==='assistant'){tabs.push(makeTab('assistant',item.id,'研究助理'));continue}
    if(item.kind==='settings'){tabs.push(makeTab('settings',item.id,({parsers:'文献解析与预览',chat:'聊天模型',models:'研究助理模型',mcp:'研究助理工具',web:'联网检索',retrieval:'检索',data:'数据与导出'} as Record<string,string>)[item.id]));continue}
    if(item.kind==='topic-create'){tabs.push(topicCreateTab());continue}
    if(item.kind==='proposal'){tabs.push(makeTab('proposal',item.id,item.title||'修改方案'));continue}
    const garden = !STORAGE_KINDS.includes(item.kind)
    const title = (garden ? topics : documents).get(item.id)
    if (title !== undefined) {
      const kind = item.kind === 'resource' ? 'metadata' : item.kind
      const tab = makeTab(kind, item.id, title)
      if (!tabs.some(existing => existing.key === tab.key)) tabs.push(tab)
    }
  }
  return { tabs, skipped: items.filter(item => item.kind !== 'assistant' && item.kind !== 'proposal' && item.kind !== 'settings' && item.kind !== 'topic-create' && !(STORAGE_KINDS.includes(item.kind) ? documents : topics).has(item.id)).length }
}

/** Closing a background tab keeps the active page; closing the active tab picks its neighbour. */
export function nextActiveKeyAfterClose(tabs: WorkspaceTab[], closingKey: string, activeKey: string | null): string | null {
  if (activeKey !== closingKey) return activeKey
  const index = tabs.findIndex(tab => tab.key === closingKey)
  if (index < 0) return activeKey
  return tabs[index + 1]?.key ?? tabs[index - 1]?.key ?? null
}
