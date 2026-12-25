/**
 * The Markdown editor's text and the doc's blocks, kept as one (decision 47). The text is cut at its
 * blank lines into pieces, and each piece remembers the blocks it stands for. A piece nobody touched
 * keeps those very blocks, so what Markdown cannot write (a space at a paragraph's end, an empty
 * paragraph) is only ever lost where someone types. Plain data: the parser and the exporter come in.
 */
import { align } from '../../../../../server/src/kinds/doc/agent-edit'
import { closesFence, fenceOf, lossOf, parsedPlainly, withRows } from '../../../../../server/src/kinds/doc/parsing'
import { documentMarkdown, numberOf, renumbered, type TitleOf } from '../../../../../server/src/kinds/doc/serialize'
import { type DocBlock, isDocBlock } from '../../../../../server/src/kinds/doc/shape'
import { newId } from '../../new-id'
import { type Block, CONTROL, coerce, isBlankParagraph, isList, normalize, stable } from './blocks'

export type Codec = {
  /** The Markdown a block is stored with (serialize.ts, `blockMarkdown`). */
  markdownOf(block: Block): string
  /** What the parser makes of Markdown, in Aina's terms (parsing.ts, `ainaShape`). */
  parse(markdown: string): readonly unknown[]
  titleOf: TitleOf
}

export type Piece = {
  /** The blank lines before it. */
  readonly gap: string
  readonly source: string
  readonly blocks: readonly Block[]
  /** What in it could not be read as Markdown and stands as the words it is, the first of it. */
  readonly literal: string | null
}
export type Source = { readonly pieces: readonly Piece[]; readonly tail: string }

export const textOf = ({ pieces, tail }: Source) => pieces.map((p) => p.gap + p.source).join('') + tail
export const blocksOf = ({ pieces }: Source): Block[] => pieces.flatMap((p) => p.blocks)

/** A stored block in the shape the shared serializer is typed for; the server checked it has that shape. */
const doc = (block: Block) => block as Block & DocBlock

