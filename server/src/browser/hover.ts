/**
 * What is under the pointer and who answers the wheel there, told by the page as it changes: asking on every move would be a round trip
 * each time. It runs beside the page's own scripts, which can neither see it nor call what it calls, and it
 * hears only what a hand did: a page can make moves up, and without end.
 */

import { cursors, longest, type Under } from '../core/browse-view'
import { plain } from './shown'

export const underBinding = 'ainaUnder'
/** What it says of a wheel, once the page's own scripts have had it: they took it or nothing there scrolls, or not. */
export const wheelSaid = { kept: 'wheel kept', let: 'wheel let' } as const
/** Turned again sooner than this, the page is taken to answer as it did. */
const wheelQuietMs = 200

export const underScript = `(() => {
  if (globalThis.ainaWatching) return
  globalThis.ainaWatching = true
  const up = (el) => el.parentElement ?? (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null)
  const overText = (x, y) => {
    const at = document.caretPositionFromPoint(x, y), n = at?.offsetNode
    if (n?.nodeType !== 3) return false
    const r = document.createRange(); r.setStart(n, Math.max(0, at.offset - 1)); r.setEnd(n, Math.min(n.length, at.offset + 1))
    return [...r.getClientRects()].some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)
  }
  const cursorOf = (el, x, y) => {
    const said = getComputedStyle(el).cursor.split(',').at(-1).trim().replace(/^-webkit-/, '')
    if (said !== 'auto') return said
    if (el.isContentEditable || (/^(input|textarea)$/.test(el.localName) && !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/.test(el.type))) return 'text'
    return getComputedStyle(el).userSelect !== 'none' && overText(x, y) ? 'text' : 'default'
  }
  let last = '', event = null, timer = 0
  const tell = (cursor, link) => {
    const said = JSON.stringify([cursor, link])
    if (said === last || typeof ${underBinding} !== 'function') return
    last = said; ${underBinding}(said)
  }
  const look = () => {
    timer = 0
    const e = event; event = null
    const el = e?.composedPath().find((n) => n.nodeType === 1)
    if (!el) return
    let link = null
    for (let a = el; a; a = up(a)) if (/^(a|area)$/.test(a.localName) && a.href) { link = String(a.href.baseVal ?? a.href).slice(0, ${longest.link}); break }
    tell(cursorOf(el, e.clientX, e.clientY).slice(0, 20), link)
  }
  const later = (e) => { if (!e.isTrusted) return; const { clientX, clientY } = e, path = e.composedPath(); event = { clientX, clientY, composedPath: () => path }; timer ||= setTimeout(look, 30) }
  addEventListener('mousemove', later, { capture: true, passive: true })
  addEventListener('mouseover', later, { capture: true, passive: true })
  // Of a frame nobody knows here whether what is around it scrolls.
  const scrolls = (path, long, room, flow) => {
    const root = document.documentElement, all = document.scrollingElement ?? root
    const flows = (el) => getComputedStyle(el)[flow]
    const ofPage = flows(root) === 'visible' && document.body ? flows(document.body) : flows(root)
    return top !== self || (all[long] > all[room] && !/hidden|clip/.test(ofPage)) ||
      path.some((el) => el.nodeType === 1 && el !== root && el !== document.body && el[long] > el[room] && /auto|scroll/.test(flows(el)))
  }
  let wheel = { at: -Infinity, still: false, kept: false }
  addEventListener('wheel', (e) => e.isTrusted && setTimeout((path) => {
    const was = wheel, at = performance.now(), begins = at - was.at > ${wheelQuietMs}
    const still = begins ? !scrolls(path, ...(Math.abs(e.deltaX) > Math.abs(e.deltaY) ? ['scrollWidth', 'clientWidth', 'overflowX'] : ['scrollHeight', 'clientHeight', 'overflowY'])) : was.still
    wheel = { at, still, kept: still || e.defaultPrevented }
    if ((begins || wheel.kept !== was.kept) && typeof ${underBinding} === 'function') ${underBinding}(wheel.kept ? '${wheelSaid.kept}' : '${wheelSaid.let}')
  }, 0, e.composedPath()), { capture: true, passive: true })
  document.addEventListener('mouseout', (e) => { if (e.isTrusted && !e.relatedTarget) { event = null; tell('default', null) } }, { capture: true, passive: true })
})()`

/** The most often one tab's pointer is told of. */
export const underMs = 50

/** Tells the first at once, and after that at most one every `ms`: always the last there was. */
export function eased<K extends object, V>(ms: number, tell: (of: K, value: V) => void) {
  const waiting = new WeakMap<K, { next: V | null }>()
  return function say(of: K, value: V) {
    const w = waiting.get(of)
    if (w) {
      w.next = value
      return
    }
    const mine: { next: V | null } = { next: null }
    waiting.set(of, mine)
    tell(of, value)
    setTimeout(() => {
      waiting.delete(of)
      if (mine.next !== null) say(of, mine.next)
    }, ms)
  }
}

/** null: not something this page's watcher could have said. */
export function underFrom(payload: string): Under | null {
  if (payload.length > longest.link * 7) return null
  try {
    const said: unknown = JSON.parse(payload)
    if (!Array.isArray(said)) return null
    const [cursor, link] = said
    return {
      cursor: cursors.find((c) => c === cursor) ?? 'default',
      link: typeof link === 'string' && link ? plain(link, longest.link) : null,
    }
  } catch {
    return null
  }
}
