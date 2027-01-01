import { AinaIcon, Button, IconButton, Loading } from '@aina/ui'
import { MenuTrigger } from '@ui-sdk/react/menu'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import {
  ancestorsOf,
  isNodeKind,
  isReadOnly,
  type NodeId,
  nodeKey,
  type Project,
  projectKey,
  sectionOf,
  TOOLS,
  type Tool,
  type TreeNode,
  toolsFor,
} from '../../domain'
import { useNewDrafts } from '../../state/drafts'
import { useNoticeMark } from '../../state/notices'
import { hrefOf, type NodeRoute, navigate, projectOfRoute, type Route, toolRoute } from '../../state/router'
import { type TreeState, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { filesPage } from '../files/page'
import { InlineRename } from '../InlineRename'
import { MenuLines, NodeIcon, ProjectIcon } from '../icons'
import { fillsMain, kindMarks, ownDetails, toolViews } from '../kinds/registry'
import { chunk, OnDemand } from '../OnDemand'
import { iconPicker, rowMenu, setPanel, setSidebarAway, useSidebarAway } from '../overlays'
import { HIDE_KEYS, HIDE_SHORTCUT } from '../sidebar/Sidebar'
import { Switcher } from '../sidebar/Switcher'
import { Details, DetailsButton, ToolDetails } from './Details'
import { EmptyHero } from './EmptyHero'
import { FileCrumbs } from './FileCrumbs'
import { MarkdownSlot } from './MarkdownButton'
import { NodePage } from './NodePage'
import { NoProjects } from './NoProjects'
import { PastPage } from './PastPage'
import { ProjectPage } from './ProjectPage'
import { SaveSlot } from './SaveStatus'
import { Stranded } from './Stranded'
import { writeIn } from './writing'

const calendarPage = chunk(() => import('../calendar/CalendarPage'))
const automationPage = chunk(() => import('../automation/AutomationPage'))
const changesPage = chunk(() => import('../start/ChangesPage'))
const startPage = chunk(() => import('../start/StartPage'))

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

export function Main({ route, wide }: { route: Route; wide: boolean }) {
  const away = useSidebarAway() && wide
  const projects = useWorkspace((s) => s.projects)
  const me = useWorkspace((s) => s.me?.id)
  const newDrafts = useNewDrafts(me, projects).size > 0
  const mark = useNoticeMark()
  const trees = useWorkspace((s) => s.trees)
  const project = projects.find((p) => p.id === projectOfRoute(route))
  /** With no project in use, the home page says how to get one instead. */
  const opens = projects.some((p) => sectionOf(p) !== 'retired')
  const tree: TreeState | undefined = project ? trees[project.id] : undefined
  const nodes = tree?.status === 'ready' ? tree.nodes : []
  const at = route.name === 'node' ? route.at : undefined
  const place = route.name === 'node' ? nodes.find((n) => n.id === route.nodeId) : undefined
  const node = at ? undefined : place
  const crumbs = place ? ancestorsOf(nodes, place.id) : []
  const onProject = project && route.name === 'project'
  // The terminal or the browser on screen, for a role that opens it. One that is switched off has no way here,
  // and still has its details for whoever came by its address.
  const tool = route.name === 'tool' && project && toolsFor(project, TOOLS).includes(route.tool) ? route.tool : null
  useLeaveVanishedNode(route, nodes, tree?.status === 'ready')
  const kindMark = node && isNodeKind(node.kind) ? kindMarks[node.kind] : undefined

  return (
    <main
      className="main"
      id="main"
      data-fills={
        route.name === 'files' ||
        route.name === 'calendar' ||
        route.name === 'all-calendar' ||
        route.name === 'tool' ||
        (place && fillsMain(place.kind))
          ? ''
          : undefined
      }
    >
      <header className="titlebar" data-aina-on="side">
        {!wide ? (
          <IconButton
            className="sidebar-open"
            label={mark ? text.notices.openSidebar[mark] : newDrafts ? text.sidebar.openWithNew : text.sidebar.open}
            onClick={() => setPanel('drawer', true)}
          >
            <MenuLines />
            {mark || newDrafts ? <span className="new-dot" aria-hidden="true" /> : null}
          </IconButton>
        ) : null}
        {away ? (
          <IconButton
            className="sidebar-show"
            label={text.sidebar.show}
            title={`${text.sidebar.show} (${HIDE_SHORTCUT})`}
            aria-keyshortcuts={HIDE_KEYS}
            onClick={() => setSidebarAway(false)}
          >
            <AinaIcon name="panel-left-open" />
          </IconButton>
        ) : null}
        <nav className="breadcrumb" aria-label={text.main.breadcrumb}>
          {route.name === 'all-calendar' || route.name === 'changes' || (route.name === 'home' && opens) ? (
            <ol>
              {away ? (
                <li>
                  <Switcher route={route} />
                </li>
              ) : null}
              {route.name === 'changes' ? (
                <li>
                  <a
                    href={hrefOf({ name: 'home' })}
                    onClick={(e) => {
                      e.preventDefault()
                      navigate({ name: 'home' })
                    }}
                  >
                    {text.home.title}
                  </a>
                </li>
              ) : null}
              <li>
                <span aria-current="page">
                  {route.name === 'changes'
                    ? text.notices.changes
                    : route.name === 'home'
                      ? text.home.title
                      : text.calendar.title}
                </span>
              </li>
            </ol>
          ) : project ? (
            <Crumbs project={project} crumbs={crumbs} node={place} route={route} away={away} />
          ) : away ? (
            <ol>
              <li>
                <Switcher route={route} />
              </li>
            </ol>
          ) : null}
        </nav>
        {onProject && tree?.status === 'ready' && !isReadOnly(project) ? (
          <MenuTrigger
            controller={rowMenu}
            payload={{ key: projectKey(project.id), mode: 'page-add' }}
            className="aina-icon-button titlebar-more"
            aria-label={text.sidebar.addChild(project.name)}
          >
            <AinaIcon name="add" />
          </MenuTrigger>
        ) : null}
        {onProject ? (
          <MenuTrigger
            controller={rowMenu}
            payload={{ key: projectKey(project.id), mode: 'page' }}
            className="aina-icon-button titlebar-more"
            aria-label={text.nodeMenu.actions(project.name)}
          >
            <AinaIcon name="menu-dots" />
          </MenuTrigger>
        ) : null}
        {project && node && !isReadOnly(project) ? <SaveSlot /> : null}
        {kindMark ? <OnDemand key={node?.id} of={kindMark} fallback={null} quiet /> : null}
        {project && node ? (
          <>
            <MarkdownSlot />
            <DetailsButton hint={text.details[ownDetails.has(node.kind) ? 'ownHint' : 'hint']} />
          </>
        ) : null}
        {project && route.name === 'files' ? <DetailsButton hint={text.details.filesHint} /> : null}
        {tool ? <DetailsButton hint={text.details[`${tool}Hint`]} /> : null}
      </header>

      <div className="main-body">
        {route.name === 'all-calendar' ||
        route.name === 'changes' ||
        (project && (route.name === 'files' || route.name === 'calendar' || route.name === 'automation')) ? (
          <OnDemand
            key={route.name}
            of={
              {
                files: filesPage,
                calendar: calendarPage,
                'all-calendar': calendarPage,
                automation: automationPage,
                changes: changesPage,
              }[route.name]
            }
            fallback={
              <div className="page">
                <Loading of="list" count={6}>
                  {text.main.loading}
                </Loading>
              </div>
            }
          />
        ) : (
          <>
            {/* A card held near an edge of the home page moves the page along (reorder.ts). */}
            <div className="main-scroll" data-scrolls="">
              <Stranded />
              {route.name === 'home' ? (
                opens ? (
                  <OnDemand
                    of={startPage}
                    fallback={
                      <div className="page">
                        <Loading of="cards" count={4}>
                          {text.main.loading}
                        </Loading>
                      </div>
                    }
                  />
                ) : (
                  <NoProjects />
                )
              ) : !project || tree?.status === 'missing' ? (
                <NotFound />
              ) : tree?.status === 'failed' ? (
                <EmptyHero title={text.trouble.title} body={text.main.loadFailed}>
                  <Button onClick={() => void workspace.loadTree(project.id)}>{text.main.retry}</Button>
                </EmptyHero>
              ) : tree?.status !== 'ready' ? (
                <div className="page" aria-busy="true">
                  <Loading of={route.name === 'node' ? 'text' : 'cards'} count={6}>
                    {text.main.loading}
                  </Loading>
                </div>
              ) : route.name === 'node' ? (
                at ? (
                  <PastPage key={`${route.nodeId} ${at}`} project={project} now={{ ...route, at: undefined }} at={at} />
                ) : node ? (
                  <NodePage key={node.id} node={node} project={project} />
                ) : (
                  <NoNode key={route.nodeId} route={route} project={project} />
                )
              ) : route.name === 'tool' ? (
                <ToolPage key={`${project.id} ${route.tool}`} tool={route.tool} />
              ) : (
                <ProjectPage key={project.id} project={project} nodes={nodes} basis={tree.basis} />
              )}
            </div>
            {project && node ? <Details node={node} project={project} /> : null}
            {project && tool ? <ToolDetails key={`${project.id} ${tool}`} tool={tool} /> : null}
          </>
        )}
      </div>
    </main>
  )
}

/** A project's terminal or browser. Each takes everything under the title bar, which carries its name. */
function ToolPage({ tool }: { tool: Tool }) {
  return (
    <article className="page-fill" aria-labelledby="page-title">
      <h1 id="page-title" className="visually-hidden">
        {text[tool].label}
      </h1>
      <OnDemand
        of={toolViews[tool]}
        fallback={
          <div className="page-fill-waiting">
            <Loading of="list" count={8}>
              {text.main.loading}
            </Loading>
          </div>
        }
      />
    </article>
  )
}

/**
 * The address of a node that is not in the tree. It may be that of a node the terminal or the browser was,
 * before every project had them (docs/decisions/84): an old address leads on to where it is now.
 */
function NoNode({ route, project }: { route: NodeRoute; project: Project }) {
  const [gone, setGone] = useState(false)
  useEffect(() => {
    let live = true
    api.call('projects.former_tools', { projectId: project.id }).then(
      ({ nodes }) => {
        if (!live) return
        const was = nodes.find((n) => n.id === route.nodeId)
        if (was) navigate(toolRoute(project.id, was.tool, route.show), { replace: true })
        else setGone(true)
      },
      () => live && setGone(true),
    )
    return () => {
      live = false
    }
  }, [project.id, route.nodeId, route.show])
  return gone ? <NotFound project={project} /> : null
}

/** No such page, or none for this person: it never says which. `project` is where the page would have been. */
function NotFound({ project }: { project?: Project }) {
  const to: Route = project ? { name: 'project', projectId: project.id } : { name: 'home' }
  return (
    <EmptyHero title={text.main.notFound} body={text.main.notFoundBody}>
      <Button onClick={() => navigate(to)}>{project ? text.main.backTo(project.name) : text.main.backHome}</Button>
    </EmptyHero>
  )
}

function Crumbs({
  project,
  crumbs,
  node,
  route,
  away,
}: {
  project: Project
  crumbs: TreeNode[]
  node: TreeNode | undefined
  route: Route
  away: boolean
}) {
  const past = route.name === 'node' && !!route.at
  return (
    <ol>
      <li>
        {away ? (
          <Switcher route={route} project={project} />
        ) : (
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
        )}
      </li>
      {route.name === 'files' ? <FileCrumbs route={route} /> : null}
      {route.name === 'tool' ? (
        <li>
          <span aria-current="page">{text[route.tool].label}</span>
        </li>
      ) : null}
      {route.name === 'calendar' ? (
        <li>
          <span aria-current="page">{text.calendar.title}</span>
        </li>
      ) : null}
      {route.name === 'automation' ? (
        <li>
          <span aria-current="page">{text.automation.title}</span>
        </li>
      ) : null}
      {crumbs.map((c) => (
        // The database of a row's document is its way back, so a narrow screen keeps it.
        <li key={c.id} className={node?.row && c.id === node.parentId ? 'crumb-home' : 'crumb-mid'}>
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

/** The name and icon of a node that fills the main area: with no large title below, they are edited here. */
function EditableCrumb({ node }: { node: TreeNode }) {
  const renaming = useWorkspace((s) => s.renaming)
  const key = nodeKey(node.id)
  const editing = renaming?.key === key && renaming.where === 'title'
  return (
    <>
      <button
        type="button"
        className="crumb-icon"
        aria-label={text.nodeMenu.changeIconOf(node.title)}
        disabled={node.pending}
        onClick={(e) => void iconPicker.open({ payload: { key, icon: node.icon }, anchor: e.currentTarget })}
      >
        <NodeIcon kind={node.kind} icon={node.icon} size={16} />
      </button>
      {editing ? (
        <InlineRename
          className="crumb-input"
          initial={node.title}
          onCommit={(v) => {
            workspace.stopRename()
            void workspace.rename(key, v)
          }}
          onCancel={() => workspace.stopRename()}
          onEnter={renaming.isNew ? () => writeIn(node.id) : undefined}
        />
      ) : (
        <button
          type="button"
          className="crumb-title"
          aria-current="page"
          aria-description={text.nodeMenu.rename}
          onClick={() => workspace.startRename(key, 'title')}
        >
          {node.title}
        </button>
      )}
    </>
  )
}
