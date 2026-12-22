/** What a kind's view shows, and where it reads it: the node as it is, or as a restore point has it. */
import { useMemo } from 'react'
import { api } from '../api/client'
import type { Input, Output } from '../api/contract'
import { isReadOnly, type NodeId, type ProjectId, type RestorePointId } from '../domain'
import { useRoute } from './router'
import { useWorkspace } from './workspace'

export type Shown = {
  readonly projectId: ProjectId
  readonly nodeId: NodeId
  readonly editable: boolean
  /** The restore point it is seen in, or null for now. Nothing there ever changes, so nothing polls. */
  readonly at: RestorePointId | null
}

/** The node the address names. null while there is none, or no project it could be in. */
export function useShown(): Shown | null {
  const route = useRoute()
  const { projectId, nodeId, at } =
    route.name === 'node' ? route : { projectId: undefined, nodeId: undefined, at: undefined }
  const readOnly = useWorkspace((s) => {
    const project = s.projects.find((p) => p.id === projectId)
    return project ? isReadOnly(project) : null
  })
  return useMemo(
    () =>
      projectId && nodeId && readOnly !== null
        ? { projectId, nodeId, editable: !readOnly && !at, at: at ?? null }
        : null,
    [projectId, nodeId, readOnly, at],
  )
}

/** What a screen reads its content with. The server names the same ones in registry.ts, kind by kind. */
type ScreenRead = 'doc.blocks' | 'sheet.load' | 'database.rows' | 'database.table_names'

/** A screen's read, from now or, with `at`, from that restore point. */
export async function readScreen<A extends ScreenRead>(
  at: RestorePointId | null,
  action: A,
  input: Input<A>,
): Promise<Output<A>> {
  if (at === null) return api.call(action, input)
  const { projectId, ...rest } = input
  const { value } = await api.call('timemachine.read_at', { projectId, pointId: at, action, input: rest })
  // The server ran `action` itself; only its name crossed as text.
  return value as Output<A>
}
