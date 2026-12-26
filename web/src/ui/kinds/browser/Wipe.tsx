import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { refreshBrowsers } from '../../../state/browsers'
import { notify, reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { Confirm } from '../../share/parts'

const t = text.browser

type Props = { projectId: ProjectId; open: boolean; onClose: () => void; onWiped?: () => void }

export function Wipe({ projectId, open, onClose, onWiped }: Props) {
  return (
    <Confirm
      open={open}
      title={t.wipeTitle}
      body={t.wipeBody}
      confirm={t.wipe}
      danger
      onClose={onClose}
      onConfirm={() => {
        onClose()
        void api.call('browser.wipe', { projectId }).then(() => {
          notify(t.wiped, { type: 'success' })
          refreshBrowsers()
          onWiped?.()
        }, reportFailure)
      }}
    />
  )
}
