/** What the developer tools of each tab have collected, kept up to date with the browser while they are looked at. */
import type {
  ConsoleEntry,
  DevtoolsAnswer,
  DevtoolsWant,
  Level,
  RequestEntry,
} from '../../../../../server/src/browser/devtools-types'
import type { LiveView } from './live'

export type Collected = {
  readonly log: string | null
  readonly seq: number
  /** The page the tab shows now. */
  readonly page: number
  readonly flooded: boolean
  readonly console: readonly ConsoleEntry[]
  readonly requests: readonly RequestEntry[]
}
type Feed = Extract<DevtoolsAnswer, { kind: 'feed' }>

const nothing: Collected = { log: null, seq: 0, page: 0, flooded: false, console: [], requests: [] }

function merged<T extends { readonly n: number; readonly at: number }>(
  have: readonly T[],
  fresh: readonly T[],
  oldest: number,
): readonly T[] {
  if (!fresh.length && (have[0]?.n ?? oldest) >= oldest) return have
  const all = new Map(have.map((e) => [e.n, e]))
  for (const e of fresh) all.set(e.n, e)
  // Frames and workers tell what they said earlier one after another.
  return [...all.values()].filter((e) => e.n >= oldest).sort((a, b) => a.at - b.at || a.n - b.n)
}

/** Takes in one answer. Numbers of another log mean nothing here, so then it starts over. */
export function taken(have: Collected, feed: Feed): Collected {
  const from = have.log === feed.log ? have : nothing
  return {
    log: feed.log,
    seq: feed.seq,
    page: feed.page,
    flooded: feed.flooded,
    console: merged(from.console, feed.console, feed.oldest.console),
    requests: merged(from.requests, feed.requests, feed.oldest.requests),
  }
}

export type Filter = {
  readonly keep: boolean
  /** Entries up to this one were cleared away by the person. */
  readonly after: number
  readonly text: string
}
const holds = (wanted: string, ...parts: (string | null)[]) => {
  const text = wanted.trim().toLowerCase()
  return !text || parts.some((p) => p?.toLowerCase().includes(text))
}
const order: readonly Level[] = ['debug', 'info', 'warning', 'error']

export function shownMessages(all: Collected, f: Filter, level: Level): ConsoleEntry[] {
  const here = all.console.filter((e) => e.n > f.after && (f.keep || e.page === all.page))
  // As in any browser: a page that clears its console clears it, unless the person keeps what was said.
  const start = f.keep ? 0 : here.findLastIndex((e) => e.type === 'cleared') + 1
  return here
    .slice(start && start - 1)
    .filter(
      (e) =>
        order.indexOf(e.level) >= order.indexOf(level) && holds(f.text, e.pieces.map((p) => p.text).join(''), e.source),
    )
}
export const shownRequests = (all: Collected, f: Filter): RequestEntry[] =>
  all.requests.filter((e) => e.n > f.after && (f.keep || e.page === all.page) && holds(f.text, e.url, e.method, e.type))

export const isBad = (r: RequestEntry) => r.state === 'failed' || (r.status ?? 0) >= 400

/** Asked for this often at most: a person reads no faster, and drawing takes its time too. */
const restMs = 250

/** One tab's. Asks for what is new once it is told there is something, and only while somebody looks. */
export class DevtoolsLog {
  private state = nothing
  private readonly listeners = new Set<() => void>()
  private asking = false
  private again = false

  constructor(private readonly ask: (want: DevtoolsWant) => Promise<DevtoolsAnswer | null>) {}

  readonly get = () => this.state
  readonly subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  async refresh(): Promise<void> {
    this.again = true
    if (this.asking || !this.listeners.size) return
    this.asking = true
    while (this.again && this.listeners.size) {
      this.again = false
      let next = this.state
      let more = true
      while (more) {
        const answer = await this.ask({ kind: 'feed', log: next.log, since: next.seq })
        if (answer?.kind !== 'feed') break
        next = taken(next, answer)
        more = answer.more
      }
      if (next !== this.state) {
        this.state = next
        for (const l of this.listeners) l()
      }
      await new Promise((r) => setTimeout(r, restMs))
    }
    this.asking = false
  }
}

/** The logs of the tabs whose tools are open. */
export class DevtoolsLogs {
  private readonly logs = new Map<string, DevtoolsLog>()

  constructor(private readonly live: LiveView) {
    live.onDevtools = (tab) => void this.logs.get(tab)?.refresh()
  }
  of(tab: string): DevtoolsLog {
    const log = this.logs.get(tab) ?? new DevtoolsLog((want) => this.live.devtools(tab, want))
    this.logs.set(tab, log)
    return log
  }
  close(tab: string) {
    if (this.logs.delete(tab)) void this.live.devtools(tab, { kind: 'close' })
  }
  /** Tabs that are gone take what they said with them. */
  keep(tabs: readonly { readonly id: string }[]) {
    for (const tab of [...this.logs.keys()]) if (!tabs.some((t) => t.id === tab)) this.close(tab)
  }
}
