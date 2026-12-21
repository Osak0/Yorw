import React, { useEffect, useRef, useState } from 'react'
import { PanelRightClose } from 'lucide-react'
import type { DocumentRecord, ReaderTarget } from '../shared/status'
import { PANE_SPECS, SPLITTER_HIT_WIDTH } from '../shared/panes'
import { PdfReader } from './PdfReader'
import { OriginalReader } from './OriginalReader'
import { NotesPanel } from './NotesPanel'
import { notebookFor } from './notebook'
import { ChatPanel } from './ChatPanel'
import { SearchPanel } from './SearchPanel'
import { sessionStore, useDocumentSession, type SidebarMode } from './session-state'
import { SplitPane, usePaneWidth } from './SplitPane'
import './notes.css'
import {ChatHistoryButton} from './ChatHistoryButton'

interface ReaderJump extends ReaderTarget { sequence: number }

export function ReadingWorkspace({ document, onClose, onExpand, onResource, jump: externalJump, onJumpApplied }: {
  document: DocumentRecord
  onClose(): void
  onExpand(tool: SidebarMode): void
  onResource(): void
  jump?: ReaderJump
  onJumpApplied?(sequence: number): void
}) {
  const [localJump, setLocalJump] = useState<ReaderJump>()
  const session = useDocumentSession(document.id)
  const pane = usePaneWidth({
    spec: PANE_SPECS.readerSidebar,
    side: 'end',
    value: session.sidebarWidth,
    onCommit: width => sessionStore().updateDocument(document.id, { sidebarWidth: width })
  })
  const sideBySideMinimum = PANE_SPECS.readerSidebar.minWidth + PANE_SPECS.readerSidebar.minMain + SPLITTER_HIT_WIDTH
  const overlay = pane.measured ? pane.available < sideBySideMinimum : window.innerWidth < sideBySideMinimum
  const open = session.sidebarOpen ?? !overlay
  const width = pane.width
  const mode = session.sidebarMode
  const jump = externalJump ?? localJump
  const applyJump=(sequence:number)=>{setLocalJump(current=>current?.sequence===sequence?undefined:current);onJumpApplied?.(sequence)}
  const opener = useRef<SidebarMode>(mode)
  useEffect(() => { if (open) opener.current = mode }, [open, mode])
  function openPanel(next: SidebarMode) {
    opener.current = next
    sessionStore().updateDocument(document.id, { sidebarMode: next, sidebarOpen: true })
  }
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open && overlay && modal.current && !modal.current.open) modal.current.showModal()
  }, [open, overlay])
  function closeNotes() {
    sessionStore().updateDocument(document.id, { sidebarOpen: false })
    requestAnimationFrame(() => window.document.querySelector<HTMLButtonElement>(opener.current === 'chat' ? '.chat-toggle' : opener.current === 'search' ? '.search-toggle' : '.note-toggle')?.focus())
  }
  function setMode(next: SidebarMode) {
    sessionStore().updateDocument(document.id, { sidebarMode: next })
  }
  const contents = <>
    <div className="notes-heading">
      <div className="workspace-panel-tabs" role="group" aria-label="文献侧栏"><button aria-pressed={mode === 'notes'} onClick={() => setMode('notes')}>笔记</button><button aria-pressed={mode === 'search'} onClick={() => setMode('search')}>检索</button><button aria-pressed={mode === 'chat'} onClick={() => setMode('chat')}>问答</button></div>
      <div className="notes-heading-actions">{mode==='chat'&&<ChatHistoryButton documentId={document.id}/>}<button title="展开为标签" onClick={() => onExpand(mode)}>展开为标签</button><button aria-label="关闭文献侧栏" title="收起右侧栏" onClick={closeNotes}><PanelRightClose size={15} aria-hidden="true"/>收起</button></div>
    </div>
    {mode === 'notes' && <div className="workspace-panel-body notes-body"><NotesPanel documentId={document.id} /></div>}
    {mode === 'search' && <div className="workspace-panel-body search-body"><SearchPanel documentId={document.id} onNavigate={target => { setLocalJump({ ...target, sequence: Date.now() }); if (overlay) closeNotes() }} /></div>}
    {mode === 'chat' && <div className="workspace-panel-body chat-body"><ChatPanel documentId={document.id} title={document.title||document.original_name} onNavigate={target => { setLocalJump({ ...target, sequence: Date.now() }); if (overlay) closeNotes() }} onNote={id => { void notebookFor(document.id).importSaved(id).then(() => setMode('notes')).catch(() => window.alert('笔记已保存，加载失败；请重新打开文献。')) }} /></div>}
  </>
  const pdf = (document.format ?? 'pdf') === 'pdf'
  return <div className="reading-workspace" ref={pane.containerRef}><div className="reading-primary">{pdf
    ? <PdfReader document={document} onClose={onClose} onNotes={() => openPanel('notes')} notesOpen={open && mode === 'notes'} onSearch={() => openPanel('search')} searchOpen={open && mode === 'search'} onChat={() => openPanel('chat')} chatOpen={open && mode === 'chat'} onResource={onResource} jump={jump?.page ? { page: jump.page, sequence: jump.sequence, evidence:jump.evidence } : undefined} onJumpApplied={applyJump} />
    : <OriginalReader document={document} onClose={onClose} onNotes={() => openPanel('notes')} notesOpen={open && mode === 'notes'} onSearch={() => openPanel('search')} searchOpen={open && mode === 'search'} onChat={() => openPanel('chat')} chatOpen={open && mode === 'chat'} onResource={onResource} jump={jump} onJumpApplied={applyJump} />}</div>
    {open && (overlay ? <dialog className="notes-overlay" aria-label="文献笔记与检索" ref={modal} onCancel={event => { event.preventDefault(); closeNotes() }}>{contents}</dialog> : <>
      <SplitPane label="调整笔记侧栏宽度" pane={pane} />
      <aside className="notes-sidebar" aria-label="文献笔记与检索" style={{ width }}>{contents}</aside></>)}
  </div>
}
