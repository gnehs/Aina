/**
 * Where the person has been in their own tabs, and the sites they keep on a new tab. Two files in the
 * profile's folder, so clearing the browser clears them (docs/decisions/77-browser-places.md).
 */
import { readFileSync } from 'node:fs'
import type { Site, Suggestion, Visit } from './protocol'
import { plain } from './shown'

export const placesPolicy = {
  visits: 2_000,
  keptMs: 90 * 86_400_000,
  /** As many as a new tab shows, so that one the person added is never out of sight. */
  pinned: 8,
  removed: 50,
  shown: 8,
  /** Cut short, a longer address would lead somewhere else: it is not kept at all. */
  url: 2_000,
  title: 300,
  /** A visit this much older weighs half as much. */
  halfLifeMs: 14 * 86_400_000,
  /** A page may name itself a moment after its address changed. Later it is another thing it says. */
  namingMs: 10_000,
  writeMs: 1_000,
  page: 100,
  suggested: 6,
} as const

/** `icon`: the name of its file in the icons' folder, never the key a page of aina asks by. */
type Entry = { readonly url: string; title: string; at: number; times: number; icon: string | null }
type Pinned = { readonly url: string; readonly title: string; readonly icon: string | null }

/** An address as it may be written down, or null: only the web, without a name or password in it. */
export function keptAddress(url: string, redact: (s: string) => string = (s) => s): string | null {
  if (!URL.canParse(url)) return null
  const u = new URL(url)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  u.username = ''
  u.password = ''
  const kept = redact(u.href)
  return kept.length <= placesPolicy.url && URL.canParse(kept) ? kept : null
}

/** What counts as one site. */
const siteOf = (url: string): string => new URL(url).host.replace(/^www\./, '')

/** How much the times somebody went somewhere count now. */
const weightOf = (v: Readonly<Entry>, now: number) => v.times * 2 ** ((v.at - now) / placesPolicy.halfLifeMs)

/** The sites of a new tab: the person's own first, then those they have been to most, lately. */
export function topSites(
  visits: Iterable<Readonly<Entry>>,
  pinned: readonly Pinned[],
  removed: ReadonlySet<string>,
  now: number,
): Site[] {
  type Seen = { weight: number; best: Readonly<Entry>; bestWeight: number; root?: Readonly<Entry>; icon: Entry['icon'] }
  const sites = new Map<string, Seen>()
  const byUrl = new Map<string, Readonly<Entry>>()
  for (const v of visits) {
    byUrl.set(v.url, v)
    const weight = weightOf(v, now)
    const key = siteOf(v.url)
    const seen = sites.get(key) ?? { weight: 0, best: v, bestWeight: 0, icon: null }
    sites.set(key, seen)
    seen.weight += weight
    seen.icon = v.icon ?? seen.icon
    if (weight > seen.bestWeight) Object.assign(seen, { best: v, bestWeight: weight })
    if (new URL(v.url).pathname === '/' && !new URL(v.url).search) seen.root = v
  }
  const own = pinned.map((p): Site => {
    const seen = byUrl.get(p.url)
    const icon = seen?.icon ?? p.icon ?? sites.get(siteOf(p.url))?.icon ?? null
    return { url: p.url, title: seen?.title || p.title, icon, pinned: true }
  })
  const taken = new Set(pinned.map((p) => siteOf(p.url)))
  const often = [...sites]
    .filter(([key]) => !taken.has(key) && !removed.has(key))
    .sort(([, a], [, b]) => b.weight - a.weight)
    .map(([, seen]): Site => {
      const to = seen.root ?? seen.best
      return { url: to.url, title: to.title, icon: to.icon ?? seen.icon, pinned: false }
    })
  return [...own, ...often].slice(0, placesPolicy.shown)
}

/** Whether `word` begins the text, or a run of letters and numbers in it. */
function startsRun(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (at === 0 || !/[\p{L}\p{N}]$/u.test(text.slice(Math.max(0, at - 2), at))) return true
  }
  return false
}

