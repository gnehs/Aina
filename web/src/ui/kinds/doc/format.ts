/**
 * What the buttons over the Markdown editor do to its text (decision 47): only what a doc can store. Plain
 * text in, the changes and where the selection is after them out.
 */

export type Edit = { start: number; end: number; put: string }
export type Box = { text: string; start: number; end: number }
export type Formatted = { edits: readonly Edit[]; selection: readonly [number, number] }
/** The words put where the person has not typed any, in their language. */
export type Words = {
  bold: string
  italic: string
  strike: string
  code: string
  link: string
  url: string
  column: (n: number) => string
}
export type Format = (box: Box, words: Words) => Formatted

/** What a line begins with that says what kind of block it is, after its indent. */
const MARKERS = {
  heading: /^#{1,6}(?:[ \t]+|$)/,
  quote: /^>[ \t]?/,
  check: /^[-+*][ \t]+\[[ xX]\](?:[ \t]+|$)/,
  bullet: /^[-+*](?:[ \t]+|$)/,
  numbered: /^\d{1,9}[.)](?:[ \t]+|$)/,
} as const
type Kind = keyof typeof MARKERS

function markerOf(line: string) {
  const indent = /^[ \t]*/.exec(line)?.[0] ?? ''
  const rest = line.slice(indent.length)
  for (const kind of Object.keys(MARKERS) as Kind[]) {
    const marker = MARKERS[kind].exec(rest)?.[0]
    if (marker !== undefined) return { indent, marker, kind }
  }
  return { indent, marker: '', kind: null }
}

const lineStart = (text: string, at: number) => (at ? text.lastIndexOf('\n', at - 1) + 1 : 0)
const lineEnd = (text: string, at: number) => {
  const found = text.indexOf('\n', at)
  return found < 0 ? text.length : found
}

/** The lines the selection touches, each with where it begins. One it only ends in front of is not one. */
function touched({ text, start, end }: Box) {
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end
  const from = lineStart(text, start)
  let at = from
  return text
    .slice(from, lineEnd(text, last))
    .split('\n')
    .map((line) => {
      const found = { at, line }
      at += line.length + 1
      return found
    })
}

/** Where a place is after the edits, which are in order and apart: after what was put where it stood. */
function moved(edits: readonly Edit[], place: number) {
  let by = 0
  for (const { start, end, put } of edits) {
    if (place < start) break
    if (place < end) return start + by + put.length
    by += put.length - (end - start)
  }
  return place + by
}

/** Gives every line that has words the marker `next` says, over whatever marker it had. */
function marked(box: Box, next: (nth: number, indent: string) => string): Formatted {
  const all = touched(box)
  const filled = all.filter((l) => l.line.trim() !== '')
  // On an empty line, the marker is what the person starts with.
  const lines = filled.length ? filled : all.slice(0, 1)
  const edits = lines.map(({ at, line }, i) => {
    const { indent, marker } = markerOf(line)
    const start = at + indent.length
    return { start, end: start + marker.length, put: next(i, indent) }
  })
  return { edits, selection: [moved(edits, box.start), moved(edits, box.end)] }
}

const firstOf = (box: Box) => markerOf((touched(box).find((l) => l.line.trim() !== '') ?? { line: '' }).line)
const allAre = (box: Box, kind: Kind) => {
  const lines = touched(box).filter((l) => l.line.trim() !== '')
  return lines.length > 0 && lines.every((l) => markerOf(l.line).kind === kind)
}

const lines =
  (kind: 'quote' | 'bullet' | 'check', put: string): Format =>
  (box) => {
    const off = allAre(box, kind)
    return marked(box, () => (off ? '' : put))
  }

const numbered: Format = (box) => {
  if (allAre(box, 'numbered')) return marked(box, () => '')
  // Each depth counts on its own, and starts again under a new item above it.
  const counts: { depth: number; n: number }[] = []
  return marked(box, (_, indent) => {
    while ((counts.at(-1)?.depth ?? -1) > indent.length) counts.pop()
    let here = counts.at(-1)
    if (here?.depth !== indent.length) {
      here = { depth: indent.length, n: 0 }
      counts.push(here)
    }
    here.n++
    return `${here.n}. `
  })
}

/** None, then the second level, the third, the first, and none again. */
const heading: Format = (box) => {
  const { kind, marker } = firstOf(box)
  const level = kind === 'heading' ? marker.trimEnd().length : 0
  const next = level === 0 ? '## ' : level === 2 ? '### ' : level === 3 ? '# ' : ''
  return marked(box, () => next)
}

