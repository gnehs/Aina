/**
 * The connections that were turned away, in places that do not move. Letting one through decides where a
 * project's files can go, so the button for it must not become another one's while a hand is on its way.
 */
import { siteCovers } from '../../../../../server/src/core/reach'
import type { Inside } from './live'

export type Refused = Inside['blocked'][number]
type Reached = { readonly host: string; readonly port: number }

export const keyOf = ({ host, port, why }: Pick<Refused, 'host' | 'port' | 'why'>) => `${host}:${port}:${why}`
/** Rows one page keeps. The server keeps fewer; a project that is turned away more often shows no new ones. */
const most = 200

/** Those shown stay where they are, also once the server has dropped them. New ones come after. */
export function keepPlaces(shown: readonly Refused[], now: readonly Refused[]): readonly Refused[] {
  const fresh = new Map(now.map((b) => [keyOf(b), b]))
  const kept = shown.map((b) => fresh.get(keyOf(b)) ?? b)
  for (const b of shown) fresh.delete(keyOf(b))
  // The server's come newest first.
  return [...kept, ...[...fresh.values()].reverse()].slice(0, most)
}

export const isAllowed = (sites: readonly string[], b: Reached) => sites.some((s) => siteCovers(s, b))

/** What the notice is about: the one it was already about as long as that waits, else the newest. */
export function noticeOf(
  blocked: readonly Refused[],
  sites: readonly string[],
  dismissed: ReadonlySet<string>,
  before: string | null,
): { readonly about: Refused; readonly waiting: readonly Refused[] } | null {
  const waiting = blocked.filter((b) => b.why === 'not_listed' && !isAllowed(sites, b) && !dismissed.has(keyOf(b)))
  const about = waiting.find((b) => keyOf(b) === before) ?? waiting.toSorted((a, b) => b.at.localeCompare(a.at))[0]
  return about ? { about, waiting } : null
}
