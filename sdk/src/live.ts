/**
 * What a page shows of Aina's data and keeps up to date. The same question asked by several parts of a page is one
 * entry here and one request, and an entry stays for a while after nobody shows it any more, so that coming back to
 * a page of the app has something to show at once.
 */
import { toAinaError } from './api-error'
import type { Look, Poll } from './poll'
import type { AinaError, NodeId } from './types'

/** Those nobody shows. The ones left longest ago go first. */
const kept = 50

/** An app's own code, which must not stop what else is told. The page reports what it throws (errors.ts). */
export function safely(work: () => void): void {
  try {
    work()
  } catch (e) {
    reportError(e)
  }
}

export type Answer<T> = {
  /** The project's clock when this was so. */
  readonly basis: number
  /** null: still as it was at the clock the question named. */
  readonly value: T | null
}
export type Question<T> = {
  /** Two with the same key are the same question. */
  readonly key: string
  /** Which nodes the answer says something of. Without an answer: the ones it is asked of. */
  nodes(said: T | null): readonly NodeId[]
  ask(since: number | null): Promise<Answer<T>>
  /** What an app is given. */
  shown(said: T): object
  /** Any change in the project may be one of this: files belong to no node. */
  readonly ofAll?: boolean
}
/** Data comes as JSON: each reads a copy of its own, since an app may sort what it was given in place. */
export type Subscriber = {
  /** What it shows already. */
  readonly has: string | null
  onData(json: string): void
  onError(error: AinaError): void
}
type Told = { readonly to: Subscriber; has: string | null; error: AinaError | null }

class Entry<T> {
  said: T | null = null
  private json: string | null = null
  /** The clock `said` is of. */
  basis = 0
  /** Changes up to here were asked about, whether or not there was an answer. */
  private asked = 0
  /**
   * The nodes it says something of, or did, and whether each was there at the last look. A linked database that
   * goes stays here: it may come back.
   */
  private readonly there = new Map<NodeId, boolean>()
  readonly told = new Set<Told>()
  private error: AinaError | null = null
  /** The error is only that the clock could not be asked. */
  private outOfTouch = false
  /** Asks again as soon as a look at the clock works. */
  private retry = false
  /** Whether it was compared with the clock since somebody shows it. */
  checked = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private reading = false
  /** The clock an answer has to be of. What is on its way may do. */
  private needs = 0

  constructor(
    readonly question: Question<T>,
    private readonly poll: Poll,
    private readonly drop: () => void,
  ) {
    this.goesBy()
  }

  private goesBy() {
    for (const id of this.question.nodes(this.said)) if (!this.there.has(id)) this.there.set(id, true)
  }
  nodes = () => [...this.there.keys()]
  isOf = (id: NodeId) => this.there.has(id)

  /** Whether what is shown is all there is to know now. */
  get settled() {
    return this.said !== null && this.checked && !this.reading && this.timer === undefined && this.error === null
  }
  get idle() {
    return this.told.size === 0
  }
  get answered() {
    return this.said !== null || this.error !== null
  }

  /**
   * Has it read, unless what is being read will be of `clock` or later. Not before what runs now is done: whoever
   * waits for a write and then asks to refresh means one reading.
   */
  read(clock = Number.POSITIVE_INFINITY) {
    this.needs = Math.max(this.needs, clock)
    if (this.reading) return
    this.timer ??= setTimeout(() => void this.start())
  }

  private async start() {
    this.timer = undefined
    // Everybody left before it was asked, and it may be out of date.
    if (this.idle) return this.drop()
    this.reading = true
    this.needs = 0
    const from = this.poll.clock()
    try {
      const { basis, value } = await this.question.ask(this.said === null ? null : this.basis)
      this.poll.reached(basis)
      if (value !== null) this.said = value
      this.goesBy()
      this.basis = this.asked = basis
      this.checked = true
      this.error = null
      this.outOfTouch = this.retry = false
      this.show()
    } catch (e) {
      if (this.idle) return this.drop()
      this.asked = Math.max(this.asked, from)
      this.outOfTouch = false
      const error = toAinaError(e)
      this.retry = error.code === 'offline' || this.question.ofAll === true
      this.fail(error)
    } finally {
      this.reading = false
      if (this.needs > this.basis) {
        if (this.idle) this.drop()
        else this.read(this.needs)
      } else this.needs = 0
    }
  }

