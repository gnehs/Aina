/** Which tables the databases opened in this tab have, and changing that. What is in one is its session's (session.ts). */
import { useEffect, useSyncExternalStore } from 'react'
import { ApiError, api } from '../../../api/client'
import type { Input } from '../../../api/contract'
import type { NodeId, ProjectId, RestorePointId } from '../../../domain'
import { failureOf, reportFailure } from '../../../state/feedback'
import { readScreen } from '../../../state/past'
import { workspace } from '../../../state/workspace'

export type TableInfo = { readonly id: string; readonly name: string }
export type Tables =
  | { readonly status: 'loading' | 'missing' | 'failed' }
  | { readonly status: 'ready'; readonly list: readonly TableInfo[] }
export type TableOp = Input<'database.change_tables'>['ops'][number]

const loading: Tables = { status: 'loading' }
/** A database as it is, or as a restore point has it, which is another list. */
const keyOf = (nodeId: NodeId, at: RestorePointId | null) => (at ? `${nodeId} ${at}` : nodeId)
const known = new Map<string, Tables>()
/** What each list was read at: what a change to it is checked against. */
const basisOf = new Map<string, number>()
const listeners = new Set<() => void>()

function put(key: string, tables: Tables) {
  known.set(key, tables)
  for (const l of listeners) l()
}

/** A list that came along with something else. One read earlier than what is here says nothing new. */
export function tookTables(
  nodeId: NodeId,
  list: readonly TableInfo[],
  basis: number,
  at: RestorePointId | null = null,
) {
  const key = keyOf(nodeId, at)
  if (basis < (basisOf.get(key) ?? -1)) return
  basisOf.set(key, basis)
  const now = known.get(key)
  if (now?.status === 'ready' && JSON.stringify(now.list) === JSON.stringify(list)) return
  put(key, { status: 'ready', list })
}

export async function readTables(
  projectId: ProjectId,
  nodeId: NodeId,
  at: RestorePointId | null = null,
): Promise<void> {
  const key = keyOf(nodeId, at)
  try {
    const { tables, basis } = await readScreen(at, 'database.table_names', { projectId, nodeId })
    const list = tables.map(({ id, name }) => ({ id, name }))
    tookTables(nodeId, list, basis, at)
  } catch (error) {
    if (failureOf(error).code === 'not_found') put(key, { status: 'missing' })
    else if (known.get(key)?.status !== 'ready') put(key, { status: 'failed' })
  }
}

const opening = new Map<string, Promise<void>>()
/** The database is, or is about to be, on the screen: reads its tables, or joins the reading under way for that. */
export function openTables(projectId: ProjectId, nodeId: NodeId, at: RestorePointId | null = null): Promise<void> {
  const key = keyOf(nodeId, at)
  const reading = opening.get(key) ?? readTables(projectId, nodeId, at).finally(() => opening.delete(key))
  opening.set(key, reading)
  return reading
}

/** The tables as last read here, without reading them. */
export const knownTables = (nodeId: NodeId, at: RestorePointId | null = null): Tables =>
  known.get(keyOf(nodeId, at)) ?? loading

export function useTables(projectId: ProjectId, nodeId: NodeId, at: RestorePointId | null = null): Tables {
  useEffect(() => {
    void openTables(projectId, nodeId, at)
  }, [projectId, nodeId, at])
  return useKnownTables(nodeId, at)
}

/** `knownTables`, drawn again as they change. */
export function useKnownTables(nodeId: NodeId, at: RestorePointId | null): Tables {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => knownTables(nodeId, at),
  )
}

/** The table it was about, and the change it became (null: it changed nothing). Null when it did not happen, which was said. */
export async function changeTables(
  projectId: ProjectId,
  nodeId: NodeId,
  op: TableOp,
): Promise<{ readonly tableId: string; readonly changeId: string | null } | null> {
  for (let tries = 0; ; tries++) {
    try {
      const input = { projectId, nodeId, basis: basisOf.get(nodeId) ?? 0, ops: [op] }
      const { value, change } = await api.commit('database.change_tables', input)
      await readTables(projectId, nodeId)
      workspace.contentChanged()
      return { tableId: value.changed[0] ?? '', changeId: change?.changeId ?? null }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      if (error.code !== 'conflict' || tries === 3) {
        reportFailure(error)
        return null
      }
      // Someone changed the same table since: this is asked again of what is there now.
      await readTables(projectId, nodeId)
    }
  }
}
