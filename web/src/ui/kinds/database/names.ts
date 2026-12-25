/** The tables and views of the databases a doc shows, read once for the blocks that show the same one. */
import { useCallback, useEffect, useState } from 'react'
import type { NodeId, ProjectId, RestorePointId } from '../../../domain'
import { failureOf } from '../../../state/feedback'
import { readScreen } from '../../../state/past'
import type { NamedTable } from './embedded'
import { tookTables } from './tables'

export type Names =
  { readonly status: 'ready'; readonly tables: readonly NamedTable[] } | { readonly status: 'gone' | 'failed' }
type Read = Names & { readonly clock: number }

const known = new Map<string, Read>()
const reading = new Map<string, Promise<Read>>()

function read(projectId: ProjectId, nodeId: NodeId, at: RestorePointId | null, clock: number): Promise<Read> {
  const key = `${at ?? ''} ${nodeId}`
  const asking = `${key} ${clock}`
  const next =
    reading.get(asking) ??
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
      .finally(() => reading.delete(asking))
  reading.set(asking, next)
  return next
}

/**
 * What a database has, once `wanted`. It is read again only while `stale` says that what is known does not
 * do, and then once for each move of the project's clock.
 */
export function useNames(
  projectId: ProjectId,
  nodeId: NodeId,
  at: RestorePointId | null,
  { wanted, clock, stale }: { wanted: boolean; clock: number; stale: (names: Names) => boolean },
) {
  const [names, setNames] = useState<Read | null>(() => known.get(`${at ?? ''} ${nodeId}`) ?? null)
  const due = wanted && (!names || (names.clock !== clock && stale(names)))
  useEffect(() => {
    if (!due) return
    let live = true
    void read(projectId, nodeId, at, clock).then((next) => live && setNames(next))
    return () => {
      live = false
    }
  }, [due, projectId, nodeId, at, clock])
  const again = useCallback(() => {
    known.delete(`${at ?? ''} ${nodeId}`)
    setNames(null)
  }, [at, nodeId])
  return { names, again }
}
