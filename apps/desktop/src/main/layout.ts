import {houseTitles} from '../shared/house-settings'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { WorkspaceLayout, WorkspaceLayoutModule, WorkspaceLayoutSidebarMode, WorkspaceLayoutTab } from '../shared/status'
import { PANE_SPECS, type PaneId, type PaneWidths } from '../shared/panes'

const MODULES = new Set<WorkspaceLayoutModule>(['Storage', 'Garden', 'House'])
const SIDEBAR_MODES = new Set<WorkspaceLayoutSidebarMode>(['notes', 'search', 'chat'])
const TAB_KINDS = new Set(['topic-note','notebooks','note-scope','linked-topics','assistant','proposal','settings', 'document', 'topic', 'topic-create', 'topic-manage', 'notes', 'search', 'chat', 'resource', 'metadata', 'enrichment', 'ai', 'history', 'materials'])
const STORAGE_TAB_KINDS = new Set(['document', 'notes', 'search', 'chat', 'resource', 'metadata', 'enrichment'])
const GARDEN_TAB_KINDS = new Set(['topic-note','notebooks','note-scope','linked-topics','assistant','proposal','topic', 'topic-create', 'topic-manage', 'ai', 'history', 'materials'])
const GARDEN_VIEWS = new Set(['tree', 'paths'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_TABS = 50
const MAX_TITLE = 500
const MAX_BYTES = 64 * 1024

const tabKey = (tab: Pick<WorkspaceLayoutTab, 'kind' | 'id'>) => `${tab.kind}:${tab.id}`

function validate(value: unknown): WorkspaceLayout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = value as Record<string, unknown>
  if (input.version !== 1) return null
  if (typeof input.module !== 'string' || !MODULES.has(input.module as WorkspaceLayoutModule)) return null
  if (!Array.isArray(input.tabs) || input.tabs.length > MAX_TABS) return null
  const tabs: WorkspaceLayoutTab[] = []
  const keys = new Set<string>()
  for (const item of input.tabs) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const tab = item as Record<string, unknown>
    if (typeof tab.kind !== 'string' || !TAB_KINDS.has(tab.kind)) return null
    if (typeof tab.id !== 'string' || (tab.kind === 'settings' ? tab.id !== 'chat' && !Object.hasOwn(houseTitles,tab.id) : tab.kind === 'topic-create' ? tab.id !== 'new' : !UUID.test(tab.id))) return null
    if (tab.title !== undefined && (typeof tab.title !== 'string' || tab.title.length > MAX_TITLE)) return null
    const kind = tab.kind as WorkspaceLayoutTab['kind']
    const key = tabKey({ kind, id: tab.id })
    if (keys.has(key)) return null
    keys.add(key)
    tabs.push({ kind, id: tab.id, ...(tab.title === undefined ? {} : { title: tab.title }) })
  }
  if (input.activeKey !== null && typeof input.activeKey !== 'string') return null
  const activeKey = input.activeKey as string | null
  if (activeKey !== null && !keys.has(activeKey)) return null
  if (activeKey !== null && (activeKey.startsWith('settings:') ? 'House' : GARDEN_TAB_KINDS.has(activeKey.split(':')[0]) ? 'Garden' : 'Storage') !== input.module) return null
  if (input.storageKey !== null && typeof input.storageKey !== 'string') return null
  if (input.gardenKey !== null && typeof input.gardenKey !== 'string') return null
  const storageKey = input.storageKey as string | null
  const gardenKey = input.gardenKey as string | null
  if (storageKey !== null && !tabs.some(tab => tabKey(tab) === storageKey && STORAGE_TAB_KINDS.has(tab.kind))) return null
  if (gardenKey !== null && !tabs.some(tab => tabKey(tab) === gardenKey && GARDEN_TAB_KINDS.has(tab.kind))) return null
  let sidebar: WorkspaceLayout['sidebar']
  if (input.sidebar !== undefined) {
    if (!input.sidebar || typeof input.sidebar !== 'object' || Array.isArray(input.sidebar)) return null
    const raw = input.sidebar as Record<string, unknown>
    const reader = PANE_SPECS.readerSidebar
    if (typeof raw.mode !== 'string' || !SIDEBAR_MODES.has(raw.mode as WorkspaceLayoutSidebarMode)) return null
    if (typeof raw.width !== 'number' || !Number.isFinite(raw.width) || raw.width < reader.minWidth || raw.width > reader.maxWidth) return null
    sidebar = { mode: raw.mode as WorkspaceLayoutSidebarMode, width: raw.width }
  }
  let panes: PaneWidths | undefined
  if (input.panes !== undefined) {
    if (!input.panes || typeof input.panes !== 'object' || Array.isArray(input.panes)) return null
    const raw = input.panes as Record<string, unknown>
    const picked: PaneWidths = {}
    for (const id of Object.keys(PANE_SPECS) as PaneId[]) {
      const width = raw[id]
      if (width === undefined) continue
      const spec = PANE_SPECS[id]
      if (typeof width !== 'number' || !Number.isFinite(width) || width < spec.minWidth || width > spec.maxWidth) return null
      picked[id] = width
    }
    if (Object.keys(picked).length) panes = picked
  }
  let directoryCollapsed: boolean | undefined
  if (input.directoryCollapsed !== undefined) {
    if (typeof input.directoryCollapsed !== 'boolean') return null
    directoryCollapsed = input.directoryCollapsed
  }
  let storageDirectoryCollapsed: boolean | undefined
  if (input.storageDirectoryCollapsed !== undefined) {
    if (typeof input.storageDirectoryCollapsed !== 'boolean') return null
    storageDirectoryCollapsed = input.storageDirectoryCollapsed
  }
  let gardenView: WorkspaceLayout['gardenView']
  if (input.gardenView !== undefined) {
    if (typeof input.gardenView !== 'string' || !GARDEN_VIEWS.has(input.gardenView)) return null
    gardenView = input.gardenView as WorkspaceLayout['gardenView']
  }
  let gardenExpanded: string[] | undefined
  if (input.gardenExpanded !== undefined) {
    if (!Array.isArray(input.gardenExpanded) || input.gardenExpanded.length > 500) return null
    if (input.gardenExpanded.some(id => typeof id !== 'string' || !UUID.test(id))) return null
    gardenExpanded = [...new Set(input.gardenExpanded)] as string[]
    if (gardenExpanded.length !== input.gardenExpanded.length) return null
  }
  const migratedTabs = tabs.flatMap(tab => {
    if (tab.kind !== 'settings' || tab.id !== 'chat') return [tab]
    return keys.has('settings:models') ? [] : [{ ...tab, id: 'models', title: houseTitles.models }]
  })
  return {
    version: 1,
    module: input.module as WorkspaceLayoutModule,
    tabs: migratedTabs,
    activeKey: activeKey === 'settings:chat' ? 'settings:models' : activeKey,
    storageKey,
    gardenKey,
    ...(sidebar ? { sidebar } : {}),
    ...(panes ? { panes } : {}),
    ...(directoryCollapsed === undefined ? {} : { directoryCollapsed }),
    ...(storageDirectoryCollapsed === undefined ? {} : { storageDirectoryCollapsed }),
    ...(gardenView === undefined ? {} : { gardenView }),
    ...(gardenExpanded === undefined ? {} : { gardenExpanded })
  }
}

