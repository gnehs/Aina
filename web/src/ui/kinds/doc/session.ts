import { api } from '../../../api/client'
import type { NodeId, ProjectId } from '../../../domain'
import { actorName, failureOf } from '../../../state/feedback'
import { getWorkspace, workspace } from '../../../state/workspace'
import { text } from '../../../text'
import { type Block, type Clash, changesOf, type Known, known, merge, normalize, type Remote, stable } from './blocks'

/** How the editor is reached. When no editor is open the session holds the document itself. */
export interface Surface {
  /** The document's top-level blocks, normalized. */
  read(): Block[]
  /** The top-level block holding the cursor, while the editor has focus. */
  busy(): string | null
  /** True while an input method is composing: nothing may change the document under it. */
  composing(): boolean
  /** Make the document equal `next`, touching only blocks that differ. */
  write(next: readonly Block[]): void
}

class Detached implements Surface {
  constructor(private doc: Block[]) {}
  read() {
    return this.doc
  }
  busy() {
    return null
  }
  composing() {
    return false
  }
  write(next: readonly Block[]) {
    this.doc = [...next]
  }
}

export type SaveStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'editing' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved'; readonly at: number }
  | { readonly kind: 'offline' }
  | { readonly kind: 'failed'; readonly message: string }

export type OpenClash = Clash & { readonly who: string | null }

export type DocState = {
  readonly phase: 'loading' | 'ready' | 'missing' | 'failed'
  readonly save: SaveStatus
  readonly clashes: readonly OpenClash[]
  /** Bumps when the server's content arrives, so a fresh editor can be built from it. */
  readonly loaded: number
}

/** Quiet time after the last keystroke before a save; a save goes out at the latest this long after the first. */
const QUIET_MS = 700
const MAX_WAIT_MS = 4000
const RETRY_MS = [2000, 4000, 8000, 15000]
/** A block the cursor sits in counts as being typed in for this long after the last keystroke. */
const TYPING_MS = 3000

/**
 * One open doc: the server's last confirmed version of each block (`server`, with the `basis` it was
 * read at), the person's document (in the editor, or held here while no editor is open), and the
 * saves and reads between them. Saves and reads run one at a time; a save sends only what differs
 * from `server`. A session outlives its editor while it still has unsaved work.
 */
export class DocSession {
  private basis = -1
  private server = new Map<string, Known>()
  private order: string[] = []
  private held = new Map<string, Known>()
  private surface: Surface = new Detached([])
  private queue: Promise<unknown> = Promise.resolve()
  private timer: ReturnType<typeof setTimeout> | null = null
  private firstEdit: number | null = null
  private lastTyped = 0
  private retries = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private state: DocState = { phase: 'loading', save: { kind: 'idle' }, clashes: [], loaded: 0 }
  private readonly listeners = new Set<() => void>()

  constructor(
    readonly projectId: ProjectId,
    readonly nodeId: NodeId,
  ) {}

  subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  snapshot = () => this.state
  private set(patch: Partial<DocState>) {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l()
  }

  /** The blocks to build an editor from. */
  document(): Block[] {
    return this.surface.read()
  }

  attach(surface: Surface) {
    this.surface = surface
  }
  detach() {
    this.surface = new Detached(this.surface.read())
    this.flush()
  }

  /** True while something typed has not reached the server. */
  unsaved(): boolean {
    if (this.state.phase !== 'ready') return false
    if (this.state.clashes.length) return true
    const { puts, deletes } = changesOf(this.surface.read(), this.server, this.order, this.frozen())
    return puts.length > 0 || deletes.length > 0
  }

