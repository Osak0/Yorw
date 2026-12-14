/** Shared width contract for resizable regions in the desktop layout. */
export const PANE_SPECS = {
  storageDirectory: { defaultWidth: 260, minWidth: 180, maxWidth: 560, minMain: 360 },
  readerSidebar: { defaultWidth: 380, minWidth: 280, maxWidth: 720, minMain: 480 }
} as const

export type PaneId = keyof typeof PANE_SPECS
export type PaneWidths = Partial<Record<PaneId, number>>

export interface PaneSpec {
  defaultWidth: number
  minWidth: number
  maxWidth: number
  minMain: number
}

export const PANE_KEYS = ['ArrowLeft', 'ArrowRight', 'Home', 'End'] as const
export const SPLITTER_HIT_WIDTH = 12
export const PANE_KEY_STEP = 16

export function paneBounds(spec: PaneSpec, available: number) {
  const min = spec.minWidth
  const max = Math.max(min, Math.min(spec.maxWidth, Math.floor(available - spec.minMain - SPLITTER_HIT_WIDTH)))
  return { min, max }
}

export function clampPaneWidth(value: number, spec: PaneSpec, available: number) {
  if (!Number.isFinite(value)) return spec.defaultWidth
  const { min, max } = paneBounds(spec, available)
  return Math.round(Math.min(Math.max(value, min), max))
}

export function paneWidthFromPointer(spec: PaneSpec, side: 'start' | 'end', startWidth: number, startX: number, clientX: number, available: number) {
  const delta = clientX - startX
  return clampPaneWidth(startWidth + (side === 'start' ? delta : -delta), spec, available)
}

export function paneWidthFromKey(width: number, key: string, spec: PaneSpec, available: number, side: 'start' | 'end') {
  const { min, max } = paneBounds(spec, available)
  if (key === 'Home') return min
  if (key === 'End') return max
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return clampPaneWidth(width, spec, available)
  const spatial = key === 'ArrowRight' ? 1 : -1
  return clampPaneWidth(width + spatial * PANE_KEY_STEP * (side === 'start' ? 1 : -1), spec, available)
}
