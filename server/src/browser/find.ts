/** Finding text in a page and in the frames on it, marked with the browser's own highlights: the page's content is not touched. */

import { type FindStep, type Found, mostFound } from '../core/browse-view'
import { type Frame, type FrameId, type Frames, maxFrames, type Session } from './frames'

/** A page may be made to keep this busy. */
const frameMs = 2_000
const allMs = 6_000

const inPage = `(() => {
  const g = globalThis.ainaFind ??= { ranges: [], sheet: null }
  const block = new Map()
  const blockOf = (el) => {
    let b = block.get(el)
    if (b === undefined) { b = !el.parentElement || !/^(inline|contents|ruby)/.test(getComputedStyle(el).display) ? el : blockOf(el.parentElement); block.set(el, b) }
    return b
  }
  const shows = new Map()
  const shown = (el) => {
    let s = shows.get(el)
    if (s === undefined) { s = !/^(textarea|script|style|noscript|option)$/.test(el.localName) && el.checkVisibility({ visibilityProperty: true }); shows.set(el, s) }
    return s
  }
  const clear = () => { CSS.highlights.delete('found'); CSS.highlights.delete('found-now'); if (g.sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== g.sheet); g.sheet = null }
  return {
    mark(words, most) {
      clear(); g.ranges = []
      if (!document.body) return { count: 0, first: 0 }
      const nodes = [], starts = []
      let text = '', before = null
      const walk = document.createTreeWalker(document.body, 5)
      for (let n = walk.nextNode(); n && text.length < 5e6; n = walk.nextNode()) {
        if (n.nodeType === 1) { if (n.localName === 'br') text += '\\0'; continue }
        if (!shown(n.parentElement)) continue
        const b = blockOf(n.parentElement)
        if (b !== before) { text += '\\0'; before = b }
        nodes.push(n); starts.push(text.length); text += n.data
      }
      const re = new RegExp(words.trim().split(/\\s+/).map((w) => w.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&')).join('\\\\s+'), 'gi')
      let i = 0
      for (const m of text.matchAll(re)) {
        if (!m[0] || g.ranges.length >= most) break
        const place = (at) => { while (i + 1 < nodes.length && starts[i + 1] <= at) i++; return [nodes[i], at - starts[i]] }
        const r = document.createRange()
        r.setStart(...place(m.index)); const [n, at] = place(m.index + m[0].length - 1); r.setEnd(n, at + 1)
        g.ranges.push(r)
      }
      if (!g.ranges.length) return { count: 0, first: 0 }
      g.sheet = new CSSStyleSheet()
      g.sheet.replaceSync('::highlight(found) { background-color: #ffe14d; color: #000 } ::highlight(found-now) { background-color: #ff9632; color: #000 }')
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, g.sheet]
      CSS.highlights.set('found', new Highlight(...g.ranges))
      const first = g.ranges.findIndex((r) => r.getBoundingClientRect().bottom > 0)
      return { count: g.ranges.length, first: Math.max(0, first) }
    },
    show(i) {
      const r = g.ranges[i]
      if (!r) { CSS.highlights.delete('found-now'); return }
      const now = new Highlight(r); now.priority = 1
      CSS.highlights.set('found-now', now)
      const b = r.getBoundingClientRect(), el = r.startContainer.parentElement
      if (b.top < 0 || b.left < 0 || b.bottom > innerHeight || b.right > innerWidth || parent !== self) el?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      g.now = r
    },
    end() {
      clear()
      if (g.now) { const s = getSelection(); s?.removeAllRanges(); s?.addRange(g.now); g.left = true }
      g.ranges = []; g.now = null
    },
    wipe() {
      clear()
      if (g.left) getSelection()?.removeAllRanges()
      g.ranges = []; g.now = null; g.left = false
    },
  }
})()`

type Marked = { readonly frame: { readonly id: FrameId; readonly session: Session }; readonly count: number }

export function createFind(frames: Frames) {
  let words = ''
  let marked: readonly Marked[] = []
  /** Counted from 0, over all frames. */
  let now = 0
  /** Typing goes faster than looking: what an older call finds is not shown. */
  let turn = 0

  const run = async (f: Marked['frame'], what: string) =>
    frames.evaluate(f, `${inPage}.${what}`, frameMs).catch(() => undefined)
  const total = () => marked.reduce((n, m) => n + m.count, 0)
  const result = (): Found => ({ at: marked.length ? now + 1 : 0, count: total() })

  async function show(i: number) {
    const before = now
    now = i
    const at = (n: number) => {
      let left = n
      for (const m of marked) {
        if (left < m.count) return { frame: m.frame, index: left }
        left -= m.count
      }
      return null
    }
    const [from, to] = [at(before), at(i)]
    if (from && from.frame.id !== to?.frame.id) await run(from.frame, 'show(-1)')
    if (to) await run(to.frame, `show(${to.index})`)
  }

  async function first(text: string): Promise<Found> {
    const mine = ++turn
    const old = marked
    words = text
    marked = []
    now = 0
    const until = Date.now() + allMs
    const all: readonly Frame[] = text.trim() ? (await frames.list()).slice(0, maxFrames) : []
    for (const m of old) if (!all.some((f) => f.id === m.frame.id)) await run(m.frame, 'end()')
    const found: Marked[] = []
    let start = 0
    let left: number = mostFound
    for (const f of all) {
      if (turn !== mine || Date.now() > until) break
      const r = await run(f, `mark(${JSON.stringify(text)}, ${left})`)
      const [count, at] = [countIn(r, 'count', left), countIn(r, 'first', left)]
      if (!count) continue
      if (!found.length) start = Math.min(at, count - 1)
      found.push({ frame: { id: f.id, session: f.session }, count })
      left -= count
    }
    if (turn !== mine) return result()
    marked = found
    if (found.length) await show(start)
    return result()
  }

  return {
    async step(text: string, step: FindStep): Promise<Found> {
      if (step === 'stop') {
        turn++
        const old = marked
        marked = []
        words = ''
        for (const m of old) await run(m.frame, 'end()')
        return result()
      }
      if (step === 'first' || text !== words || !marked.length) return first(text)
      const n = total()
      await show((now + (step === 'next' ? 1 : n - 1)) % n)
      return result()
    },
    /** Leaves nothing of what was looked for on the page, not even selected. Also what is being marked right now. */
    async wipe() {
      turn++
      marked = []
      words = ''
      const all = await frames.list().catch(() => [])
      await Promise.all(all.map((f) => run(f, 'wipe()')))
    },
    /** A document is gone, and the marks in it. */
    forget() {
      turn++
      marked = []
      words = ''
    },
  }
}

/** A page answers with numbers, and only with ones that make sense. */
function countIn(r: unknown, key: string, most: number): number {
  const n: unknown = typeof r === 'object' && r !== null ? Reflect.get(r, key) : 0
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? Math.min(n, most) : 0
}
