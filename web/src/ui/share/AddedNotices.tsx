import { useEffect, useRef } from 'react'
import { api } from '../../api/client'
import { notify, takeBack } from '../../state/feedback'
import { navigate } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { faceOf, PersonAvatar } from '../parts'

const noticeOf = (projectId: string) => `added ${projectId}`

/**
 * Tells the person which projects someone added them to since they last looked, by whom and with what role:
 * when the page loads, and whenever a project comes. A notice stays until they open the project from it or close
 * it, and then does not come back; leaving is in the project's sharing dialog.
 */
export function AddedNotices() {
  const told = useRef(new Set<string>())
  const ids = useWorkspace((s) => s.projects.map((p) => p.id).join(' '))
  useEffect(() => {
    let live = true
    const open = new Set(ids.split(' '))
    for (const id of told.current) {
      if (open.has(id)) continue
      told.current.delete(id)
      takeBack(noticeOf(id))
    }
    api.call('members.notices', {}).then(
      ({ notices }) => {
        if (!live) return
        for (const n of notices) {
          if (told.current.has(n.projectId)) continue
          told.current.add(n.projectId)
          notify(text.share.addedNotice(n.addedBy.displayName, n.projectName), {
            id: noticeOf(n.projectId),
            description: text.share.addedNoticeBody(text.roles[n.role] ?? n.role),
            duration: Number.POSITIVE_INFINITY,
            data: <PersonAvatar person={faceOf(n.addedBy)} beside />,
            action: {
              label: text.share.openAdded,
              onAction: () => navigate({ name: 'project', projectId: n.projectId }),
            },
            onDismiss: ({ reason }) => {
              if (reason === 'imperative') return
              void api.call('members.dismiss_notice', { projectId: n.projectId }).catch(() => {})
            },
          })
        }
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [ids])
  return null
}
