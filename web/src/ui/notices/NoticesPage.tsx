/**
 * What waits for the person, what went wrong and what changed, in all their projects (docs/decisions/76).
 * What can be answered with one press elsewhere is answered here with the same piece.
 */
import { Loading, Tabs } from '@aina/ui'
import '../main/home.css'
import '../../styles/notices.css'
import { type ReactNode, useEffect, useId, useState } from 'react'
import type { NodeId, Project, ProjectId } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { refreshNotices, useNotices, type WaitingNotice } from '../../state/notices'
import { hrefOf, type NoticesTab, navigate, noticesRoute, useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import type { Act } from '../automation/AutomationPage'
import { SiteAsk, StoppedAsk } from '../automation/asks'
import { ProjectIcon } from '../icons'
import { Needs } from '../kinds/app/Needs'
import { AppAsk, BrowserAsk, DraftAsk } from '../main/home/Asks'
import { Changes } from './Changes'
import { Errors } from './Errors'

const t = text.notices

export default function NoticesPage() {
  const route = useRoute()
  const { notices, failed } = useNotices()
  const revision = useWorkspace((s) => s.revision)
  // What was done here or anywhere else in the app shows at once.
  useEffect(() => {
    void revision
    void refreshNotices()
  }, [revision])
  if (route.name !== 'notices') return null

  const counted = (label: string, n: number | undefined): ReactNode =>
    n ? (
      <>
        {label} <span className="count">{n}</span>
      </>
    ) : (
      label
    )
  const known = (content: (n: NonNullable<typeof notices>) => ReactNode) =>
    notices ? (
      content(notices)
    ) : failed ? (
      <p className="muted">{t.loadFailed}</p>
    ) : (
      <Loading of="list" count={4}>
        {text.main.loading}
      </Loading>
    )

  return (
    <div className="main-scroll">
      <div className="page notices">
        <h1 className="page-title">{t.title}</h1>
        <Tabs<'waiting' | NoticesTab>
          label={t.title}
          value={route.tab ?? 'waiting'}
          // Looking at another tab is not a step to go back through.
          onChange={(tab) => navigate(noticesRoute(tab === 'waiting' ? undefined : tab), { replace: true })}
          items={[
            {
              value: 'waiting',
              label: counted(t.waiting, notices?.waiting.length),
              content: known((n) => <Waiting items={n.waiting} />),
            },
            {
              value: 'errors',
              label: counted(t.errors, notices?.errors.length),
              content: known((n) => <Errors items={n.errors} />),
            },
            // Hidden panels stay drawn, and drawing this one says the changes have been seen.
            { value: 'changes', label: t.changes, content: route.tab === 'changes' ? <Changes /> : null },
          ]}
        />
      </div>
    </div>
  )
}

function Waiting({ items }: { items: readonly WaitingNotice[] }) {
  const projects = useWorkspace((s) => s.projects)
  if (!items.length) return <p className="muted">{t.noWaiting}</p>
  return projects.map((project) => {
    const mine = items.filter((n) => n.projectId === project.id)
    return mine.length ? <ProjectAsks key={project.id} project={project} items={mine} /> : null
  })
}

function ProjectName({ projectId, id, project }: { projectId: ProjectId; id: string; project: Project }) {
  const route = { name: 'project', projectId } as const
  return (
    <h2 id={id}>
      <ProjectIcon project={project} size={14} />
      <a
        href={hrefOf(route)}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return
          e.preventDefault()
          navigate(route)
        }}
      >
        {project.name}
      </a>
    </h2>
  )
}

function ProjectAsks({ project, items }: { project: Project; items: readonly WaitingNotice[] }) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const projectId = project.id
  const act: Act = async (work, done) => {
    setBusy(true)
    try {
      await work()
      if (done) notify(done, { type: 'success' })
      await refreshNotices()
      return true
    } catch (error) {
      reportFailure(error)
      return false
    } finally {
      setBusy(false)
    }
  }
  /** The apps whose cards are drawn: one set for each, however many connections it waits for. */
  const connecting = new Set<string>()

  const one = (n: WaitingNotice) => {
    switch (n.what) {
      case 'draft':
        return project.lifecycle === 'draft' && project.draft ? (
          <DraftAsk key="draft" project={project} draft={project.draft} />
        ) : null
      case 'browser':
        return (
          <BrowserAsk
            key={n.id}
            need={n}
            onSee={() =>
              navigate(
                n.nodeId ? { name: 'node', projectId, nodeId: n.nodeId as NodeId } : { name: 'project', projectId },
              )
            }
          />
        )
      case 'publish_asked':
        return <AppAsk key={`publish ${n.nodeId}`} node={{ projectId, id: n.nodeId, title: n.title }} />
      case 'connection': {
        if (connecting.has(n.nodeId)) return null
        connecting.add(n.nodeId)
        const node = { projectId, id: n.nodeId, title: n.title, icon: n.icon, kind: 'app' as const }
        return <Needs key={`connect ${n.nodeId}`} node={node} project={project} />
      }
      case 'site_asked':
        return <SiteAsk key={n.site} projectId={projectId} site={n.site} names={n.names} act={act} busy={busy} />
      case 'automation_stopped':
        return <StoppedAsk key="stopped" projectId={projectId} stopped={n.triggers} act={act} busy={busy} />
    }
  }

  return (
    <section className="notices-project" aria-labelledby={id}>
      <ProjectName id={id} projectId={projectId} project={project} />
      <div className="asks">{items.map(one)}</div>
    </section>
  )
}
