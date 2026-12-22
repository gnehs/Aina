import { MenuTrigger } from '@ui-sdk/react/menu'
import { Menu as MenuIcon, MoreHorizontal, Plus } from 'lucide-react'
import { useEffect, useRef } from 'react'
import {
  ancestorsOf,
  isNodeKind,
  isReadOnly,
  landingProject,
  type NodeId,
  type Project,
  type TreeNode,
} from '../../domain'
import { baseOf } from '../../state/files'
import { type FilesRoute, filesRoute, hrefOf, navigate, type Route } from '../../state/router'
import { type TreeState, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { InlineRename } from '../InlineRename'
import { NodeIcon, ProjectIcon } from '../icons'
import { fillsMain, kindMarks } from '../kinds/registry'
import { chunk, OnDemand } from '../OnDemand'
import { iconPicker, rowMenu, setPanel } from '../overlays'
import { projectKey } from '../sidebar/rows'
import { Details, DetailsButton } from './Details'
import { EmptyHero } from './EmptyHero'
import { NodePage } from './NodePage'
import { NoProjects } from './NoProjects'
import { PastPage } from './PastPage'
import { ProjectPage } from './ProjectPage'
import { Stranded } from './Stranded'

const filesPage = chunk(() => import('../files/FilesPage'))
const automationPage = chunk(() => import('../automation/AutomationPage'))

/**
 * When the node being shown disappears (deleted here or by someone else, undone, rewound), go to the
 * nearest parent still there, or the project. Only for a node this page has shown: a link to something
 * that never existed keeps the "not found" page.
 */
function useLeaveVanishedNode(route: Route, nodes: readonly TreeNode[], ready: boolean) {
  const seen = useRef<{ id: NodeId; up: NodeId[] } | null>(null)
  useEffect(() => {
    // One seen in a restore point need not be in the tree, and stays on the screen without it.
    if (route.name !== 'node' || route.at || !ready) return
    if (nodes.some((n) => n.id === route.nodeId)) {
      const up = ancestorsOf(nodes, route.nodeId)
        .map((a) => a.id)
        .reverse()
      seen.current = { id: route.nodeId, up }
      return
    }
    const last = seen.current
    if (!last || last.id !== route.nodeId) return
    seen.current = null
    const parent = last.up.find((id) => nodes.some((n) => n.id === id))
    navigate(
      parent
        ? { name: 'node', projectId: route.projectId, nodeId: parent }
        : { name: 'project', projectId: route.projectId },
      { replace: true },
    )
  }, [route, nodes, ready])
}

export function Main({ route, showMenuButton }: { route: Route; showMenuButton: boolean }) {
  const projects = useWorkspace((s) => s.projects)
  const trees = useWorkspace((s) => s.trees)
  const project = route.name === 'home' ? undefined : projects.find((p) => p.id === route.projectId)
  const tree: TreeState | undefined = project ? trees[project.id] : undefined
  const nodes = tree?.status === 'ready' ? tree.nodes : []
  const at = route.name === 'node' ? route.at : undefined
  const place = route.name === 'node' ? nodes.find((n) => n.id === route.nodeId) : undefined
  const node = at ? undefined : place
  const crumbs = place ? ancestorsOf(nodes, place.id) : []
  const onProject = project && route.name === 'project'
  useLeaveVanishedNode(route, nodes, tree?.status === 'ready')
  const mark = node && isNodeKind(node.kind) ? kindMarks[node.kind] : undefined

  return (
    <main className="main" id="main">
      <header className="titlebar">
        {showMenuButton ? (
          <button
            type="button"
            className="icon-button"
            aria-label={text.sidebar.open}
            onClick={() => setPanel('drawer', true)}
          >
            <MenuIcon size={19} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}
        <nav className="breadcrumb" aria-label={text.main.breadcrumb}>
          {project ? <Crumbs project={project} crumbs={crumbs} node={place} route={route} /> : null}
        </nav>
        {onProject && tree?.status === 'ready' && !isReadOnly(project) ? (
          <MenuTrigger
            controller={rowMenu}
            payload={{ key: projectKey(project.id), mode: 'page-add' }}
            className="icon-button titlebar-more"
            aria-label={text.main.addNode}
          >
            <Plus size={19} strokeWidth={1.75} aria-hidden="true" />
          </MenuTrigger>
        ) : null}
        {onProject ? (
          <MenuTrigger
            controller={rowMenu}
            payload={{ key: projectKey(project.id), mode: 'all' }}
            className="icon-button titlebar-more"
            aria-label={text.nodeMenu.actions(project.name)}
          >
            <MoreHorizontal size={18} strokeWidth={1.75} aria-hidden="true" />
          </MenuTrigger>
        ) : null}
        {mark ? <OnDemand key={node?.id} of={mark} fallback={null} /> : null}
        {project && node ? <DetailsButton /> : null}
        {project && route.name === 'files' ? <DetailsButton hint={text.details.filesHint} /> : null}
      </header>

      <div className="main-body">
        {project && (route.name === 'files' || route.name === 'automation') ? (
          <OnDemand
            key={route.name}
            of={route.name === 'files' ? filesPage : automationPage}
            fallback={
              <p className="page muted late" role="status">
                {text.main.loading}
              </p>
            }
          />
        ) : (
          <>
            <div className="main-scroll">
              <Stranded />
              {route.name === 'home' ? (
                landingProject(projects) ? null : (
                  <NoProjects />
                )
              ) : !project || tree?.status === 'missing' ? (
                <EmptyHero title={text.main.notFound} body={text.main.notFoundBody} />
              ) : tree?.status === 'failed' ? (
                <div className="page">
                  <p className="muted">
                    {text.main.loadFailed}{' '}
                    <button type="button" className="link-button" onClick={() => void workspace.loadTree(project.id)}>
                      {text.main.retry}
                    </button>
                  </p>
                </div>
              ) : tree?.status !== 'ready' ? (
                <div className="page" aria-busy="true">
                  <p className="muted">{text.main.loading}</p>
                </div>
              ) : route.name === 'node' ? (
                at ? (
                  <PastPage key={`${route.nodeId} ${at}`} project={project} now={{ ...route, at: undefined }} at={at} />
                ) : node ? (
                  <NodePage key={node.id} node={node} project={project} />
                ) : (
                  <EmptyHero title={text.main.notFound} body={text.main.notFoundBody} />
                )
              ) : (
                <ProjectPage project={project} nodes={nodes} />
              )}
            </div>
            {project && node ? <Details key={node.id} node={node} project={project} /> : null}
          </>
        )}
      </div>
    </main>
  )
}

function Crumbs({
  project,
  crumbs,
  node,
  route,
}: {
  project: Project
  crumbs: TreeNode[]
  node: TreeNode | undefined
  route: Route
}) {
  const past = route.name === 'node' && !!route.at
  return (
    <ol>
      <li>
        <a
          href={`/p/${project.id}`}
          onClick={(e) => {
            e.preventDefault()
            navigate({ name: 'project', projectId: project.id })
          }}
          aria-current={route.name === 'project' ? 'page' : undefined}
          aria-label={project.name}
        >
          <ProjectIcon project={project} size={14} /> <span className="crumb-name">{project.name}</span>
        </a>
      </li>
      {route.name === 'files' ? <FileCrumbs route={route} /> : null}
      {route.name === 'automation' ? (
        <li>
          <span aria-current="page">{text.automation.title}</span>
        </li>
      ) : null}
      {crumbs.map((c) => (
        <li key={c.id} className="crumb-mid">
          <a
            href={`/p/${project.id}/n/${c.id}`}
            onClick={(e) => {
              e.preventDefault()
              navigate({ name: 'node', projectId: project.id, nodeId: c.id })
            }}
          >
            <NodeIcon kind={c.kind} icon={c.icon} size={14} /> {c.title}
          </a>
        </li>
      ))}
      {node ? (
        <li>
          {fillsMain(node.kind) && !past && !isReadOnly(project) ? (
            <EditableCrumb node={node} />
          ) : (
            <span aria-current="page">
              <NodeIcon kind={node.kind} icon={node.icon} size={14} /> {node.title}
            </span>
          )}
        </li>
      ) : null}
    </ol>
  )
}

function FileCrumbs({ route }: { route: FilesRoute }) {
  const parts = route.folder.split('/').filter(Boolean)
  const steps = ['', ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))].map((folder) => ({
    to: filesRoute(route.projectId, folder),
    label: folder ? baseOf(folder) : text.files.title,
  }))
  if (route.trash) steps.push({ to: filesRoute(route.projectId, '', { trash: true }), label: text.files.trash })
  return steps.map(({ to, label }, i) => {
    const last = i === steps.length - 1
    return (
      <li key={hrefOf(to)} className={last ? undefined : i === steps.length - 2 ? 'crumb-up' : 'crumb-mid'}>
        {last ? (
          <span aria-current="page">{label}</span>
        ) : (
          <a
            href={hrefOf(to)}
            onClick={(e) => {
              e.preventDefault()
              navigate(to)
            }}
          >
            {label}
          </a>
        )}
      </li>
    )
  })
}

/** The name and icon of a node that fills the main area: with no large title below, they are edited here. */
function EditableCrumb({ node }: { node: TreeNode }) {
  const editing = useWorkspace((s) => s.renaming?.id === node.id && s.renaming.where === 'title')
  return (
    <>
      <button
        type="button"
        className="crumb-icon"
        aria-label={text.nodeMenu.changeIcon}
        disabled={node.pending}
        onClick={(e) => void iconPicker.open({ payload: { id: node.id, icon: node.icon }, anchor: e.currentTarget })}
      >
        <NodeIcon kind={node.kind} icon={node.icon} size={16} />
      </button>
      {editing ? (
        <InlineRename
          className="crumb-input"
          initial={node.title}
          onCommit={(v) => {
            workspace.stopRename()
            void workspace.rename(node.id, v)
          }}
          onCancel={() => workspace.stopRename()}
        />
      ) : (
        <button
          type="button"
          className="crumb-title"
          aria-current="page"
          aria-description={text.nodeMenu.rename}
          onClick={() => workspace.startRename(node.id, 'title')}
        >
          {node.title}
        </button>
      )}
    </>
  )
}
