/** The one question a page keeps asking for as long as it shows something: when its nodes last changed. */
import type { ActionContract } from '../../server/src/registry'
import type { NodeId } from './types'

const everyMs = 2000
/** As many as apps.versions takes at once. */
const most = 100
/** One the server would not take fails the whole question, for everything else on the page too. */
const isNode = (id: NodeId) => /^nd_[0-9A-Z]{26}$/.test(id)

export type Look = ActionContract['apps.versions']['output']
/** Something on the page that goes by nodes. */
export type Watching = {
  nodes(): Iterable<NodeId>
  /** Nodes that came up since the question was sent are not in the answer. null: deleted, or out of reach. */
  saw(look: Look): void
  failed(problem: unknown): void
  /** This page itself wrote to a node, at `rev`. `tables`: to these of its tables and nothing else. */
  wrote(nodeId: NodeId, rev: number, tables: readonly string[] | null): void
}

export function createPoll(versions: (ids: readonly NodeId[]) => Promise<Look>) {
  const all = new Set<Watching>()
  let holds = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let soon: ReturnType<typeof setTimeout> | undefined
  let busy = false
  let missed = false
  /** The furthest the project's clock is known to be. A rewind moves it on as well. */
  let clock = 0
  const reached = (at: number) => {
    clock = Math.max(clock, at)
  }

  async function look() {
    if (holds === 0 || document.visibilityState !== 'visible') return
    if (busy) {
      missed = true
      return
    }
    busy = true
    try {
      const ids = [...new Set([...all].flatMap((w) => [...w.nodes()]))].filter(isNode)
      const parts = Array.from({ length: Math.max(1, Math.ceil(ids.length / most)) }, (_, i) =>
        versions(ids.slice(i * most, (i + 1) * most)),
      )
      const looks = await Promise.all(parts)
      const changedAt = Object.assign({}, ...looks.map((l) => l.changedAt)) as Look['changedAt']
      const basis = Math.min(...looks.map((l) => l.basis)) as Look['basis']
      reached(basis)
      for (const w of [...all]) w.saw({ basis, changedAt })
    } catch (e) {
      for (const w of [...all]) w.failed(e)
    } finally {
      busy = false
      if (missed) now()
      missed = false
    }
  }
  const tick = () => void look()
  /** Looks at once, however often this is called in one go. */
  function now() {
    if (soon !== undefined) return
    soon = setTimeout(() => {
      soon = undefined
      tick()
    })
  }

  return {
    clock: () => clock,
    reached,
    now,
    join(w: Watching): () => void {
      all.add(w)
      return () => void all.delete(w)
    },
    wrote(nodeId: NodeId, rev: number, tables: readonly string[] | null = null) {
      reached(rev)
      for (const w of [...all]) w.wrote(nodeId, rev, tables)
    },
    /** Keeps it going until the function it returns is called: somebody is looking. */
    hold(): () => void {
      if (holds++ === 0) {
        timer = setInterval(tick, everyMs)
        document.addEventListener('visibilitychange', tick)
      }
      let held = true
      return () => {
        if (!held) return
        held = false
        if (--holds > 0) return
        clearInterval(timer)
        document.removeEventListener('visibilitychange', tick)
      }
    },
  }
}
export type Poll = ReturnType<typeof createPoll>
