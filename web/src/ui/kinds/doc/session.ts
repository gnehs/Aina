import { failureOf, whyOf } from '../../../api/failure'
import { newId } from '../../new-id'
import { type Block, droppedPictures, imageUrls, insertedAfter, linkedExternal, textOf } from './blocks'
import {
  type Clash,
  fold,
  known,
  nothingToSend,
  nothingYet,
  type Remote,
  resolved,
  type Save,
  type Synced,
  saved,
  sending,
  settled,
  toSend,
} from './sync'

export { newId }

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
  /** Where the cursor is and what is around it, to be compared later. Null without an editor. */
  cursor(): string | null
  /** Puts the cursor on an empty line right below this block. */
  goBelow(id: string): void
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
  cursor() {
    return null
  }
  goBelow() {}
}

export type SaveStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'editing' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved'; readonly at: number }
  | { readonly kind: 'offline' }
  | { readonly kind: 'failed'; readonly message: string }

export type OpenClash = Clash & { readonly who: string | null }

/** Why what the person typed cannot reach the server any more. */
export type Stranded = 'gone' | 'readOnly'

export type DocState = {
  readonly phase: 'loading' | 'ready' | 'missing' | 'failed'
  readonly save: SaveStatus
  readonly clashes: readonly OpenClash[]
  /** Set while there is unsaved work and no right, or nowhere, to save it. */
  readonly stranded: { readonly why: Stranded; readonly text: string } | null
  /** Bumps when the server's content arrives, so a fresh editor can be built from it. */
  readonly loaded: number
  /** The version of the doc that is known here, or -1 before it was read. */
  readonly basis: number
}

/** What the server has, block by block in order, by the version each was last written in. */
export type Versions = {
  readonly basis: number
  readonly blocks: readonly { readonly id: string; readonly rev: number }[]
  /** The versions that were saved from this session. */
  readonly own: ReadonlySet<number>
}

/** What a session needs from around it, so its timing can be tested without a network or a clock. */
export type Link = {
  /** The doc's blocks as they are now, or null when nothing changed since version `since`. */
  read(since?: number): Promise<Remote | null>
  /**
   * Sends a save; the version it became, or null when it changed nothing. null for a doc this person can
   * only look at: a restore point's, an archived project's, or with the role of a viewer. Asked each time.
   */
  readonly write: ((basis: number, save: Save) => Promise<number | null>) | null
  /** Who last wrote each of these blocks. */
  writers(ids: readonly string[]): Promise<ReadonlyMap<string, string>>
  /** Of these library picture addresses, the ones this project's library does not have, in the trash either. */
  missingPictures(urls: readonly string[]): Promise<ReadonlySet<string>>
  /** Says that pictures were taken out before saving: another project's, or a file the library no longer has. */
  lostPictures(why: 'elsewhere' | 'purged'): void
  /** False once the tree, read since, no longer has this doc (deleted here or by someone else). */
  inTree(): boolean
  /** Runs `job` after `ms`; the function returned stops it. */
  later(ms: number, job: () => void): () => void
  now(): number
}

/** Quiet time after the last keystroke before a save; a save goes out at the latest this long after the first. */
const QUIET_MS = 700
const MAX_WAIT_MS = 4000
const RETRY_MS = [2000, 4000, 8000, 15000]
/** A block the cursor sits in counts as being typed in for this long after the last keystroke. */
const TYPING_MS = 3000

/**
 * One open doc: what the server is known to have (`synced`), the person's document (in the editor, or held
 * here while no editor is open), and the saves and reads between them, one at a time. The rules for both
 * are in sync.ts; this decides when. A session outlives its editor while it still has unsaved work.
 */
export class DocSession {
  private synced: Synced = nothingYet
  private surface: Surface = new Detached([])
  private queue: Promise<unknown> = Promise.resolve()
  private stopTimer: (() => void) | null = null
  private stopRetry: (() => void) | null = null
  private firstEdit: number | null = null
  private lastTyped = Number.NEGATIVE_INFINITY
  private retries = 0
  /** Others' changes were read and could not be shown yet. */
  private waiting = false
  private readonly who = new Map<string, string>()
  /** Every picture the server has held for this doc while it was open here. */
  private readonly held = new Set<string>()
  private readonly own = new Set<number>()
  private state: DocState = {
    phase: 'loading',
    save: { kind: 'idle' },
    clashes: [],
    stranded: null,
    loaded: 0,
    basis: nothingYet.basis,
  }
  private readonly listeners = new Set<() => void>()

