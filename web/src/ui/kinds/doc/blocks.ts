/**
 * Doc blocks as the client compares and sends them. The server stores each top-level block as JSON in
 * its own row (server/src/kinds/doc/blocks.ts says which shapes it takes); everything here is plain data
 * so the save and merge rules (sync.ts) can be read, and tested, without an editor.
 */

import { MAX_START } from '../../../../../server/src/kinds/doc/syntax'

export type Json = { readonly [key: string]: unknown }
export type Block = Json & { readonly id: string; readonly type: string }

/** Key-sorted JSON, so two blocks compare equal however their keys were ordered. */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

const LISTS = new Set(['bulletListItem', 'numberedListItem', 'checkListItem'])
export const isList = (b: { type: string }) => LISTS.has(b.type)

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** What no text of a doc may hold: every control character but tabs and line breaks. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out.
export const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

type Run = { readonly text: string; readonly styles: unknown; readonly href: string | null }

const runsOf = (content: readonly unknown[], href: string | null = null): Run[] =>
  content.filter(isObject).flatMap((c) =>
    c.type === 'link' && Array.isArray(c.content)
      ? runsOf(c.content, String(c.href))
      : String(c.text)
          .replace(CONTROL, '')
          .split(/(\n)/)
          .filter(Boolean)
          .map((text) => ({ text, styles: c.styles, href })),
  )

/**
 * Text cut into as few runs as say the same, which is how BlockNote gives back whatever it was handed: a
 * run without text goes, a line break looks like what is before it, and neighbours that look the same
 * become one. A stored block can be cut finer, and would otherwise count as changed by being opened.
 */
function joined(content: readonly unknown[]): unknown[] {
  const runs: Run[] = []
  for (const run of runsOf(content)) {
    const last = runs.at(-1)
    const { styles, href } = run.text === '\n' ? (last ?? { styles: {}, href: null }) : run
    if (last && last.href === href && stable(last.styles) === stable(styles))
      runs[runs.length - 1] = { ...last, text: last.text + run.text }
    else runs.push({ text: run.text, styles, href })
  }
  const out: unknown[] = []
  let link: { readonly href: string | null; readonly content: unknown[] } = { href: null, content: out }
  for (const { text, styles, href } of runs) {
    if (href !== link.href) {
      link = { href, content: href === null ? out : [] }
      if (href !== null) out.push({ type: 'link', ...link })
    }
    link.content.push({ type: 'text', text, styles })
  }
  return out
}

/**
 * The editor's block in the shape the server stores: BlockNote's own defaults that Markdown cannot say
 * (a heading's `isToggleable: false`, an image's display width) are left out, as the server's
 * Markdown parser leaves them out. Anything else the server refuses is refused there, with a reason.
 * A stored block goes through this as well, so that the two compare equal until someone types.
 */
export function normalize(raw: unknown): Block {
  const b: Record<string, unknown> = JSON.parse(JSON.stringify(raw))
  const props = isObject(b.props) ? { ...b.props } : {}
  if (b.type === 'heading' && props.isToggleable === false) delete props.isToggleable
  if (b.type === 'image') {
    if (props.showPreview === false) delete props.showPreview
  }
  if (b.type === 'table' && isObject(b.content)) {
    const content = { ...b.content }
    if (content.headerRows === undefined || content.headerRows === 0) delete content.headerRows
    if (content.headerCols === undefined || content.headerCols === 0) delete content.headerCols
    if (Array.isArray(content.rows)) {
      content.rows = content.rows.map((r: unknown) =>
        isObject(r) && Array.isArray(r.cells)
          ? {
              ...r,
              cells: r.cells.map((c: unknown) =>
                isObject(c) && Array.isArray(c.content) ? { ...c, content: joined(c.content) } : c,
              ),
            }
          : r,
      )
    }
    b.content = content
  } else if (Array.isArray(b.content)) b.content = joined(b.content)
  b.props = props
  b.children = Array.isArray(b.children) ? b.children.map(normalize) : []
  return b as Block
}

/** The trailing empty paragraph BlockNote always keeps for typing into; not content until typed in. */
export const isBlankParagraph = (b: Block) =>
  b.type === 'paragraph' &&
  Array.isArray(b.content) &&
  b.content.length === 0 &&
  Array.isArray(b.children) &&
  b.children.length === 0