/**
 * The pages offered while an address is typed, out of where the person has been and what they added
 * themselves. Every word typed has to be in one. Those a word of which begins the site's name come
 * first, then those where one begins some run of the title or address; then the ones been to most, lately.
 */
export function suggest(
  visits: Iterable<Readonly<Entry>>,
  pinned: readonly Pinned[],
  typed: string,
  now: number,
): Suggestion[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const pages = new Map<string, Readonly<Entry>>()
  for (const p of pinned) pages.set(p.url, { ...p, at: 0, times: 0 })
  for (const v of visits) {
    const own = pages.get(v.url)
    pages.set(v.url, { ...v, title: v.title || own?.title || '', icon: v.icon ?? own?.icon ?? null })
  }
  const found: { page: Readonly<Entry>; rank: number; weight: number }[] = []
  for (const page of pages.values()) {
    const texts = [page.title, page.url, readable(page.url)].map((s) => s.toLowerCase())
    if (!words.every((w) => texts.some((s) => s.includes(w)))) continue
    const names = [new URL(page.url).host, siteOf(page.url)]
    const rank = words.some((w) => names.some((s) => s.startsWith(w)))
      ? 0
      : words.some((w) => texts.some((s) => startsRun(s, w)))
        ? 1
        : 2
    found.push({ page, rank, weight: weightOf(page, now) })
  }
  return found
    .sort((a, b) => a.rank - b.rank || b.weight - a.weight || b.page.at - a.page.at)
    .slice(0, placesPolicy.suggested)
    .map(({ page: { url, title, icon } }) => ({ url, title, icon }))
}

const isIcon = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{24}$/.test(v)
const field = (v: unknown, name: string): unknown => (typeof v === 'object' && v ? Reflect.get(v, name) : undefined)
const listIn = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** What a file holds. One that is not there or not JSON holds nothing. */
function readFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** A page as it was written down, or null when it is not one. */
function pageIn(v: unknown): Pinned | null {
  const url = field(v, 'url')
  const title = field(v, 'title')
  const icon = field(v, 'icon')
  if (typeof url !== 'string' || typeof title !== 'string' || keptAddress(url) !== url) return null
  return { url, title: plain(title, placesPolicy.title), icon: isIcon(icon) ? icon : null }
}