  constructor(private readonly link: Link) {}

  subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  snapshot = () => this.state
  private set(patch: Partial<DocState>) {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l()
  }

  /** The one place what is known moves, with the clashes shown for it. */
  private know(synced: Synced) {
    const before = this.synced.clashes
    this.synced = synced
    if (synced.basis !== this.state.basis) this.set({ basis: synced.basis })
    if (synced.clashes === before) return
    const had = new Set(before.map((c) => c.id))
    this.set({ clashes: synced.clashes.map((c) => ({ ...c, who: this.who.get(c.id) ?? null })) })
    const fresh = synced.clashes.map((c) => c.id).filter((id) => !had.has(id))
    if (fresh.length) void this.nameWriters(fresh)
  }

  /** The blocks to build an editor from. */
  document(): Block[] {
    return this.surface.read()
  }

  versions(): Versions {
    const { basis, order, server } = this.synced
    return { basis, blocks: order.map((id) => ({ id, rev: server.get(id)?.rev ?? 0 })), own: this.own }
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
    if (this.synced.basis < 0) return false
    if (this.state.phase === 'missing') return this.state.stranded !== null
    if (!this.link.write) return this.state.stranded !== null || this.owing()
    return this.synced.clashes.length > 0 || !nothingToSend(toSend(this.synced, this.surface.read()))
  }

  /** Whether the person did something here that has not been settled with the server, going by what was said of it. */
  private owing(): boolean {
    const { kind } = this.state.save
    return this.synced.clashes.length > 0 || (kind !== 'idle' && kind !== 'saved')
  }

