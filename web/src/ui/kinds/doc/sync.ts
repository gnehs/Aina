/**
 * How one open doc and the server stay the same, as pure steps: each takes what is known and returns
 * what is known next, so every order of events can be tested without an editor or a network.
 *
 * What always holds: `server` and `order` are exactly what the server had at `basis`. Every difference
 * between them and the screen is either the person's own unsaved change or an open clash. So a step that
 * learns something newer moves `basis` only together with the screen; when the screen may not change right
 * now (an input method is composing, or it would replace the block being typed in), nothing moves at all
 * and the same news is read again later.
 */
import { type Block, isBlankParagraph, stable } from './blocks'

/** One block as the server has it. */
export type Known = { readonly rev: number; readonly block: Block; readonly key: string }
export const known = (rev: number, block: Block): Known => ({ rev, block, key: stable(block) })

/** A block both sides changed: `mine` and `theirs` are null where that side deleted it. */
export type Clash = { readonly id: string; readonly mine: Block | null; readonly theirs: Block | null }

export type Synced = {
  readonly basis: number
  readonly server: ReadonlyMap<string, Known>
  readonly order: readonly string[]
  /** Blocks not sent until the person picks a version. `server` holds theirs. */
  readonly clashes: readonly Clash[]
  /** Saves sent and never answered that may still have reached the server, or still may. */
  readonly inDoubt: readonly Sent[]
}
export const nothingYet: Synced = { basis: -1, server: new Map(), order: [], clashes: [], inDoubt: [] }

/** A save as it went out: by block, the content sent, GONE, or null for one that only moved. */
type Sent = { readonly basis: number; readonly blocks: ReadonlyMap<string, string | null> }

const GONE = 'gone'
const keyOf = (b: Block | null | undefined) => (b ? stable(b) : GONE)

/** One entry of doc.put_blocks: new content, a new place (`after`), or both. */
export type Put = { readonly blockId: string; content?: string; after?: string | null }
export type Save = { readonly puts: readonly Put[]; readonly deletes: readonly string[] }

/** What doc.blocks answers: `blocks` holds content only for versions newer than was asked for. */
export type Remote = {
  readonly basis: number
  readonly ids: readonly string[]
  readonly revs: readonly number[]
  readonly blocks: ReadonlyMap<string, Block>
}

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

/** The editor's trailing blank paragraph, which is no content unless the server has it. */
const trailingBlank = (doc: readonly Block[], server: ReadonlyMap<string, Known>): Block | null => {
  const last = doc.at(-1)
  return last && !server.has(last.id) && isBlankParagraph(last) ? last : null
}
const contentOf = (doc: readonly Block[], server: ReadonlyMap<string, Known>) =>
  trailingBlank(doc, server) ? doc.slice(0, -1) : doc

/** Ids of the existing blocks that moved: those outside the longest run still in server order. */
function movedIds(doc: readonly Block[], order: readonly string[]): Set<string> {
  const index = new Map(order.map((id, i) => [id, i]))
  const kept = doc.filter((b) => index.has(b.id))
  const stay = increasing(kept.map((b) => index.get(b.id) ?? 0))
  return new Set(kept.filter((_, i) => !stay.has(i)).map((b) => b.id))
}

const childrenOf = (b: Block) => (Array.isArray(b.children) ? (b.children as Block[]) : [])
const idsIn = (b: Block): string[] => [b.id, ...childrenOf(b).flatMap(idsIn)]

/** The server takes at most 2000 puts, 5000 deletions and 5 million characters in one save. */
const MAX_PUTS = 1500
const MAX_DELETES = 5000
const MAX_CHARS = 4_000_000

/**
 * What the next save sends: only blocks that are new, changed or moved, and the ids that are gone.
 * A clashing block stays back, and with it every block that gave it, or took from it, a block inside a
 * list item: sending one without the other would put one id in two places, or in none. A change too
 * large for one save sends new blocks first and leaves the rest, deletions included, for the next.
 */
