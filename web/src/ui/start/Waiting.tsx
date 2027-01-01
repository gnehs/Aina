/** What waits for the person, by project. What can be answered with one press elsewhere is answered here with the same piece. */
import { useId, useState } from 'react'
import type { Project, ProjectId } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { refreshNotices, type WaitingNotice } from '../../state/notices'
import { hrefOf, navigate, toolRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import type { Act } from '../automation/AutomationPage'
import { SiteAsk, StoppedAsk } from '../automation/asks'
import { ProjectIcon } from '../icons'
import { Needs } from '../kinds/app/Needs'
import { AppAsk, BrowserAsk, DraftAsk } from '../main/home/Asks'

export function Waiting({ items }: { items: readonly WaitingNotice[] }) {
  const projects = useWorkspace((s) => s.projects)
  return projects.map((project) => {
    const mine = items.filter((n) => n.projectId === project.id)
    return mine.length ? <ProjectAsks key={project.id} project={project} items={mine} /> : null
  })
}

function ProjectName({ projectId, id, project }: { projectId: ProjectId; id: string; project: Project }) {
  const route = { name: 'project', projectId } as const
  return (
    <h3 id={id}>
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
    </h3>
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
        return <BrowserAsk key={n.id} need={n} onSee={() => navigate(toolRoute(projectId, 'browser'))} />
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
    <section className="start-project" aria-labelledby={id}>
      <ProjectName id={id} projectId={projectId} project={project} />
      <div className="asks">{items.map(one)}</div>
    </section>
  )
}
