/** Chromium's description of a value → the text the console shows for it. */
import type { Json } from './cdp'
import type { Piece } from './devtools-types'

export type RemoteObject = {
  readonly type: string
  readonly subtype?: string
  readonly className?: string
  readonly value?: unknown
  readonly unserializableValue?: string
  readonly description?: string
  readonly objectId?: string
  readonly preview?: Preview
}
type Preview = {
  readonly type: string
  readonly subtype?: string
  readonly description?: string
  readonly overflow: boolean
  readonly properties: readonly {
    readonly name: string
    readonly type: string
    readonly subtype?: string
    readonly value?: string
    readonly valuePreview?: Preview
  }[]
  readonly entries?: readonly { readonly key?: Preview; readonly value: Preview }[]
}

const list = (type: string | undefined) => type === 'array' || type === 'typedarray'
const quoted = (s: string) => `'${s}'`

/** `Object` and `Array(3)` say nothing in the middle of a line. */
const short = (type: string, subtype: string | undefined, said: string) => {
  if (type === 'string') return quoted(said)
  if (type === 'function') return 'ƒ'
  if (type === 'accessor') return '(…)'
  if (type === 'object' && said === 'Object') return '{…}'
  if (type === 'object' && subtype === 'null') return 'null'
  return said
}

function previewText(p: Preview): string {
  const said = p.description ?? ''
  if (p.type !== 'object') return short(p.type, p.subtype, said)
  if (p.subtype && !list(p.subtype) && !['map', 'set', 'weakmap', 'weakset'].includes(p.subtype)) return said
  const more = p.overflow ? ['…'] : []
  if (p.entries) {
    const inside = p.entries.map((e) => (e.key ? `${previewText(e.key)} => ` : '') + previewText(e.value))
    return `${said} {${[...inside, ...more].join(', ')}}`
  }
  const array = list(p.subtype)
  const inside = p.properties.map((x) => {
    const value = x.valuePreview ? previewText(x.valuePreview) : short(x.type, x.subtype, x.value ?? '')
    return array && /^\d+$/.test(x.name) ? value : `${x.name}: ${value}`
  })
  const body = [...inside, ...more].join(', ')
  if (array) return `${said.replace(/^Array/, '')} [${body}]`.trimStart()
  return `${said === 'Object' ? '' : `${said} `}{${body}}`
}

/** `top`: at the top of a console line, where text stands without quotes. */
export function pieceOf(o: RemoteObject, refOf: (o: RemoteObject) => number, top: boolean): Piece {
  const ref = o.objectId === undefined ? null : refOf(o)
  if (o.type === 'string') {
    const text = String(o.value ?? '')
    return top ? { text, kind: 'text', ref: null } : { text: quoted(text), kind: 'string', ref: null }
  }
  if (o.type === 'number' || o.type === 'bigint') {
    return { text: o.unserializableValue ?? String(o.value), kind: 'number', ref: null }
  }
  if (o.type === 'function') return { text: `ƒ ${firstLine(o.description ?? '')}`, kind: 'object', ref }
  if (o.type !== 'object') return { text: o.description ?? String(o.value), kind: 'word', ref: null }
  if (o.subtype === 'null') return { text: 'null', kind: 'word', ref: null }
  if (o.subtype === 'error') return { text: o.description ?? '', kind: 'error', ref }
  return { text: o.preview ? previewText(o.preview) : (o.description ?? ''), kind: 'object', ref }
}
const firstLine = (s: string) => {
  const line = s.split('\n', 1)[0] ?? ''
  return line.length > 100 ? `${line.slice(0, 100)}…` : line
}

/** The arguments of one console call as the pieces of its line: `%s` and its kin filled in, the rest after them. */
export function lineOf(args: readonly RemoteObject[], refOf: (o: RemoteObject) => number): Piece[] {
  const [first, ...rest] = args
  if (!first) return []
  const out: Piece[] = []
  const words = (text: string) => {
    if (text) out.push({ text, kind: 'text', ref: null })
  }
  if (first.type === 'string' && rest.length) {
    const format = String(first.value ?? '')
    let from = 0
    for (const m of format.matchAll(/%([sdifoOc%])/g)) {
      if (m[1] !== '%' && !rest.length) break
      words(format.slice(from, m.index))
      from = m.index + 2
      if (m[1] === '%') words('%')
      else {
        const arg = rest.shift()
        // Colors and sizes a page gives its own messages are not kept.
        if (arg && m[1] !== 'c') out.push(filledIn(arg, m[1] ?? '', refOf))
      }
    }
    words(format.slice(from))
  } else out.push(pieceOf(first, refOf, true))
  for (const arg of rest) {
    words(' ')
    out.push(pieceOf(arg, refOf, true))
  }
  return out
}
function filledIn(o: RemoteObject, as: string, refOf: (o: RemoteObject) => number): Piece {
  if (as === 'd' || as === 'i' || as === 'f') {
    const n =
      o.type === 'number' ? Number(o.value) : o.type === 'string' ? Number.parseFloat(String(o.value)) : Number.NaN
    return { text: String(as === 'f' ? n : Math.trunc(n)), kind: 'number', ref: null }
  }
  return pieceOf(o, refOf, true)
}

type CallFrame = {
  readonly functionName: string
  readonly url: string
  readonly lineNumber: number
  readonly columnNumber: number
}
/** Lines and columns count from 1, as editors and Chromium's own messages do. */
const place = (url: string, line: number, column: number) => `${url.slice(0, 500)}:${line + 1}:${column + 1}`

const longestStack = 12
const longestName = 200
export function stackOf(trace: unknown): string[] {
  const frames = (trace as { callFrames?: readonly CallFrame[] } | undefined)?.callFrames ?? []
  return frames
    .slice(0, longestStack)
    .map(
      (f) => `${f.functionName.slice(0, longestName) || '(anonymous)'} (${place(f.url, f.lineNumber, f.columnNumber)})`,
    )
}
export function sourceOf(at: Json, trace: unknown): string | null {
  const [top] = (trace as { callFrames?: readonly CallFrame[] } | undefined)?.callFrames ?? []
  if (top?.url) return place(top.url, top.lineNumber, top.columnNumber)
  return at.url ? place(String(at.url), Number(at.lineNumber ?? 0), Number(at.columnNumber ?? 0)) : null
}
