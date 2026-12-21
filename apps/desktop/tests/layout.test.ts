import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Layout } from '../src/main/layout'
import type { WorkspaceLayout } from '../src/shared/status'

const documentId = '11111111-1111-4111-8111-111111111111'
const topicId = '22222222-2222-4222-8222-222222222222'
const layout: WorkspaceLayout = {
  version: 1,
  module: 'Storage',
  tabs: [
    { kind: 'document', id: documentId, title: 'Paper' },
    { kind: 'topic', id: topicId, title: 'Topic' }
  ],
  activeKey: `document:${documentId}`,
  storageKey: `document:${documentId}`,
  gardenKey: `topic:${topicId}`,
  sidebar: { mode: 'search', width: 400 },
  directoryCollapsed: false,
  storageDirectoryCollapsed: true
}

async function withDirectory(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'yorw-layout-'))
  try { await run(directory) } finally { await rm(directory, { recursive: true, force: true }) }
}

test('layout round-trips through an atomic file and drops unknown fields', async () => {
  await withDirectory(async directory => {
    const store = new Layout(directory)
    await expect(store.load()).resolves.toEqual({ layout: null })
    await store.save({ ...layout, body_md: 'private body', secret: 'key' })
    await expect(store.load()).resolves.toEqual({ layout })
    const raw = await readFile(join(directory, 'workspace-layout.json'), 'utf8')
    expect(raw).not.toContain('private body')
    expect(raw).not.toContain('secret')
  })
})

test('tool tabs are valid Storage pages and persist as the active page', async () => {
  await withDirectory(async directory => {
    const store = new Layout(directory)
    const toolLayout: WorkspaceLayout = {
      version: 1,
      module: 'Storage',
      tabs: [
        { kind: 'document', id: documentId, title: 'Paper' },
        { kind: 'notes', id: documentId, title: 'Paper' },
        { kind: 'chat', id: documentId, title: 'Paper' },
        { kind: 'resource', id: documentId, title: 'Paper' },
        { kind: 'metadata', id: documentId, title: 'Paper' },
        { kind: 'enrichment', id: documentId, title: 'Paper' }
      ],
      activeKey: `notes:${documentId}`,
      storageKey: `notes:${documentId}`,
      gardenKey: null
    }
    await store.save(toolLayout)
    await expect(store.load()).resolves.toEqual({ layout: toolLayout })
    await expect(store.save({ ...toolLayout, module: 'Garden' })).rejects.toThrow('INVALID_LAYOUT')
    await expect(store.save({ ...toolLayout, tabs: [{ kind: 'other', id: documentId }] })).rejects.toThrow('INVALID_LAYOUT')
  })
})

test('proposal tabs persist as Garden pages by proposal id', async () => {
  await withDirectory(async directory => {
    const store = new Layout(directory)
    const proposalId = '33333333-3333-4333-8333-333333333333'
    const proposalLayout: WorkspaceLayout = {
      version: 1,
      module: 'Garden',
      tabs: [{ kind: 'proposal', id: proposalId, title: '修改方案：新建专题' }],
      activeKey: `proposal:${proposalId}`,
      storageKey: null,
      gardenKey: `proposal:${proposalId}`
    }
    await store.save(proposalLayout)
    await expect(store.load()).resolves.toEqual({ layout: proposalLayout })
  })
})


test('Garden AI and history tabs persist as Garden pages', async () => {
  await withDirectory(async directory => {
    const store = new Layout(directory)
    const gardenLayout: WorkspaceLayout = {
      version: 1,
      module: 'Garden',
      tabs: [
        { kind: 'topic', id: topicId, title: 'Topic' },
        { kind: 'ai', id: topicId, title: 'Topic' },
        { kind: 'history', id: topicId, title: 'Topic' },
        { kind: 'materials', id: topicId, title: 'Topic' }
      ],
      activeKey: `ai:${topicId}`,
      storageKey: null,
      gardenKey: `history:${topicId}`,
      directoryCollapsed: true
    }
    await store.save(gardenLayout)
    await expect(store.load()).resolves.toEqual({ layout: gardenLayout })
    await expect(store.save({ ...gardenLayout, module: 'Storage' })).rejects.toThrow('INVALID_LAYOUT')
  })
})

test('corrupt or structurally invalid layouts report invalid instead of loading', async () => {
  await withDirectory(async directory => {
    const store = new Layout(directory)
    await writeFile(join(directory, 'workspace-layout.json'), '{not json')
    await expect(store.load()).resolves.toEqual({ layout: null, invalid: true })
    await writeFile(join(directory, 'workspace-layout.json'), JSON.stringify({ ...layout, activeKey: 'topic:missing' }))
    await expect(store.load()).resolves.toEqual({ layout: null, invalid: true })
    await writeFile(join(directory, 'workspace-layout.json'), JSON.stringify({ ...layout, module: 'Garden' }))
    await expect(store.load()).resolves.toEqual({ layout: null, invalid: true })
  })
})

test('upgrading the old chat settings tab preserves the rest of the workspace', async () => {
  await withDirectory(async directory => {
    const store = new Layout(directory)
    const oldChat = { kind: 'settings', id: 'chat', title: '聊天模型' } as const
    const models = { kind: 'settings', id: 'models', title: '研究助理模型' } as const
    const expected = { ...layout, module: 'House', activeKey: 'settings:models', tabs: [...layout.tabs, models] }
    for (const settings of [[oldChat], [oldChat, models]]) {
      await writeFile(join(directory, 'workspace-layout.json'),
        JSON.stringify({ ...expected, activeKey: 'settings:chat', tabs: [...layout.tabs, ...settings] }))
      await expect(store.load()).resolves.toEqual({ layout: expected })
    }
  })
})

