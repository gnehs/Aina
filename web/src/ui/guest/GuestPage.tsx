import '../../styles/guest.css'
import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { ChevronRight, Folder, Menu as MenuIcon, X } from 'lucide-react'
import { type CSSProperties, type MouseEvent, type ReactNode, useEffect, useState } from 'react'
import { ancestorsOf, childrenOf, isNodeKind, type NodeId, type Project, type TreeNode } from '../../domain'
import { type FilesRoute, filesRoute, hrefOf, navigate, type Route, useRoute } from '../../state/router'
import { type LinkState, openLink, useLink, watchLink } from '../../state/shared'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { useIsWide, useTryAgain } from '../hooks'
import { NodeIcon, ProjectIcon } from '../icons'
import { fillsMain } from '../kinds/registry'
import { EmptyHero } from '../main/EmptyHero'
import { FileCrumbs } from '../main/FileCrumbs'
import { NodePage } from '../main/NodePage'
import { chunk, OnDemand } from '../OnDemand'

const filesPage = chunk(() => import('../files/FilesPage'))
const t = text.guest

/** What someone with a view link sees. It never asks who they are, and nothing in it can write. */
export default function GuestPage() {
  const link = useLink()
  useEffect(() => void openLink(), [])
  useTryAgain(link.status === 'offline', openLink)
  if (link.status === 'opening') {
    return (
      <div className="boot" role="status" aria-busy="true">
        <span className="visually-hidden">{text.boot.loading}</span>
      </div>
    )
  }
  if (link.status === 'open') return <Reader link={link} />
  return (
    <main className="main">
      {link.status === 'closed' ? (
        <EmptyHero title={t.closed} body={t.closedBody} />
      ) : link.status === 'busy' ? (
        <div role="status">
          <EmptyHero title={t.busy} body={link.why} />
        </div>
      ) : (
        <EmptyHero title={text.boot.offlineTitle} body={text.boot.offlineBody}>
          <button type="button" className="button primary" onClick={() => void openLink()}>
            {text.boot.retry}
          </button>
        </EmptyHero>
      )}
    </main>
  )
}

/** A plain link that stays in the page; opening it in a new tab works, as the address holds the secret. */
function To({
  route,
  current,
  className,
  onGo,
  children,
}: {
  route: Route
  current: boolean
  className?: string
  onGo?: () => void
  children: ReactNode
}) {
  const go = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    navigate(route)
    onGo?.()
  }
  return (
    <a href={hrefOf(route)} className={className} aria-current={current ? 'page' : undefined} onClick={go}>
      {children}
    </a>
  )
}

/** The first page there is something to read on. */
const landing = (nodes: readonly TreeNode[], root: NodeId | null) => {
  const top = root ? nodes.filter((n) => n.id === root) : childrenOf(nodes, null)
  return top.find((n) => !notShown(n.kind)) ?? top[0]
}
const notShown = (kind: string): string | undefined => (isNodeKind(kind) ? t.notShown[kind] : undefined)

