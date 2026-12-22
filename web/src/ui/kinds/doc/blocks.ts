/**
 * Doc blocks as the client compares and sends them. The server stores each top-level block as JSON in
 * its own row (server/src/kinds/doc/blocks.ts says which shapes it takes); everything here is plain data
 * so the save and merge rules (sync.ts) can be read, and tested, without an editor.
 */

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

/**
 * The editor's block in the shape the server stores: BlockNote's own defaults that Markdown cannot say
 * (a heading's `isToggleable: false`, an image's display width) are left out, as the server's
 * Markdown parser leaves them out. Anything else the server refuses is refused there, with a reason.
 */
export function normalize(raw: unknown): Block {
  const b: Record<string, unknown> = JSON.parse(JSON.stringify(raw))
  const props = isObject(b.props) ? { ...b.props } : {}
  if (b.type === 'heading' && props.isToggleable === false) delete props.isToggleable
  if (b.type === 'image') {
    delete props.previewWidth
    if (props.showPreview === false) delete props.showPreview
  }
  if (b.type === 'table' && isObject(b.content)) {
    const content = { ...b.content }
    if (content.headerRows === undefined || content.headerRows === 0) delete content.headerRows
    if (content.headerCols === undefined || content.headerCols === 0) delete content.headerCols
    b.content = content
  }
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

/** A block with colours and alignment put back to plain, or the same block when it has none. */
function plain(b: Block): Block {
  const own = plainProps(b.props)
  let changed = own.changed
  let content = b.content
  if (isObject(b.content) && Array.isArray(b.content.rows)) {
    const rows = b.content.rows.map((r: unknown) => {
      if (!isObject(r) || !Array.isArray(r.cells)) return r
      return {
        ...r,
        cells: r.cells.map((c: unknown) => {
          if (!isObject(c)) return c
          const p = plainProps(c.props)
          changed ||= p.changed
          return { ...c, props: p.props }
        }),
      }
    })
    content = { ...b.content, rows }
  }
  const kids = Array.isArray(b.children) ? (b.children as Block[]) : []
  const children = kids.map(plain)
  if (children.some((c, i) => c !== kids[i])) changed = true
  return changed ? { ...b, props: own.props, content, children } : b
}

/**
 * The document in shapes Markdown can hold: colours and alignment (which can arrive by paste) back to
 * plain, and blocks nested under something other than a list item lifted out to follow it. Returns the
 * same array when nothing needed changing.
 */
export function coerce(doc: readonly Block[]): readonly Block[] {
  let changed = false
  const out: Block[] = []
  for (const b of doc) {
    const p = plain(b)
    const kids = Array.isArray(p.children) ? (p.children as Block[]) : []
    if (!isList(p) && kids.length) {
      out.push({ ...p, children: [] }, ...coerce(kids))
      changed = true
    } else {
      out.push(p)
      if (p !== b) changed = true
    }
  }
  return changed ? out : doc
}
