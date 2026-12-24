import { Badge, Button, Checkbox, ConfirmDialog, Dialog, DialogClose, Form, Inline } from '@aina/ui'
import { useCallback, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { NodeId, Project, ProjectId } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { NodeIcon, ProjectIcon } from '../icons'
import { SettingRow } from '../parts'
import { Reading, useReading } from '../settings/parts'
import { CopyField } from './parts'

type ViewLink = Output<'links.list'>['links'][number]
const t = text.links

/** The view links open in a project, read again each time `open` turns true. */
export function useViewLinks(projectId: ProjectId, open: boolean) {
  const [links, setLinks] = useState<readonly ViewLink[] | null>(null)
  const [busy, setBusy] = useState(false)

  const run = useCallback(async (work: () => Promise<Output<'links.list'>>) => {
    setBusy(true)
    try {
      setLinks((await work()).links)
      return true
    } catch (error) {
      reportFailure(error)
      return false
    } finally {
      setBusy(false)
    }
  }, [])
  const read = useCallback(async () => setLinks((await api.call('links.list', { projectId })).links), [projectId])
  const reading = useReading(open ? read : null)

  return {
    links,
    reading,
    busy,
    async create(nodeId: NodeId | null, library: boolean) {
      if (!(await run(() => api.call('links.open', { projectId, nodeId, library })))) return false
      // A draft whose owner gives it to others is no longer one.
      await workspace.refreshProjects()
      return true
    },
    async close(link: ViewLink) {
      if (!(await run(() => api.call('links.close', { projectId, linkId: link.id })))) return
      notify(t.closed, { type: 'success' })
    },
  }
}
type ViewLinks = ReturnType<typeof useViewLinks>

/** Closing is for good, so it is asked about first. */
export function CloseLink({ link, name, on }: { link: ViewLink; name: string; on: ViewLinks }) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <Button
        variant="ghost"
        danger
        className="link-close"
        disabled={on.busy}
        aria-label={t.closeOf(name)}
        onClick={() => setAsking(true)}
      >
        {t.close}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t.closeTitle(name)}
        description={t.closeBody}
        confirm={t.close}
        danger
        onConfirm={() => void on.close(link)}
      />
    </>
  )
}

function LinkItem({ link, on }: { link: ViewLink; on: ViewLinks }) {
  const { page } = link
  const name = page?.title ?? t.whole
  return (
    <li className="link-item">
      <div className="link-head">
        {page ? <NodeIcon kind={page.kind} icon={page.icon} /> : <ProjectIcon project={{ icon: null }} />}
        <span className="link-name">
          {name} {link.library ? <Badge>{t.withLibrary}</Badge> : null}
        </span>
        <CloseLink link={link} name={name} on={on} />
      </div>
      <CopyField label={t.urlOf(name)} value={link.url} copyLabel={t.copy} labelled />
    </li>
  )
}

/** Makes the link of the whole project: what it also shows, and whether the files come along. Inside a dialog. */
export function WholeProjectForm({ on, onMade }: { on: ViewLinks; onMade?: () => void }) {
  const create = async (form: FormData) => {
    if (await on.create(null, form.get('library') === 'on')) onMade?.()
  }
  return (
    <Form onSubmit={create}>
      <p className="link-also">{t.also}</p>
      <Checkbox name="library" hint={t.libraryHint}>
        {t.library}
      </Checkbox>
      <Inline end>
        <DialogClose>{text.share.cancel}</DialogClose>
        <Button type="submit" variant="primary" disabled={on.busy || on.links === null}>
          {t.create}
        </Button>
      </Inline>
    </Form>
  )
}

/** In the project's sharing: every link that is open, and a way to make one of the whole project. */
export function ProjectLinks({ project, open }: { project: Project; open: boolean }) {
  const on = useViewLinks(project.id, open)
  const [making, setMaking] = useState(false)
  const whole = on.links?.some((l) => l.nodeId === null) ?? true
  return (
    <section aria-label={t.title}>
      <SettingRow title={t.title} hint={t.lead}>
        {(tied) =>
          on.links === null ? (
            <Reading of={on.reading} />
          ) : whole ? null : (
            <Button {...tied} aria-label={t.create} onClick={() => setMaking(true)}>
              {t.create}
            </Button>
          )
        }
      </SettingRow>
      {on.links?.length ? (
        <ul className="link-list" aria-label={t.title}>
          {on.links.map((l) => (
            <LinkItem key={l.id} link={l} on={on} />
          ))}
        </ul>
      ) : null}
      <Dialog title={t.projectTitle} description={t.projectShows} open={making} onOpenChange={setMaking}>
        <WholeProjectForm on={on} onMade={() => setMaking(false)} />
      </Dialog>
    </section>
  )
}
