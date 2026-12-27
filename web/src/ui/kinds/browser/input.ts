/**
 * What the person does over the picture, sent on as input to the page. Text goes through a real text
 * field, so input methods, phone keyboards, dictation and paste work the way they do anywhere else.
 */
import type { HumanInput } from '../../../../../server/src/browser/protocol'
import { createNotches } from './notches'

type Surface = {
  readonly canvas: HTMLCanvasElement
  readonly field: HTMLTextAreaElement
  /** The page's size in its own pixels. */
  readonly size: () => { readonly width: number; readonly height: number } | null
  /** The page is laid out for a phone and takes real touches. */
  readonly touch: () => boolean
  readonly send: (input: HumanInput) => void
  readonly press: (key: string, keyCode: number, modifiers?: number, text?: string) => void
  /** The right button went down on the page, or a finger stayed: the page hears of it here. */
  readonly menu: (ask: {
    readonly at: { readonly x: number; readonly y: number } | null
    readonly client: { readonly x: number; readonly y: number }
    readonly modifiers: number
    readonly word: boolean
  }) => void
  readonly copy: (cut: boolean) => void
  /** The way out for the keyboard: every other key belongs to the page. */
  readonly leave: () => void
}

const buttons = ['left', 'middle', 'right'] as const
const DOUBLE_MS = 500
const DOUBLE_PX = 6
const TAP_PX = 10
const HOLD_MS = 500
const LINE_PX = 40
/** Something for a phone's backspace to delete: over an empty field it reports nothing. */
const FILLER = '\u200b'

const modifiersOf = (e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) =>
  (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0)

/** Shortcuts that act on the text in the page. Any other with Ctrl or Cmd stays the person's own browser's. */
const pageShortcut = /^[az]$/i

const enter = '\r'
/** On a Mac, Ctrl with a click is the right button. */
const isMac = /^(Mac|iP)/.test(navigator.platform)

/** Whether the person last moved about with the keyboard. What they type into the page does not count. */
let byKeys = false
window.addEventListener('pointerdown', () => (byKeys = false), true)
window.addEventListener(
  'keydown',
  (e) => {
    if (!(e.target instanceof Element && e.target.classList.contains('browser-field'))) byKeys = true
  },
  true,
)

