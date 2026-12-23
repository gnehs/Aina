/** The open docs of this tab, each joined to the server. */
import { api } from '../../../api/client'
import { isReadOnly, type NodeId, type ProjectId, type RestorePointId } from '../../../domain'
import { actorName, notify } from '../../../state/feedback'
import { readScreen } from '../../../state/past'
import { hrefWritten } from '../../../state/router'
import { keepStranded } from '../../../state/stranded'
import { getWorkspace, nodeById, workspace } from '../../../state/workspace'
import { text } from '../../../text'
import { normalize, parseStoredImage } from './blocks'
import { DocSession, type DocState, type Link } from './session'

/** Files asked for at a time, the most the server gives. */
const PAGE = 20_000

function saver(projectId: ProjectId, nodeId: NodeId): NonNullable<Link['write']> {
  return async (basis, save) => {
    const { change } = await api.commit('doc.put_blocks', {
      projectId,
      nodeId,
      basis,
      puts: [...save.puts],
      deletes: [...save.deletes],
    })
    workspace.contentChanged()
    return change?.rev ?? null
  }
}

function serverLink(projectId: ProjectId, nodeId: NodeId, at: RestorePointId | null = null): Link {
  const save = at ? null : saver(projectId, nodeId)
  return {
    get write() {
      const project = getWorkspace().projects.find((p) => p.id === projectId)
      return project && isReadOnly(project) ? null : save
    },
    async read(since) {
      const r = await readScreen(at, 'doc.blocks', {
        projectId,
        nodeId,
        ...(since === undefined ? {} : { since }),
      })
      if (r.unchanged) return null
      const reachable = (key: string, value: unknown) =>
        key === 'href' && typeof value === 'string' ? hrefWritten(value) : value
      const blocks = new Map(r.blocks.map((b) => [b.id, normalize(JSON.parse(b.content, reachable))]))
      return { basis: r.basis, ids: r.ids, revs: r.revs, blocks }
    },
    async writers(ids) {
      const { changes } = await api.call('history.list_changes', { projectId, limit: 30 })
      const who = new Map<string, string>()
      for (const c of changes) {
        for (const r of c.rows) {
          const id = r.key[1]
          if (r.table !== '_aina_doc_blocks' || r.key[0] !== nodeId || typeof id !== 'string') continue
          if (ids.includes(id) && !who.has(id)) who.set(id, actorName(c.actor))
        }
      }
      return who
    },
    async missingPictures(urls) {
      const files = new Map<string, number>()
      for (const deleted of [false, true]) {
        // To the last page: a picture taken for missing would be taken out of the doc.
        for (let offset = 0; ; offset += PAGE) {
          const r = await api.call('files.list', { projectId, deleted, limit: PAGE, offset })
          if (r.unchanged) break
          for (const f of r.files) files.set(f.id, f.version)
          if (offset + PAGE >= r.total) break
        }
      }
      return new Set(
        urls.filter((url) => {
          const at = parseStoredImage(url)
          return !!at && (files.get(at.fileId) ?? 0) < at.version
        }),
      )
    },
    lostPictures(why) {
      notify(why === 'purged' ? text.doc.image.purged : text.doc.image.elsewhere)
    },
    inTree() {
      if (at) return true
      const tree = getWorkspace().trees[projectId]
      return tree?.status !== 'ready' || tree.nodes.some((n) => n.id === nodeId)
    },
    later(ms, job) {
      const timer = setTimeout(job, ms)
      return () => clearTimeout(timer)
    },
    now: Date.now,
  }
}

const sessions = new Map<NodeId, DocSession>()

/** The session for a doc, kept while it has unsaved work so leaving the page does not drop it. */
export function sessionFor(projectId: ProjectId, nodeId: NodeId): DocSession {
  let s = sessions.get(nodeId)
  if (!s) {
    const session = new DocSession(serverLink(projectId, nodeId))
    let title = ''
    session.subscribe(() => {
      title = nodeById(nodeId)?.title ?? title
      const { stranded } = session.snapshot()
      keepStranded(nodeId, stranded && { id: nodeId, title, ...stranded, discard: () => session.discard() })
    })
    sessions.set(nodeId, session)
    s = session
  }
  return s
}

/** A doc as a restore point has it. It takes no edits, so nothing is lost when the page lets go of it. */
export const pastSession = (projectId: ProjectId, nodeId: NodeId, at: RestorePointId) =>
  new DocSession(serverLink(projectId, nodeId, at))

/** Asks before closing the tab while any doc, open or not, has work the server has not taken. */
window.addEventListener('beforeunload', (e) => {
  if (![...sessions.values()].some((s) => s.unsaved() || s.snapshot().save.kind === 'saving')) return
  e.preventDefault()
  e.returnValue = text.doc.leaveWarning
})

/** Text for the save status line. */
export function statusText(state: DocState): string {
  const t = text.doc.save
  if (state.clashes.length) return t.conflicts(state.clashes.length)
  switch (state.save.kind) {
    case 'idle':
      return t.idle
    case 'editing':
      return t.editing
    case 'saving':
      return t.saving
    case 'saved':
      return t.saved
    case 'offline':
      return t.offline
    case 'failed':
      return t.failed(state.save.message)
  }
}
