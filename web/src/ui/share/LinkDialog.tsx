import '../../styles/sharing.css'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { text } from '../../text'
import { type LinkTarget, setPanel, useLinkTarget, usePanel } from '../overlays'
import { useViewLinks } from './links'
import { CopyField } from './parts'

const t = text.links

/** The view link of one page: what it shows, then the link itself, or the button that makes it. */
export default function LinkDialog() {
  const target = useLinkTarget()
  const open = usePanel('link')
  return (
    <Dialog open={open} onOpenChange={(o) => setPanel('link', o)}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog link-dialog">
        {target ? <PageLink key={target.nodeId} target={target} open={open} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function PageLink({ target, open }: { target: LinkTarget; open: boolean }) {
  const on = useViewLinks(target.projectId, open)
  const link = on.links?.find((l) => l.nodeId === target.nodeId)
  return (
    <>
      <DialogTitle className="dialog-title">{t.dialogTitle(target.name)}</DialogTitle>
      <DialogDescription className="dialog-description">
        {t.pageShows}
        <span className="link-also">{t.also}</span>
      </DialogDescription>
      {link ? (
        <>
          <CopyField label={t.urlOf(target.name)} value={link.url} copyLabel={t.copy} labelled />
          <div className="dialog-actions">
            <button
              type="button"
              className="button danger link-close"
              disabled={on.busy}
              onClick={() => void on.close(link)}
            >
              {t.close}
            </button>
            <DialogClose className="button">{t.done}</DialogClose>
          </div>
        </>
      ) : (
        <div className="dialog-actions">
          <DialogClose className="button">{text.share.cancel}</DialogClose>
          <button
            type="button"
            className="button primary"
            disabled={on.busy || on.links === null}
            onClick={() => void on.create(target.nodeId, false)}
          >
            {t.create}
          </button>
        </div>
      )}
    </>
  )
}