export function toSend(s: Synced, doc: readonly Block[]): Save {
  const blocks = contentOf(doc, s.server)
  const byId = new Map(blocks.map((b) => [b.id, b]))
  const moved = movedIds(blocks, s.order)
  const isNew = (b: Block) => !s.server.has(b.id)
  const changed = new Set(blocks.filter((b) => s.server.get(b.id)?.key !== stable(b)).map((b) => b.id))
  const gone = s.order.filter((id) => !byId.has(id))

  // Which changed top-level blocks share an id with which others, before and after.
  const holders = new Map<string, Set<string>>()
  const hold = (b: Block | undefined) => {
    if (b) for (const id of idsIn(b)) holders.set(id, (holders.get(id) ?? new Set()).add(b.id))
  }
  for (const id of [...changed, ...gone]) {
    hold(byId.get(id))
    hold(s.server.get(id)?.block)
  }
  const partners = new Map<string, Set<string>>()
  for (const tops of holders.values()) {
    if (tops.size < 2) continue
    for (const a of tops) partners.set(a, new Set([...(partners.get(a) ?? []), ...tops]))
  }
  const back = new Set(s.clashes.map((c) => c.id))
  for (const id of back) for (const p of partners.get(id) ?? []) back.add(p)

  let wanted = blocks.filter((b) => !back.has(b.id) && (changed.has(b.id) || moved.has(b.id)))
  let deletes = gone.filter((id) => !back.has(id))
  const size = (list: readonly Block[]) => {
    let chars = 0
    return list.findIndex((b, i) => {
      chars += changed.has(b.id) ? JSON.stringify(b).length : 0
      return i > 0 && (i >= MAX_PUTS || chars > MAX_CHARS)
    })
  }
  if (size(wanted) !== -1) {
    const fresh = wanted.filter((b) => isNew(b) && !partners.has(b.id))
    const part = fresh.length ? fresh : wanted.filter((b) => !partners.has(b.id))
    if (part.length) {
      const cut = size(part)
      wanted = cut === -1 ? part : part.slice(0, cut)
      deletes = []
    }
  }

  if (deletes.length > MAX_DELETES) {
    const tied = deletes.filter((id) => partners.has(id))
    deletes = [...tied, ...deletes.filter((id) => !partners.has(id))].slice(0, Math.max(MAX_DELETES, tied.length))
  }

  const sending = new Set(wanted.map((b) => b.id))
  const puts: Put[] = []
  let before: string | null = null
  for (const b of blocks) {
    if (sending.has(b.id)) {
      const put: Put = { blockId: b.id }
      if (changed.has(b.id)) put.content = JSON.stringify(b)
      if (isNew(b) || moved.has(b.id)) put.after = before
      puts.push(put)
    }
    // Only a block the server has, or gets in this save, can be followed.
    if (sending.has(b.id) || s.server.has(b.id)) before = b.id
  }
  return { puts, deletes }
}

export const nothingToSend = (save: Save) => save.puts.length === 0 && save.deletes.length === 0

/** The blocks of a save, remembered before it goes out: the answer may never come. */
export function sending(s: Synced, save: Save): Synced {
  const blocks = new Map<string, string | null>()
  for (const p of save.puts) blocks.set(p.blockId, p.content === undefined ? null : stable(JSON.parse(p.content)))
  for (const id of save.deletes) blocks.set(id, GONE)
  return { ...s, inDoubt: [...s.inDoubt, { basis: s.basis, blocks }] }
}

/**
 * Whether the server has this save. It takes a save whole or not at all, so one block that matches proves
 * nothing: someone else may have written the same. What does not match must have been written after it.
 */
function landed(sent: Sent, server: ReadonlyMap<string, Known>): boolean {
  const matches = [...sent.blocks].flatMap(([id, key]) => {
    const now = server.get(id)
    return now && now.key === key && now.rev > sent.basis ? [now.rev] : []
  })
  if (matches.length === 0 && [...sent.blocks.values()].some((key) => key !== GONE)) return false
  const at = Math.max(sent.basis, ...matches)
  return [...sent.blocks].every(([id, key]) => {
    const now = server.get(id)
    return !now || key === null || now.key === key || now.rev > at
  })
}

/**
 * Whether an unanswered save may still arrive and be taken. It is refused once any of its blocks became
 * something else than what it was, or than what the save makes it.
 */
const mayArrive = (sent: Sent, before: ReadonlyMap<string, Known>, server: ReadonlyMap<string, Known>) =>
  [...sent.blocks].every(([id, key]) => {
    const now = server.get(id)
    if (!now) return key === GONE || !before.has(id)
    return now.rev <= sent.basis || key === null || now.key === key
  })

/**
 * The server took the save as version `rev`. When it was the very next version, what the server has now
 * is known; otherwise others wrote in between, nothing moves, and the caller reads what they wrote.
 */
