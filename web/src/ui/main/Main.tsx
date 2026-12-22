import { MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { History, Menu as MenuIcon, MoreHorizontal } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { ancestorsOf, canSeeHistory, isReadOnly, type NodeId, type Project, type TreeNode } from '../../domain'
import { navigate, type Route } from '../../state/router'
import { type TreeState, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { InlineRename } from '../InlineRename'
import { NodeIcon, ProjectIcon } from '../icons'
import { fillsMain } from '../kinds/registry'
import { emojiPicker, rowMenu, setPanel } from '../overlays'
import { nodeKey, projectKey } from '../sidebar/rows'
import { Details, DetailsButton } from './Details'
import { NodePage } from './NodePage'
import { ProjectPage } from './ProjectPage'

/**
 * When the node being shown disappears (deleted here or by someone else, undone, rewound), go to the
 * nearest parent still there, or the project. Only for a node this page has shown: a link to something
 * that never existed keeps the "not found" page.
 */
function useLeaveVanishedNode(route: Route, nodes: readonly TreeNode[], ready: boolean) {
  const seen = useRef<{ id: NodeId; up: NodeId[] } | null>(null)
  useEffect(() => {
    if (route.name !== 'node' || !ready) return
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
  const node = route.name === 'node' ? nodes.find((n) => n.id === route.nodeId) : undefined
  const crumbs = node ? ancestorsOf(nodes, node.id) : []
  const actionsName = node ? node.title : project?.name
  useLeaveVanishedNode(route, nodes, tree?.status === 'ready')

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
          {project ? <Crumbs project={project} crumbs={crumbs} node={node} /> : null}
        </nav>
        {project && actionsName ? (
          <MenuTrigger
            controller={rowMenu}
            payload={{ key: node ? nodeKey(node.id) : projectKey(project.id), mode: 'all' }}
            className="icon-button titlebar-more"
            aria-label={text.nodeMenu.actions(actionsName)}
          >
            <MoreHorizontal size={18} strokeWidth={1.75} aria-hidden="true" />
          </MenuTrigger>
        ) : null}
        {project && canSeeHistory(project) ? (
          <Tooltip>
            <TooltipTrigger
              className="button ghost titlebar-action"
              aria-label={text.main.timeMachine}
              onClick={() => setPanel('timeMachine', true)}
            >
              <History size={16} strokeWidth={1.75} aria-hidden="true" />
              <span className="label-wide">{text.main.timeMachine}</span>
            </TooltipTrigger>
            <TooltipContent className="tooltip" side="bottom">
              {text.main.timeMachineHint}
            </TooltipContent>
          </Tooltip>
        ) : null}
        {project && node ? <DetailsButton /> : null}
      </header>

      <div className="main-body">
        <div className="main-scroll">
          {route.name === 'home' ? (
            <EmptyHero title={text.main.nothingSelected} body={text.main.nothingSelectedBody} />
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
            node ? (
              <NodePage key={node.id} node={node} project={project} />
            ) : (
              <EmptyHero title={text.main.notFound} body={text.main.notFoundBody} />
            )
          ) : (
            <ProjectPage project={project} nodes={nodes} />
          )}
        </div>
        {project && node ? <Details key={node.id} node={node} project={project} /> : null}
      </div>
    </main>
  )
}

function Crumbs({ project, crumbs, node }: { project: Project; crumbs: TreeNode[]; node: TreeNode | undefined }) {
  return (
    <ol>
      <li>
        <a
          href={`/p/${project.id}`}
          onClick={(e) => {
            e.preventDefault()
            navigate({ name: 'project', projectId: project.id })
          }}
          aria-current={!node ? 'page' : undefined}
          aria-label={project.name}
        >
          <ProjectIcon project={project} size={14} /> <span className="crumb-name">{project.name}</span>
        </a>
      </li>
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
          {fillsMain(node.kind) && !isReadOnly(project) ? (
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
        onClick={(e) => void emojiPicker.open({ payload: { id: node.id }, anchor: e.currentTarget })}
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

export function EmptyHero({ title, body }: { title: string; body: string }) {
  return (
    <div className="page">
      <div className="empty-hero">
        <h1>{title}</h1>
        <p>{body}</p>
      </div>
    </div>
  )
}