function Reader({ link }: { link: Extract<LinkState, { status: 'open' }> }) {
  const project = useWorkspace((s) => s.projects[0])
  const tree = useWorkspace((s) => (project ? s.trees[project.id] : undefined))
  const nodes = tree?.status === 'ready' ? tree.nodes : []
  const route = useRoute()
  const wide = useIsWide()
  const [drawer, setDrawer] = useState(false)
  const projectId = project?.id
  const node = route.name === 'node' ? nodes.find((n) => n.id === route.nodeId) : undefined
  const files = route.name === 'files' && link.library ? route : null
  // Also for a page taken out of what the link shows while it was being read.
  const instead = node || files ? undefined : landing(nodes, link.root)

  useEffect(() => (projectId ? watchLink(projectId) : undefined), [projectId])
  useEffect(() => {
    if (projectId && instead) navigate({ name: 'node', projectId, nodeId: instead.id }, { replace: true })
  }, [projectId, instead])
  const title = files ? text.files.title : (node?.title ?? project?.name)
  useEffect(() => {
    if (title) document.title = title
  }, [title])

  if (!project) return null
  const roams = nodes.length > 1 || link.library
  const pages = (onGo?: () => void) => (
    <Pages project={project} nodes={nodes} root={link.root} library={link.library} route={route} onGo={onGo} />
  )
  const page = (
    <main className="main" id="main">
      {roams || (node && fillsMain(node.kind)) ? (
        <header className="titlebar">
          {roams && !wide ? (
            <button
              type="button"
              className="icon-button"
              aria-label={t.openPages}
              aria-haspopup="dialog"
              aria-expanded={drawer}
              onClick={() => setDrawer(true)}
            >
              <MenuIcon size={19} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
          <nav className="breadcrumb guest-crumbs" aria-label={text.main.breadcrumb}>
            <Crumbs project={project} nodes={nodes} node={node} files={files} />
          </nav>
        </header>
      ) : null}
      <div className="main-body">
        {files ? (
          <OnDemand of={filesPage} fallback={<p className="page muted late">{text.main.loading}</p>} />
        ) : (
          <div className="main-scroll">
            {node ? <Page key={node.id} node={node} project={project} /> : null}
            {nodes.length === 0 ? <EmptyHero title={t.empty} body="" /> : null}
          </div>
        )}
      </div>
    </main>
  )
  if (!roams) return <div className="shell">{page}</div>
  return wide ? (
    <div className="shell guest-split">
      {pages()}
      {page}
    </div>
  ) : (
    <div className="shell">
      {page}
      <Drawer open={drawer} onOpenChange={setDrawer} side="left">
        <DrawerBackdrop className="drawer-backdrop" />
        <DrawerContent className="nav-drawer" initialFocus="content">
          <DrawerTitle className="visually-hidden">{t.pages}</DrawerTitle>
          {pages(() => setDrawer(false))}
        </DrawerContent>
      </Drawer>
    </div>
  )
}

function Page({ node, project }: { node: TreeNode; project: Project }) {
  const reason = notShown(node.kind)
  if (reason === undefined) return <NodePage node={node} project={project} />
  return <EmptyHero title={node.title} body={reason} icon={<NodeIcon kind={node.kind} icon={node.icon} size={24} />} />
}

function Crumbs({
  project,
  nodes,
  node,
  files,
}: {
  project: Project
  nodes: readonly TreeNode[]
  node: TreeNode | undefined
  files: FilesRoute | null
}) {
  return (
    <ol>
      {files ? <FileCrumbs route={files} /> : null}
      {(node ? ancestorsOf(nodes, node.id) : []).map((n) => (
        <li key={n.id} className="crumb-mid">
          <To route={{ name: 'node', projectId: project.id, nodeId: n.id }} current={false}>
            <NodeIcon kind={n.kind} icon={n.icon} size={14} /> {n.title}
          </To>
        </li>
      ))}
      {node ? (
        <li>
          <span aria-current="page">
            <NodeIcon kind={node.kind} icon={node.icon} size={14} /> {node.title}
          </span>
        </li>
      ) : null}
    </ol>
  )
}

function Pages({
  project,
  nodes,
  root,
  library,
  route,
  onGo,
}: {
  project: Project
  nodes: readonly TreeNode[]
  root: NodeId | null
  library: boolean
  route: Route
  /** Set in the drawer: what closes it. */
  onGo: (() => void) | undefined
}) {
  const [folded, setFolded] = useState<ReadonlySet<NodeId>>(new Set())
  const branch = (list: readonly TreeNode[], depth: number): ReactNode => (
    <ul className="guest-pages">
      {list.map((n) => {
        const under = childrenOf(nodes, n.id)
        const open = !folded.has(n.id)
        const current = route.name === 'node' && route.nodeId === n.id
        return (
          <li key={n.id}>
            <div
              className="tree-row tree-row-inner"
              data-current={current ? '' : undefined}
              style={{ '--depth': depth } as CSSProperties}
            >
              {under.length ? (
                <button
                  type="button"
                  className="tree-chevron guest-chevron"
                  aria-expanded={open}
                  aria-label={t.under(n.title)}
                  data-expanded={open ? '' : undefined}
                  onClick={() => {
                    const next = new Set(folded)
                    if (!next.delete(n.id)) next.add(n.id)
                    setFolded(next)
                  }}
                >
                  <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              ) : (
                <span className="tree-chevron" aria-hidden="true" data-leaf="" />
              )}
              <To
                route={{ name: 'node', projectId: project.id, nodeId: n.id }}
                current={current}
                className="guest-link"
                onGo={onGo}
              >
                <span className="tree-icon">
                  <NodeIcon kind={n.kind} icon={n.icon} />
                </span>
                <span className="tree-label">{n.title}</span>
              </To>
            </div>
            {under.length && open ? branch(under, depth + 1) : null}
          </li>
        )
      })}
    </ul>
  )
  const onFiles = route.name === 'files'
  return (
    <nav className="sidebar" aria-label={t.pages}>
      {root && !onGo ? null : (
        <div className="guest-head">
          {root ? null : (
            <p className="guest-name">
              <ProjectIcon project={project} size={18} />
              <span>{project.name}</span>
            </p>
          )}
          {onGo ? (
            <button type="button" className="icon-button guest-close" aria-label={t.closePages} onClick={onGo}>
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      )}
      <div className="sidebar-scroll">
        {library ? (
          <div className="tree-row tree-row-inner guest-files" data-current={onFiles ? '' : undefined}>
            <span className="tree-chevron" aria-hidden="true" data-leaf="" />
            <To route={filesRoute(project.id)} current={onFiles} className="guest-link" onGo={onGo}>
              <span className="tree-icon">
                <Folder size={16} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span className="tree-label">{text.files.title}</span>
            </To>
          </div>
        ) : null}
        {branch(root ? nodes.filter((n) => n.id === root) : childrenOf(nodes, null), 0)}
      </div>
    </nav>
  )
}