export function saved(s: Synced, save: Save, rev: number): Synced {
  if (rev !== s.basis + 1) return s
  const server = new Map(s.server)
  let order = [...s.order]
  if (save.deletes.length) {
    const gone = new Set(save.deletes)
    for (const id of gone) server.delete(id)
    order = order.filter((id) => !gone.has(id))
  }
  for (const p of save.puts) {
    const block = p.content === undefined ? server.get(p.blockId)?.block : (JSON.parse(p.content) as Block)
    if (!block) continue
    server.set(p.blockId, known(rev, block))
    if (p.after === undefined) continue
    const at = order.indexOf(p.blockId)
    if (at >= 0) order.splice(at, 1)
    order.splice(p.after === null ? 0 : order.indexOf(p.after) + 1, 0, p.blockId)
  }
  // The last one sent is this one, now answered.
  return {
    ...s,
    basis: rev,
    server,
    order,
    inDoubt: s.inDoubt.slice(0, -1).filter((x) => mayArrive(x, s.server, server)),
  }
}

export type Editing = {
  /** An input method is composing: nothing on screen may change. */
  readonly composing: boolean
  /** The block being typed in right now, which is not replaced under the cursor. */
  readonly busy: string | null
  readonly newId: () => string
}

export type Folded =
  /** A version differs whose content was not sent (a rewind): read the whole doc. */
  | { readonly kind: 'reload' }
  /** The screen may not change now. Nothing was taken in; read again later. */
  | { readonly kind: 'wait' }
  | { readonly kind: 'folded'; readonly synced: Synced; readonly doc: readonly Block[] }

/**
 * Folds what the server has now into what the person has. A block only one side changed takes that side; a
 * block both changed differently becomes a clash, and the person's version stays on screen.
 */
export function fold(s: Synced, doc: readonly Block[], remote: Remote, editing: Editing): Folded {
  const server = new Map<string, Known>()
  for (const [i, id] of remote.ids.entries()) {
    const rev = remote.revs[i] ?? 0
    const sent = remote.blocks.get(id)
    const had = s.server.get(id)
    if (sent) server.set(id, known(rev, sent))
    else if (had && had.rev === rev) server.set(id, had)
    else return { kind: 'reload' }
  }
  if (editing.composing) return { kind: 'wait' }

  const mine = contentOf(doc, s.server)
  const local = new Map(mine.map((b) => [b.id, b]))
  const open = new Set(s.clashes.map((c) => c.id))
  /** Which side each block takes, given which unanswered saves the server turned out to have. */
  const judge = (own: readonly Sent[]) => {
    const clashes: Clash[] = []
    /** Blocks that take the server's version, null where it has none. */
    const take = new Map<string, Block | null>()
    for (const id of new Set([...s.server.keys(), ...server.keys(), ...open])) {
      const now = server.get(id)?.key ?? GONE
      const here = keyOf(local.get(id))
      // What this person last had from the server, or put there: their own save is no one else's change.
      const was = own.some((sent) => sent.blocks.get(id) === now) ? now : (s.server.get(id)?.key ?? GONE)
      if (here === now) continue
      if (open.has(id) || (was !== now && here !== was)) {
        clashes.push({ id, mine: local.get(id) ?? null, theirs: server.get(id)?.block ?? null })
      } else if (was !== now) take.set(id, server.get(id)?.block ?? null)
    }
    return { clashes, take }
  }
  const own = s.inDoubt.filter((sent) => landed(sent, server))
  let { clashes, take } = judge(own)
  if (own.length) {
    // Someone else can have saved just what a lost save said. Then a block that both sides have, one of
    // them inside a list item, would come out in neither place: it was not this person's save after all.
    const there = new Set([...server.values()].flatMap((k) => idsIn(k.block)))
    const after = new Set(
      [...local.values(), ...clashes.flatMap((c) => c.theirs ?? [])].flatMap((b) => (take.has(b.id) ? [] : idsIn(b))),
    )
    for (const b of take.values()) if (b) for (const id of idsIn(b)) after.add(id)
    if (mine.flatMap(idsIn).some((id) => there.has(id) && !after.has(id))) ({ clashes, take } = judge([]))
  }
  if (editing.busy !== null && take.has(editing.busy)) return { kind: 'wait' }

  const has = (id: string) => take.get(id) ?? (take.has(id) ? null : (local.get(id) ?? null))
  const movedHere = movedIds(mine, s.order).size > 0
  const localIds = mine.map((b) => b.id)
  const [spine, extras] = movedHere ? [localIds, remote.ids] : [remote.ids, localIds]
  const next = weave(spine, extras, (id) => has(id) !== null).flatMap((id) => has(id) ?? [])
  const { blocks, renamed } = apart(next, server, editing.newId)
  const blank = trailingBlank(doc, s.server)
  return {
    kind: 'folded',
    synced: {
      basis: remote.basis,
      server,
      order: [...remote.ids],
      clashes: clashes.filter((c) => !renamed.has(c.id)),
      inDoubt: s.inDoubt.filter((sent) => !own.includes(sent) && mayArrive(sent, s.server, server)),
    },
    doc: blank ? [...blocks, blank] : blocks,
  }
}