/** Plain text of a block and its children, for showing two versions side by side. */
export function textOf(b: Block | null): string {
  if (!b) return ''
  const inline = (content: unknown): string =>
    Array.isArray(content)
      ? content
          .map((c: unknown) =>
            isObject(c)
              ? typeof c.text === 'string'
                ? c.text
                : Array.isArray(c.content)
                  ? inline(c.content)
                  : ''
              : '',
          )
          .join('')
      : ''
  let own = ''
  if (isObject(b.content) && Array.isArray(b.content.rows)) {
    own = b.content.rows
      .map((r: unknown) =>
        isObject(r) && Array.isArray(r.cells)
          ? r.cells.map((c: unknown) => (isObject(c) ? inline(c.content) : '')).join(' | ')
          : '',
      )
      .join('\n')
  } else own = inline(b.content)
  if (!own && isObject(b.props)) {
    const p = b.props
    own = b.type === 'embed' ? `aina://${p.kind}/${p.target}` : typeof p.url === 'string' ? p.url : ''
  }
  const kids = Array.isArray(b.children) ? (b.children as Block[]).map(textOf).filter(Boolean) : []
  return [own, ...kids].join('\n')
}

const DEFAULT_PROPS: Record<string, string> = {
  textColor: 'default',
  backgroundColor: 'default',
  textAlignment: 'left',
}

function plainProps(props: unknown): { props: unknown; changed: boolean } {
  if (!isObject(props)) return { props, changed: false }
  let changed = false
  const out: Record<string, unknown> = { ...props }
  for (const [k, v] of Object.entries(DEFAULT_PROPS)) {
    if (k in out && out[k] !== v) {
      out[k] = v
      changed = true
    }
  }
  return { props: out, changed }
}

const EMPTY_PROPS = { colspan: 1, rowspan: 1, ...DEFAULT_PROPS }

/**
 * A table with every cell by itself and no widths: a pasted table may have merged cells, column widths or
 * a header column, none of which Markdown can write. A merged cell's words stay in its first place.
 */
function plainTable(content: Record<string, unknown> & { rows: unknown[] }): Record<string, unknown> {
  const rows = content.rows.filter(isObject)
  const grid: unknown[][] = rows.map(() => [])
  for (const [r, row] of rows.entries()) {
    let c = 0
    for (const cell of Array.isArray(row.cells) ? row.cells : []) {
      while (grid[r]?.[c]) c++
      const props = isObject(cell) && isObject(cell.props) ? cell.props : {}
      const down = Number(props.rowspan) || 1
      const across = Number(props.colspan) || 1
      for (let y = r; y < Math.min(rows.length, r + down); y++) {
        for (let x = c; x < c + across; x++) {
          const line = grid[y]
          if (!line) continue
          const own = y === r && x === c && isObject(cell)
          line[x] = own
            ? { ...cell, props: { ...(plainProps(props).props as object), colspan: 1, rowspan: 1 } }
            : { type: 'tableCell', content: [], props: { ...EMPTY_PROPS } }
        }
      }
      c += across
    }
  }
  const width = Math.max(0, ...grid.map((row) => row.length))
  const { headerCols: _, headerRows, ...rest } = content
  return {
    ...rest,
    columnWidths: Array.from({ length: width }, () => null),
    ...(headerRows ? { headerRows: 1 } : {}),
    rows: rows.map((row, r) => ({
      ...row,
      cells: Array.from(
        { length: width },
        (_, x) => grid[r]?.[x] ?? { type: 'tableCell', content: [], props: { ...EMPTY_PROPS } },
      ),
    })),
  }
}

/**
 * A numbered item whose number is no list's (`20261224. 聖誕夜`) as the line it was typed as. The server
 * takes no list that starts there, and refused the save of the whole doc.
 */
function dated(b: Block): Block {
  const start = b.type === 'numberedListItem' && isObject(b.props) ? Number(b.props.start) : 0
  if (!(start > MAX_START)) return b
  const words = { type: 'text', text: `${start}. `, styles: {} }
  return {
    ...b,
    type: 'paragraph',
    props: { ...DEFAULT_PROPS },
    content: joined([words, ...(Array.isArray(b.content) ? b.content : [])]),
  }
}

/** A block with colours, alignment and what a table cannot keep put back to plain; itself when it has none. */
function plain(b: Block): Block {
  const own = plainProps(b.props)
  let changed = own.changed
  let content = b.content
  if (isObject(b.content) && Array.isArray(b.content.rows)) {
    const table = plainTable({ ...b.content, rows: b.content.rows })
    if (stable(table) !== stable(b.content)) {
      content = table
      changed = true
    }
  }
  return changed ? { ...b, props: own.props, content } : b
}

/** Levels of list, the top one counted, and what an item may hold besides more items (decision 15-1). */
export const MAX_LIST_DEPTH = 6
export const NESTABLE: ReadonlySet<string> = new Set(['paragraph', 'codeBlock'])
const holds = (parent: Block, child: Block) => isList(parent) && (isList(child) || NESTABLE.has(child.type))

/**
 * The block as it can stand `depth` levels down, followed by what has to come out from under it: what it
 * may not hold, and what would be too deep.
 */
