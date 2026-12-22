/**
 * Doc blocks as the client compares and sends them. The server stores each top-level block as JSON in
 * its own row (server/src/kinds/doc/blocks.ts says which shapes it takes); everything here is plain data
 * so the save and merge rules can be read, and tested, without an editor.
 */

export type Json = { readonly [key: string]: unknown }
export type Block = Json & { readonly id: string; readonly type: string }

/** What the server last confirmed for one block: its version and content. */
export type Known = { readonly rev: number; readonly block: Block; readonly key: string }

/** One entry of doc.put_blocks: new content, a new place (`after`), or both. */
export type Put = { blockId: string; content?: string; after?: string | null }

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

export const known = (rev: number, block: Block): Known => ({ rev, block, key: stable(block) })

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

/** Indices of a longest increasing run in `xs`: the blocks that kept their relative order. */
export function increasing(xs: readonly number[]): Set<number> {
  const tails: number[] = []
  const prev: number[] = new Array(xs.length).fill(-1)
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i] ?? 0
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if ((xs[tails[mid] ?? 0] ?? 0) < x) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) prev[i] = tails[lo - 1] ?? -1
    tails[lo] = i
  }
  const out = new Set<number>()
  for (let i = tails.at(-1) ?? -1; i >= 0; i = prev[i] ?? -1) out.add(i)
  return out
}

/** The blocks to send, leaving out the editor's trailing blank paragraph if the server never had it. */
export function contentOf(doc: readonly Block[], server: ReadonlyMap<string, Known>): Block[] {
  const last = doc.at(-1)
  return last && !server.has(last.id) && isBlankParagraph(last) ? doc.slice(0, -1) : [...doc]
}

/** Ids of the existing blocks that moved: those outside the longest run still in server order. */
export function movedIds(doc: readonly Block[], order: readonly string[]): Set<string> {
  const index = new Map(order.map((id, i) => [id, i]))
  const kept = doc.filter((b) => index.has(b.id))
  const stay = increasing(kept.map((b) => index.get(b.id) ?? 0))
  return new Set(kept.filter((_, i) => !stay.has(i)).map((b) => b.id))
}

/**
 * What one save sends: only blocks that are new, changed or moved, and the ids that are gone. Blocks in
 * `frozen` (an open conflict) are neither sent nor deleted until the person picks a version.
 */
export function changesOf(
  doc: readonly Block[],
  server: ReadonlyMap<string, Known>,
  order: readonly string[],
  frozen: ReadonlySet<string>,
): { puts: Put[]; deletes: string[] } {
  const blocks = contentOf(doc, server)
  const present = new Set(blocks.map((b) => b.id))
  const moved = movedIds(blocks, order)
  const puts: Put[] = []
  for (const [i, b] of blocks.entries()) {
    if (frozen.has(b.id)) continue
    const had = server.get(b.id)
    const changed = !had || had.key !== stable(b)
    const placed = !had || moved.has(b.id)
    if (!changed && !placed) continue
    const put: Put = { blockId: b.id }
    if (changed) put.content = JSON.stringify(b)
    if (placed) put.after = blocks[i - 1]?.id ?? null
    puts.push(put)
  }
  const deletes = order.filter((id) => !present.has(id) && !frozen.has(id) && server.has(id))
  return { puts, deletes }
}

export type Remote = {
  readonly basis: number
  readonly ids: readonly string[]
  readonly revs: readonly number[]
  /** Content of the blocks whose version is newer than what was asked for. */
  readonly blocks: ReadonlyMap<string, Block>
}

/** A block both sides changed: `mine` and `theirs` are null where that side deleted it. */
export type Clash = { readonly id: string; readonly mine: Block | null; readonly theirs: Block | null }

export type Merged =
  | { readonly kind: 'reload' }
  | {
      readonly kind: 'merged'
      /** The editor's next document. */
      readonly doc: Block[]
      /** The server's state after this read, except held blocks, which keep their old version. */
      readonly server: Map<string, Known>
      readonly order: string[]
      readonly clashes: Clash[]
      /** Remote versions of blocks the person is in, applied when they leave the block. */
      readonly held: Map<string, Known>
    }

/**
 * Folds what others saved into what the person has. A block only one side changed takes that side; a
 * block both changed differently becomes a clash and the person's version stays on screen. A block
 * the cursor is in is not replaced under it: its remote version is held until the cursor leaves.
 */
export function merge(
  doc: readonly Block[],
  server: ReadonlyMap<string, Known>,
  order: readonly string[],
  remote: Remote,
  busy: string | null,
): Merged {
  const mine = new Map(contentOf(doc, server).map((b) => [b.id, b]))
  const nextServer = new Map<string, Known>()
  const theirs = new Map<string, Known>()
  for (const [i, id] of remote.ids.entries()) {
    const rev = remote.revs[i] ?? 0
    const sent = remote.blocks.get(id)
    const had = server.get(id)
    if (sent) theirs.set(id, known(rev, sent))
    else if (had && had.rev === rev) theirs.set(id, had)
    else return { kind: 'reload' }
  }

  const clashes: Clash[] = []
  const held = new Map<string, Known>()
  const replace = new Map<string, Block | null>()
  const ids = new Set([...server.keys(), ...theirs.keys()])
  for (const id of ids) {
    const had = server.get(id)
    const now = theirs.get(id) ?? null
    const local = mine.get(id) ?? null
    const remoteChanged = (had?.key ?? null) !== (now?.key ?? null)
    const localChanged = had ? !local || stable(local) !== had.key : !!local
    if (now) nextServer.set(id, now)
    if (!remoteChanged) continue
    if (!localChanged) {
      if (id === busy && local && now && had) {
        held.set(id, now)
        nextServer.set(id, had)
      } else replace.set(id, now?.block ?? null)
      continue
    }
    if (local && now && stable(local) === now.key) continue
    if (!local && !now) continue
    clashes.push({ id, mine: local, theirs: now?.block ?? null })
  }

  const remoteOrder = remote.ids.filter((id) => replace.get(id) !== null)
  const localOrder = contentOf(doc, server).map((b) => b.id)
  const keepLocalOrder = movedIds(contentOf(doc, server), order).size > 0
  const spine = keepLocalOrder ? localOrder : remoteOrder
  const extras = keepLocalOrder ? remoteOrder : localOrder
  const out = spine.filter((id) => replace.get(id) !== null && (mine.has(id) || theirs.has(id)))
  const placed = new Set(out)
  for (const [i, id] of extras.entries()) {
    if (placed.has(id) || replace.get(id) === null) continue
    if (!mine.has(id) && !theirs.has(id)) continue
    let at = 0
    for (let j = i - 1; j >= 0; j--) {
      const k = out.indexOf(extras[j] ?? '')
      if (k >= 0) {
        at = k + 1
        break
      }
    }
    out.splice(at, 0, id)
    placed.add(id)
  }
  const next = out.flatMap((id) => {
    const r = replace.get(id)
    const b = r ?? mine.get(id) ?? theirs.get(id)?.block
    return b ? [b] : []
  })
  const blank = doc.at(-1)
  if (blank && !server.has(blank.id) && isBlankParagraph(blank)) next.push(blank)
  return {
    kind: 'merged',
    doc: next,
    server: nextServer,
    order: remote.ids.filter((id) => nextServer.has(id)),
    clashes,
    held,
  }
}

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
