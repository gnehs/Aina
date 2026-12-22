import { FileInput, Plus } from 'lucide-react'
import {
  can,
  childrenOf,
  isNodeKind,
  isReadOnly,
  NODE_KINDS,
  type NodeKind,
  type Project,
  type TreeNode,
} from '../../domain'
import { pickAndImport } from '../../state/imports'
import { navigate } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { FilesCard } from '../files/FilesCard'
import { iconOfKind, NodeIcon, ProjectIcon } from '../icons'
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

  const add = async (kind: NodeKind) => {
    const created = await workspace.createNode(project.id, null, kind)
    if (created) {
      navigate({ name: 'node', projectId: project.id, nodeId: created })
      workspace.startRename(created, 'title')
    }
  }

  return (
    <article className="page" aria-labelledby="page-title">
      <div className="page-head">
        <span className="page-icon static">
          <ProjectIcon project={project} size={30} />
        </span>
        <h1 id="page-title" className="page-title">
          {project.name}
        </h1>
        <p className="page-meta">
          <span className="status-chip" data-status={project.lifecycle}>
            {status}
          </span>
          <span>{project.flavor === 'notes' ? text.main.notesFlavor : (text.main.role[project.role] ?? '')}</span>
          <ShareButton project={project} />
        </p>
      </div>

      {project.lifecycle === 'draft' ? (
        <div className="notice">
          <p>{text.main.draftNotice}</p>
          <DraftOrigin project={project} />
          {can(project, 'owner') ? (
            <button type="button" className="button small" onClick={() => void changeLifecycle(project, 'active')}>
              {text.projectMenu.keepDraft}
            </button>
          ) : null}
        </div>
      ) : null}
      {project.lifecycle === 'retired' ? (
        <div className="notice">
          <p>{text.main.retiredNotice}</p>
          {can(project, 'owner') ? (
            <button type="button" className="button small" onClick={() => void changeLifecycle(project, 'active')}>
              {text.projectMenu.activate}
            </button>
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
          <p className="muted">{text.main.emptyProject}</p>
        )}
        {!readOnly ? (
          <fieldset className="add-row">
            <legend className="visually-hidden">{text.main.addNode}</legend>
            {NODE_KINDS.map((kind) => {
              const Icon = iconOfKind(kind)
              return (
                <button key={kind} type="button" className="button subtle" onClick={() => void add(kind)}>
                  <Plus size={14} strokeWidth={2} aria-hidden="true" />
                  <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                  {text.kindName[kind]}
                </button>
              )
            })}
            <button
              type="button"
              className="button subtle"
              onClick={() => pickAndImport(project.id, { kind: 'new', place: { parentId: null } })}
            >
              <FileInput size={15} strokeWidth={1.75} aria-hidden="true" />
              {text.imports.add}
            </button>
          </fieldset>
        ) : null}
      </section>

      <FilesCard project={project} />
    </article>
  )
}
