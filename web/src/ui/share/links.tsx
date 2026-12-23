import { Button } from '@aina/ui'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { NodeId, Project, ProjectId } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { NodeIcon, ProjectIcon } from '../icons'
import { Confirm, CopyField } from './parts'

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
  useEffect(() => {
    if (open) void run(() => api.call('links.list', { projectId }))
  }, [open, projectId, run])

  return {
    links,
    busy,
    async create(nodeId: NodeId | null, library: boolean) {
      if (!(await run(() => api.call('links.open', { projectId, nodeId, library })))) return
      // A draft whose owner gives it to others is no longer one.
      await workspace.refreshProjects()
    },
    async close(link: ViewLink) {
      if (!(await run(() => api.call('links.close', { projectId, linkId: link.id })))) return
      notify(t.closed, { type: 'success' })
    },
  }
}
type ViewLinks = ReturnType<typeof useViewLinks>

/** Closing is for good, so it is asked about first. */
export function CloseLink({
  link,
  name,
  on,
  className,
}: {
  link: ViewLink
  name: string
  on: ViewLinks
  className: string
}) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={on.busy}
        aria-label={t.closeOf(name)}
        onClick={() => setAsking(true)}
      >
        {t.close}
      </button>
      <Confirm
        open={asking}
        title={t.closeTitle(name)}
        body={t.closeBody}
        confirm={t.close}
        danger
        onConfirm={() => {
          setAsking(false)
          void on.close(link)
        }}
        onClose={() => setAsking(false)}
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
        <span className="item-icon" aria-hidden="true">
          {page ? <NodeIcon kind={page.kind} icon={page.icon} /> : <ProjectIcon project={{ icon: null }} />}
        </span>
        <span className="link-name">
          {name}
          {link.library ? <span className="badge muted">{t.withLibrary}</span> : null}
        </span>
        <CloseLink link={link} name={name} on={on} className="aina-button" data-small="" data-danger="" />
      </div>
      {page ? null : <p className="aina-hint">{t.projectShows}</p>}
      {link.library ? <p className="aina-hint">{t.libraryShows}</p> : null}
      <CopyField label={t.urlOf(name)} value={link.url} copyLabel={t.copy} labelled />
    </li>
  )
}

/** In the project's sharing: every link that is open, and a way to make one of the whole project. */
export function ProjectLinks({ project, open }: { project: Project; open: boolean }) {
  const on = useViewLinks(project.id, open)
  const [library, setLibrary] = useState(false)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void on.create(null, library)
  }
  return (
    <section className="share-section" aria-labelledby="share-links">
      <h2 id="share-links" className="share-title">
        {t.title}
      </h2>
      <p className="aina-hint">{t.lead}</p>
      <p className="aina-hint">{t.also}</p>
      {on.links === null ? (
        <p className="muted">{t.loading}</p>
      ) : (
        <>
          {on.links.length ? (
            <ul className="link-list" aria-label={t.title}>
              {on.links.map((l) => (
                <LinkItem key={l.id} link={l} on={on} />
              ))}
            </ul>
          ) : null}
          {on.links.some((l) => l.nodeId === null) ? null : (
            <form className="share-add" onSubmit={submit}>
              <h3 className="aina-label">{t.projectTitle}</h3>
              <p className="aina-hint">{t.projectShows}</p>
              <label className="check-row">
                <input type="checkbox" checked={library} onChange={(e) => setLibrary(e.currentTarget.checked)} />
                <span>
                  {t.library}
                  <small className="aina-hint">{t.libraryHint}</small>
                </span>
              </label>
              <Button type="submit" className="link-create" variant="primary" disabled={on.busy}>
                {t.create}
              </Button>
            </form>
          )}
        </>
      )}
    </section>
  )
}