export class Layout {
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private directory: string) {}

  private path() { return join(this.directory, 'workspace-layout.json') }

  async load(): Promise<{ layout: WorkspaceLayout | null; invalid?: boolean }> {
    try {
      const raw = await readFile(this.path(), 'utf8')
      if (Buffer.byteLength(raw) > MAX_BYTES) return { layout: null, invalid: true }
      let parsed: unknown
      try { parsed = JSON.parse(raw) } catch { return { layout: null, invalid: true } }
      const layout = validate(parsed)
      return layout ? { layout } : { layout: null, invalid: true }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { layout: null }
      return { layout: null, invalid: true }
    }
  }

  save(value: unknown): Promise<{ saved: true }> {
    const job = this.queue.catch(() => {}).then(() => this.saveOne(value))
    this.queue = job
    return job
  }

  private async saveOne(value: unknown): Promise<{ saved: true }> {
    const layout = validate(value)
    if (!layout) throw new Error('INVALID_LAYOUT')
    await mkdir(this.directory, { recursive: true })
    const target = this.path()
    const temp = join(this.directory, randomUUID() + '.tmp')
    try {
      await writeFile(temp, JSON.stringify(layout), { encoding: 'utf8', flag: 'wx' })
      await rename(temp, target)
    } finally {
      await unlink(temp).catch(() => {})
    }
    return { saved: true }
  }
}
