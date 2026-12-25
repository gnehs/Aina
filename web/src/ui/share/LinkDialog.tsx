import { Button, Dialog, DialogClose, Inline, Notice } from '@aina/ui'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { NodeId, ProjectId } from '../../domain'
import '../../styles/sharing.css'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { type LinkTarget, setPanel, useLinkTarget, usePanel } from '../overlays'
import { Reading, useReading } from '../settings/parts'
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
      {target.nodeId === null ? null : <UnseenEmbeds projectId={target.projectId} nodeId={target.nodeId} open={open} />}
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

/**
 * What is embedded in the page and those under it that a visitor will not get. The server says which by id
 * and the owner's own trees name them, so one the owner cannot see either goes unsaid.
 */
function UnseenEmbeds({ projectId, nodeId, open }: { projectId: ProjectId; nodeId: NodeId; open: boolean }) {
  const [ids, setIds] = useState<readonly string[]>([])
  const read = useCallback(
    async () => setIds((await api.call('links.unseen', { projectId, nodeId })).nodeIds),
    [projectId, nodeId],
  )
  const reading = useReading(open ? read : null)
  const projects = useWorkspace((s) => s.projects)
  const trees = useWorkspace((s) => s.trees)
  const nodes = Object.values(trees).flatMap((tree) => (tree.status === 'ready' ? tree.nodes : []))
  const names = ids.flatMap((id) => nodes.find((n) => n.id === id)?.title ?? [])
  const unnamed = names.length < ids.length
  // What is embedded may be of another project, whose tree is read only when something asks for it.
  useEffect(() => {
    if (unnamed) for (const p of projects) void workspace.ensureTree(p.id)
  }, [unnamed, projects])
  // Not a few names first and more a moment later.
  const naming = unnamed && projects.some((p) => (trees[p.id]?.status ?? 'loading') === 'loading')
  if (reading.failed) {
    return (
      <Notice
        action={
          <Button small onClick={() => void reading.again()}>
            {text.settings.readAgain}
          </Button>
        }
      >
        {t.unseenFailed}
      </Notice>
    )
  }
  if (naming || !names.length) return null
  return <Notice>{t.unseen(names.slice(0, 3), names.length)}</Notice>
}