  private frozen() {
    return new Set(this.state.clashes.map((c) => c.id))
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task)
    this.queue = next.catch(() => undefined)
    return next
  }

  load(): Promise<void> {
    return this.run(async () => {
      try {
        const r = await api.call('doc.blocks', { projectId: this.projectId, nodeId: this.nodeId })
        if (r.unchanged) return
        this.adopt(r)
        this.set({ phase: 'ready', loaded: this.state.loaded + 1 })
      } catch (error) {
        this.set({ phase: failureOf(error).code === 'not_found' ? 'missing' : 'failed' })
      }
    })
  }

  /** Takes the server's whole document as both sides' truth. */
  private adopt(r: {
    basis: number
    ids: readonly string[]
    revs: readonly number[]
    blocks: readonly { id: string; content: string }[]
  }) {
    const content = new Map(r.blocks.map((b) => [b.id, normalize(JSON.parse(b.content))]))
    this.basis = r.basis
    this.server = new Map()
    for (const [i, id] of r.ids.entries()) {
      const b = content.get(id)
      if (b) this.server.set(id, known(r.revs[i] ?? 0, b))
    }
    this.order = r.ids.filter((id) => this.server.has(id))
    this.held.clear()
    this.surface.write(this.order.flatMap((id) => this.server.get(id)?.block ?? []))
  }

  /** The person typed: save once they pause, or after MAX_WAIT_MS of steady typing. */
  changed() {
    if (this.state.phase !== 'ready') return
    if (this.state.save.kind !== 'offline' && this.state.save.kind !== 'saving') this.set({ save: { kind: 'editing' } })
    this.firstEdit ??= Date.now()
    this.lastTyped = Date.now()
    if (this.timer) clearTimeout(this.timer)
    const wait = Math.max(0, Math.min(QUIET_MS, this.firstEdit + MAX_WAIT_MS - Date.now()))
    this.timer = setTimeout(() => void this.save(), wait)
  }

  /** Saves now, for leaving the page or the editor. */
  flush() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    void this.save()
  }

  save(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    return this.run(() => this.saveNow())
  }

  private async saveNow(): Promise<void> {
    if (this.state.phase !== 'ready') return
    if (this.surface.composing()) {
      this.changed()
      return
    }
    this.firstEdit = null
    const doc = this.surface.read()
    this.claimHeldEdits(doc)
    const { puts, deletes } = changesOf(doc, this.server, this.order, this.frozen())
    if (!puts.length && !deletes.length) {
      if (this.state.save.kind === 'editing' || this.state.save.kind === 'saving')
        this.set({ save: { kind: 'saved', at: Date.now() } })
      return
    }
    this.set({ save: { kind: 'saving' } })
    try {
      const { change } = await api.commit('doc.put_blocks', {
        projectId: this.projectId,
        nodeId: this.nodeId,
        basis: this.basis,
        puts,
        deletes,
      })
      this.retries = 0
      const sentAt = new Map(doc.map((b) => [b.id, b]))
      for (const p of puts) {
        const b = sentAt.get(p.blockId)
        if (b) this.server.set(p.blockId, known(change?.rev ?? this.server.get(p.blockId)?.rev ?? 0, b))
      }
      for (const id of deletes) this.server.delete(id)
      this.order = [
        ...doc.map((b) => b.id).filter((id) => this.server.has(id)),
        ...this.order.filter((id) => this.server.has(id) && !sentAt.has(id)),
      ]
      const others = change && change.rev !== this.basis + 1
      if (change && !others) this.basis = change.rev
      this.set({ save: { kind: 'saved', at: Date.now() } })
      workspace.contentChanged()
      if (others) await this.syncNow()
      if (this.unsaved() && !this.state.clashes.length) this.changed()
    } catch (error) {
      const f = failureOf(error)
      if (f.code === 'network') {
        this.set({ save: { kind: 'offline' } })
        this.retryLater()
      } else if (f.code === 'conflict') {
        await this.syncNow()
        if (this.unsaved()) this.changed()
      } else if (f.code === 'not_found') {
        this.set({ phase: 'missing' })
      } else if (f.code === 'invalid') {
        this.set({ save: { kind: 'failed', message: f.issues.map((i) => i.message).join('；') || f.message } })
      } else {
        this.set({ save: { kind: 'failed', message: f.message } })
      }
    }
  }

  /** A block with a held remote version that the person has since typed into is a clash, not a save. */
  private claimHeldEdits(doc: readonly Block[]) {
    const fresh: OpenClash[] = []
    for (const b of doc) {
      const theirs = this.held.get(b.id)
      const had = this.server.get(b.id)
      if (!theirs || !had || had.key === stable(b)) continue
      this.held.delete(b.id)
      this.server.set(b.id, theirs)
      if (stable(b) !== theirs.key) fresh.push({ id: b.id, mine: b, theirs: theirs.block, who: null })
    }
    if (fresh.length) {
      this.set({ clashes: [...this.state.clashes, ...fresh] })
      void this.nameWriters(fresh.map((c) => c.id))
    }
  }

  private retryLater() {
    if (this.retryTimer) return
    const wait = RETRY_MS[Math.min(this.retries, RETRY_MS.length - 1)] ?? 15000
    this.retries++
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.save()
    }, wait)
  }

  /** Called when the browser says it is back online. */
  online() {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.retries = 0
    if (this.state.save.kind === 'offline') void this.save()
  }

  /** Reads what others saved since `basis` and folds it in. */
  sync(): Promise<void> {
    return this.run(() => this.syncNow())
  }

  /** False once the tree, read since, no longer has this doc (deleted here or by someone else). */
  private inTree(): boolean {
    const tree = getWorkspace().trees[this.projectId]
    return tree?.status !== 'ready' || tree.nodes.some((n) => n.id === this.nodeId)
  }

  private async syncNow(): Promise<void> {
    if (this.state.phase !== 'ready' || this.surface.composing() || !this.inTree()) return
    try {
      const r = await api.call('doc.blocks', { projectId: this.projectId, nodeId: this.nodeId, since: this.basis })
      if (r.unchanged) return this.applyHeld()
      const remote: Remote = {
        basis: r.basis,
        ids: r.ids,
        revs: r.revs,
        blocks: new Map(r.blocks.map((b) => [b.id, normalize(JSON.parse(b.content))])),
      }
      let m = merge(this.surface.read(), this.server, this.order, remote, this.typingIn())
      if (m.kind === 'reload') {
        const all = await api.call('doc.blocks', { projectId: this.projectId, nodeId: this.nodeId })
        if (all.unchanged) return
        const full: Remote = {
          basis: all.basis,
          ids: all.ids,
          revs: all.revs,
          blocks: new Map(all.blocks.map((b) => [b.id, normalize(JSON.parse(b.content))])),
        }
        m = merge(this.surface.read(), this.server, this.order, full, this.typingIn())
        if (m.kind === 'reload') return
        this.basis = full.basis
      } else this.basis = r.basis
      if (this.surface.composing()) return
      this.server = m.server
      this.order = m.order
      this.held = m.held
      this.surface.write(m.doc)
      const open = new Set(this.state.clashes.map((c) => c.id))
      const fresh = m.clashes.filter((c) => !open.has(c.id)).map((c) => ({ ...c, who: null }))
      const updated = this.state.clashes.map((c) => {
        const again = m.clashes.find((x) => x.id === c.id)
        return again ? { ...c, theirs: again.theirs } : c
      })
      if (fresh.length) {
        this.set({ clashes: [...updated, ...fresh] })
        void this.nameWriters(fresh.map((c) => c.id))
      }
    } catch (error) {
      const f = failureOf(error)
      if (f.code === 'not_found') this.set({ phase: 'missing' })
    }
  }

  /** The block being typed in: the cursor's block, until the person has paused for TYPING_MS. */
  private typingIn(): string | null {
    return Date.now() - this.lastTyped < TYPING_MS ? this.surface.busy() : null
  }

  /** Puts held remote versions in once the cursor has left their block or the person paused. */
  private applyHeld() {
    if (!this.held.size) return
    const busy = this.typingIn()
    const doc = this.surface.read()
    let changed = false
    const next = doc.map((b) => {
      const theirs = this.held.get(b.id)
      const had = this.server.get(b.id)
      if (!theirs || b.id === busy || !had || had.key !== stable(b)) return b
      this.held.delete(b.id)
      this.server.set(b.id, theirs)
      changed = true
      return theirs.block
    })
    if (changed) this.surface.write(next)
  }

  /** Called when the cursor moves to another block. */
  cursorMoved() {
    if (this.held.size && !this.surface.composing()) this.applyHeld()
  }

  private async nameWriters(ids: readonly string[]) {
    try {
      const { changes } = await api.call('history.list_changes', { projectId: this.projectId, limit: 30 })
      const who = new Map<string, string>()
      for (const c of changes) {
        for (const r of c.rows) {
          const id = r.key[1]
          if (r.table === '_aina_doc_blocks' && r.key[0] === this.nodeId && typeof id === 'string' && !who.has(id))
            who.set(id, actorName(c.actor))
        }
      }
      this.set({
        clashes: this.state.clashes.map((c) => (ids.includes(c.id) ? { ...c, who: who.get(c.id) ?? null } : c)),
      })
    } catch {
      // Without a name the clash still says someone else changed it.
    }
  }

  /** The person picked a version for a clash. Keeping theirs puts it back into the document. */
  resolve(id: string, keep: 'mine' | 'theirs') {
    const clash = this.state.clashes.find((c) => c.id === id)
    if (!clash) return
    if (keep === 'theirs') {
      const doc = this.surface.read()
      const at = doc.findIndex((b) => b.id === id)
      if (clash.theirs === null) this.surface.write(doc.filter((b) => b.id !== id))
      else if (at >= 0) this.surface.write(doc.map((b) => (b.id === id ? (clash.theirs as Block) : b)))
      else {
        const before = this.order.slice(0, this.order.indexOf(id)).reverse()
        const anchor = before.map((x) => doc.findIndex((b) => b.id === x)).find((i) => i >= 0) ?? -1
        this.surface.write([...doc.slice(0, anchor + 1), clash.theirs, ...doc.slice(anchor + 1)])
      }
    }
    this.set({ clashes: this.state.clashes.filter((c) => c.id !== id) })
    this.changed()
  }

  retry() {
    this.retries = 0
    void this.save()
  }

  /** Whether a whole new editor is needed: never while one is open and holding the person's work. */
  get ready() {
    return this.state.phase === 'ready'
  }
}

const sessions = new Map<NodeId, DocSession>()

/** The session for a doc, kept while it has unsaved work so leaving the page does not drop it. */
export function sessionFor(projectId: ProjectId, nodeId: NodeId): DocSession {
  let s = sessions.get(nodeId)
  if (!s) {
    s = new DocSession(projectId, nodeId)
    sessions.set(nodeId, s)
  }
  return s
}

export const anyUnsaved = () => [...sessions.values()].some((s) => s.unsaved() || s.snapshot().save.kind === 'saving')

/** Text for the save status line. */
export function statusText(state: DocState): string {
  const t = text.doc.save
  if (state.clashes.length) return t.conflicts(state.clashes.length)
  switch (state.save.kind) {
    case 'idle':
      return t.idle
    case 'editing':
      return t.editing
    case 'saving':
      return t.saving
    case 'saved':
      return t.saved
    case 'offline':
      return t.offline
    case 'failed':
      return t.failed(state.save.message)
  }
}