export function createPlaces(
  paths: { readonly history: string; readonly sites: string },
  write: (path: string, content: string) => void,
) {
  /** By address, the one longest ago first. */
  const visits = new Map<string, Entry>()
  const pinned: Pinned[] = []
  /** Sites, not addresses. */
  const removed = new Set<string>()

  const entries = listIn(readFile(paths.history)).flatMap((v): Entry[] => {
    const page = pageIn(v)
    const at = field(v, 'at')
    const times = field(v, 'times')
    if (!page || !Number.isSafeInteger(at) || !Number.isSafeInteger(times)) return []
    return [{ ...page, at: at as number, times: times as number }]
  })
  for (const e of entries.sort((a, b) => a.at - b.at)) visits.set(e.url, e)
  /** Never two visits at the same moment: a moment is where the next part of a list starts. */
  let latest = Math.max(0, ...entries.map((e) => e.at))
  const sites = readFile(paths.sites)
  for (const v of listIn(field(sites, 'pinned')).slice(0, placesPolicy.pinned)) {
    const page = pageIn(v)
    if (page) pinned.push(page)
  }
  for (const v of listIn(field(sites, 'removed')).slice(-placesPolicy.removed)) {
    if (typeof v === 'string') removed.add(v)
  }

  const unwritten = new Set<'history' | 'sites'>()
  let timer: ReturnType<typeof setTimeout> | null = null
  function flush() {
    if (timer) clearTimeout(timer)
    timer = null
    if (unwritten.has('history')) write(paths.history, JSON.stringify([...visits.values()]))
    if (unwritten.has('sites')) write(paths.sites, JSON.stringify({ pinned, removed: [...removed] }))
    unwritten.clear()
  }
  function changed(what: 'history' | 'sites') {
    unwritten.add(what)
    timer ??= setTimeout(flush, placesPolicy.writeMs)
  }

  /** Drops what is too old or too much. */
  function prune() {
    const oldest = Date.now() - placesPolicy.keptMs
    for (const [url, e] of visits) {
      if (e.at >= oldest && visits.size <= placesPolicy.visits) break
      visits.delete(url)
      changed('history')
    }
  }
  const top = () => {
    prune()
    return topSites(visits.values(), pinned, removed, Date.now())
  }

  function unpin(site: string): boolean {
    const at = pinned.findIndex((p) => siteOf(p.url) === site)
    if (at < 0) return false
    pinned.splice(at, 1)
    changed('sites')
    return true
  }

  return {
    /** The person has come to this page. */
    visit(url: string, title: string, icon: string | null) {
      const had = visits.get(url)
      latest = Math.max(Date.now(), latest + 1)
      visits.delete(url)
      visits.set(url, {
        url,
        title: plain(title, placesPolicy.title),
        at: latest,
        times: (had?.times ?? 0) + 1,
        icon: icon ?? had?.icon ?? null,
      })
      changed('history')
      prune()
    },
    /** What the page calls itself now. Heard only just after it was come to. */
    name(url: string, title: string) {
      const e = visits.get(url)
      const said = plain(title, placesPolicy.title)
      if (!e || !said || e.title === said || Date.now() - e.at > placesPolicy.namingMs) return
      e.title = said
      changed('history')
    },
    icon(url: string, icon: string) {
      const e = visits.get(url)
      if (!e || e.icon === icon) return
      e.icon = icon
      changed('history')
    },
    /** Newest first. `before`: the moment the part before ended at. */
    history(find: string, before: number | null): { items: Visit[]; next: number | null } {
      prune()
      const words = find.trim().toLowerCase()
      const found = [...visits.values()].reverse().filter((e) => {
        if (before !== null && e.at >= before) return false
        if (!words) return true
        return [e.title, e.url, readable(e.url)].some((s) => s.toLowerCase().includes(words))
      })
      const items = found.slice(0, placesPolicy.page).map(({ url, title, at, icon }) => ({ url, title, at, icon }))
      return { items, next: found.length > items.length ? (items.at(-1)?.at ?? null) : null }
    },
    suggest(typed: string): Suggestion[] {
      prune()
      return suggest(visits.values(), pinned, typed, Date.now())
    },
    /** One address, or all of them. */
    forget(url: string | null) {
      if (url === null) visits.clear()
      else if (!visits.delete(url)) return
      changed('history')
    },
    sites: () => ({ sites: top(), visited: visits.size > 0 }),
    /** Keeps a site on a new tab, at the address given. No more than a new tab shows. */
    pin(url: string) {
      const site = siteOf(url)
      const at = pinned.findIndex((p) => siteOf(p.url) === site)
      if (at < 0 && pinned.length >= placesPolicy.pinned) return
      const seen = visits.get(url)
      const page = { url, title: seen?.title ?? '', icon: seen?.icon ?? null }
      if (at < 0) pinned.push(page)
      else pinned[at] = page
      removed.delete(site)
      changed('sites')
    },
    unpin(url: string) {
      unpin(siteOf(url))
    },
    /** Takes a site off the new tab until the person adds it again. */
    remove(url: string) {
      const site = siteOf(url)
      unpin(site)
      removed.delete(site)
      removed.add(site)
      const [oldest] = removed
      if (removed.size > placesPolicy.removed && oldest !== undefined) removed.delete(oldest)
      changed('sites')
    },
    flush,
    /** Forgets everything, also what was about to be written. */
    clear() {
      if (timer) clearTimeout(timer)
      timer = null
      unwritten.clear()
      visits.clear()
      pinned.length = 0
      removed.clear()
    },
  }
}

/** An address as a person types it, so that a search in Chinese finds it. */
function readable(url: string): string {
  try {
    return decodeURI(url)
  } catch {
    return url
  }
}
