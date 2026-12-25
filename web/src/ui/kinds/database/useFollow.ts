/** Keeping a table that is shown outside its database's page up to date: in a doc, and on a calendar. */
import { useCallback, useEffect, useState } from 'react'
import { isReadOnly, type ProjectId, type RestorePointId } from '../../../domain'
import { useWorkspace } from '../../../state/workspace'
import { useTryAgain } from '../../hooks'
import { follow } from './embedded'
import type { TableSession, TableState } from './session'

/** `gone`: the project is not among the person's any more, which is not the same as only being let look. */
export type Access = 'edit' | 'look' | 'gone'

/** `at`: as a restore point has it, which nobody changes. */
export function useAccess(projectId: ProjectId, at: RestorePointId | null): Access {
  return useWorkspace((s) => {
    const project = s.projects.find((p) => p.id === projectId)
    if (!project) return 'gone'
    return at || isReadOnly(project) ? 'look' : 'edit'
  })
}

/**
 * Keeps a table up to date while `wanted`. Nothing here runs on a timer: it is asked again when the clock of
 * its project moves, which the page hears of anyway.
 */
export function useFollow(
  session: TableSession | null,
  projectId: ProjectId,
  { wanted, access, past }: { wanted: boolean; access: Access; past: boolean },
) {
  const clock = useWorkspace((s) => (past ? 0 : (s.clocks[projectId] ?? 0)))
  const [unanswered, setUnanswered] = useState(false)
  useEffect(() => {
    if (!session) return
    // The server is left to say that it is out of reach, as on the database's own page: what was not saved is
    // kept for that reason then, and not for having to stay as it is.
    if (access === 'gone') return void session.sync()
    session.setEditable(access === 'edit')
    // Back after signing in again: what waited for that goes out now.
    session.retry()
  }, [session, access])
  const ask = useCallback(async () => {
    if (session) setUnanswered(!(await follow(session, clock)))
  }, [session, clock])
  useEffect(() => {
    if (wanted) void ask()
  }, [wanted, ask])
  useTryAgain(wanted && unanswered, ask)
}

export const unsaved = ({ clashes, refused, save, stranded }: TableState) =>
  clashes.length > 0 || refused.length > 0 || save.kind === 'failed' || save.kind === 'offline' || stranded !== null
