/** Reading `calendar.events` for the days on screen: again when a project's clock moves, never on a timer. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DayRange } from '../../../../server/src/kinds/database/events'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { ProjectId } from '../../domain'
import { useWorkspace } from '../../state/workspace'
import { useTryAgain } from '../hooks'
import type { Answered } from './items'

type Project = Extract<Output<'calendar.events'>['projects'][number], { sources: unknown }>
export type Addable = NonNullable<Project['addable']>[number]

type Read = { readonly key: string; readonly days: DayRange; readonly answer: Project; readonly clock: number }

export function useCalendar(projectId: ProjectId, { from, to }: DayRange) {
  const clock = useWorkspace((s) => s.clocks[projectId] ?? 0)
  const key = `${projectId} ${from} ${to}`
  const [read, setRead] = useState<Read | null>(null)
  const [failed, setFailed] = useState(false)
  const latest = useRef(read)
  latest.current = read
  const asked = useRef(0)

  const load = useCallback(
    /** `all`: everything anew, for what was just done here and the clock has not told of. */
    async (all = false) => {
      const n = ++asked.current
      const had = latest.current?.key === key ? latest.current : null
      try {
        const r = await api.call('calendar.events', {
          ...{ projectId, from, to },
          ...(had && !all && { known: { [projectId]: had.answer.basis } }),
        })
        if (n !== asked.current) return
        const [now] = r.projects
        setFailed(false)
        if (!now) return
        if ('sources' in now) setRead({ key, days: { from, to }, answer: now, clock })
        else if (had) setRead({ ...had, clock })
      } catch {
        if (n === asked.current) setFailed(true)
      }
    },
    [projectId, from, to, key, clock],
  )

  const stale = read?.key !== key || (clock !== 0 && clock !== read.clock && clock !== read.answer.basis)
  const loadRef = useRef(load)
  loadRef.current = load
  // biome-ignore lint/correctness/useExhaustiveDependencies: the days and the clock say when to ask
  useEffect(() => {
    if (stale) void loadRef.current()
  }, [key, clock])
  useTryAgain(failed, load)

  const answered: Answered | null = read && {
    projectId,
    sources: read.answer.sources,
    events: read.answer.events,
  }
  return {
    /** The last answer that came, so the screen is not emptied while the next one is on its way. */
    answered,
    addable: read?.answer.addable ?? [],
    /** The days the last answer is about. */
    days: read?.days ?? null,
    /** Whether those are the days on screen: only then does nothing in them mean that there is nothing. */
    current: read?.key === key,
    failed,
    reload: () => void load(true),
    retry: () => {
      setFailed(false)
      void load()
    },
  }
}
