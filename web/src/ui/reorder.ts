/**
 * Moving items about in their list: by dragging, or by the arrow keys. An item is an element with
 * `data-item` and `data-lane`, and moves only among those of its lane in the same list. While one is
 * dragged nothing is reordered: it follows the pointer, the others step aside, and the move is said when
 * it is let go. Everything is measured anew at each step, so items may come and go meanwhile.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import './reorder.css'

export type Move = {
  readonly item: string
  /** The item it now stands in front of, or null at the end. */
  readonly before: string | null
  /** Where that is among the items of its lane, from 1. */
  readonly at: number
  readonly of: number
}
type Options = {
  readonly axis: 'x' | 'y'
  /** What a drag starts on, inside an item. */
  readonly grip: string
  /** What the arrow keys move. */
  readonly keys: string
  /** A finger has to rest first: a swipe scrolls the list. */
  readonly holds: boolean
  readonly onMove: (move: Move) => void
  /** A finger rested on an item and was lifted again without moving it. */
  readonly onHold?: (item: string, at: { x: number; y: number }) => void
}

const holdMs = 300
const slop = { mouse: 5, finger: 8 }
const edge = 36

type Drag = {
  readonly item: string
  readonly pointer: number
  readonly touch: boolean
  readonly from: { readonly x: number; readonly y: number }
  /** Where in the item it was taken hold of. */
  readonly grab: number
  at: { x: number; y: number }
  /** `resting`: a finger not yet long enough on it. */
  state: 'resting' | 'held' | 'dragging'
  move: Move | null
  hold: ReturnType<typeof setTimeout> | undefined
  frame: number
}

const laneOf = (item: HTMLElement) =>
  [...(item.parentElement?.children ?? [])].filter(
    (x): x is HTMLElement =>
      x instanceof HTMLElement && x.dataset.item !== undefined && x.dataset.lane === item.dataset.lane,
  )