  /** Without the right to save, nothing is sent. What was typed while there was one is kept to be copied. */
  private cannotSave(): boolean {
    if (this.link.write) return false
    if (this.owing() && !this.state.stranded) {
      this.strand('readOnly')
      this.set({ save: { kind: 'idle' } })
    }
    return true
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task)
    this.queue = next.catch(() => undefined)
    return next
  }

  private opening: Promise<void> | null = null
  /**
   * The doc is about to be on the screen: reads what is new, or all of it if that is not under way already.
   * Loading twice would build the editor twice.
   */
  open(): Promise<void> {
    if (this.ready) return this.sync()
    // Never read: a failure while nobody was looking is not news.
    if (this.synced.basis < 0 && this.state.phase !== 'loading') this.set({ phase: 'loading' })
    this.opening ??= this.load().finally(() => {
      this.opening = null
    })
    return this.opening
  }

  /** Opens the doc, or opens it again after it was out of reach, with what was not saved then. */
  load(): Promise<void> {
    return this.run(async () => {
      try {
        const remote = await this.link.read()
        if (!remote) return
        if (this.synced.basis < 0) {
          const server = new Map(
            remote.ids.flatMap((id, i) => {
              const b = remote.blocks.get(id)
              return b ? [[id, known(remote.revs[i] ?? 0, b)] as const] : []
            }),
          )
          this.know({ ...nothingYet, basis: remote.basis, server, order: [...remote.ids] })
          this.surface.write(remote.ids.flatMap((id) => remote.blocks.get(id) ?? []))
        } else this.take(remote)
        const kept = this.state.stranded
        this.set({ phase: 'ready', stranded: null, loaded: this.state.loaded + 1 })
        if (kept && !this.link.write) this.strand('readOnly')
        else if (this.unsaved()) this.changed()
      } catch (error) {
        this.set({ phase: failureOf(error).code === 'not_found' ? 'missing' : 'failed' })
      }
    })
  }

  /** The person typed: save once they pause, or after MAX_WAIT_MS of steady typing. */
  changed() {
    if (this.state.phase !== 'ready' || !this.link.write) return
    if (this.state.save.kind !== 'offline' && this.state.save.kind !== 'saving') this.set({ save: { kind: 'editing' } })
    const now = this.link.now()
    this.firstEdit ??= now
    this.lastTyped = now
    this.saveIn(Math.max(0, Math.min(QUIET_MS, this.firstEdit + MAX_WAIT_MS - now)))
  }

  cursor() {
    return this.surface.cursor()
  }

  /**
   * Puts a new block in, open editor or not: a picture whose upload has just finished. When the person has
   * done nothing since `asked`, the cursor then, they go on writing below it.
   */
  insert(block: Block, after: string | null, asked: string | null) {
    if (this.state.phase !== 'ready') return
    if (this.surface.composing()) {
      this.link.later(QUIET_MS, () => this.insert(block, after, asked))
      return
    }
    const waited = asked !== null && this.surface.cursor() === asked
    this.surface.write(insertedAfter(this.surface.read(), after, block))
    if (waited) this.surface.goBelow(block.id)
    this.changed()
  }

  private saveIn(ms: number) {
    this.stopTimer?.()
    this.stopTimer = this.link.later(ms, () => void this.save())
  }

  /** Saves now, for leaving the page or the editor. */
  flush() {
    void this.save()
  }

  save(): Promise<void> {
    this.stopTimer?.()
    this.stopTimer = null
    return this.run(() => this.saveNow())
  }

  private async saveNow(): Promise<void> {
    if (this.state.phase !== 'ready' || this.cannotSave()) return
    if (this.surface.composing()) return this.saveIn(QUIET_MS)
    this.firstEdit = null
    try {
      if (this.waiting) await this.readNow()
      const served = imageUrls([...this.synced.server.values()].map((k) => k.block))
      for (const url of served) this.held.add(url)
      const fresh = [...imageUrls(this.surface.read())].filter((url) => !served.has(url))
      const missing = fresh.length ? await this.link.missingPictures(fresh) : new Set<string>()
      if (this.surface.composing()) return this.saveIn(QUIET_MS)
      let doc = this.surface.read()
      const kept = droppedPictures(linkedExternal(doc), missing)
      if (kept !== doc) {
        this.surface.write(kept)
        doc = this.surface.read()
        for (const url of missing) this.link.lostPictures(this.held.has(url) ? 'purged' : 'elsewhere')
      }
      this.know(settled(this.synced, doc))
      const save = toSend(this.synced, doc)
      // Taken here: the right may have gone while that was read.
      const { write } = this.link
      if (!write) return void this.cannotSave()
      if (nothingToSend(save)) {
        const { kind } = this.state.save
        if (kind !== 'idle' && kind !== 'saved') this.set({ save: { kind: 'saved', at: this.link.now() } })
        if (!this.synced.clashes.length && this.state.stranded) this.set({ stranded: null })
        return
      }
      this.set({ save: { kind: 'saving' } })
      this.synced = sending(this.synced, save)
      const rev = await write(this.synced.basis, save)
      if (rev !== null) this.own.add(rev)
      this.retries = 0
      const next = rev === null ? this.synced : saved(this.synced, save, rev)
      if (next !== this.synced) this.know(next)
      else await this.readNow()
      this.set({ save: { kind: 'saved', at: this.link.now() }, stranded: null })
      if (!nothingToSend(toSend(this.synced, this.surface.read()))) this.again()
    } catch (error) {
      await this.failed(error)
    }
  }

  /** More to save, though nothing was typed just now. */
  private again() {
    this.set({ save: { kind: 'editing' } })
    this.saveIn(QUIET_MS)
  }

  private async failed(error: unknown): Promise<void> {
    const f = failureOf(error)
    // Logged out, or someone else has logged in since: it waits here until the person is back.
    if (f.code === 'network' || f.code === 'unauthenticated') {
      this.set({ save: { kind: 'offline' } })
      return this.retryLater()
    }
    if (f.code === 'not_found') {
      this.strand('gone')
      return this.set({ phase: 'missing', save: { kind: 'idle' } })
    }
    // Refused, perhaps for something that happened since: read it, and if there was news, try with that.
    const { basis } = this.synced
    if (f.code === 'conflict' || f.code === 'not_allowed' || f.code === 'invalid') {
      try {
        await this.readNow()
      } catch (again) {
        return this.failed(again)
      }
    }
    if (f.code === 'conflict' || this.waiting || this.synced.basis !== basis) {
      if (!nothingToSend(toSend(this.synced, this.surface.read()))) this.again()
      else this.set({ save: { kind: 'saved', at: this.link.now() } })
      return
    }
    if (f.code === 'forbidden' || f.code === 'read_only') this.strand('readOnly')
    this.set({ save: { kind: 'failed', message: whyOf(f) } })
  }

  /** Keeps what was not saved where the person can still read and copy it. */
  private strand(why: Stranded) {
    if (this.synced.basis < 0) return
    const doc = this.surface.read()
    const waiting = new Set(toSend(this.synced, doc).puts.flatMap((p) => (p.content === undefined ? [] : [p.blockId])))
    for (const c of this.synced.clashes) waiting.add(c.id)
    const unsaved = doc.filter((b) => waiting.has(b.id)).map(textOf)
    const said = unsaved.filter((t) => t.trim()).join('\n\n')
    this.set({ stranded: said ? { why, text: said } : null })
  }

  /** The person has what they need of the text that could not be saved: back to what the server has. */
  discard() {
    this.synced = nothingYet
    this.surface = new Detached([])
    this.set({ phase: 'loading', save: { kind: 'idle' }, clashes: [], stranded: null, basis: nothingYet.basis })
    void this.load()
  }

  private retryLater() {
    if (this.stopRetry) return
    const wait = RETRY_MS[Math.min(this.retries, RETRY_MS.length - 1)] ?? 15000
    this.retries++
    this.stopRetry = this.link.later(wait, () => {
      this.stopRetry = null
      void this.save()
    })
  }

  /** The doc is on screen again. */
  online() {
    if (this.state.save.kind === 'offline') this.retry()
  }

  /** Whether something was written in the doc that this has not read, or could not show yet. */
  behind(clock: number): boolean {
    return this.ready && clock > this.synced.basis
  }

  /** Reads what others saved and folds it in. */
  sync(): Promise<void> {
    return this.run(async () => {
      if (this.state.phase !== 'ready' || !this.link.inTree()) return
      // Kept while there was no right to save it; there is one again.
      if (!this.cannotSave() && this.state.stranded && this.state.save.kind === 'idle') this.again()
      if (this.surface.composing()) {
        this.waiting = true
        return
      }
      try {
        await this.readNow()
      } catch (error) {
        const f = failureOf(error)
        if (f.code !== 'not_found') return
        this.strand('gone')
        this.set({ phase: 'missing' })
      }
    })
  }

  /** Reads what is new and shows it. False when it cannot be shown now: then nothing is known of it either. */
  private async readNow(): Promise<boolean> {
    const remote = await this.link.read(this.synced.basis)
    const took = remote ? this.take(remote) : 'folded'
    if (took === 'reload') {
      const whole = await this.link.read()
      if (!whole || this.take(whole) !== 'folded') return false
    } else if (took === 'wait') return false
    return true
  }

  private take(remote: Remote) {
    const busy = this.link.now() - this.lastTyped < TYPING_MS ? this.surface.busy() : null
    const r = fold(this.synced, this.surface.read(), remote, { composing: this.surface.composing(), busy, newId })
    this.waiting = r.kind === 'wait'
    if (r.kind === 'folded') {
      this.know(r.synced)
      this.surface.write(r.doc)
    }
    return r.kind
  }

  /** The cursor moved to another block, or the input method finished: what waited for that can be shown. */
  released() {
    if (this.waiting && !this.surface.composing()) void this.sync()
  }

  private async nameWriters(ids: readonly string[]) {
    try {
      for (const [id, name] of await this.link.writers(ids)) this.who.set(id, name)
      this.set({ clashes: this.state.clashes.map((c) => ({ ...c, who: this.who.get(c.id) ?? null })) })
    } catch {
      // Without a name the clash still says someone else changed it.
    }
  }

  /** The person picked a version for a clash. Keeping theirs puts it back into the document. */
  resolve(id: string, keep: 'mine' | 'theirs') {
    const doc = this.surface.read()
    const r = resolved(this.synced, doc, id, keep, newId)
    this.know(r.synced)
    if (r.doc !== doc) this.surface.write(r.doc)
    this.changed()
  }

  /** Saves now, whether it was going to later or could not before. */
  retry() {
    this.stopRetry?.()
    this.stopRetry = null
    this.retries = 0
    void this.save()
  }

  /** Whether a whole new editor is needed: never while one is open and holding the person's work. */
  get ready() {
    return this.state.phase === 'ready'
  }
}
