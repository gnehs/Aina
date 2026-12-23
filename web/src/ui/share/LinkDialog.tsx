import { Button } from '@aina/ui'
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
import { CloseLink, useViewLinks } from './links'
import { CopyField } from './parts'

const t = text.links

/** The view link of one page: what it shows, then the link itself, or the button that makes it. */
export default function LinkDialog() {
  const target = useLinkTarget()
  const open = usePanel('link')
  return (
    <Dialog presentation="auto" open={open} onOpenChange={(o) => setPanel('link', o)}>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent className="aina-dialog link-dialog">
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
      <DialogTitle className="aina-dialog-title">{t.dialogTitle(target.name)}</DialogTitle>
      <DialogDescription className="aina-dialog-description">
        {t.pageShows}
        <span className="link-also">{t.also}</span>
      </DialogDescription>
      {link ? (
        <>
          <CopyField label={t.urlOf(target.name)} value={link.url} copyLabel={t.copy} labelled />
          <div className="aina-inline" data-end="">
            <CloseLink link={link} name={target.name} on={on} className="aina-button link-close" data-danger="" />
            <DialogClose className="aina-button">{t.done}</DialogClose>
          </div>
        </>
      ) : (
        <div className="aina-inline" data-end="">
          <DialogClose className="aina-button">{text.share.cancel}</DialogClose>
          <Button
            variant="primary"
            disabled={on.busy || on.links === null}
            onClick={() => void on.create(target.nodeId, false)}
          >
            {t.create}
          </Button>
        </div>
      )}
    </>
  )
}
