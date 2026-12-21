const HOLD_MS = 350
const MOVE_TOLERANCE = 8

/**
 * Touch and pen pick a row up by holding it still, so a swipe along the list still scrolls. Once the
 * hold fires, the drag takes over: touchmove stops scrolling and the context menu some browsers raise
 * on a long press is suppressed. A mouse never comes here; it drags at once.
 */
export function holdToDrag(down: PointerEvent, start: (event: PointerEvent) => void): void {
  if (down.pointerType === 'mouse' || !down.isPrimary) return
  const view = window
  let dragging = false
  let timer: number | undefined = view.setTimeout(() => {
    timer = undefined
    dragging = true
    navigator.vibrate?.(8)
    start(down)
  }, HOLD_MS)

  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId || dragging) return
    if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > MOVE_TOLERANCE) stop()
  }
  const onTouchMove = (e: TouchEvent) => {
    if (dragging && e.cancelable) e.preventDefault()
  }
  const onContextMenu = (e: Event) => {
    if (!dragging && timer !== undefined) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const onEnd = (e: PointerEvent) => {
    if (e.pointerId !== down.pointerId) return
    stop()
  }
  function stop() {
    if (timer !== undefined) view.clearTimeout(timer)
    timer = undefined
    view.removeEventListener('pointermove', onMove, true)
    view.removeEventListener('pointerup', onEnd, true)
    view.removeEventListener('pointercancel', onEnd, true)
    view.removeEventListener('touchmove', onTouchMove, true)
    view.setTimeout(() => view.removeEventListener('contextmenu', onContextMenu, true), 600)
  }
  view.addEventListener('pointermove', onMove, true)
  view.addEventListener('pointerup', onEnd, true)
  view.addEventListener('pointercancel', onEnd, true)
  view.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })
  view.addEventListener('contextmenu', onContextMenu, true)
}
