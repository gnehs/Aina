import { createDialogController, Dialog, DialogContent, type DialogController } from '@ui-sdk/react/dialog'
import { type ComponentProps, createContext, useCallback, useContext, useState } from 'react'

/** Let go this much of its own height down, a sheet goes away. */
const FAR = 0.25
/** A finger that comes back this many pixels has turned round. */
const TURN = 8
/** This many frames in one place, a sheet has stopped. */
const STILL = 6

/**
 * Runs `onAway` when a finger lets go of the sheet far enough down and still on its way down. The browser moves
 * the sheet by scrolling what is around it, and by itself takes it away only when flicked or pulled past its
 * middle. What is in the sheet and moves under a finger itself never scrolls that, so it never gets here.
 *
 * A sheet that may not close comes back. ui-sdk brings it back too, but the browser's own scrolling can still be
 * on its way down then, and takes it off the screen again.
 */
function followFinger(sheet: HTMLElement, onAway: (event: TouchEvent) => void) {
  const around = sheet.parentElement
  if (sheet.dataset.presentation !== 'sheet' || !around) return
  const below = () => {
    const keyboard = Number.parseFloat(around.style.getPropertyValue('--keyboard-inset')) || 0
    return sheet.getBoundingClientRect().bottom - (window.innerHeight - keyboard)
  }
  let down = false
  let furthest = 0
  const move = () => {
    const now = below()
    if (down ? now > furthest : now < furthest) furthest = now
    else if (Math.abs(now - furthest) > TURN) {
      down = !down
      furthest = now
    }
  }
  let frame = 0
  const bringBack = () => {
    let last = Number.NaN
    let still = 0
    const look = () => {
      const now = below()
      still = now === last ? still + 1 : 0
      last = now
      if (still < STILL) frame = requestAnimationFrame(look)
      else if (now > 1 && sheet.dataset.open !== undefined) {
        const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
        around.scrollBy({ top: now, behavior: calm ? 'instant' : 'smooth' })
      }
    }
    frame = requestAnimationFrame(look)
  }
  const start = () => {
    cancelAnimationFrame(frame)
    down = false
    furthest = below()
  }
  const end = (event: TouchEvent) => {
    if (event.touches.length) return
    move()
    if (event.type === 'touchend' && down && below() > sheet.offsetHeight * FAR) onAway(event)
    bringBack()
  }
  around.addEventListener('touchstart', start, { passive: true })
  around.addEventListener('scroll', move, { passive: true })
  around.addEventListener('touchend', end, { passive: true })
  around.addEventListener('touchcancel', end, { passive: true })
  return () => {
    cancelAnimationFrame(frame)
    around.removeEventListener('touchstart', start)
    around.removeEventListener('scroll', move)
    around.removeEventListener('touchend', end)
    around.removeEventListener('touchcancel', end)
  }
}

const Controller = createContext<DialogController | null>(null)

/** The `Dialog` of ui-sdk, which on a phone is a sheet that a finger pulls away. Goes with `SheetContent`. */
export function SheetDialog(props: Omit<ComponentProps<typeof Dialog>, 'presentation' | 'controller'>) {
  const [controller] = useState(() => createDialogController())
  return (
    <Controller value={controller}>
      <Dialog {...props} controller={controller} presentation="auto" />
    </Controller>
  )
}

export function SheetContent(props: Omit<ComponentProps<typeof DialogContent>, 'ref'>) {
  const controller = useContext(Controller)
  const follow = useCallback(
    (sheet: HTMLDivElement | null) =>
      sheet ? followFinger(sheet, (event) => controller?.close({ reason: 'swipe', event })) : undefined,
    [controller],
  )
  return <DialogContent {...props} ref={follow} />
}
