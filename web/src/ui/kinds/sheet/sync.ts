/**
 * Keeps one screen and the server in step: sends edits in order, one batch at a time, sends them again
 * until there is an answer, and replaces the screen when someone else wrote. What is true at any moment
 * is in sync-state.ts; this only decides what to do next about it.
 */
import type { WireMutation } from '../../../../../server/src/kinds/sheet/wire'
import type { Lost, Sync } from './sync-state'
import * as state from './sync-state'

/** How long mutations gather into one edit (one change in the log). */
const GATHER_MS = 60
const RETRY_MS = [1000, 2000, 4000, 8000, 15000]
/** An error inside the server is tried again this often; then it is not going to pass. */
const MAX_INTERNAL = 4

export type Failure =
  /** Nobody answered, or the login ran out: it will work later. */
  | { readonly kind: 'unanswered' }
  /** The server broke on it. */
  | { readonly kind: 'internal'; readonly message: string }
  | { readonly kind: 'refused'; readonly why: Lost['why']; readonly final: boolean }

export type Batch = {
  readonly basis: number
  readonly own: readonly number[]
  readonly batch: number
  readonly mutations: readonly WireMutation[]
}

export type Port<Content> = {
  /** null for a sheet that can only be looked at: nothing done to it is kept, or sent. */
  readonly send: ((batch: Batch) => Promise<{ readonly rev: number; readonly current: boolean }>) | null
  load(): Promise<{ readonly basis: number; readonly version: number; readonly content: Content }>
  version(): Promise<number>
  failureOf(error: unknown): Failure
  /** Replaces what the screen shows. */
  show(content: Content): void
  /** Whether a cell is being typed in, which replacing the screen would throw away. */
  typing(): boolean
  /** Takes what is being typed as an edit now. */
  finishTyping(): void
  /** The tab the person is on. */
  tab(): string
  /** Anything about the state changed. */
  changed(): void
  /** Loading failed for a reason waiting will not mend. */
  loadFailed(error: unknown): void
  after(ms: number, run: () => void): () => void
}

/** What the person needs to know. `offline`: edits are waiting because nobody answers. */
export type SaveStatus = 'saved' | 'saving' | 'offline'

export class SheetSync<Content> {
  private s: Sync | null = null
  private gathering: WireMutation[] = []
  private stopGathering: (() => void) | null = null
  private stopWaiting: (() => void) | null = null
  private asking = false
  private loading = false
  private closed = false
  private failedLoad = false
  private onDrained: (() => void)[] = []
  private readonly port: Port<Content>

  constructor(port: Port<Content>) {
    this.port = port
  }

  get state(): Sync | null {
    return this.s
  }

  get unsaved(): boolean {
    return this.gathering.length > 0 || (this.s !== null && state.unsaved(this.s))
  }

  get status(): SaveStatus {
    if (!this.unsaved) return 'saved'
    return (this.s?.sending?.failures ?? 0) > 0 ? 'offline' : 'saving'
  }

  /** The first load. Rejects when it fails; nothing was shown then. */
  async open() {
    const loaded = await this.port.load()
    if (this.closed) return
    this.port.show(loaded.content)
    this.set(state.opened(loaded.basis, loaded.version))
  }

  /** The screen is going away. What was not saved is still sent; `drained` resolves when it is. */
  close() {
    this.closed = true
    this.flush()
  }

  /** Resolves when no edit is waiting any more. */
  drained(): Promise<void> {
    return this.unsaved ? new Promise((resolve) => this.onDrained.push(resolve)) : Promise.resolve()
  }

  record(m: WireMutation) {
    if (!this.port.send) return
    this.gathering.push(m)
    this.stopGathering?.()
    this.stopGathering = this.port.after(GATHER_MS, () => this.flush())
    this.port.changed()
  }

  /** Sends what is waiting without gathering any longer. */
  flush() {
    this.stopGathering?.()
    this.stopGathering = null
    if (!this.s) return
    const mutations = this.gathering
    this.gathering = []
    if (mutations.length) this.set(state.edited(this.s, { mutations, tab: this.port.tab() }))
    else this.next()
  }

  /** The connection may be back: does not wait for the next try. */
  nudge() {
    if (this.stopWaiting) {
      this.stopWaiting()
      this.stopWaiting = null
      void this.send()
    }
    this.flush()
  }

  /** Asks whether someone else wrote. Pointless while edits wait: they go first. */
  async poll() {
    if (!this.s || this.closed || this.asking || this.unsaved) return
    if (this.s.behind) return this.next()
    this.asking = true
    try {
      const version = await this.port.version()
      if (this.s) this.set(state.heard(this.s, version))
    } catch {
      // The next poll asks again; a lasting failure shows on the next edit.
    } finally {
      this.asking = false
    }
  }

  dismiss() {
    if (this.s) this.set(state.dismissed(this.s))
  }

  private set(s: Sync) {
    if (s !== this.s) {
      this.s = s
      this.port.changed()
    }
    this.next()
    if (!this.unsaved) for (const done of this.onDrained.splice(0)) done()
  }

  private next() {
    const s = this.s
    if (!s || s.sending) return
    if (s.queue.length > 0) {
      this.s = state.sent(s)
      this.port.changed()
      void this.send()
    } else if (s.behind && !this.closed) void this.reload()
  }

  private async send() {
    const s = this.s
    const { send } = this.port
    if (!s?.sending || !send) return
    const { batch, edits } = s.sending
    try {
      const r = await send({
        basis: s.basis,
        own: s.own,
        batch,
        mutations: edits.flatMap((e) => e.mutations),
      })
      if (this.s) this.set(state.written(this.s, r))
    } catch (error) {
      this.failed(this.port.failureOf(error))
    }
  }

  private failed(f: Failure) {
    if (!this.s) return
    if (f.kind === 'refused') return this.set(state.refused(this.s, f.why, f.final))
    const failures = (this.s.sending?.failures ?? 0) + 1
    if (f.kind === 'internal' && failures >= MAX_INTERNAL) {
      return this.set(state.refused(this.s, { code: 'refused', message: f.message }))
    }
    this.s = state.unanswered(this.s)
    this.stopWaiting = this.port.after(RETRY_MS[Math.min(failures, RETRY_MS.length) - 1] ?? 0, () => {
      this.stopWaiting = null
      void this.send()
    })
    this.port.changed()
  }

  private async reload() {
    if (this.loading) return
    this.loading = true
    try {
      const loaded = await this.port.load()
      this.failedLoad = false
      if (this.closed || !this.s) return
      // What is being typed was started on rows the server does not have; it cannot be sent, only shown.
      if (this.s.stranded && this.port.typing()) this.port.finishTyping()
      if (this.gathering.length) {
        if (!this.s.stranded) return
        this.flush()
      }
      // Whatever began meanwhile was made on this screen, so it goes first. The next poll loads again.
      if (this.port.typing() || !state.canShow(this.s, loaded.basis)) return
      this.port.show(loaded.content)
      this.loading = false
      this.set(state.shown(state.heard(this.s, loaded.version), loaded.basis))
    } catch (error) {
      if (this.port.failureOf(error).kind === 'unanswered' || this.failedLoad || this.closed) return
      this.failedLoad = true
      this.port.loadFailed(error)
    } finally {
      this.loading = false
    }
  }
}
