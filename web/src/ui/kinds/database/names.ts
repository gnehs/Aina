/** The tables and views of the databases a doc shows, read once for the blocks that show the same one. */
import { useCallback, useEffect, useState } from 'react'
import type { NodeId, ProjectId, RestorePointId } from '../../../domain'
import { failureOf } from '../../../state/feedback'
import { readScreen } from '../../../state/past'
import { useTryAgain } from '../../hooks'
import type { NamedTable } from './embedded'
import { tookTables } from './tables'

export type Names =
  { readonly status: 'ready'; readonly tables: readonly NamedTable[] } | { readonly status: 'gone' | 'failed' }
type Read = Names & { readonly clock: number }

const keyOf = (nodeId: NodeId, at: RestorePointId | null) => `${at ?? ''} ${nodeId}`
const known = new Map<string, Read>()
const reading = new Map<string, Promise<Read>>()

/** Joins the reading under way, also when the clock has moved since: with one slow to answer they would pile up. */
function read(projectId: ProjectId, nodeId: NodeId, at: RestorePointId | null, clock: number): Promise<Read> {
  const key = keyOf(nodeId, at)
  const next =
    reading.get(key) ??
    readScreen(at, 'database.table_names', { projectId, nodeId })
      .then(
        ({ tables, basis }): Read => {
          tookTables(
            nodeId,
            tables.map(({ id, name }) => ({ id, name })),
            basis,
            at,
          )
          return { status: 'ready', tables, clock }
        },
        (error): Read => ({ status: failureOf(error).code === 'not_found' ? 'gone' : 'failed', clock }),
      )
      .then((read) => {
        known.set(key, read)
        return read
      })
      .finally(() => reading.delete(key))
  reading.set(key, next)
  return next
}

/**
 * What a database has, once `wanted`. It is read again only while `stale` says that what is known does not
 * do, and then once for each move of the project's clock; a reading that got no answer is tried again.
 */
export function useNames(
  projectId: ProjectId,
  nodeId: NodeId,
  at: RestorePointId | null,
  { wanted, clock, stale }: { wanted: boolean; clock: number; stale: (names: Names) => boolean },
) {
  const [names, setNames] = useState<Read | null>(() => known.get(keyOf(nodeId, at)) ?? null)
  const ask = useCallback(() => read(projectId, nodeId, at, clock).then(setNames), [projectId, nodeId, at, clock])
  const due = wanted && (!names || (names.clock !== clock && stale(names)))
  useEffect(() => {
    // Asked again of an answer that came late: it may be from before what the clock has moved for.
    void names
    if (due) void ask()
  }, [due, names, ask])
  useTryAgain(wanted && names?.status === 'failed', ask)
  const again = useCallback(() => {
    known.delete(keyOf(nodeId, at))
    setNames(null)
  }, [at, nodeId])
  return { names, again, refresh: ask }
}
