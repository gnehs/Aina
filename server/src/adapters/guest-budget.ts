/**
 * How much of the server's time people without an account may take. Nobody knows who they are, and one
 * spreadsheet can cost as much as a thousand small requests, so what is counted is time and not requests.
 * Each address has some, and all of them together have some; both fill up again at a steady rate, and one
 * request may take more than is left, which is then owed. Kept in memory, like the login limits.
 *
 * And how much of its memory: an answer nobody reads stays here until the connection ends, so those that
 * are still being read have a limit together, per address and for all of them.
 */
import { createRoom } from '../core/flow'
import { inPieces } from './pieces'

export type GuestPolicy = {
  /** Milliseconds of work held back for a burst, and how many come back each second. */
  readonly address: { readonly size: number; readonly perSecond: number }
  readonly everyone: { readonly size: number; readonly perSecond: number }
}

/** All guests together never take more than a quarter of the one thread that serves everybody. */
export const guestPolicy: GuestPolicy = {
  address: { size: 4_000, perSecond: 100 },
  everyone: { size: 8_000, perSecond: 250 },
}

const mb = 1024 * 1024
/** A class reads the same large sheet from a single address; those there is no room for ask again. */
export const guestAnswers = {
  room: { all: 192 * mb, each: 64 * mb },
  /** One nobody read any of for this long is dropped. */
  quietMs: 30_000,
  /** What to tell those there is no room for. */
  retryAfterMs: 3_000,
}
export type GuestAnswers = typeof guestAnswers

const everyone = 'everyone'
const maxAddresses = 10_000

export function createGuestBudget(
  policy: GuestPolicy = guestPolicy,
  clock: () => number = () => performance.now(),
  answers: GuestAnswers = guestAnswers,
) {
  const room = createRoom(answers.room)
  /** Time left as of `at`. One that is full again is the same as no entry. */
  const left = new Map<string, { readonly ms: number; readonly at: number }>()
  const ruleOf = (key: string) => (key === everyone ? policy.everyone : policy.address)
  const leftOf = (key: string, now: number) => {
    const b = left.get(key)
    const { size, perSecond } = ruleOf(key)
    return b ? Math.min(size, b.ms + ((now - b.at) / 1000) * perSecond) : size
  }
  const take = (key: string, ms: number, now: number) => {
    const rest = leftOf(key, now) - ms
    left.delete(key)
    left.set(key, { ms: rest, at: now })
  }

  /** `each`: what one that was under way all along has been charged. Those that overlap share the time between them. */
  let underWay = 0
  let each = 0
  let countedTo = 0
  const count = (now: number) => {
    if (underWay > 0) each += (now - countedTo) / underWay
    countedTo = now
  }

  /**
   * One starts at a time, with a pause for everybody else's requests in between. Without it many sent at
   * once would all be let in before the first had been counted, and keep the thread until the last is done.
   */
  let turns = Promise.resolve()
  const turn = () => {
    turns = turns.then(() => new Promise<void>((next) => setImmediate(next)))
    return turns
  }

  return {
    /** The body of an answer, counted until it is read or given up; or how long to wait. */
    carry(
      address: string | null,
      answer: string,
    ): { readonly ok: true; readonly body: ReadableStream<Uint8Array> } | { readonly ok: false; retryAfterMs: number } {
      const bytes = new TextEncoder().encode(answer)
      // One larger than an address may have goes out when it is the only one, or it never would.
      const back = room.take(address ?? 'unknown', Math.min(bytes.length, answers.room.each))
      if (!back) return { ok: false, retryAfterMs: answers.retryAfterMs }
      return { ok: true, body: inPieces(bytes, back, answers.quietMs) }
    },
    /**
     * Runs `work` and counts the time it took, or says how long to wait. `address` null: it is not known,
     * and only what everyone has is counted. Do not wait for the guest in `work`: a slow sender would be
     * charged for as time spent.
     */
    async spend<T>(
      address: string | null,
      work: () => T | Promise<T>,
    ): Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly retryAfterMs: number }> {
      await turn()
      const start = clock()
      const keys = address === null ? [everyone] : [`from ${address}`, everyone]
      const waits = keys.map((k) => (Math.max(0, 1 - leftOf(k, start)) / ruleOf(k).perSecond) * 1000)
      const retryAfterMs = Math.max(...waits)
      if (retryAfterMs > 0) return { ok: false, retryAfterMs }
      count(start)
      underWay++
      const before = each
      try {
        return { ok: true, value: await work() }
      } finally {
        const now = clock()
        count(now)
        underWay--
        for (const k of keys) take(k, each - before, now)
        for (const [k] of left) {
          if (left.size <= maxAddresses && leftOf(k, now) < ruleOf(k).size) break
          if (k !== everyone) left.delete(k)
        }
      }
    },
  }
}

export type GuestBudget = ReturnType<typeof createGuestBudget>
