import { askLimits } from '../limits'
import { registry } from './names'

/** The one way out to npm, for builds (store.ts) and for a project's own pnpm (mirror.ts). */

/** A request to npm. Tests answer it themselves. */
export type AskNpm = (path: string, init: { signal: AbortSignal; accept?: string }) => Promise<Response>

/** To npm and nowhere else, whatever its answer says. `at` is npm's address, another one only in tests. */
export const npmAt =
  (at: string = registry): AskNpm =>
  (path, { signal, accept }) =>
    fetch(`${at}/${path}`, {
      signal,
      redirect: 'error',
      credentials: 'omit',
      headers: { 'user-agent': 'aina', ...(accept ? { accept } : {}) },
    })

/** The project has asked npm for as much as it may in one hour. */
export class Spent extends Error {
  constructor(
    readonly why: 'requests' | 'unknown',
    readonly seconds: number,
  ) {
    super(why)
  }
}

const hour = 3_600_000
type Count = { readonly since: number; requests: number; unknown: number; open: number; waiting: (() => void)[] }

/**
 * Asks npm for one project. A name can carry something out (docs/decisions/32), so what a project asks for is
 * counted in one place, whether its lockfile or a command of its own names it. A request is counted before
 * it leaves. One whose name npm turns out to know gives its place among the unknown ones back; until then
 * others wait for that place, and are not sent.
 */
export function askingFor(o: { readonly ask: AskNpm; readonly now: () => number }) {
  const counts = new Map<string, Count>()

  function countOf(project: string): Count {
    const now = o.now()
    for (const [id, c] of counts) if (now - c.since >= hour) counts.delete(id)
    const count = counts.get(project) ?? { since: now, requests: 0, unknown: 0, open: 0, waiting: [] }
    counts.set(project, count)
    return count
  }

  return async (project: string, path: string, init: Parameters<AskNpm>[1]): Promise<Response> => {
    let count = countOf(project)
    while (count.unknown < askLimits.unknown && count.unknown + count.open >= askLimits.unknown) {
      const { waiting } = count
      await new Promise<void>((go) => waiting.push(go))
      count = countOf(project)
    }
    const spent = (why: Spent['why']) => new Spent(why, Math.ceil((count.since + hour - o.now()) / 1000))
    if (count.unknown >= askLimits.unknown) throw spent('unknown')
    if (count.requests >= askLimits.requests) throw spent('requests')
    init.signal.throwIfAborted()
    count.requests++
    count.open++
    try {
      const res = await o.ask(path, init)
      // An npm that is down or busy says nothing about the name.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) count.unknown++
      return res
    } finally {
      count.open--
      for (const go of count.waiting.splice(0)) go()
    }
  }
}
export type NpmFor = ReturnType<typeof askingFor>

/** Runs at most so many at once, in the order they came. */
export function turns(most: number) {
  let busy = 0
  const waiting: (() => void)[] = []
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (busy >= most) await new Promise<void>((go) => waiting.push(go))
    busy++
    try {
      return await work()
    } finally {
      busy--
      waiting.shift()?.()
    }
  }
}
