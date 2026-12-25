/** Reading `calendar.events` for the days on screen: again when a clock moves, never on a timer. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DayRange } from '../../../../server/src/kinds/database/events'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { ProjectId } from '../../domain'
import { useWorkspace, workspace } from '../../state/workspace'
import { useTryAgain } from '../hooks'
import type { CalendarOf } from './hidden'
import type { Answered, Source } from './items'
import { hidden, useUnsure } from './useHidden'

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
 * `calendar`: whose calendar it is, a project's id or null for that of all. `ids`: the projects on it. One that leaves them is off
 * the calendar at once, whether or not the next read succeeds.
 */
export function useCalendar(calendar: CalendarOf, ids: readonly ProjectId[], { from, to }: DayRange) {
  const clocks = useWorkspace((s) => s.clocks)
  const members = [...ids].sort().join()
  const key = `${calendar} ${from} ${to}`
  const [read, setRead] = useState<Read | null>(null)
  const [failed, setFailed] = useState(false)
  const latest = useRef(read)
  latest.current = read
  /**
   * The read that is on its way: one at a time for what is on the screen, so that a slow server is not left with
   * a line of them, and every answer counts. `again`: another is to follow it.
   */
  const going = useRef<{ readonly key: string; readonly stop: AbortController; again: boolean } | null>(null)

  const load = async () => {
    if (going.current?.key === key) {
      going.current.again = true
      return
    }
    // What was asked for other days is of no use any more.
    going.current?.stop.abort()
    const mine = { key, stop: new AbortController(), again: false }
    going.current = mine
    const had = latest.current?.key === key ? latest.current : null
    const at = clocks
    const mark = hidden.mark(calendar)
    try {
      const known = had && Object.fromEntries([...had.parts].map(([id, part]) => [id, part.basis]))
      const which = calendar === null ? {} : { projectId: calendar }
      const r = await api.call(
        'calendar.events',
        { ...which, from, to, ...(known && { known }) },
        { signal: mine.stop.signal },
      )
      if (going.current !== mine) return
      setFailed(false)
      if (!hidden.heard(calendar, r.hidden, mark)) mine.again = true
      const parts = new Map<ProjectId, Part>()
      for (const now of r.projects) {
        const part = 'sources' in now ? now : had?.parts.get(now.projectId)
        if (part) parts.set(now.projectId, part)
      }
      latest.current = { key, members, days: { from, to }, parts, clocks: at }
      setRead(latest.current)
    } catch {
      if (going.current !== mine) return
      // Tried again by itself, and then for everything there is to know.
      mine.again = false
      setFailed(true)
    }
    going.current = null
    if (mine.again) void loadRef.current()
  }

  const unsure = useUnsure(calendar)
  const stale =
    unsure ||
    read?.key !== key ||
    read.members !== members ||
    ids.some((id) => {
      const clock = clocks[id] ?? 0
      return clock !== 0 && clock !== (read.clocks[id] ?? 0) && clock !== read.parts.get(id)?.basis
    })
  const loadRef = useRef(load)
  loadRef.current = load
  const moved = ids.map((id) => clocks[id] ?? 0).join()
  // What moves while a read is on its way is looked at when that one has been taken.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the days, the projects, their clocks and what was read say when to ask
  useEffect(() => {
    if (stale && going.current?.key !== key) void loadRef.current()
  }, [key, members, moved, unsure, read])
  useEffect(
    () => () => {
      going.current?.stop.abort()
      going.current = null
    },
    [],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: the projects say whose clocks to follow
  useEffect(() => workspace.watchClocks(ids), [members])
  // What was turned off somewhere else moves no clock, so it is asked for when the page is looked at again.
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState === 'visible') void loadRef.current()
    }
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [])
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
    /** For what was just done here, which the clock has not told of yet. */
    reload: () => void loadRef.current(),
    retry: () => {
      setFailed(false)
      void loadRef.current()
    },
  }
}