export function takeInput({ canvas, field, size, touch, send, press, menu, copy, leave }: Surface): () => void {
  const off = new AbortController()
  const on = { signal: off.signal }

  // ——— Pointer ———
  const at = (e: { clientX: number; clientY: number }) => {
    const box = canvas.getBoundingClientRect()
    const page = size()
    if (!page || !box.width || !box.height) return null
    return {
      x: ((e.clientX - box.left) / box.width) * page.width,
      y: ((e.clientY - box.top) / box.height) * page.height,
    }
  }
  type At = { x: number; y: number }
  const mouse = (kind: 'move' | 'down' | 'up' | 'wheel', p: At, more: Partial<HumanInput & { type: 'pointer' }> = {}) =>
    send({
      type: 'pointer',
      kind,
      x: p.x,
      y: p.y,
      button: 'none',
      buttons: 0,
      clicks: 0,
      modifiers: 0,
      dx: 0,
      dy: 0,
      ...more,
    })
  /**
   * Moves and scrolling come faster than a page needs them: the first goes at once, and after that one of each
   * per frame, wheel steps added up.
   */
  let frame = 0
  let move: (() => void) | null = null
  let wheel: { p: At; dx: number; dy: number; modifiers: number; notch: boolean } | null = null
  const isNotch = createNotches()
  const flush = () => {
    move?.()
    move = null
    if (wheel) {
      const { p, ...turned } = wheel
      mouse('wheel', p, turned)
    }
    wheel = null
  }
  const next = () => {
    frame = move || wheel ? requestAnimationFrame(next) : 0
    flush()
  }
  const soon = () => {
    if (!frame) next()
  }
  const roll = (p: At, dx: number, dy: number, modifiers = 0, notch = false) => {
    wheel = {
      ...{ p, dx: (wheel?.dx ?? 0) + dx, dy: (wheel?.dy ?? 0) + dy, modifiers },
      notch: notch || (wheel?.notch ?? false),
    }
    soon()
  }

  let last = { time: 0, x: 0, y: 0, clicks: 0 }
  const fingers = new Map<number, At>()
  let held: { clientX: number; clientY: number } | null = null
  const points = () => [...fingers].map(([id, p]) => ({ ...p, id: id % 100 }))
  /** A finger over a page laid out for a mouse: a tap presses, a drag scrolls. */
  let drag: { from: { clientX: number; clientY: number }; last: At; moved: boolean } | null = null

  /** Ctrl was held as a Mac's right button: the same press is let go of as one. */
  let rightByCtrl = false
  let hold: ReturnType<typeof setTimeout> | undefined
  const holdForMenu = (e: PointerEvent, p: At) => {
    const client = { x: e.clientX, y: e.clientY }
    hold = setTimeout(() => {
      if (fingers.size) send({ type: 'touch', kind: 'cancel', points: [] })
      fingers.clear()
      drag = null
      navigator.vibrate?.(8)
      menu({ at: p, client, modifiers: 0, word: true })
      mouse('up', p, { button: 'right', clicks: 1 })
    }, HOLD_MS)
  }

  canvas.addEventListener(
    'pointerdown',
    (e) => {
      const p = at(e)
      if (!p) return
      e.preventDefault()
      canvas.setPointerCapture(e.pointerId)
      flush()
      if (e.pointerType === 'touch') {
        if (touch()) {
          fingers.set(e.pointerId, p)
          send({ type: 'touch', kind: 'start', points: points() })
        } else if (e.isPrimary) drag = { from: e, last: p, moved: false }
        clearTimeout(hold)
        held = e
        if (e.isPrimary) holdForMenu(e, p)
        return
      }
      place(e)
      delete field.dataset.keys
      field.focus({ preventScroll: true })
      const again =
        e.timeStamp - last.time < DOUBLE_MS &&
        Math.hypot(e.clientX - last.x, e.clientY - last.y) < DOUBLE_PX &&
        last.clicks < 3
      last = { time: e.timeStamp, x: e.clientX, y: e.clientY, clicks: again ? last.clicks + 1 : 1 }
      rightByCtrl = isMac && e.button === 0 && e.ctrlKey
      if (e.button === 2 || rightByCtrl) {
        const client = { x: e.clientX, y: e.clientY }
        menu({ at: p, client, modifiers: rightByCtrl ? modifiersOf(e) & ~2 : modifiersOf(e), word: false })
        return
      }
      mouse('down', p, {
        button: buttons[e.button] ?? 'none',
        buttons: e.buttons,
        clicks: last.clicks,
        modifiers: modifiersOf(e),
      })
    },
    on,
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      const p = at(e)
      if (!p) return
      if (e.pointerType === 'touch') {
        if (held && Math.hypot(e.clientX - held.clientX, e.clientY - held.clientY) > TAP_PX) clearTimeout(hold)
        if (fingers.has(e.pointerId)) {
          fingers.set(e.pointerId, p)
          move = () => send({ type: 'touch', kind: 'move', points: points() })
          soon()
        } else if (drag && e.isPrimary) {
          drag.moved ||= Math.hypot(e.clientX - drag.from.clientX, e.clientY - drag.from.clientY) > TAP_PX
          if (drag.moved) roll(p, drag.last.x - p.x, drag.last.y - p.y)
          drag.last = p
        }
        return
      }
      const button = (['left', 'right', 'middle'] as const).find((_, bit) => e.buttons & (1 << bit)) ?? 'none'
      const { buttons: down } = e
      const modifiers = modifiersOf(e)
      move = () => mouse('move', p, { button, buttons: down, modifiers })
      soon()
    },
    on,
  )
  const lift = (e: PointerEvent) => {
    const p = at(e)
    if (!p) return
    flush()
    clearTimeout(hold)
    if (e.pointerType !== 'touch') {
      const button = rightByCtrl ? 'right' : (buttons[e.button] ?? 'none')
      rightByCtrl = false
      mouse('up', p, { button, buttons: e.buttons, clicks: last.clicks, modifiers: modifiersOf(e) })
      return
    }
    if (fingers.delete(e.pointerId)) {
      send({ type: 'touch', kind: e.type === 'pointercancel' ? 'cancel' : 'end', points: points() })
    } else if (drag && e.isPrimary) {
      if (!drag.moved && e.type === 'pointerup') {
        mouse('move', p)
        mouse('down', p, { button: 'left', buttons: 1, clicks: 1 })
        mouse('up', p, { button: 'left', clicks: 1 })
      }
      drag = null
    }
  }
  canvas.addEventListener('pointerup', lift, on)
  canvas.addEventListener('pointercancel', lift, on)
  canvas.addEventListener('contextmenu', (e) => e.preventDefault(), on)
  canvas.addEventListener(
    'wheel',
    (e) => {
      const p = at(e)
      // With Ctrl it is a pinch or the browser's own zoom.
      if (!p || e.ctrlKey) return
      e.preventDefault()
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : LINE_PX
      const [dx, dy] = [e.deltaX * unit, e.deltaY * unit]
      const notch = isNotch(e.timeStamp, Math.max(Math.abs(dx), Math.abs(dy)))
      // With Alt or Cmd it is no scrolling but something of the page's own, which counts each time.
      roll(p, dx, dy, modifiersOf(e), notch && !e.altKey && !e.metaKey)
    },
    { ...on, passive: false },
  )

  // ——— Keys and text ———
  /** Where the input method's own window opens. */
  const place = (e: { clientX: number; clientY: number }) => {
    const box = (field.offsetParent ?? canvas).getBoundingClientRect()
    field.style.left = `${Math.max(0, Math.min(e.clientX - box.left, box.width - 24))}px`
    field.style.top = `${Math.max(0, Math.min(e.clientY - box.top, box.height - 24))}px`
  }
  const reset = () => {
    field.value = FILLER
    field.setSelectionRange(1, 1)
  }
  /** Keys whose press was sent: only those are let go of again. */
  const down = new Set<string>()
  reset()

  field.addEventListener(
    'keydown',
    (e) => {
      // 229: the key went to an input method. Safari says so only this way for the Enter that ends one.
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'F6') {
        e.preventDefault()
        leave()
        return
      }
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault()
        const { left, top, height } = field.getBoundingClientRect()
        menu({ at: null, client: { x: left, y: top + height }, modifiers: 0, word: false })
        return
      }
      const command = e.ctrlKey || e.metaKey
      if (command && !e.altKey && !e.shiftKey && /^[cx]$/i.test(e.key)) {
        e.preventDefault()
        copy(e.key.toLowerCase() === 'x')
        return
      }
      const printable = e.key.length === 1
      // Ctrl+\ is the page's while the page has the keyboard, not the sidebar's (docs/decisions/15-10).
      const pages = pageShortcut.test(e.key) || (e.ctrlKey && !e.metaKey && e.code === 'Backslash')
      if (command && printable && !e.altKey && !pages) return
      if (e.key === 'Dead' || e.key === 'Unidentified' || /^F\d+$/.test(e.key)) return
      e.preventDefault()
      down.add(e.code)
      const typed = command && !e.altKey ? '' : printable ? e.key : e.key === 'Enter' ? enter : ''
      const { key, code, keyCode } = e
      // A letter already is what Shift or Option made of it.
      const modifiers = typed && printable ? modifiersOf(e) & 8 : modifiersOf(e)
      send({ type: 'key', kind: 'down', key, code, keyCode, text: typed, modifiers })
    },
    on,
  )
  field.addEventListener(
    'keyup',
    (e) => {
      if (!down.delete(e.code)) return
      send({ type: 'key', kind: 'up', key: e.key, code: e.code, keyCode: e.keyCode, text: '', modifiers: 0 })
    },
    on,
  )
  field.addEventListener('compositionupdate', (e) => send({ type: 'compose', text: e.data }), on)
  field.addEventListener(
    'compositionend',
    (e) => {
      // Empty: the person backed out, which clears what was being composed.
      send(e.data ? { type: 'text', text: e.data } : { type: 'compose', text: '' })
      reset()
    },
    on,
  )
  field.addEventListener(
    'input',
    (e) => {
      const { inputType, data, isComposing } = e as InputEvent
      if (isComposing || /composition/i.test(inputType)) return
      if (inputType === 'insertLineBreak') press('Enter', 13, 0, enter)
      else if (inputType.startsWith('delete')) press('Backspace', 8)
      else if (data) send({ type: 'text', text: data })
      reset()
    },
    on,
  )
  field.addEventListener(
    'paste',
    (e) => {
      e.preventDefault()
      const text = e.clipboardData?.getData('text/plain')
      if (text) send({ type: 'text', text: text.slice(0, 20_000) })
    },
    on,
  )
  // A text field always counts as :focus-visible, so the ring is asked for by hand.
  field.addEventListener('focus', () => field.toggleAttribute('data-keys', byKeys), on)
  field.addEventListener('blur', () => down.clear(), on)

  return () => {
    off.abort()
    cancelAnimationFrame(frame)
    clearTimeout(hold)
  }
}
