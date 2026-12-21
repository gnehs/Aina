import { useEffect } from 'react'
import { api } from '../../api/client'
import { notify } from '../../state/feedback'
import { text } from '../../text'

/**
 * Once per page load, tells the person which projects someone added them to since they last looked,
 * by whom and with what role. A notice stays until they press the acknowledge button; leaving is in
 * the project's sharing dialog.
 */
export function AddedNotices() {
  useEffect(() => {
    let live = true
    api.call('members.notices', {}).then(
      ({ notices }) => {
        if (!live) return
        for (const n of notices) {
          notify(text.share.addedNotice(n.addedBy.displayName, n.projectName), {
            description: text.share.addedNoticeBody(text.roles[n.role] ?? n.role),
            duration: Number.POSITIVE_INFINITY,
            action: {
              label: text.share.addedNoticeAck,
              onAction: () => void api.call('members.dismiss_notice', { projectId: n.projectId }).catch(() => {}),
            },
          })
        }
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [])
  return null
}
