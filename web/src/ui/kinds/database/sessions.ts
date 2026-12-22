/** The tables of databases opened in this tab, each joined to the server. */
import { ApiError, api } from '../../../api/client'
import type { NodeId, ProjectId, RestorePointId } from '../../../domain'
import { actorName, reportFailure } from '../../../state/feedback'
import { recallView } from '../../../state/lastView'
import { readScreen } from '../../../state/past'
import { keepStranded } from '../../../state/stranded'
import { getWorkspace, nodeById, workspace } from '../../../state/workspace'
import { text } from '../../../text'
import { type Link, TableSession, type Writes } from './session'
import { type TableInfo, tookTables } from './tables'

function writesTo(projectId: ProjectId, nodeId: NodeId, tableId: string): Writes {
  const at = { projectId, nodeId, table: tableId }
  return {
    async writeRows(input) {
      const { change } = await api.commit('database.save_rows', { ...at, ...input })
      workspace.contentChanged()
      return change?.changeId ?? null
    },
    async setView(input) {
      await api.commit('database.set_view', { ...at, ...input })
    },
    async changeView(input) {
      const { value, change } = await api.commit('database.change_view', { ...at, ...input })
      return { viewId: value.viewId, changeId: change?.changeId ?? null }
    },
    async changeSchema(input) {
      const { value, change } = await api.commit('database.change_schema', { ...at, ...input })
      if (change) workspace.contentChanged()
      return { effects: value.effects, changeId: change?.changeId ?? null }
    },
    async undo(changeId) {
      const r = await workspace.undo(projectId, { changeId })
      if (!r.ok) throw r.error
      return r.changeId
    },
  }
}

function serverLink(projectId: ProjectId, nodeId: NodeId, tableId: string, point: RestorePointId | null = null): Link {
  return {
    async rows(since, links) {
      const r = await readScreen(point, 'database.rows', {
        ...{ projectId, nodeId, tableId },
        ...(since === undefined ? {} : { since }),
        ...(links ? { links } : {}),
      })
      if (r.unchanged) return r
      tookTables(nodeId, r.tables, r.basis, point)
      // Where this table is gone the answer is about the first one of the database.
      if (r.tableId !== tableId) throw new ApiError({ code: 'not_found', message: text.database.gone })
      return r
    },
    write: point ? null : writesTo(projectId, nodeId, tableId),
    async writers() {
      const { changes } = await api.call('history.list_changes', { projectId, limit: 30 })
      const who = new Map<string, string>()
      for (const c of changes) {
        for (const r of c.rows) {
          const id = r.key[1]
          if (r.table !== '_aina_db_rows' || r.key[0] !== nodeId || typeof id !== 'string') continue
          if (!who.has(id)) who.set(id, actorName(c.actor))
        }
      }
      return who
    },
    inTree() {
      if (point) return true
      const tree = getWorkspace().trees[projectId]
      return tree?.status !== 'ready' || tree.nodes.some((n) => n.id === nodeId)
    },
    report: (error) => reportFailure(error),
    later(ms, job) {
      const timer = setTimeout(job, ms)
      return () => clearTimeout(timer)
    },
  }
}

const sessions = new Map<string, TableSession>()

/** The session for a table, kept while it has unsaved work so leaving the page does not drop it. */
export function sessionFor(projectId: ProjectId, nodeId: NodeId, { id, name }: TableInfo): TableSession {
  const known = sessions.get(id)
  if (known) return known
  const session = new TableSession(serverLink(projectId, nodeId, id))
  const last = recallView(id)
  if (last) session.selectView(last)
  let title = ''
  session.subscribe(() => {
    title = nodeById(nodeId)?.title ?? title
    const { stranded } = session.snapshot()
    const where = title === name ? title : `${title}・${name}`
    keepStranded(id, stranded && { id, title: where, ...stranded, discard: () => session.discard() })
  })
  sessions.set(id, session)
  return session
}

/** A table as a restore point has it. It takes no edits, so nothing is lost when the page lets go of it. */
export const pastSession = (projectId: ProjectId, nodeId: NodeId, { id }: TableInfo, at: RestorePointId) =>
  new TableSession(serverLink(projectId, nodeId, id, at))

/** Asks before closing the tab while any table, open or not, has work the server has not taken. */
window.addEventListener('beforeunload', (e) => {
  // Every one is asked: that is what sends the words still in an open cell.
  if ([...sessions.values()].map((s) => s.takeOpen() && !s.unsaved()).every(Boolean)) return
  e.preventDefault()
  e.returnValue = text.database.leaveWarning
})
