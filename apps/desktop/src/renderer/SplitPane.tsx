import React, { useLayoutEffect, useRef, useState } from 'react'
import {
  PANE_KEYS,
  clampPaneWidth,
  paneBounds,
  paneWidthFromKey,
  paneWidthFromPointer,
  type PaneSpec
} from '../shared/panes'
import './split-pane.css'

export type PaneSide = 'start' | 'end'

interface PaneOptions {
  spec: PaneSpec
  side: PaneSide
  value: number
  onCommit(width: number): void
}

export interface PaneController {
  width: number
  min: number
  max: number
  available: number
  measured: boolean
  dragging: boolean
  containerRef(node: HTMLDivElement | null): void
  separatorProps: {
    onDoubleClick(event: React.MouseEvent<HTMLDivElement>): void
    onKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void
    onPointerDown(event: React.PointerEvent<HTMLDivElement>): void
    onPointerMove(event: React.PointerEvent<HTMLDivElement>): void
    onPointerUp(event: React.PointerEvent<HTMLDivElement>): void
    onPointerCancel(event: React.PointerEvent<HTMLDivElement>): void
    onLostPointerCapture(event: React.PointerEvent<HTMLDivElement>): void
  }
}

export function usePaneWidth({ spec, side, value, onCommit }: PaneOptions): PaneController {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [available, setAvailable] = useState(0)
  const [preview, setPreview] = useState<number | null>(null)
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const measured = available > 0
  const availableWidth = measured ? available : Number.POSITIVE_INFINITY
  const width = clampPaneWidth(preview ?? value, spec, availableWidth)
  const { min, max } = paneBounds(spec, availableWidth)

  useLayoutEffect(() => {
    if (!container) return
    const measure = () => setAvailable(container.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [container])

  const commit = (next: number) => onCommit(clampPaneWidth(next, spec, availableWidth))
  const compute = (clientX: number, startX: number, startWidth: number) =>
    paneWidthFromPointer(spec, side, startWidth, startX, clientX, availableWidth)

  return {
    width,
    min,
    max,
    available,
    measured,
    dragging: preview !== null,
    containerRef: setContainer,
    separatorProps: {
      onDoubleClick: event => {
        event.preventDefault()
        commit(spec.defaultWidth)
      },
      onKeyDown: event => {
        if (!(PANE_KEYS as readonly string[]).includes(event.key)) return
        event.preventDefault()
        commit(paneWidthFromKey(width, event.key, spec, availableWidth, side))
      },
      onPointerDown: event => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width }
        setPreview(width)
      },
      onPointerMove: event => {
        const state = drag.current
        if (!state || state.pointerId !== event.pointerId || !event.currentTarget.hasPointerCapture(event.pointerId)) return
        setPreview(compute(event.clientX, state.startX, state.startWidth))
      },
      onPointerUp: event => {
        const state = drag.current
        if (!state || state.pointerId !== event.pointerId) return
        const next = compute(event.clientX, state.startX, state.startWidth)
        drag.current = null
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        setPreview(null)
        commit(next)
      },
      onPointerCancel: event => {
        if (drag.current?.pointerId !== event.pointerId) return
        drag.current = null
        setPreview(null)
      },
      onLostPointerCapture: event => {
        if (drag.current?.pointerId !== event.pointerId) return
        drag.current = null
        setPreview(null)
      }
    }
  }
}

export function SplitPane({ pane, label }: { pane: PaneController; label: string }) {
  return <div className="split-pane" role="separator" aria-label={label} aria-orientation="vertical" tabIndex={0}
    aria-valuemin={pane.min} aria-valuemax={pane.max} aria-valuenow={pane.width}
    data-dragging={pane.dragging || undefined} {...pane.separatorProps} />
}

// Preserve the existing per-profile widths when moving Garden to shared splitters.
export function useGardenPane(key:string) {
  const [value,save] = useState(() => {
    try {
      const old = Number(localStorage.getItem(key))
      if (old >= 200 && old <= 520) return old
    } catch { /* Local preferences are optional. */ }
    return 264
  })
  return usePaneWidth({
    spec:{defaultWidth:264,minWidth:200,maxWidth:520,minMain:420},side:'start',value,
    onCommit(width){
      save(width)
      try { localStorage.setItem(key,String(width)) } catch { /* session only */ }
    }
  })
}
