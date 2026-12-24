import { Button, Dialog, DialogClose, Inline } from '@aina/ui'
import '../../styles/sharing.css'
import { text } from '../../text'
import { type LinkTarget, setPanel, useLinkTarget, usePanel } from '../overlays'
import { Reading } from '../settings/parts'
import { CloseLink, useViewLinks, WholeProjectForm } from './links'
import { CopyField } from './parts'

const t = text.links

/** The view link of one page or of the whole project: what it shows, then the link, or the way to make it. */
export default function LinkDialog() {
  const target = useLinkTarget()
  const open = usePanel('link')
  return (
    <Dialog
      title={target ? t.dialogTitle(target.name) : t.title}
      description={target && target.nodeId === null ? t.projectShows : t.pageShows}
      open={open}
      onOpenChange={(o) => setPanel('link', o)}
    >
      {target ? <TargetLink key={target.nodeId ?? target.projectId} target={target} open={open} /> : null}
    </Dialog>
  )
}

function TargetLink({ target, open }: { target: LinkTarget; open: boolean }) {
  const on = useViewLinks(target.projectId, open)
  const link = on.links?.find((l) => l.nodeId === target.nodeId)
  // The whole project's has a choice to make first, the same one as in 成員與分享.
  if (target.nodeId === null && on.links !== null && !link) return <WholeProjectForm on={on} />
  return (
    <div className="page-link">
      <p className="link-also">{t.also}</p>
      {link ? (
        <>
          <CopyField label={t.urlOf(target.name)} value={link.url} copyLabel={t.copy} labelled />
          <Inline end>
            <CloseLink link={link} name={target.name} on={on} />
            <DialogClose>{t.done}</DialogClose>
          </Inline>
        </>
      ) : on.links === null && on.reading.failed ? (
        <Reading of={on.reading} />
      ) : (
        <Inline end>
          <DialogClose>{text.share.cancel}</DialogClose>
          <Button
            variant="primary"
            disabled={on.busy || on.links === null}
            onClick={() => void on.create(target.nodeId, false)}
          >
            {t.create}
          </Button>
        </Inline>
      )}
    </div>
  )
}