function fitted(b: Block, depth: number): Block[] {
  const p = plain(dated(b))
  const kids = Array.isArray(p.children) ? (p.children as Block[]) : []
  if (!kids.length) return [p]
  const inside: Block[] = []
  const after: Block[] = []
  for (const kid of kids) {
    for (const x of fitted(kid, depth + 1)) {
      // What follows something lifted out is lifted out with it, to keep the order.
      if (!after.length && depth < MAX_LIST_DEPTH && holds(p, x)) inside.push(x)
      else after.push(x)
    }
  }
  const same = !after.length && inside.every((x, i) => x === kids[i])
  return same ? [p] : [{ ...p, children: inside }, ...after]
}

/**
 * The document in shapes Markdown can hold, whatever a paste or a drag made of it: colours, alignment,
 * column widths and merged cells back to plain, and blocks nested where Markdown has no nesting lifted
 * out to follow. Returns the same array when nothing needed changing.
 */
export function coerce(doc: readonly Block[]): readonly Block[] {
  const out = doc.flatMap((b) => fitted(b, 1))
  return out.length === doc.length && out.every((b, i) => b === doc[i]) ? doc : out
}

/** An image kept in the project's library: `aina://file/<id>/<version>`, as server/src/kinds/doc/blocks.ts. */
const STORED_IMAGE = /^aina:\/\/file\/(fl_[0-9A-Z]{26})\/([1-9]\d{0,8})$/

export function parseStoredImage(url: string): { fileId: string; version: number } | null {
  const m = STORED_IMAGE.exec(url)
  return m?.[1] ? { fileId: m[1], version: Number(m[2]) } : null
}

export type PixelSize = { readonly naturalWidth?: number; readonly naturalHeight?: number }

export const imageBlockFor = (id: string, fileId: string, version: number, size: PixelSize): Block => ({
  id,
  type: 'image',
  props: {
    textAlignment: 'left',
    backgroundColor: 'default',
    name: '',
    url: `aina://file/${fileId}/${version}`,
    caption: '',
    ...size,
  },
  children: [],
})

export const databaseBlockFor = (id: string, target: string, view: string): Block => ({
  id,
  type: 'embed',
  props: { kind: 'database', target, view },
  children: [],
})

/** `block` put after the block `after`, or in its place when that is an empty line; at the end without one. */
export function insertedAfter(doc: readonly Block[], after: string | null, block: Block): Block[] {
  const at = doc.findIndex((b) => b.id === after)
  const found = doc[at]
  if (found) return doc.toSpliced(isBlankParagraph(found) ? at : at + 1, isBlankParagraph(found) ? 1 : 0, block)
  const last = doc.at(-1)
  return doc.toSpliced(last && isBlankParagraph(last) ? doc.length - 1 : doc.length, 0, block)
}

const imageUrl = (b: Block) => (b.type === 'image' && isObject(b.props) ? String(b.props.url ?? '') : null)
export const imageUrls = (doc: Iterable<Block>): Set<string> => new Set([...doc].flatMap((b) => imageUrl(b) ?? []))

/** What stands where a picture was: its words, as a link when there is an address to go to. */
function inWords(b: Block, props: Record<string, unknown>, href: string | null): Block {
  const words = String(props.name || props.caption || href || '').slice(0, 500)
  const run = words ? [{ type: 'text', text: words, styles: {} }] : []
  return {
    id: b.id,
    type: 'paragraph',
    props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
    content: href ? [{ type: 'link', href, content: run }] : run,
    children: [],
  }
}

/** Each picture `take` answers for, in its words instead. Returns the same array when none. */
function pictured(doc: readonly Block[], take: (url: string) => { href: string | null } | null): readonly Block[] {
  let changed = false
  const out = doc.map((b): Block => {
    const url = imageUrl(b)
    const taken = url === null ? null : take(url)
    if (!taken) return b
    changed = true
    return inWords(b, isObject(b.props) ? b.props : {}, taken.href)
  })
  return changed ? out : doc
}

/**
 * A picture pasted from another site becomes a link to it, or goes when there is nothing to link to: a doc
 * shows pictures of the library only, and the server refuses any other.
 */
export const linkedExternal = (doc: readonly Block[]): readonly Block[] =>
  pictured(doc, (url) => {
    if (parseStoredImage(url)) return null
    const web = /^https?:\/\/\S+$/i.test(url) && url.length <= 2000 && !url.includes('\\')
    return { href: web ? url : null }
  })

/** A picture this project's library does not have (`missing`) is left as its words, so the doc still saves. */
export const droppedPictures = (doc: readonly Block[], missing: ReadonlySet<string>): readonly Block[] =>
  pictured(doc, (url) => (missing.has(url) ? { href: null } : null))
