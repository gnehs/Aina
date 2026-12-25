/**
 * A picture of a page for an agent, without what was filled in for it (docs/decisions/65). What the page shows
 * is asked of Chromium, not of the document: that has also what styles add and what closed shadow roots hold. It is asked again after the picture, because a page goes on meanwhile.
 */
import type { Json } from './cdp'
import type { Frames, Place } from './frames'
import { BrowserFailure } from './protocol'
import { script, uncover } from './script'

const policy = {
  /** Each is a few requests. A page that says it more often than this is not worth a picture. */
  maxPieces: 300,
  tries: 4,
  /** For one frame to answer. */
  frameMs: 2_000,
} as const
/** Until what was covered is on its way to the picture, also in a frame that has a process of its own. One that does not show draws nothing. */
const painted = `new Promise((r) => { setTimeout(r, 250); requestAnimationFrame(() => requestAnimationFrame(r)) })`

type Rare<T> = { readonly index: readonly number[]; readonly value: readonly T[] }
type Shot = {
  readonly strings: readonly string[]
  readonly documents: readonly {
    readonly frameId: number
    readonly nodes: {
      readonly parentIndex: readonly number[]
      readonly nodeType: readonly number[]
      readonly nodeName: readonly number[]
      readonly nodeValue: readonly number[]
      readonly backendNodeId: readonly number[]
      /** Of each, names and values in turn. */
      readonly attributes: readonly (readonly number[])[]
      readonly textValue?: Rare<number>
      readonly inputValue?: Rare<number>
      readonly pseudoType?: Rare<number>
    }
    readonly layout: { readonly nodeIndex: readonly number[]; readonly text: readonly number[] }
  }[]
}
/** `whole`: all that can be covered is the element it is in. `value`: what a field holds, which has dots for it. */
type Piece = { readonly place: Place; readonly as: 'text' | 'value' | 'whole' }

/** What Chromium draws by itself is not among what it says it shows. These hold what the page gave it for that. */
const drawn = new Set(['placeholder', 'alt', 'label'])

/** Everything a page shows that has any of it, piece by piece. */
function piecesIn(shot: Shot, pattern: RegExp): Piece[] {
  const out = new Map<string, Piece>()
  const said = (i: number | undefined) => shot.strings[i ?? -1] ?? ''
  const has = (text: string) => text.search(pattern) !== -1
  for (const { frameId, nodes, layout } of shot.documents) {
    const parentOf = (n: number) => nodes.parentIndex[n] ?? -1
    const add = (n: number, as: Piece['as']) => {
      const place = { frame: said(frameId), node: nodes.backendNodeId[n] ?? 0 }
      out.set(`${place.frame}:${place.node}:${as}`, { place, as })
    }

    // Joined as it stands: a page may set each letter in a box of its own.
    let text = ''
    const starts: { readonly at: number; readonly node: number }[] = []
    layout.text.forEach((words, i) => {
      if (!said(words)) return
      starts.push({ at: text.length, node: layout.nodeIndex[i] ?? 0 })
      text += said(words)
    })
    const pseudo = new Set(nodes.pseudoType?.index)
    let i = 0
    for (const m of text.matchAll(pattern)) {
      while (i + 1 < starts.length && (starts[i + 1]?.at ?? 0) <= m.index) i++
      for (let j = i; j < starts.length && (starts[j]?.at ?? 0) < m.index + m[0].length; j++) {
        let node = starts[j]?.node ?? 0
        const plain = nodes.nodeType[node] === 3
        while (pseudo.has(node)) node = parentOf(node)
        add(node, plain ? 'text' : 'whole')
      }
    }

    for (const values of [nodes.inputValue, nodes.textValue]) {
      values?.index.forEach((n, k) => {
        if (has(said(values.value[k]))) add(n, 'value')
      })
    }
    nodes.attributes.forEach((pairs, n) => {
      if (pairs.some((name, k) => k % 2 === 0 && drawn.has(said(name)) && has(said(pairs[k + 1])))) add(n, 'whole')
    })
    nodes.nodeValue.forEach((value, n) => {
      if (nodes.nodeType[n] !== 3 || !has(said(value))) return
      for (let up = parentOf(n); up >= 0; up = parentOf(up)) {
        if (said(nodes.nodeName[up]) === 'SELECT') add(up, 'whole')
      }
    })
  }
  return [...out.values()]
}

/** `pattern`: null when there is no text to look for, only the fields in `sealed`. */
export async function covered<T>(
  page: { readonly frames: Frames; readonly send: (method: string, params?: Json, session?: string) => Promise<Json> },
  pattern: string | null,
  sealed: readonly Place[],
  picture: () => Promise<T>,
): Promise<T> {
  if (pattern === null && !sealed.length) return picture()
  const { frames } = page
  const word = `aina-${crypto.randomUUID()}`
  const looked = pattern === null ? null : new RegExp(pattern, 'giu')

  /** Whether anything showed that was not covered before. */
  async function cover(): Promise<boolean> {
    // A field that is gone shows nothing.
    const dotted = sealed.map((p) => frames.call<boolean>(p, script.dots).catch(() => false))
    let more = (await Promise.all(dotted)).includes(true)
    if (!looked) return more
    for (const session of frames.sessions()) {
      const shot = await page.send('DOMSnapshot.captureSnapshot', { computedStyles: [] }, session).catch(() => null)
      if (!shot) {
        // Of a frame that has gone meanwhile there is nothing to see. Of any other there may be.
        if (frames.sessions().includes(session)) throw new BrowserFailure('not_hidden')
        continue
      }
      const pieces = piecesIn(shot as Shot, looked)
      if (pieces.length > policy.maxPieces) throw new BrowserFailure('not_hidden')
      const by = { text: script.cover, value: script.dots, whole: script.hide }
      const done = pieces.map(({ place, as }) => frames.call<boolean>(place, by[as], [pattern, word]))
      // One that could not be covered counts as one more: it has gone, or the next look finds it again.
      for (const d of await Promise.allSettled(done)) if (d.status === 'rejected' || d.value) more = true
    }
    return more
  }
  const everywhere = async (expression: string, awaitPromise = false) => {
    const all = await frames.list()
    await Promise.all(
      all.map((f) => frames.evaluate(f, expression, policy.frameMs, awaitPromise).catch(() => undefined)),
    )
  }

  try {
    let more = await cover()
    for (let i = 0; i < policy.tries; i++) {
      if (more) await everywhere(painted, true)
      const taken = await picture()
      more = await cover()
      if (!more) return taken
    }
    throw new BrowserFailure('not_hidden')
  } finally {
    await everywhere(uncover)
  }
}
