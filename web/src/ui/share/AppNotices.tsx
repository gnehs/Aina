import { useEffect, useRef } from 'react'
import { api } from '../../api/client'
import type { NodeId } from '../../domain'
import { notify, takeBack } from '../../state/feedback'
import { navigate, useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { shownAddress } from '../format'
import { ActorAvatar } from '../parts'

/** What the notice of one app goes by, so that whoever answers it elsewhere can take it back. */
export const appNoticeId = (nodeId: NodeId) => `app ${nodeId}`

/**
 * Tells an owner what their agents put live that they have not seen: when the page loads, when they come back
 * to it, and when they go to another page. A notice stays until they close it. The app's own page says the same
 * with the way back, so there it is not shown, and comes back if they leave without an answer.
 */
export function AppNotices() {
  /** The version of each app a notice was given for. */
  const told = useRef(new Map<NodeId, number>())
  const ids = useWorkspace((s) => s.projects.map((p) => p.id).join(' '))
  const route = useRoute()
  const at = 'projectId' in route ? route.projectId : null
  const here = route.name === 'node' ? route.nodeId : null
  useEffect(() => {
    void at
    if (!ids) return
    let live = true
    const ask = () =>
      api.call('apps.notices', {}).then(
        ({ notices }) => {
          if (!live) return
          for (const [nodeId] of told.current) {
            if (nodeId !== here && notices.some((n) => n.nodeId === nodeId)) continue
            told.current.delete(nodeId)
            takeBack(appNoticeId(nodeId))
          }
          for (const n of notices) {
            const { projectId, nodeId, number } = n
            if (nodeId === here || told.current.get(nodeId) === number) continue
            told.current.set(nodeId, number)
            const opened = n.opened.length
              ? text.app.notice.openedShort(text.joins.list(n.opened.map(shownAddress)))
              : ''
            notify(text.app.notice.toast(n.title, number), {
              id: appNoticeId(nodeId),
              description: text.app.notice.by(n.by) + opened,
              duration: Number.POSITIVE_INFINITY,
              ...(n.actor && { data: <ActorAvatar actor={n.actor} /> }),
              action: {
                label: text.app.notice.look,
                onAction: () => navigate({ name: 'node', projectId, nodeId }),
              },
              onDismiss: ({ reason }) => {
                if (reason === 'imperative' || reason === 'action') return
                void api.call('apps.dismiss_notice', { projectId, nodeId, number }).catch(() => {})
              },
            })
          }
        },
        () => {},
      )
    const back = () => {
      if (document.visibilityState === 'visible') void ask()
    }
    void ask()
    document.addEventListener('visibilitychange', back)
    return () => {
      live = false
      document.removeEventListener('visibilitychange', back)
    }
  }, [ids, at, here])
  return null
}
