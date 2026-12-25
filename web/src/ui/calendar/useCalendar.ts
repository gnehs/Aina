/** Reading `calendar.events` for the days on screen: again when a clock moves, never on a timer. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DayRange } from '../../../../server/src/kinds/database/events'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { ProjectId } from '../../domain'
import { useWorkspace } from '../../state/workspace'
import { useTryAgain } from '../hooks'
import type { Answered, Source } from './items'

type Part = Extract<Output<'calendar.events'>['projects'][number], { sources: unknown }>
export type Addable = NonNullable<Part['addable']>[number] & { readonly projectId: ProjectId }

type Read = {
  /** The days and the calendar that `known` may be sent for. */
  readonly key: string
  readonly members: string
  readonly days: DayRange
  readonly parts: ReadonlyMap<ProjectId, Part>
  /** What the clocks stood at when this was asked. */
  readonly clocks: Readonly<Record<string, number>>
}

/**
 * `calendar`: whose calendar it is, a project's id. `ids`: the projects on it. One that leaves them is off
 * the calendar at once, whether or not the next read succeeds.
 */
export function useCalendar(calendar: ProjectId, ids: readonly ProjectId[], { from, to }: DayRange) {
  const clocks = useWorkspace((s) => s.clocks)
  const members = [...ids].sort().join()
  const key = `${calendar} ${from} ${to}`
  const [read, setRead] = useState<Read | null>(null)
  const [failed, setFailed] = useState(false)
  const latest = useRef(read)
  latest.current = read
  const asked = useRef(0)

  /** `all`: everything anew, for what was just done here and the clock has not told of. */
  const load = async (all = false) => {
    const n = ++asked.current
    const had = latest.current?.key === key ? latest.current : null
    const at = clocks
    try {
      const known = had && !all && Object.fromEntries([...had.parts].map(([id, part]) => [id, part.basis]))
      const r = await api.call('calendar.events', { projectId: calendar, from, to, ...(known && { known }) })
      if (n !== asked.current) return
      setFailed(false)
      const parts = new Map<ProjectId, Part>()
      for (const now of r.projects) {
        const part = 'sources' in now ? now : had?.parts.get(now.projectId)
        if (part) parts.set(now.projectId, part)
      }
      setRead({ key, members, days: { from, to }, parts, clocks: at })
    } catch {
      if (n === asked.current) setFailed(true)
    }
  }

  const stale =
    read?.key !== key ||
    read.members !== members ||
    ids.some((id) => {
      const clock = clocks[id] ?? 0
      return clock !== 0 && clock !== (read.clocks[id] ?? 0) && clock !== read.parts.get(id)?.basis
    })
  const loadRef = useRef(load)
  loadRef.current = load
  const moved = ids.map((id) => clocks[id] ?? 0).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the days, the projects and their clocks say when to ask
  useEffect(() => {
    if (stale) void loadRef.current()
  }, [key, members, moved])
  const retried = useCallback(() => void loadRef.current(), [])
  useTryAgain(failed, retried)

  const parts = read ? ids.flatMap((id) => read.parts.get(id) ?? []) : []
  const answered: readonly Answered[] | null = read && parts
  return {
    /** The last answer that came, so the screen is not emptied while the next one is on its way. */
    answered,
    sources: parts.flatMap((p): Source[] => p.sources.map((s) => ({ ...s, projectId: p.projectId }))),
    addable: parts.flatMap((p): Addable[] => (p.addable ?? []).map((a) => ({ ...a, projectId: p.projectId }))),
    /** The days the last answer is about. */
    days: read?.days ?? null,
    /** Whether those are the days on screen: only then does nothing in them mean that there is nothing. */
    current: read?.key === key,
    failed,
    reload: () => void loadRef.current(true),
    retry: () => {
      setFailed(false)
      void loadRef.current()
    },
  }
}