/** How many of `sign` stand in a row at the end of `text`, and at its beginning. */
const runBefore = (text: string, sign: string) => text.length - text.replace(new RegExp(`\\${sign}+$`), '').length
const runAfter = (text: string, sign: string) => text.length - text.replace(new RegExp(`^\\${sign}+`), '').length

/** The words of each selected line, without its marker and without the spaces at the ends. */
function words(box: Box): [number, number][] {
  return touched(box).flatMap(({ at, line }) => {
    const { indent, marker } = markerOf(line)
    let from = Math.max(box.start, at + indent.length + marker.length)
    let to = Math.min(box.end, at + line.length)
    while (from < to && /\s/.test(box.text[from] as string)) from++
    while (to > from && /\s/.test(box.text[to - 1] as string)) to--
    return from < to ? [[from, to] as [number, number]] : []
  })
}

/** What one span has around it, and how to take it off or put it on. */
type Wrapping = { has: boolean; off: () => Edit[]; on: () => Edit[]; core: [number, number] }

/** `**`, `*` or `~~`. Stars of both kinds share a row: an odd number of them holds italics, two or more bold. */
function emphasis(text: string, [from, to]: [number, number], mark: string): Wrapping {
  const sign = mark[0] as string
  // The signs inside the selection and the ones just outside it are the same row.
  let [a, b] = [from, to]
  while (a < b && text[a] === sign) a++
  while (b > a && text[b - 1] === sign) b--
  const run = Math.min(runBefore(text.slice(0, a), sign), runAfter(text.slice(b), sign))
  return {
    has: mark === '*' ? run % 2 === 1 : run >= mark.length,
    off: () => [
      { start: a - mark.length, end: a, put: '' },
      { start: b, end: b + mark.length, put: '' },
    ],
    on: () => [
      { start: a, end: a, put: mark },
      { start: b, end: b, put: mark },
    ],
    core: [a, b],
  }
}