const ITEM = /^(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/

type Part = { readonly gap: string; readonly source: string; readonly start: number }

/**
 * The text cut at blank lines, except inside a closed code fence and before a line indented under a list
 * item. A fence nobody closed yet ends at the next blank line, unlike in CommonMark: half-typed, it would
 * otherwise turn the rest of the doc into code and save it so.
 */
export function split(text: string): { parts: Part[]; tail: string } {
  const lines = text.split('\n')
  const starts: number[] = []
  let at = 0
  for (const line of lines) {
    starts.push(at)
    at += line.length + 1
  }
  const blank = (i: number) => (lines[i] ?? '').trim() === ''
  const closing = (from: number) => {
    const fence = fenceOf(lines[from] ?? '')
    return fence ? lines.findIndex((line, i) => i > from && closesFence(line, fence)) : -1
  }
  const parts: Part[] = []
  let end = 0
  for (let i = 0; i < lines.length; i++) {
    if (blank(i)) continue
    const first = i
    let last = i
    for (let j = i; j < lines.length; j++) {
      if (blank(j)) {
        let next = j
        while (next < lines.length && blank(next)) next++
        if (next >= lines.length || !/^[ \t]/.test(lines[next] ?? '') || !ITEM.test(lines[first] ?? '')) break
        j = next
      }
      const close = closing(j)
      if (close >= 0) j = close
      last = j
    }
    const start = starts[first] ?? 0
    const stop = (starts[last] ?? 0) + (lines[last] ?? '').length
    parts.push({ gap: text.slice(end, start), source: text.slice(start, stop), start })
    end = stop
    i = last
  }
  return { parts, tail: text.slice(end) }
}

type Chunk = { readonly start: number; readonly end: number; readonly blocks: Block[]; readonly literal: string | null }

/** Blocks, each with where its Markdown sits in `text`, shared out to the pieces of that text. */
function grouped(text: string, chunks: readonly Chunk[]): Source {
  const { parts, tail } = split(text)
  if (!parts.length) {
    const blocks = chunks.flatMap((c) => c.blocks)
    return { pieces: blocks.length ? [{ gap: '', source: '', blocks, literal: null }] : [], tail: text }
  }
  const pieces: Piece[] = []
  let next = 0
  let open: { part: Part; end: number; blocks: Block[]; literal: string | null } | null = null
  const stop = (p: Part) => p.start + p.source.length
  const close = () => {
    if (!open) return
    pieces.push({
      gap: open.part.gap,
      source: text.slice(open.part.start, open.end),
      blocks: open.blocks,
      literal: open.literal,
    })
    open = null
  }
  const unshown: Block[] = []
  for (const chunk of chunks) {
    // A block that shows nothing goes with the piece before it.
    if (chunk.end === chunk.start) {
      if (open) open.blocks.push(...chunk.blocks)
      else unshown.push(...chunk.blocks)
      continue
    }
    if (!open || chunk.start >= open.end) {
      close()
      while (parts[next + 1] && chunk.start >= stop(parts[next] as Part)) next++
      const part = parts[next] as Part
      next++
      open = { part, end: stop(part), blocks: unshown.splice(0), literal: null }
    }
    // A block that runs over a cut takes the pieces it runs into.
    while (chunk.end > open.end && parts[next]) open.end = stop(parts[next++] as Part)
    open.blocks.push(...chunk.blocks)
    open.literal ??= chunk.literal
  }
  close()
  return { pieces, tail }
}

function written(blocks: readonly Block[], codec: Codec) {
  return documentMarkdown(
    blocks.map((b) => ({ block: doc(b), md: codec.markdownOf(b) })),
    codec.titleOf,
  )
}

export function fromBlocks(blocks: readonly Block[], codec: Codec): Source {
  const { markdown, spans } = written(blocks, codec)
  const chunks = blocks.map((b, i) => ({
    start: spans[i]?.start ?? 0,
    end: spans[i]?.end ?? 0,
    blocks: [b],
    literal: null,
  }))
  return grouped(markdown.replace(/\n$/, ''), chunks)
}

const PARAGRAPH = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }
const MAX_WORDS = 20_000

/** Text that is not Markdown a doc can hold, as paragraphs that say exactly it. */
function asWords(clean: string): Block[] {
  const out: Block[] = []
  for (let i = 0; i < clean.length; i += MAX_WORDS) {
    const text = clean.slice(i, i + MAX_WORDS)
    out.push({
      id: newId(),
      type: 'paragraph',
      props: { ...PARAGRAPH },
      content: [{ type: 'text', text, styles: {} }],
      children: [],
    })
  }
  return out
}

type Read = { readonly blocks: readonly Block[]; readonly literal: string | null }

/** What the parser makes of Markdown, or null when it would drop something or the server refuse it. */
function taken(source: string, codec: Codec): Block[] | null {
  try {
    const parsed = parsedPlainly(source, codec.parse)
      .map(normalize)
      .filter((b) => !isBlankParagraph(b))
    // A heading or a table under a list item, or a list too deep, goes where the editor would put it.
    const blocks = [...coerce(parsed)]
    return blocks.every(isDocBlock) && !lossOf(source, written(blocks, codec).markdown, blocks) ? blocks : null
  } catch {
    // Text the parser cannot take at all.
    return null
  }
}

