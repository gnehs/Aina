import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { api } from '../../api/client'
import { reportFailure } from '../../state/feedback'
import { openSettings } from '../../state/router'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime } from '../format'

/**
 * After someone used a reset link on this account, says so once, whoever used it. Closing it in any
 * way marks it seen; the line stays in the account's security record.
 */
export function ResetNotice() {
  const me = useWorkspace((s) => s.me)
  const notice = me?.notice ?? null
  if (!me || !notice) return null

  const dismiss = async (thenOpenLog: boolean) => {
    workspace.setMe({ ...me, notice: null })
    if (thenOpenLog) openSettings('devices')
    try {
      await api.call('account.dismiss_notice', {})
    } catch (error) {
      reportFailure(error)
    }
  }

  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : void dismiss(false))}>
      <AlertDialogBackdrop className="dialog-backdrop" />
      <AlertDialogContent className="dialog">
        <AlertDialogTitle className="dialog-title">{text.settings.noticeTitle}</AlertDialogTitle>
        <AlertDialogDescription className="dialog-description">
          {text.settings.noticeBody(text.settings.logBy(notice.by), absoluteTime(notice.at))}
        </AlertDialogDescription>
        {notice.device || notice.ip ? <p className="muted">{text.settings.logFrom(notice.device, notice.ip)}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={() => void dismiss(true)}>
            {text.settings.noticeSeeLog}
          </button>
          <button type="button" className="button primary" onClick={() => void dismiss(false)}>
            {text.settings.noticeOk}
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