/** Code takes a longer row of backticks than any among its words, with a space where one is at an end. */
function code(text: string, [from, to]: [number, number]): Wrapping {
  const inside = /^(`+)( ?)([\s\S]*?)\2\1$/.exec(text.slice(from, to))
  if (inside) {
    const side = (inside[1] as string).length + (inside[2] as string).length
    const off = () => [
      { start: from, end: from + side, put: '' },
      { start: to - side, end: to, put: '' },
    ]
    return { has: true, off, on: () => [], core: [from + side, to - side] }
  }
  const before = /(`+) ?$/.exec(text.slice(0, from))
  const after = /^ ?(`+)/.exec(text.slice(to))
  const words = text.slice(from, to)
  const fence = '`'.repeat(Math.max(0, ...(words.match(/`+/g) ?? []).map((r) => r.length)) + 1)
  const pad = words.startsWith('`') || words.endsWith('`') ? ' ' : ''
  return {
    has: !!before && !!after && before[1] === after[1],
    off: () => [
      { start: from - (before?.[0].length ?? 0), end: from, put: '' },
      { start: to, end: to + (after?.[0].length ?? 0), put: '' },
    ],
    on: () => [
      { start: from, end: from, put: fence + pad },
      { start: to, end: to, put: pad + fence },
    ],
    core: [from, to],
  }
}

const MARKS = { bold: '**', italic: '*', strike: '~~', code: '`' } as const

/**
 * Puts the mark around the words of each selected line, or takes it off when all of them have it. With nothing
 * selected it puts words to type over, which go with the mark when the command is pressed on them again.
 */
function inline(name: keyof typeof MARKS): Format {
  const mark = MARKS[name]
  return (box, say) => {
    const wrap = (span: [number, number]) => (mark === '`' ? code(box.text, span) : emphasis(box.text, span, mark))
    if (box.start === box.end) {
      // An empty pair left around the cursor is taken away. A new one is never empty: on a line of its own,
      // `****` is a divider and `~~~~` opens a code block.
      const at = box.start
      const sign = mark[0] as string
      const run = Math.min(runBefore(box.text.slice(0, at), sign), runAfter(box.text.slice(at), sign))
      const has = mark === '*' ? run % 2 === 1 : run >= mark.length
      if (has)
        return {
          edits: [{ start: at - mark.length, end: at + mark.length, put: '' }],
          selection: [at - mark.length, at - mark.length],
        }
      const inside = at + mark.length
      return {
        edits: [{ start: at, end: at, put: mark + say[name] + mark }],
        selection: [inside, inside + say[name].length],
      }
    }
    const [from, to] = [box.start - mark.length, box.end + mark.length]
    const untouched =
      box.text.slice(from, to) === mark + say[name] + mark &&
      box.text.slice(box.start, box.end) === say[name] &&
      box.text[from - 1] !== mark[0] &&
      box.text[to] !== mark[0]
    if (untouched) return { edits: [{ start: from, end: to, put: '' }], selection: [from, from] }
    const all = words(box).map(wrap)
    if (!all.length) return { edits: [], selection: [box.start, box.end] }
    const off = all.every((w) => w.has)
    const edits = all.flatMap((w) => (off ? w.off() : w.has ? [] : w.on()))
    const [first, last] = [(all[0] as Wrapping).core[0], (all.at(-1) as Wrapping).core[1]]
    // The end stays in front of what is put right after the words.
    return { edits, selection: [moved(edits, first), moved(edits, last - 1) + 1] }
  }
}

const link: Format = (box, say) => {
  const [span] = words(box)
  const [from, to] = span ?? [box.start, box.start]
  const chosen = box.text.slice(from, to)
  const address = /^https?:\/\/\S+$/.test(chosen)
  // A link with no words is dropped by the parser, so there are always some.
  const label = address || !chosen ? say.link : chosen
  const to_ = address ? chosen : say.url
  const put = `[${label}](${to_})`
  const select: [number, number] =
    address || !chosen
      ? [from + 1, from + 1 + label.length]
      : [from + label.length + 3, from + label.length + 3 + to_.length]
  return { edits: [{ start: from, end: to, put }], selection: select }
}

/** Puts a block of its own in place of `from`–`to`, with exactly one empty line on each side that has text. */
function block(text: string, [from, to]: [number, number], made: string, open: boolean) {
  const above = text.slice(0, from).replace(/\n+$/, '')
  const below = text.slice(to).replace(/^\n+/, '')
  const before = above ? '\n\n' : ''
  // With nothing below and nothing to fill in, an empty line to go on typing on.
  const after = below ? '\n\n' : open ? '\n\n' : ''
  const at = above.length + before.length
  return {
    edit: { start: above.length, end: text.length - below.length, put: before + made + after },
    at,
    next: at + made.length + after.length,
  }
}

/** Where a new block goes: in place of an empty line, else after the line the selection ends in. */
function below({ text, end }: Box): [number, number] {
  const [from, to] = [lineStart(text, end), lineEnd(text, end)]
  return text.slice(from, to).trim() === '' ? [from, to] : [to, to]
}

const table: Format = (box, say) => {
  const made = `| ${say.column(1)} | ${say.column(2)} |\n| --- | --- |\n|  |  |`
  const { edit, at } = block(box.text, below(box), made, false)
  return { edits: [edit], selection: [at + 2, at + 2 + say.column(1).length] }
}

const divider: Format = (box) => {
  const { edit, next } = block(box.text, below(box), '---', true)
  return { edits: [edit], selection: [next, next] }
}

const codeBlock: Format = (box) => {
  const span: [number, number] =
    box.start === box.end
      ? below(box)
      : [lineStart(box.text, box.start), lineEnd(box.text, touched(box).at(-1)?.at ?? box.end)]
  const inside = box.start === box.end ? '' : box.text.slice(...span)
  const longest = Math.max(2, ...(inside.match(/^[ \t]*`{3,}/gm) ?? []).map((r) => r.trim().length))
  const fence = '`'.repeat(longest + 1)
  const { edit, at } = block(box.text, span, `${fence}\n${inside}\n${fence}`, false)
  const first = at + fence.length + 1
  return { edits: [edit], selection: [first, first + inside.length] }
}

export const formats = {
  bold: inline('bold'),
  italic: inline('italic'),
  strike: inline('strike'),
  code: inline('code'),
  heading,
  quote: lines('quote', '> '),
  bullet: lines('bullet', '* '),
  numbered,
  check: lines('check', '* [ ] '),
  link,
  table,
  codeBlock,
  divider,
} satisfies Record<string, Format>
export type FormatName = keyof typeof formats

/** The edits as one, so that one ⌘Z takes them all back. */
export function together(text: string, edits: readonly Edit[]): Edit | null {
  const [first] = edits
  const last = edits.at(-1)
  if (!first || !last) return null
  let put = ''
  let at = first.start
  for (const e of edits) {
    put += text.slice(at, e.start) + e.put
    at = e.end
  }
  return { start: first.start, end: last.end, put }
}