/** Markdown that says exactly these words. */
const escaped = (words: string) => words.replace(/[!-/:-@[-`{-~]/g, '\\$&')
/** What makes a line an item or a quote, which it stays when its words are not Markdown. */
const MARKER = /^[ \t]*(?:>[ \t]?)*(?:(?:[-+*]|\d{1,6}[.)])[ \t]+(?:\[[ xX]\][ \t])?)?/
const LINK = /!?\[(?:\\.|[^\]\\\n])*\]\((?:\\.|[^()\\\n]|\([^()\n]*\))*\)/g

/**
 * The source with only what cannot be read escaped: the links that are to blame, or a table's cell, or a
 * line. The list or table around it stays one, also while the person is halfway through writing it.
 * `first` is the first of them.
 */
function mended(source: string, codec: Codec): { source: string; first: string | null } {
  let first: string | null = null
  const kept = (words: string) => {
    first ??= words.trim()
    return escaped(words)
  }
  const known = new Map<string, boolean>()
  const reads = (part: string) => {
    let ok = known.get(part)
    if (ok === undefined) {
      ok = part.trim() === '' || taken(part.trim(), codec) !== null
      known.set(part, ok)
    }
    return ok
  }
  const inWords = (part: string) => {
    if (reads(part)) return part
    const links = part.replace(LINK, (link) => (reads(link) ? link : kept(link)))
    return reads(links) ? links : kept(part)
  }
  const pipes = (cells: string[]) => cells.map((c) => inWords(c.replace(/\\\|/g, '|')).replace(/\|/g, '\\|'))
  const rows = new Set<string>()
  const tabled = withRows(source, (cells, width) => {
    // Cells beyond the header's have no place: they stand in the last one, as they were typed.
    if (cells.slice(width).some((c) => c !== '')) first ??= cells.slice(width).join(' | ')
    const own = [...cells.slice(0, width - 1), cells.slice(width - 1).join(' \\| ')]
    const row = `| ${pipes(own).join(' | ')} |`
    rows.add(row)
    return row
  }).split('\n')
  for (let i = 0; i < tabled.length; i++) {
    const line = tabled[i] ?? ''
    const fence = fenceOf(line)
    const end = fence ? tabled.findIndex((l, j) => j > i && closesFence(l, fence)) : -1
    if (fence) {
      if (end < 0) break
      i = end
    } else if (!rows.has(line) && !reads(line)) {
      const marker = MARKER.exec(line)?.[0] ?? ''
      tabled[i] = marker + inWords(line.slice(marker.length))
    }
  }
  return { source: tabled.join('\n'), first }
}

/** One piece as blocks. What the parser would drop or the server refuse stays as the words it is. */
export function read(source: string, codec: Codec): Read {
  const clean = source.replace(/\r\n?/g, '\n').replace(CONTROL, '')
  const whole = taken(clean, codec)
  if (whole) return { blocks: whole, literal: null }
  const { source: readable, first } = mended(clean, codec)
  const blocks = taken(readable, codec)
  return blocks ? { blocks, literal: first ?? clean } : { blocks: asWords(clean), literal: clean }
}

const childrenOf = (b: Block) => (Array.isArray(b.children) ? (b.children as Block[]) : [])

/** Two copies of a piece must not be two blocks with one id. */
function unique(blocks: readonly Block[], seen: Set<string>): Block[] {
  return blocks.map((b) => {
    const id = seen.has(b.id) ? newId() : b.id
    seen.add(id)
    const kids = childrenOf(b)
    const children = unique(kids, seen)
    return id === b.id && children.every((c, i) => c === kids[i]) ? b : { ...b, id, children }
  })
}

const isNumbered = (b: Block | undefined) => b?.type === 'numberedListItem'

/**
 * A piece cut further, one block each: the items of a list, a heading and the line right under it. So that
 * a change to one of them leaves the text of the others alone. The piece itself when that cannot be told.
 */
function cut(piece: Piece, codec: Codec): Piece[] {
  const shows = (b: Block) => codec.markdownOf(b) !== ''
  const shown = piece.blocks.filter(shows)
  if (shown.length < 2) return [piece]
  const lines = piece.source.split('\n')
  const starts = shown.every(isList) ? itemLines(lines) : blockLines(lines, shown, codec)
  if (starts?.length !== shown.length || starts[0] !== 0) return [piece]
  const units = starts.map((from, i) => ({
    gap: i ? '\n' : piece.gap,
    source: lines.slice(from, starts[i + 1]).join('\n'),
    blocks: [] as Block[],
    literal: piece.literal,
  }))
  let at = -1
  for (const b of piece.blocks) {
    if (shows(b)) at++
    units[Math.max(0, at)]?.blocks.push(b)
  }
  return units
}

/** Where each item of a list starts: at every marker that is not indented, outside of code. */
function itemLines(lines: readonly string[]): number[] {
  const starts: number[] = []
  for (let i = 0; i < lines.length; i++) {
    const fence = fenceOf(lines[i] ?? '')
    const close = fence ? lines.findIndex((line, j) => j > i && closesFence(line, fence)) : -1
    if (close >= 0) i = close
    else if (ITEM.test(lines[i] ?? '')) starts.push(i)
  }
  return starts
}

/** Past this many lines a piece of mixed blocks is not worth reading line by line. */
const MAX_LINES = 100

/** Where each block starts in lines that belong to different kinds of block: found by reading them. */
function blockLines(lines: readonly string[], shown: readonly Block[], codec: Codec): number[] | null {
  if (lines.length > MAX_LINES) return null
  const says = (b: Block) => (isNumbered(b) ? renumbered(codec.markdownOf(b), 1) : codec.markdownOf(b))
  const starts: number[] = []
  let from = 0
  for (const block of shown) {
    starts.push(from)
    let end = from
    do end++
    while (end <= lines.length && !same(read(lines.slice(from, end).join('\n'), codec).blocks))
    if (end > lines.length) return null
    from = end

    function same(blocks: readonly Block[]) {
      const [only, more] = blocks
      return !!only && !more && says(only) === says(block)
    }
  }
  return from === lines.length ? starts : null
}

/**
 * Where each block that shows something begins in the text, the items of a list one by one: what the preview
 * is scrolled by (decision 47).
 */
export function startsOf({ pieces }: Source, codec: Codec): { id: string; start: number }[] {
  const out: { id: string; start: number }[] = []
  let at = 0
  for (const piece of pieces) {
    at += piece.gap.length
    let unit = at
    const shows = (b: Block) => codec.markdownOf(b) !== ''
    // Only lists: finding where a heading ends and the line under it begins means parsing, too slow to scroll by.
    const list = piece.blocks.every((b) => isList(b) || !shows(b))
    for (const [i, u] of (list ? cut(piece, codec) : [piece]).entries()) {
      if (i) unit += u.gap.length
      const first = u.blocks.find(shows)
      if (first) out.push({ id: first.id, start: unit })
      unit += u.source.length
    }
    at += piece.source.length
  }
  return out
}

/** Pieces seen before, by their text: one cut out and put back is the same blocks again. */
export type Memory = Map<string, Read>
export function remember(memory: Memory, { pieces }: Source): void {
  for (const p of pieces) if (p.source) memory.set(p.source, p)
}

/**
 * The pieces with the blocks of every item nobody touched, found by its text. Read again it could come out
 * another way: an address typed as plain text in the doc editor would become a link.
 */
function unchangedIn(fresh: readonly Piece[], were: readonly Piece[], codec: Codec): Piece[] {
  // The number is not looked at: it changes with the items above.
  const keyOf = (u: Piece) => (isNumbered(u.blocks[0]) ? u.source.replace(/^\d+/, '1') : u.source)
  const had = new Map<string, Piece[]>()
  for (const u of were.flatMap((p) => cut(p, codec))) had.set(keyOf(u), [...(had.get(keyOf(u)) ?? []), u])
  return fresh.map((piece) => {
    if (!piece.blocks.length) return piece
    const units = cut(piece, codec).map((u) => {
      const was = had.get(keyOf(u))?.shift()
      const blocks = was?.blocks.filter((b) => codec.markdownOf(b) !== '')
      if (!blocks?.length) return u.blocks
      const [first, ...rest] = blocks as [Block, ...Block[]]
      if (!isNumbered(first)) return blocks
      const start = u.blocks[0] && startOf(u.blocks[0])
      if (start === startOf(first)) return blocks
      const { start: _, ...props } = first.props as { start?: number }
      return [{ ...first, props: start === undefined ? props : { ...props, start } }, ...rest]
    })
    return { ...piece, blocks: units.flat() }
  })
}

/** The blocks after the person made the text `text`. */
export function edited(source: Source, text: string, codec: Codec, memory: Memory = new Map()): Source {
  const { parts, tail } = split(text)
  const { pieces } = source
  let head = 0
  while (head < parts.length && head < pieces.length && parts[head]?.source === pieces[head]?.source) head++
  let back = 0
  while (
    back < parts.length - head &&
    back < pieces.length - head &&
    parts[parts.length - 1 - back]?.source === pieces[pieces.length - 1 - back]?.source
  )
    back++
  // An item's number comes from what is above it, so the first one below a change is read again.
  if (back && pieces[pieces.length - back]?.blocks[0]?.type === 'numberedListItem') back--

  const kept = (part: Part, piece: Piece | undefined): Piece => ({ ...(piece as Piece), gap: part.gap })
  const before = parts.slice(0, head).map((part, i) => kept(part, pieces[i]))
  const after = parts.slice(parts.length - back).map((part, i) => kept(part, pieces[pieces.length - back + i]))
  const changed = parts.slice(head, parts.length - back)
  const were = pieces.slice(head, pieces.length - back)
  const old = were.flatMap((p) => p.blocks)

  const fresh = unchangedIn(
    changed.map((part) => ({ ...(memory.get(part.source) ?? read(part.source, codec)), ...part })),
    were,
    codec,
  )
  const rendered = (b: Block) => ({ block: doc(b), md: codec.markdownOf(b) })
  const placed = align(
    old.map((b) => ({ block: doc(b), row: { md: codec.markdownOf(b) } })),
    fresh.flatMap((f) => f.blocks.map(rendered)),
    before.at(-1)?.blocks.at(-1)?.type === 'numberedListItem',
  )

  // What shows nothing was kept where it stood among the others; the rest is one for one with what was read.
  let part = 0
  let taken = 0
  const shares: Block[][] = changed.map(() => [])
  const loose: Block[] = []
  for (const p of placed) {
    const block: Block = p.block
    if (p.md !== '') {
      while (taken >= (fresh[part]?.blocks.length ?? 0) && part < changed.length - 1) {
        part++
        taken = 0
      }
      taken++
    }
    ;(shares[part] ?? loose).push(block)
  }
  const middle = changed.map((p, i): Piece => {
    return { gap: p.gap, source: p.source, blocks: shares[i] ?? [], literal: fresh[i]?.literal ?? null }
  })
  const seen = new Set<string>()
  const all = [...before, ...middle, ...after].map((p) => ({ ...p, blocks: unique(p.blocks, seen) }))
  if (loose.length) {
    const last = all.at(-1)
    if (last) all[all.length - 1] = { ...last, blocks: [...last.blocks, ...unique(loose, seen)] }
    else all.push({ gap: '', source: '', blocks: unique(loose, seen), literal: null })
  }
  return { pieces: all, tail }
}

/** The text after the doc became `next`, and where a place in the text before is now. */
export type Folded = { readonly source: Source; moved(offset: number): number }

/** Blank lines the person made beyond what stands between two blocks anyway. */
const isMade = (gap: string) => gap.split('\n').length > 3
const longer = (a: string, b: string) => (b.split('\n').length > a.split('\n').length ? b : a)

/**
 * Where `offset` in `was` is once it reads `now`: counted from the end that is still the same, of its own
 * line where the lines are as many. Under an item whose number grew a digit every line has moved.
 */
function within(was: string, now: string, offset: number): number {
  const [lines, others] = [was.split('\n'), now.split('\n')]
  if (lines.length > 1 && lines.length === others.length) {
    const line = was.slice(0, offset).split('\n').length - 1
    const before = (all: string[]) => all.slice(0, line).reduce((n, l) => n + l.length + 1, 0)
    return before(others) + within(lines[line] ?? '', others[line] ?? '', offset - before(lines))
  }
  let head = 0
  while (head < offset && was[head] === now[head]) head++
  if (head === offset) return offset
  let back = 0
  while (back < Math.min(was.length, now.length) - head && was.at(-1 - back) === now.at(-1 - back)) back++
  return now.length - Math.min(back, was.length - offset)
}

/**
 * The text after the doc became `next` without the person typing: someone else saved, or a clash was
 * settled. What stands for blocks that are as they were keeps every character the person typed, and so do
 * the blank lines they made; a place in the text is found again in its own words, or its own blank line.
 */
export function folded(source: Source, next: readonly Block[], codec: Codec): Folded {
  const shows = (b: Block) => codec.markdownOf(b) !== ''
  const now = new Map(next.map((b) => [b.id, stable(b)]))
  const order = new Map(next.filter(shows).map((b, i) => [b.id, i]))
  const [counted, recounted] = [numbersOf(blocksOf(source)), numbersOf(next)]
  /** Each item is written with its number, so a list that counts from elsewhere now is written item by item. */
  const recounts = (blocks: readonly Block[]) =>
    blocks.length > 1 && blocks.some((b) => counted.get(b.id) !== recounted.get(b.id))
  const units = source.pieces.flatMap((p) => {
    const blocks = p.blocks.filter(shows)
    const first = order.get(blocks[0]?.id ?? '') ?? 0
    const stands = blocks.every((b, i) => order.get(b.id) === first + i && now.get(b.id) === stable(b))
    return stands && !recounts(blocks) ? [p] : cut(p, codec)
  })
  const unitOf = new Map(units.flatMap((u, i) => u.blocks.filter(shows).map((b) => [b.id, i] as const)))

  type Item = { source: string; blocks: Block[]; literal: string | null; unit: number | null; kept: boolean }
  const items: Item[] = []
  const used = new Set<number>()
  let number: { type: string; number: number } | null = null
  for (let k = 0; k < next.length; ) {
    const b = next[k] as Block
    if (!shows(b)) {
      number = { type: b.type, number: 0 }
      items.push({ source: '', blocks: [b], literal: null, unit: null, kept: false })
      k++
      continue
    }
    const at = unitOf.get(b.id) ?? null
    const unit = at === null || used.has(at) ? undefined : units[at]
    const own = unit?.blocks.filter(shows) ?? []
    const end = unit?.source && !recounts(own) ? sameFrom(own, k) : null
    const blocks = end === null ? [b] : next.slice(k, end)
    const n = numberOf(doc(b), number)
    for (const x of blocks) number = { type: x.type, number: numberOf(doc(x), number) }
    k += blocks.length
    if (at !== null) used.add(at)
    if (unit && end !== null) {
      // A number that was right follows what is above it now; at the head of a list it is what is stored.
      const typed = Number(/^\d+/.exec(unit.source)?.[0])
      const follows = isNumbered(b) && typed !== n && (typed === counted.get(b.id) || n === (startOf(b) ?? 1))
      const words = follows ? renumbered(unit.source, n) : unit.source
      items.push({ source: words, blocks, literal: unit.literal, unit: at, kept: true })
      continue
    }
    const anew = written([b], codec).markdown.replace(/\n$/, '')
    items.push({ source: isNumbered(b) ? renumbered(anew, n) : anew, blocks, literal: null, unit: at, kept: false })
  }

  /** How far `next` goes on being these blocks from `k` on, with what shows nothing in between; null if it does not. */
  function sameFrom(blocks: readonly Block[], k: number): number | null {
    let at = k
    for (const [i, b] of blocks.entries()) {
      while (i && next[at] && !shows(next[at] as Block)) at++
      const there = next[at++]
      if (!there || there.id !== b.id || now.get(b.id) !== stable(b)) return null
    }
    return at
  }

  /** The blank lines the person made before a unit, or before those that went from in front of it. */
  const gapBefore = (i: number) => {
    let gap = units[i]?.gap ?? ''
    for (let g = i - 1; g >= 0 && !used.has(g); g--) gap = longer(gap, units[g]?.gap ?? '')
    return gap
  }

  let text = ''
  let prev: Item | null = null
  /** Where each unit's words are now, and the blank lines before them. */
  const spots = new Map<number, { gap: number; start: number; end: number }>()
  const chunks: Chunk[] = items.map((item) => {
    const gapAt = text.length
    const first = item.unit !== null && !spots.has(item.unit)
    if (item.source) {
      const own = first ? gapBefore(item.unit as number) : ''
      if (!prev) text += item.unit === 0 || isMade(own) ? own : ''
      else {
        const [a, b] = [prev.blocks.filter(shows).at(-1) as Block, item.blocks[0] as Block]
        const tight = isList(a) && isList(b) && isNumbered(a) === isNumbered(b)
        const stays = prev.unit === (item.unit ?? 0) - 1 && prev.kept && item.kept
        text += /\n[ \t]*\n/.test(own) || (own && stays) ? own : tight ? '\n' : '\n\n'
      }
      prev = item
    }
    const start = text.length
    text += item.source
    if (item.unit !== null) {
      const spot = spots.get(item.unit)
      if (spot) spot.end = text.length
      else spots.set(item.unit, { gap: gapAt, start, end: text.length })
    }
    return { start, end: text.length, blocks: item.blocks, literal: item.literal }
  })
  const body = text.length
  const last = Math.max(-1, ...used)
  const left = units.slice(last + 1).reduce((gap, u) => longer(gap, u.gap), '')
  if (isMade(left)) text += left
  const tail = text.length
  text += source.tail

  const moved = (offset: number): number => {
    let at = 0
    for (const [i, u] of units.entries()) {
      const start = at + u.gap.length
      const end = start + u.source.length
      const spot = spots.get(i)
      if (offset < start) {
        // On a blank line. One that went with the block below it is before the next block, or at the end.
        const to = [...spots].filter(([j]) => j >= i).sort(([a], [b]) => a - b)[0]?.[1]
        const [from, until] = to ? [to.gap, to.start] : [body, tail]
        return Math.min(from + offset - at, until)
      }
      if (offset <= end) {
        if (spot) return spot.start + within(u.source, text.slice(spot.start, spot.end), offset - start)
        return Math.max(0, ...[...spots].filter(([j]) => j < i).map(([, s]) => s.end))
      }
      at = end
    }
    return Math.min(text.length, tail + offset - at)
  }

  const { pieces, tail: rest } = grouped(text, chunks)
  // Whether the words that could not be read are still there.
  const again = (p: Piece) => (p.literal && p.blocks.length > 1 ? { ...p, literal: read(p.source, codec).literal } : p)
  return { source: { pieces: pieces.map(again), tail: rest }, moved }
}

const startOf = (b: Block) => (b.props as { start?: number }).start

/** The number each numbered item shows. */
function numbersOf(blocks: readonly Block[]): Map<string, number> {
  const out = new Map<string, number>()
  let prev: { type: string; number: number } | null = null
  for (const b of blocks) {
    prev = { type: b.type, number: numberOf(doc(b), prev) }
    out.set(b.id, prev.number)
  }
  return out
}

/** The span of the piece that holds the block, or null. */
export function spanOf({ pieces }: Source, blockId: string): { start: number; end: number } | null {
  let at = 0
  for (const p of pieces) {
    const start = at + p.gap.length
    at = start + p.source.length
    if (p.blocks.some((b) => b.id === blockId)) return { start, end: at }
  }
  return null
}

/** The top-level block the cursor at `offset` is in, or the one above it on a blank line. */
export function blockAt(source: Source, offset: number, codec: Codec): string | null {
  let at = 0
  let found: string | null = null
  for (const p of source.pieces) {
    if (found && offset < at + p.gap.length) break
    const units = offset > at + p.gap.length + p.source.length ? [p] : cut(p, codec)
    for (const u of units) {
      const start = at + u.gap.length
      at = start + u.source.length
      const shown = u.blocks.filter((b) => codec.markdownOf(b) !== '')
      if (!found || offset >= start) found = (shown.at(-1) ?? u.blocks.at(-1))?.id ?? found
    }
  }
  return found
}
