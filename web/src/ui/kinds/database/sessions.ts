/** The open databases of this tab, each joined to the server. */
import { api } from '../../../api/client'
import type { NodeId, ProjectId } from '../../../domain'
import { actorName, reportFailure } from '../../../state/feedback'
import { recallView } from '../../../state/lastView'
import { keepStranded } from '../../../state/stranded'
import { getWorkspace, nodeById, workspace } from '../../../state/workspace'
import { text } from '../../../text'
import { type Link, TableSession } from './session'

function serverLink(projectId: ProjectId, nodeId: NodeId): Link {
  const at = { projectId, nodeId }
  return {
    rows: (since, links) =>
      api.call('database.rows', { ...at, ...(since === undefined ? {} : { since }), ...(links ? { links } : {}) }),
    async writeRows(input) {
      const { change } = await api.commit('database.write_rows', { ...at, ...input })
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

const sessions = new Map<NodeId, TableSession>()

/** The session for a database, kept while it has unsaved work so leaving the page does not drop it. */
export function sessionFor(projectId: ProjectId, nodeId: NodeId): TableSession {
  const known = sessions.get(nodeId)
  if (known) return known
  const session = new TableSession(serverLink(projectId, nodeId))
  const last = recallView(nodeId)
  if (last) session.selectView(last)
  let title = ''
  session.subscribe(() => {
    title = nodeById(nodeId)?.title ?? title
    const { stranded } = session.snapshot()
    keepStranded(nodeId, stranded && { nodeId, title, ...stranded, discard: () => session.discard() })
  })
  sessions.set(nodeId, session)
  return session
}

/** Asks before closing the tab while any database, open or not, has work the server has not taken. */
window.addEventListener('beforeunload', (e) => {
  // Every one is asked: that is what sends the words still in an open cell.
  if ([...sessions.values()].map((s) => s.takeOpen() && !s.unsaved()).every(Boolean)) return
  e.preventDefault()
  e.returnValue = text.database.leaveWarning
})