  /** What the clock says of it. */
  saw({ basis, changedAt }: Look) {
    // The first answer is on its way.
    if (!this.answered) return
    let changed = this.question.ofAll && basis > this.asked ? basis : 0
    let all = true
    for (const [id, was] of this.there) {
      const at = changedAt[id]
      if (at === undefined) {
        all = false
        continue
      }
      this.there.set(id, at !== null)
      if (was !== (at !== null)) changed = Number.POSITIVE_INFINITY
      else if (at !== null && at > this.asked) changed = Math.max(changed, at)
    }
    if (changed > 0) {
      if (this.idle) this.drop()
      else this.read(changed)
    } else if (this.retry) {
      this.retry = false
      this.read()
    } else if (all) {
      this.asked = Math.max(this.asked, basis)
      if (this.said === null) return
      // Nothing it says has changed since, so it is just as true now.
      this.basis = Math.max(this.basis, basis)
      this.checked = true
      if (!this.outOfTouch) return
      this.outOfTouch = false
      this.error = null
      this.show()
    }
  }

  /** The clock could not be asked. */
  lost(error: AinaError) {
    if (this.idle || !this.answered) return
    if (this.error === null) this.outOfTouch = true
    // What went wrong with the question itself may be over as well.
    else if (!this.outOfTouch) this.retry = true
    this.fail(error)
  }

  /** Those who show it are told, unless it says the same as before. */
  show() {
    if (this.said === null) return
    this.json = JSON.stringify(this.question.shown(this.said))
    for (const t of [...this.told]) this.tell(t)
  }
  private fail(error: AinaError) {
    this.error = error
    for (const t of [...this.told]) this.tell(t)
  }
  private tell(t: Told) {
    const { json, error } = this
    if (!this.told.has(t)) return
    if (error) {
      if (t.error?.code === error.code && t.error.message === error.message) return
      t.error = error
      safely(() => t.to.onError(error))
    } else if (json !== null && (t.error || t.has !== json)) {
      t.error = null
      t.has = json
      safely(() => t.to.onData(json))
    }
  }

  add(to: Subscriber): Told {
    const t: Told = { to, has: to.has, error: null }
    if (this.idle && this.said !== null) {
      this.checked = false
      this.poll.now()
    }
    this.told.add(t)
    if (!this.answered) this.read()
    // Not before whoever subscribes has the function that ends it.
    else queueMicrotask(() => this.tell(t))
    return t
  }
  peek = () => this.json
  /** Has nothing worth keeping, and nothing on its way. */
  get empty() {
    return !this.reading && (this.said === null || this.error !== null)
  }
}

/** All the questions of one kind. */
export function createShelf<T>(poll: Poll) {
  const entries = new Map<string, Entry<T>>()

  const each = (work: (e: Entry<T>) => void) => {
    for (const e of [...entries.values()]) work(e)
  }
  poll.join({
    nodes: () => [...entries.values()].flatMap((e) => (e.answered ? e.nodes() : [])),
    saw: (look) => each((e) => e.saw(look)),
    failed: (problem) => {
      const error = toAinaError(problem)
      each((e) => e.lost(error))
    },
    wrote: (nodeId, rev) =>
      each((e) => {
        if (!e.isOf(nodeId)) return
        if (e.idle) entries.delete(e.question.key)
        else e.read(rev)
      }),
  })

  function entryOf(question: Question<T>): Entry<T> {
    const { key } = question
    const had = entries.get(key)
    if (had) return had
    const made: Entry<T> = new Entry(question, poll, () => {
      if (entries.get(key) === made) entries.delete(key)
    })
    entries.set(key, made)
    return made
  }

  return {
    /** What there is to show before anything was asked. */
    peek: (key: string): string | null => entries.get(key)?.peek() ?? null,
    refresh: (key: string): void => entries.get(key)?.read(),
    refreshAll: () => each((e) => (e.idle ? entries.delete(e.question.key) : e.read())),
    subscribe(question: Question<T>, to: Subscriber): () => void {
      const { key } = question
      const entry = entryOf(question)
      const told = entry.add(to)
      const letGo = poll.hold()
      return () => {
        if (!entry.told.delete(told)) return
        letGo()
        if (!entry.idle || entries.get(key) !== entry) return
        entries.delete(key)
        if (entry.empty) return
        // Behind those that were left before it.
        entries.set(key, entry)
        const left = [...entries.values()].filter((e) => e.idle)
        for (const e of left.slice(0, Math.max(0, left.length - kept))) entries.delete(e.question.key)
      }
    },
  }
}
export type Shelf<T> = ReturnType<typeof createShelf<T>>
