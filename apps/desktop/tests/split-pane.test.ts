import { expect, test } from 'vitest'
import {
  PANE_SPECS,
  clampPaneWidth,
  paneBounds,
  paneWidthFromKey,
  paneWidthFromPointer
} from '../src/shared/panes'

test('every pane region has explicit default, minimum, maximum and reading reserve', () => {
  expect(PANE_SPECS.storageDirectory).toEqual({ defaultWidth: 260, minWidth: 180, maxWidth: 560, minMain: 360 })
  expect(PANE_SPECS.readerSidebar).toEqual({ defaultWidth: 380, minWidth: 280, maxWidth: 720, minMain: 480 })
})

test('Storage directory clamps to its own bounds and keeps the library usable', () => {
  const spec = PANE_SPECS.storageDirectory
  expect(clampPaneWidth(10, spec, 1024)).toBe(180)
  expect(clampPaneWidth(9999, spec, 1024)).toBe(560)
  expect(clampPaneWidth(9999, spec, 800)).toBe(428)
  expect(clampPaneWidth(9999, spec, 400)).toBe(180)
  expect(paneBounds(spec, 800)).toEqual({ min: 180, max: 428 })
})

test('reader sidebar removes the old 480px ceiling but preserves a 480px reading area', () => {
  const spec = PANE_SPECS.readerSidebar
  expect(clampPaneWidth(10, spec, 1600)).toBe(280)
  expect(clampPaneWidth(9999, spec, 1600)).toBe(720)
  expect(clampPaneWidth(650, spec, 1600)).toBe(650)
  expect(clampPaneWidth(9999, spec, 1000)).toBe(508)
  expect(clampPaneWidth(9999, spec, 700)).toBe(280)
  expect(paneBounds(spec, 1000)).toEqual({ min: 280, max: 508 })
})

test('pointer resizing follows the pane side and clamps without jumping', () => {
  const storage = PANE_SPECS.storageDirectory
  const reader = PANE_SPECS.readerSidebar
  expect(paneWidthFromPointer(storage, 'start', 260, 500, 600, 1200)).toBe(360)
  expect(paneWidthFromPointer(storage, 'start', 260, 500, 400, 1200)).toBe(180)
  expect(paneWidthFromPointer(reader, 'end', 380, 900, 800, 1400)).toBe(480)
  expect(paneWidthFromPointer(reader, 'end', 380, 900, 1200, 1400)).toBe(280)
})

test('keyboard resizing mirrors spatial arrows, supports Home and End, and respects available width', () => {
  const storage = PANE_SPECS.storageDirectory
  const reader = PANE_SPECS.readerSidebar
  expect(paneWidthFromKey(260, 'ArrowRight', storage, 1200, 'start')).toBe(276)
  expect(paneWidthFromKey(260, 'ArrowLeft', storage, 1200, 'start')).toBe(244)
  expect(paneWidthFromKey(380, 'ArrowLeft', reader, 1400, 'end')).toBe(396)
  expect(paneWidthFromKey(380, 'ArrowRight', reader, 1400, 'end')).toBe(364)
  expect(paneWidthFromKey(380, 'Home', reader, 1400, 'end')).toBe(280)
  expect(paneWidthFromKey(380, 'End', reader, 1400, 'end')).toBe(720)
  expect(paneWidthFromKey(380, 'End', reader, 1000, 'end')).toBe(508)
  expect(paneWidthFromKey(380, 'PageUp', reader, 1400, 'end')).toBe(380)
})
