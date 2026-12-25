/**
 * What each calendar leaves out, as the server last said, with what this tab has asked for and not been
 * answered yet done to it. Every write says how one thing is to be, so writes about different things go out
 * at the same time; about the same thing one goes at a time, and of those that wait only the last.
 */
import type { ProjectId } from '../../domain'
import { type Change, type Hidden, isSame, withChange } from './choices'

/** A project's calendar, or null for the calendar of all projects. */
export type CalendarOf = ProjectId | null

type Kept = {
  /** What the last read said, and the writes that were answered since. */
  said: readonly Hidden[]
  /** Asked for and not answered yet, in order. */
  pending: readonly Change[]
  /** Writes that got no answer. They may have been saved all the same: the next read tells. */
  unsure: readonly Change[]
  shown: readonly Hidden[]
  /** Moves with every write that ends, answered or not. */
  ended: number
}

const nothing: readonly Hidden[] = []
const others = (changes: readonly Change[], than: Change) => changes.filter((c) => !isSame(c, than))

export function createHidden(around: {
  send(calendar: CalendarOf, change: Change): Promise<unknown>
  /** It got no answer, and is shown as it was again. */
  failed(): void
  /** What got no answer turns out to have been saved. */
  arrived(): void
}) {
  const calendars = new Map<CalendarOf, Kept>()
  const listeners = new Set<() => void>()
  const kept = (calendar: CalendarOf): Kept => {
    let found = calendars.get(calendar)
    if (!found) {
      found = { said: nothing, pending: [], unsure: [], shown: nothing, ended: 0 }
      calendars.set(calendar, found)
    }
    return found
  }
  const tell = (k: Kept) => {
    k.shown = k.pending.reduce(withChange, k.said)
    for (const l of listeners) l()
  }

  async function write(calendar: CalendarOf, k: Kept, change: Change): Promise<void> {
    const saved = await around.send(calendar, change).then(
      () => true,
      () => false,
    )
    k.ended++
    const last = k.pending.findLast((c) => isSame(c, change))
    const next = last === change ? undefined : last
    k.pending = k.pending.filter((c) => c === next || !isSame(c, change))
    if (saved) k.said = withChange(k.said, change)
    // The one after it settles how this is to be.
    k.unsure = saved || next ? others(k.unsure, change) : [...others(k.unsure, change), change]
    if (next) void write(calendar, k, next)
    tell(k)
    if (!saved && !next) around.failed()
  }

  return {
    of: (calendar: CalendarOf) => calendars.get(calendar)?.shown ?? nothing,
    subscribe(l: () => void) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    /** Whether only a read can tell what the server has. */
    unsure: (calendar: CalendarOf) => (calendars.get(calendar)?.unsure.length ?? 0) > 0,
    /** Taken before a read, and handed back with what it answered. */
    mark: (calendar: CalendarOf) => kept(calendar).ended,
    /** Whether the answer was taken. One asked for before a write ended may be from before it: it is to be read again. */
    heard(calendar: CalendarOf, hidden: readonly Hidden[], mark: number): boolean {
      const k = kept(calendar)
      if (mark !== k.ended) return false
      const { unsure } = k
      if (unsure.length === 0 && JSON.stringify(hidden) === JSON.stringify(k.said)) return true
      k.said = hidden
      k.unsure = []
      tell(k)
      if (unsure.length && unsure.every((c) => hidden.some((h) => isSame(h, c)) !== c.shown)) around.arrived()
      return true
    },
    set(calendar: CalendarOf, changes: readonly Change[]): void {
      const k = kept(calendar)
      for (const change of changes) {
        // Its own object, so that answering it takes away this one only.
        const asked = { ...change }
        const waits = k.pending.some((c) => isSame(c, asked))
        k.pending = [...k.pending, asked]
        if (!waits) void write(calendar, k, asked)
      }
      tell(k)
    },
    /** Whether something asked for has not been answered yet. */
    unsaved: () => [...calendars.values()].some((k) => k.pending.length > 0),
    /**
     * For a page that may be about to go: all of it once more, waiting for nothing. What arrives twice says
     * the same twice.
     */
    sendAll(): void {
      for (const [calendar, k] of calendars)
        for (const change of k.pending)
          if (k.pending.findLast((c) => isSame(c, change)) === change) around.send(calendar, change).catch(() => {})
    },
  }
}
