/**
 * The pages this browser opened last, the ones that can still be seen. With none of them, the projects in use:
 * on a phone the sidebar is shut, and there would be nothing to go on to.
 */
import { inSidebarOrder, type NodeId, type Project } from '../../domain'
import type { HomePage } from '../../state/home'
import { recallPages } from '../../state/lastView'
import { hrefOf } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { NodeIcon, ProjectIcon } from '../icons'
import { openProject } from '../sidebar/open-project'
import { HomeLink } from './HomeLink'

const SHOWN = 6

export function Recent({ pages, asked }: { pages: readonly HomePage[]; asked: readonly NodeId[] }) {
  const me = useWorkspace((s) => s.me?.id)
  const projects = useWorkspace((s) => s.projects)
  const known = new Map<string, Project>(projects.map((p) => [p.id, p]))
  // The order and the times are this browser's, as they are now: the names may have been read a moment ago.
  const found = new Map<NodeId, HomePage>(pages.map((p) => [p.nodeId, p]))
  const opened = me ? recallPages(me) : []
  const rows = opened.flatMap(([, id, at]) => {
    const page = found.get(id)
    return page && known.has(page.projectId) ? [{ page, at }] : []
  })
  // One opened since the names were read is about to be named: the projects would only show and go away.
  if (!rows.length) return opened.every(([, id]) => asked.includes(id)) ? <InUse /> : null
  return (
    <section className="start-part" aria-labelledby="start-recent">
      <h2 id="start-recent">{text.home.recent}</h2>
      <ul className="start-list">
        {rows.slice(0, SHOWN).map(({ page, at }) => (
          <li key={page.nodeId}>
            <HomeLink page={page}>
              <NodeIcon kind={page.kind} icon={page.icon} size={18} />
              <span className="start-name">{page.title}</span>
              <span className="start-of">{known.get(page.projectId)?.name}</span>
              {at ? (
                <time dateTime={new Date(at).toISOString()} title={absoluteTime(new Date(at).toISOString())}>
                  {relativeTime(new Date(at).toISOString())}
                </time>
              ) : null}
            </HomeLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

const LISTED = 6

function InUse() {
  const projects = useWorkspace((s) => s.projects)
  const sections = useWorkspace((s) => s.sections)
  const used = inSidebarOrder(projects, sections).filter((p) => p.lifecycle === 'active')
  if (!used.length) return null
  return (
    <section className="start-part" aria-labelledby="start-projects">
      <h2 id="start-projects">{text.home.projects}</h2>
      <ul className="start-list">
        {used.slice(0, LISTED).map((project) => (
          <li key={project.id}>
            <a
              href={hrefOf({ name: 'project', projectId: project.id })}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey) return
                e.preventDefault()
                openProject(project.id)
              }}
            >
              <ProjectIcon project={project} size={18} />
              <span className="start-name">{project.name}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