test('save rejects malformed layouts and out-of-range sidebar widths', async () => {
  await withDirectory(async directory => {
    const store = new Layout(directory)
    await expect(store.save({ ...layout, version: 2 })).rejects.toThrow('INVALID_LAYOUT')
    await expect(store.save({ ...layout, tabs: [layout.tabs[0], layout.tabs[0]] })).rejects.toThrow('INVALID_LAYOUT')
    await expect(store.save({ ...layout, sidebar: { mode: 'notes', width: 900 } })).rejects.toThrow('INVALID_LAYOUT')
    await expect(store.save({ ...layout, tabs: [{ kind: 'document', id: '../outside' }] })).rejects.toThrow('INVALID_LAYOUT')
  })
})

test('Storage directory and reader sidebar widths persist per region with their own bounds', async () => {
  await withDirectory(async directory => {
    const store = new Layout(directory)
    const value: WorkspaceLayout = {
      ...layout,
      sidebar: { mode: 'notes', width: 280 },
      panes: { storageDirectory: 180, readerSidebar: 720 }
    }
    await store.save(value)
    await expect(store.load()).resolves.toEqual({ layout: value })
    await store.save({ ...value, sidebar: { mode: 'notes', width: 720 }, panes: { storageDirectory: 560, readerSidebar: 280 } })
    await expect(store.load()).resolves.toEqual({
      layout: { ...value, sidebar: { mode: 'notes', width: 720 }, panes: { storageDirectory: 560, readerSidebar: 280 } }
    })
    for (const panes of [
      { storageDirectory: 179 }, { storageDirectory: 561 },
      { readerSidebar: 279 }, { readerSidebar: 721 },
      { storageDirectory: Number.NaN }, { readerSidebar: '380' }
    ]) {
      await expect(store.save({ ...value, panes })).rejects.toThrow('INVALID_LAYOUT')
    }
    await expect(store.save({ ...value, sidebar: { mode: 'notes', width: 279 } })).rejects.toThrow('INVALID_LAYOUT')
    await expect(store.save({ ...value, sidebar: { mode: 'notes', width: 721 } })).rejects.toThrow('INVALID_LAYOUT')
  })
})

test('legacy layouts without pane widths still load and saved layouts omit unknown pane regions', async () => {
  await withDirectory(async directory => {
    const store = new Layout(directory)
    const legacy: WorkspaceLayout = { ...layout }
    delete legacy.panes
    await store.save(legacy)
    await expect(store.load()).resolves.toEqual({ layout: legacy })
    await store.save({ ...legacy, panes: { ...legacy.panes, futurePane: 300 } })
    await expect(store.load()).resolves.toEqual({ layout: legacy })
  })
})

 test('House settings restore without document IDs or private fields',async()=>{
 await withDirectory(async directory=>{
 const store=new Layout(directory)
 const value:WorkspaceLayout={version:1,module:'House',tabs:[{kind:'settings',id:'parsers',title:'文献解析与预览'}],activeKey:'settings:parsers',storageKey:null,gardenKey:null}
 await store.save(value)
 expect((await store.load()).layout).toEqual(value)
 })
})
test('Garden create and manage tabs plus view and expansion state persist', async () => {
  await withDirectory(async directory => {
    const store = new Layout(directory)
    const value: WorkspaceLayout = {
      version: 1,
      module: 'Garden',
      tabs: [
        { kind: 'topic-create', id: 'new', title: '新建专题' },
        { kind: 'topic-manage', id: topicId, title: 'Topic' },
        { kind: 'topic', id: topicId, title: 'Topic' }
      ],
      activeKey: 'topic-create:new',
      storageKey: null,
      gardenKey: `topic-manage:${topicId}`,
      directoryCollapsed: true,
      gardenView: 'paths',
      gardenExpanded: [topicId]
    }
    await store.save(value)
    await expect(store.load()).resolves.toEqual({ layout: value })
    await expect(store.save({ ...value, tabs: [{ kind: 'topic-create', id: topicId }] })).rejects.toThrow('INVALID_LAYOUT')
    await expect(store.save({ ...value, gardenView: 'grid' })).rejects.toThrow('INVALID_LAYOUT')
    await expect(store.save({ ...value, gardenExpanded: ['not-a-topic'] })).rejects.toThrow('INVALID_LAYOUT')
    await expect(store.save({ ...value, gardenExpanded: [topicId, topicId] })).rejects.toThrow('INVALID_LAYOUT')
  })
})


test('appearance restores as a settings tab and unknown settings remain blocked',async()=>{
 await withDirectory(async directory=>{
  const store=new Layout(directory)
  const value:WorkspaceLayout={version:1,module:'House',tabs:[{kind:'settings',id:'appearance',title:'外观与布局'}],activeKey:'settings:appearance',storageKey:null,gardenKey:null}
  await store.save(value)
  expect((await store.load()).layout).toEqual(value)
  await expect(store.save({...value,tabs:[{kind:'settings',id:'constructor'}],activeKey:'settings:constructor'})).rejects.toThrow('INVALID_LAYOUT')
 })
})

test('research model settings restore without persisting credentials',async()=>{
 await withDirectory(async directory=>{
  const store=new Layout(directory)
  const value:WorkspaceLayout={version:1,module:'House',tabs:[{kind:'settings',id:'models',title:'研究助理模型'}],activeKey:'settings:models',storageKey:null,gardenKey:null}
  await store.save(value)
  expect((await store.load()).layout).toEqual(value)
  expect(await readFile(join(directory,'workspace-layout.json'),'utf8')).not.toContain('key:')
 })
})
