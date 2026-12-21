import React from 'react'
import {Sun, Moon, Monitor, FileText, BookOpen, Settings, NotebookPen, Search, MessagesSquare,
  Sprout, FolderTree, History, ListChecks, Network, Tags, Library, Plus, Ellipsis, PanelLeftClose,
  PanelLeftOpen, PanelRightClose, PanelRightOpen, Paperclip, ArrowUp, Square, RotateCcw, Copy,
  Archive, Trash2, Globe, X, type LucideIcon} from 'lucide-react'
import {MoreActions} from '../WorkspaceUI'
import type {WorkspaceTabKind} from '../workspace-tabs'
import {modes, useTheme, setTheme, type Theme} from './theme'

export const actions = {
  create: Plus, search: Search, more: Ellipsis, close: X, settings: Settings,
  collapseLeft: PanelLeftClose, expandLeft: PanelLeftOpen, collapseRight: PanelRightClose,
  expandRight: PanelRightOpen, attach: Paperclip, send: ArrowUp, stop: Square, retry: RotateCcw,
  copy: Copy, archive: Archive, delete: Trash2, web: Globe, source: BookOpen
}
const themes = {light: Sun, dark: Moon, system: Monitor, jade: Sprout, indigo: Moon, wisteria: Sun}
const objects: Record<WorkspaceTabKind, LucideIcon> = {
  assistant: MessagesSquare, proposal: ListChecks, settings: Settings, document: BookOpen,
  topic: Sprout, 'topic-create': Plus, 'topic-manage': FolderTree, notes: NotebookPen,
  search: Search, chat: MessagesSquare, resource: FileText, metadata: Tags, enrichment: Tags,
  ai: ListChecks, history: History, materials: Library, 'topic-note': NotebookPen,
  notebooks: Library, 'note-scope': Network, 'linked-topics': Network
}
export function Icon({name,size=16}:{name: keyof typeof actions | WorkspaceTabKind | Theme,size?:16|18|20}) {
  const Shape = Object.hasOwn(themes,name) ? themes[name as Theme]
    : Object.hasOwn(objects,name) ? objects[name as WorkspaceTabKind] : actions[name as keyof typeof actions]
  return <Shape size={size} strokeWidth={1.75} aria-hidden="true"/>
}

export function Appearance({compact=false}:{compact?:boolean}) {
  const current = useTheme()
  const choices = (Object.keys(modes) as Theme[]).map(mode =>
    <button type="button" key={mode} className="ghost" data-mode={mode}
      aria-pressed={mode===current} onClick={()=>setTheme(mode)}>
      <span className="theme-swatch" aria-hidden="true" data-palette={mode}><Icon name={mode}/></span>{modes[mode]}
    </button>)
  return compact
    ? <div className="theme-picker"><MoreActions label={'切换主题，当前'+modes[current]} icon={<Icon name={current} size={18}/>}>{choices}</MoreActions></div>
    : <section className="appearance" aria-label="外观"><h2>外观</h2>{choices}</section>
}
