import { Button } from '@aina/ui'
import { can, childrenOf, isNodeKind, isReadOnly, type Project, type TreeNode } from '../../domain'
import { navigate } from '../../state/router'
import { text } from '../../text'
import { AutomationCard } from '../automation/AutomationCard'
import { FilesCard } from '../files/FilesCard'
import { iconOfKind, NodeIcon, ProjectIcon } from '../icons'
import { approach, fetchAhead, passBy } from '../kinds/ahead'
import { DraftOrigin, ShareButton } from '../share/ShareButton'
import { changeLifecycle } from '../sidebar/RowMenu'

export function ProjectPage({ project, nodes }: { project: Project; nodes: readonly TreeNode[] }) {
  const top = childrenOf(nodes, null)
  const readOnly = isReadOnly(project)

  const status =
    project.lifecycle === 'draft'
      ? text.main.statusDraft
      : project.lifecycle === 'retired'
        ? text.main.statusRetired
        : text.main.statusActive

  return (
    <article className="page" aria-labelledby="page-title">
      <div className="page-head">
        <span className="page-icon">
          <ProjectIcon project={project} size={30} />
        </span>
        <h1 id="page-title" className="page-title">
          {project.name}
        </h1>
        <p className="page-meta">
          <span className="status-chip" data-status={project.lifecycle}>
            {status}
          </span>
          <span>{text.main.role[project.role] ?? ''}</span>
          <ShareButton project={project} />
        </p>
      </div>

      {project.lifecycle === 'draft' ? (
        <div className="aina-notice" data-tone="neutral">
          <p>{text.main.draftNotice}</p>
          <DraftOrigin project={project} />
          {can(project, 'owner') ? (
            <Button small onClick={() => void changeLifecycle(project, 'active')}>
              {text.projectMenu.keepDraft}
            </Button>
          ) : null}
        </div>
      ) : null}
      {project.lifecycle === 'retired' ? (
        <div className="aina-notice" data-tone="neutral">
          <p>{text.main.retiredNotice}</p>
          {can(project, 'owner') ? (
            <Button small onClick={() => void changeLifecycle(project, 'active')}>
              {text.projectMenu.activate}
            </Button>
          ) : null}
        </div>
      ) : null}

      <section className="block" aria-labelledby="sec-content">
        <h2 id="sec-content" className="block-title">
          {text.main.topNodes}
        </h2>
        {top.length ? (
          <ul className="card-grid">
            {top.map((n) => {
              const Icon = iconOfKind(n.kind)
              const kids = childrenOf(nodes, n.id).length
              return (
                <li key={n.id}>
                  <a
                    className="node-card"
                    href={`/p/${project.id}/n/${n.id}`}
                    onPointerEnter={(e) => approach(n, e)}
                    onPointerLeave={passBy}
                    onPointerDown={() => void fetchAhead(n)}
                    onClick={(e) => {
                      e.preventDefault()
                      navigate({ name: 'node', projectId: project.id, nodeId: n.id })
                    }}
                  >
                    <span className="node-card-icon">
                      <NodeIcon kind={n.kind} icon={n.icon} size={20} />
                    </span>
                    <span className="node-card-name">{n.title}</span>
                    <span className="node-card-meta">
                      <Icon size={13} strokeWidth={1.75} aria-hidden="true" />
                      {isNodeKind(n.kind) ? text.kindName[n.kind] : text.unknownKind}
                      {kids ? ` · ${kids}` : ''}
                    </span>
                  </a>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="muted">{readOnly ? text.main.emptyProjectReadOnly : text.main.emptyProject}</p>
        )}
      </section>

      <FilesCard project={project} />
      <AutomationCard project={project} />
    </article>
  )
}
