import React from 'react'
import {Brain,Info,Palette,Database, Plug, FileText, MessagesSquare, Bot, Globe, Search, Settings, type LucideIcon} from 'lucide-react'

const settings: Record<string, LucideIcon> = {
  memory:Brain, about:Info, appearance:Palette, data: Database, mcp: Plug, parsers: FileText, chat: MessagesSquare,
  models: Bot, web: Globe, retrieval: Search
}

export function SettingsIcon({kind}:{kind:string}) {
  const Shape = settings[kind] ?? Settings
  return <Shape size={20} strokeWidth={1.75} aria-hidden="true"/>
}
