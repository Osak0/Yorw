import {useSyncExternalStore} from 'react'

export const modes = { light: '知栖浅色', dark: '知栖深色', system: '跟随系统' }
export type Theme = keyof typeof modes
const key = 'yorw.appearance'
const media = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()
let preference: Theme = 'light'
try {
  const saved = localStorage.getItem(key)
  if (saved === 'dark' || saved === 'system') preference = saved
} catch { /* Storage may be unavailable in restricted profiles. */ }

function apply() {
  document.documentElement.dataset.theme = preference === 'system'
    ? (media.matches ? 'dark' : 'light') : preference
}
apply()
media.addEventListener('change', apply)

export function setTheme(value: Theme) {
  preference = value
  apply()
  try { localStorage.setItem(key, value) } catch { /* Keep the session preference. */ }
  listeners.forEach(notify => notify())
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}
export const useTheme = () => useSyncExternalStore(subscribe, () => preference)