/** `spine` in its order, with the `extras` it lacks each put after what it follows among the extras. */
function weave(spine: readonly string[], extras: readonly string[], keep: (id: string) => boolean): string[] {
  const out = spine.filter(keep)
  const placed = new Set(out)
  let before: string | null = null
  const after = new Map<string | null, string[]>()
  for (const id of extras) {
    if (!keep(id)) continue
    if (!placed.has(id)) after.set(before, [...(after.get(before) ?? []), id])
    else before = id
  }
  return [...(after.get(null) ?? []), ...out.flatMap((id) => [id, ...(after.get(id) ?? [])])]
}

const withIds = (b: Block, taken: ReadonlySet<string>, newId: () => string): Block => ({
  ...b,
  id: taken.has(b.id) ? newId() : b.id,
  children: childrenOf(b).map((c) => withIds(c, taken, newId)),
})

/**
 * Two people can move the same block into different places, one of them inside a list item; put together,
 * the doc would hold its id twice. Both copies stay, and the one that is not where the server has it
 * becomes a block of its own with a new id. `renamed` names top-level blocks this happened to.
 */
function apart(doc: readonly Block[], server: ReadonlyMap<string, Known>, newId: () => string) {
  const count = new Map<string, number>()
  for (const b of doc) for (const id of idsIn(b)) count.set(id, (count.get(id) ?? 0) + 1)
  const twice = new Set([...count].filter(([, n]) => n > 1).map(([id]) => id))
  const renamed = new Set<string>()
  if (twice.size === 0) return { blocks: doc, renamed }
  const home = new Map<string, string>()
  for (const [top, k] of server) for (const id of idsIn(k.block)) if (twice.has(id)) home.set(id, top)
  // The first copy of an id the server does not have, or has in a block that is not here, keeps it.
  const claimed = new Map<string, string>()
  for (const b of doc) for (const id of idsIn(b)) if (home.get(id) === b.id) claimed.set(id, b.id)
  for (const b of doc) for (const id of idsIn(b)) if (twice.has(id) && !claimed.has(id)) claimed.set(id, b.id)
  const blocks = doc.map((b) => {
    const taken = new Set(idsIn(b).filter((id) => twice.has(id) && claimed.get(id) !== b.id))
    if (taken.size === 0) return b
    if (taken.has(b.id)) renamed.add(b.id)
    return withIds(b, taken, newId)
  })
  return { blocks, renamed }
}

/** Clashes the person settled by typing: their version came to say what the other one says. */
export function settled(s: Synced, doc: readonly Block[]): Synced {
  if (s.clashes.length === 0) return s
  const local = new Map(doc.map((b) => [b.id, b]))
  const clashes = s.clashes.filter((c) => keyOf(local.get(c.id)) !== (s.server.get(c.id)?.key ?? GONE))
  return clashes.length === s.clashes.length ? s : { ...s, clashes }
}

/** The person picked a version. Keeping theirs puts it on screen, where the server has it. */
export function resolved(
  s: Synced,
  doc: readonly Block[],
  id: string,
  keep: 'mine' | 'theirs',
  newId: () => string,
): { synced: Synced; doc: readonly Block[] } {
  const synced = { ...s, clashes: s.clashes.filter((c) => c.id !== id) }
  if (keep === 'mine' || synced.clashes.length === s.clashes.length) return { synced, doc }
  const theirs = s.server.get(id)?.block
  if (!theirs) return { synced, doc: doc.filter((b) => b.id !== id) }
  const byId = new Map(doc.map((b) => [b.id, b]))
  byId.set(id, theirs)
  const ids = weave(
    doc.map((b) => b.id),
    s.order,
    (x) => byId.has(x),
  )
  const { blocks } = apart(
    ids.flatMap((x) => byId.get(x) ?? []),
    s.server,
    newId,
  )
  return { synced, doc: blocks }
}