export function useReorder(options: Options) {
  const [list, setList] = useState<HTMLElement | null>(null)
  const latest = useRef(options)
  latest.current = options
  /** An item is picked up: menus and cards stay away. */
  const busy = useRef(false)
  const redraw = useRef<() => void>(() => undefined)
  /** What had the focus when the arrows moved it: redrawing the list in its new order can take that away. */
  const focused = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!list) return
    let drag: Drag | null = null
    const x = latest.current.axis === 'x'
    const itemOf = (item: string) => list.querySelector<HTMLElement>(`[data-item="${CSS.escape(item)}"]`)
    const offset = (el: HTMLElement) => (x ? el.offsetLeft : el.offsetTop)
    const size = (el: HTMLElement) => (x ? el.offsetWidth : el.offsetHeight)
    const shift = (el: HTMLElement, by: number) => {
      el.style.translate = by ? (x ? `${by}px 0` : `0 ${by}px`) : ''
    }
    const clear = () => {
      list.removeAttribute('data-sorting')
      for (const el of list.querySelectorAll<HTMLElement>('[data-item]')) {
        el.style.translate = ''
        el.removeAttribute('data-lifted')
      }
    }

    function place() {
      if (drag?.state !== 'dragging') return
      const el = itemOf(drag.item)
      const parent = el?.parentElement
      if (!el || !parent) return end(false)
      el.setAttribute('data-lifted', '')
      const items = laneOf(el)
      const from = items.indexOf(el)
      const others = items.filter((o) => o !== el)
      const box = parent.getBoundingClientRect()
      const pointer = x ? drag.at.x - box.left + parent.scrollLeft : drag.at.y - box.top + parent.scrollTop
      const first = items[0]
      const last = items.at(-1)
      if (!first || !last) return
      const lowest = offset(first)
      const highest = offset(last) + size(last) - size(el)
      const want = Math.min(highest, Math.max(lowest, pointer - drag.grab))
      // One behind it is passed by its far edge, one in front by its near edge, each at the other's middle.
      const to = others.filter((o, i) => {
        const middle = offset(o) + size(o) / 2
        return i < from ? want >= middle : want + size(el) > middle
      }).length
      shift(el, want - offset(el))
      others.forEach((o, i) => {
        shift(o, i >= from && i < to ? -size(el) : i < from && i >= to ? size(el) : 0)
      })
      drag.move =
        to === from ? null : { item: drag.item, before: others[to]?.dataset.item ?? null, at: to + 1, of: items.length }
    }

    /** A list longer than its room moves under an item held near its end. */
    function scroll() {
      if (drag?.state !== 'dragging') return
      const scroller = itemOf(drag.item)?.closest<HTMLElement>('[data-scrolls]')
      if (scroller) {
        const box = scroller.getBoundingClientRect()
        const [at, start, stop] = x ? [drag.at.x, box.left, box.right] : [drag.at.y, box.top, box.bottom]
        const by = at < start + edge ? -8 : at > stop - edge ? 8 : 0
        const before = x ? scroller.scrollLeft : scroller.scrollTop
        if (by) scroller.scrollBy(x ? { left: by } : { top: by })
        if (by && before !== (x ? scroller.scrollLeft : scroller.scrollTop)) place()
      }
      drag.frame = requestAnimationFrame(scroll)
    }

    function start() {
      if (!drag) return
      drag.state = 'dragging'
      list?.setAttribute('data-sorting', '')
      itemOf(drag.item)?.setPointerCapture(drag.pointer)
      drag.frame = requestAnimationFrame(scroll)
      place()
    }

    function end(keep: boolean) {
      const was = drag
      if (!was) return
      drag = null
      busy.current = false
      clearTimeout(was.hold)
      cancelAnimationFrame(was.frame)
      for (const [type, listener] of document_) document.removeEventListener(type, listener, true)
      clear()
      if (was.state === 'dragging') {
        // The press that ends a drag is not a press on whatever it ends over.
        const swallow = (e: Event) => {
          e.stopPropagation()
          e.preventDefault()
        }
        window.addEventListener('click', swallow, true)
        setTimeout(() => window.removeEventListener('click', swallow, true))
        if (keep && was.move) latest.current.onMove(was.move)
      } else if (was.state === 'held' && was.touch && keep) latest.current.onHold?.(was.item, was.at)
    }

    const moved = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointer) return
      drag.at = { x: e.clientX, y: e.clientY }
      if (drag.state === 'dragging') return place()
      const far = Math.hypot(e.clientX - drag.from.x, e.clientY - drag.from.y)
      if (far <= slop[drag.touch ? 'finger' : 'mouse']) return
      // A finger that moves before it has rested is scrolling.
      if (drag.state === 'resting') end(false)
      else start()
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId === drag?.pointer) end(true)
    }
    const cancelled = (e: PointerEvent) => {
      if (e.pointerId === drag?.pointer) end(false)
    }
    const escaped = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || drag?.state !== 'dragging') return
      e.preventDefault()
      e.stopPropagation()
      end(false)
    }
    const document_: readonly [string, EventListener][] = [
      ['pointermove', moved as EventListener],
      ['pointerup', up as EventListener],
      ['pointercancel', cancelled as EventListener],
      ['keydown', escaped as EventListener],
    ]

    const down = (e: PointerEvent) => {
      // With Ctrl it is a Mac's other way to ask for the menu.
      if (drag || e.button !== 0 || e.ctrlKey || !(e.target instanceof Element)) return
      const item = e.target.closest(latest.current.grip)?.closest<HTMLElement>('[data-item]')
      if (!item?.dataset.item) return
      const box = item.getBoundingClientRect()
      const touch = e.pointerType !== 'mouse'
      const waits = touch && latest.current.holds
      const at = { x: e.clientX, y: e.clientY }
      drag = {
        item: item.dataset.item,
        pointer: e.pointerId,
        touch,
        from: at,
        at,
        grab: x ? e.clientX - box.left : e.clientY - box.top,
        state: waits ? 'resting' : 'held',
        move: null,
        hold: waits
          ? setTimeout(() => {
              if (!drag) return
              drag.state = 'held'
              busy.current = true
              itemOf(drag.item)?.setAttribute('data-lifted', '')
            }, holdMs)
          : undefined,
        frame: 0,
      }
      busy.current = !waits
      for (const [type, listener] of document_) document.addEventListener(type, listener, true)
    }

    /** Once a finger has an item, the list must not scroll away with it. */
    const stay = (e: TouchEvent) => {
      if (drag && drag.state !== 'resting') e.preventDefault()
    }

    const keyed = (e: KeyboardEvent) => {
      const item =
        e.target instanceof Element ? e.target.closest(latest.current.keys)?.closest<HTMLElement>('[data-item]') : null
      const keys = x ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
      const way = keys.indexOf(e.key)
      // Along a row the arrows are held with Alt and Shift, which no browser and no screen reader takes.
      if (!item?.dataset.item || way < 0 || e.ctrlKey || e.metaKey || (x && !(e.altKey && e.shiftKey))) return
      e.preventDefault()
      const items = laneOf(item)
      const from = items.indexOf(item)
      const to = from + (way ? 1 : -1)
      if (to < 0 || to >= items.length) return
      const others = items.filter((o) => o !== item)
      const id = item.dataset.item
      focused.current = e.target instanceof HTMLElement ? e.target : null
      latest.current.onMove({ item: id, before: others[to]?.dataset.item ?? null, at: to + 1, of: items.length })
      // A list longer than its room follows the item, once it is redrawn.
      requestAnimationFrame(() => {
        focused.current = null
        itemOf(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      })
    }

    redraw.current = place
    list.addEventListener('pointerdown', down)
    list.addEventListener('touchmove', stay, { passive: false })
    list.addEventListener('keydown', keyed)
    return () => {
      end(false)
      list.removeEventListener('pointerdown', down)
      list.removeEventListener('touchmove', stay)
      list.removeEventListener('keydown', keyed)
    }
  }, [list])

  useLayoutEffect(() => {
    redraw.current()
    const had = focused.current
    if (had?.isConnected && document.activeElement !== had) had.focus()
  })

  return { ref: setList, busy }
}
