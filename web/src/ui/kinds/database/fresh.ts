/**
 * What agents did to a table since this person last left it: the rows to mark, for a day at most. The marks stay
 * until the table is closed, so what is new does not vanish while it is being read.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../api/client'
import type { Output } from '../../../api/contract'
import type { NodeId, ProjectId } from '../../../domain'
import { recallSeen, rememberSeen } from '../../../state/lastView'

type Change = Output<'history.list_changes'>['changes'][number]
export type Agent = Extract<Change['actor'], { kind: 'agent' }>
/** The part of a change that says which rows it was about. */
type Touch = {
  readonly at: string
  readonly actor: Agent | { readonly kind: 'human' | 'automation' }
  readonly rows: readonly { readonly table: string; readonly key: readonly unknown[]; readonly before?: unknown }[]
}
type Mark = { readonly by: Agent; readonly added: boolean }

export type Fresh = {
  /** By row: the agent that was the last to touch it. */
  readonly rows: ReadonlyMap<string, Agent>
  /** The agent whose change is the newest, and how many others there are. */
  readonly by: Agent
  readonly others: number
  readonly added: number
  readonly changed: number
}

const DAY_MS = 24 * 60 * 60 * 1000
/** Long enough for the table itself to be on screen first, and for a burst of changes to be read once. */
const WAIT_MS = 600

/** `changes` newest first. A row someone touched after the agent did has been looked at, so it is not marked. */
export function marksOf(changes: readonly Touch[], nodeId: string, since: string): ReadonlyMap<string, Mark> {
  const last = new Map<string, Mark | null>()
  for (const { at, actor, rows } of changes) {
    if (at <= since) break
    for (const { table, key, before } of rows) {
      const id = key[1]
      if (table !== '_aina_db_rows' || key[0] !== nodeId || typeof id !== 'string') continue
      const mark = last.get(id)
      if (mark === undefined) last.set(id, actor.kind === 'agent' ? { by: actor, added: before === null } : null)
      else if (mark && actor.kind === 'agent' && before === null) last.set(id, { ...mark, added: true })
    }
  }
  return new Map([...last].flatMap(([id, mark]) => (mark ? [[id, mark] as const] : [])))
}

/** `arrivals` counts what came in from others, so new marks are read when there may be some. */
export function useFresh(
  { projectId, nodeId, tableId }: { projectId: ProjectId; nodeId: NodeId; tableId: string },
  { wanted, arrivals, has }: { wanted: boolean; arrivals: number; has: (rowId: string) => boolean },
): Fresh | null {
  const [marks, setMarks] = useState<ReadonlyMap<string, Mark>>(new Map())
  const [since] = useState(() => {
    const day = new Date(Date.now() - DAY_MS).toISOString()
    const seen = recallSeen(tableId)
    return seen && seen > day ? seen : day
  })
  const newest = useRef<string>(null)
  useEffect(() => {
    if (!wanted) return
    void arrivals
    let stale = false
    const timer = setTimeout(() => {
      api.call('history.list_changes', { projectId, kind: 'content', limit: 100 }).then(
        ({ changes }) => {
          if (stale) return
          newest.current = changes[0]?.at ?? newest.current
          setMarks(marksOf(changes, nodeId, since))
        },
        // The marks are an extra: without them the table is what it always was.
        () => {},
      )
    }, WAIT_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [projectId, nodeId, wanted, arrivals, since])
  useEffect(() => {
    const left = () => newest.current && rememberSeen(tableId, newest.current)
    window.addEventListener('pagehide', left)
    return () => {
      window.removeEventListener('pagehide', left)
      left()
    }
  }, [tableId])

  return useMemo(() => {
    const here = [...marks].filter(([id]) => has(id))
    const [first] = here
    if (!first) return null
    const added = here.filter(([, m]) => m.added).length
    return {
      rows: new Map(here.map(([id, m]) => [id, m.by])),
      by: first[1].by,
      others: new Set(here.map(([, m]) => m.by.agentId)).size - 1,
      added,
      changed: here.length - added,
    }
  }, [marks, has])
}
