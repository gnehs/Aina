import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { refreshBrowsers } from '../../../state/browsers'
import { notify, reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { Confirm } from '../../share/parts'

const t = text.browser

const cleared = new Set<() => void>()

/** Told after browsing data was cleared, from wherever that was asked. */
export function onCleared(told: () => void): () => void {
  cleared.add(told)
  return () => void cleared.delete(told)
}

export function Wipe({ projectId, open, onClose }: { projectId: ProjectId; open: boolean; onClose: () => void }) {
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
          for (const told of cleared) told()
        }, reportFailure)
      }}
    />
  )
}
