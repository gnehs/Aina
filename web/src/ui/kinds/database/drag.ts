/** Dragging something with a mouse, a pen or a finger, without taking clicks and scrolling away. */
import type { PointerEvent as ReactPointerEvent } from 'react'

/** Less than this is a click by a hand that is not quite still. */
const THRESHOLD = 4
/** A finger scrolls; it picks something up by staying on it. */
const HOLD_MS = 350

export type Drag = {
  onStart: () => void
  /** Where the pointer is on the page, and how far it has come. */
  onMove: (at: { x: number; y: number; dx: number; dy: number }) => void
  /** `drop` is false when it was called off: by Escape, or by the browser taking the finger for a scroll. */
  onEnd: (drop: boolean) => void
}

export function startDrag(e: ReactPointerEvent<HTMLElement>, drag: Drag) {
  if (e.button !== 0 || !e.isPrimary) return
  const { pointerId, clientX, clientY } = e
  const touch = e.pointerType === 'touch'
  let dragging = false
  let last = { x: clientX, y: clientY, dx: 0, dy: 0 }
  const begin = () => {
    dragging = true
    drag.onStart()
    drag.onMove(last)
  }
  const hold = touch ? setTimeout(begin, HOLD_MS) : undefined
  // On the document: the element dragged is drawn anew, or somewhere else, while it moves.
  const stop = new AbortController()
  const on = <K extends keyof DocumentEventMap>(type: K, f: (e: DocumentEventMap[K]) => void) =>
    document.addEventListener(type, f, { signal: stop.signal, capture: true, passive: false })
  const end = (drop: boolean) => {
    clearTimeout(hold)
    stop.abort()
    if (!dragging) return
    // The click that ends a drag is not a click on what was dragged.
    const swallow = (c: MouseEvent) => {
      c.preventDefault()
      c.stopPropagation()
    }
    document.addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 0)
    drag.onEnd(drop)
  }
  on('pointermove', (m) => {
    if (m.pointerId !== pointerId) return
    last = { x: m.clientX, y: m.clientY, dx: m.clientX - clientX, dy: m.clientY - clientY }
    if (dragging) return drag.onMove(last)
    if (Math.hypot(last.dx, last.dy) < THRESHOLD) return
    if (touch) end(false)
    else begin()
  })
  on('pointerup', (u) => (u.pointerId === pointerId ? end(true) : undefined))
  on('pointercancel', (c) => (c.pointerId === pointerId ? end(false) : undefined))
  on('touchmove', (m) => (dragging && m.cancelable ? m.preventDefault() : undefined))
  on('contextmenu', (c) => (touch ? c.preventDefault() : undefined))
  on('keydown', (k) => {
    if (k.key !== 'Escape' || !dragging) return
    k.preventDefault()
    k.stopPropagation()
    end(false)
  })
}
