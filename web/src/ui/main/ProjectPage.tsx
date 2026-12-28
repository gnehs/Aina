import './home.css'
import { AinaIcon, Button } from '@aina/ui'
import { MenuTrigger } from '@ui-sdk/react/menu'
import { type ComponentProps, useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import {
  can,
  canNameProject,
  childrenOf,
  isNodeKind,
  isReadOnly,
  type NodeId,
  type Project,
  projectKey,
  type TreeNode,
} from '../../domain'
import { useBrowserActivity } from '../../state/browsers'
import { hrefOf, navigate, type Route, useRoute } from '../../state/router'
import { terminalActivity } from '../../state/terminals'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { NodeIcon, ProjectIcon } from '../icons'
import { approach, fetchAhead, passBy } from '../kinds/ahead'
import { chunk, OnDemand, preload } from '../OnDemand'
import { iconPicker, rowMenu } from '../overlays'
import { AgentAvatar, faceOf, PersonAvatar } from '../parts'
import { ShareButton } from '../share/ShareButton'
import { changeLifecycle } from '../sidebar/RowMenu'
import type AsksOf from './home/Asks'
import { AutomationRow, CalendarRow, FilesRow, PasswordsRow } from './home/Rows'
import type ThumbOf from './home/Thumb'
import { PageTitle } from './PageTitle'

const thumb = chunk<ComponentProps<typeof ThumbOf>>(() => import('./home/Thumb'))
const asks = chunk<ComponentProps<typeof AsksOf>>(() => import('./home/Asks'))

/** What the page draws with, before anyone is on it. */
export const homeAhead = [() => preload(thumb), () => preload(asks)]

/** Up to this many all have their picture. Of more, the first rows do and the rest are named in a list. */
const PICTURED = 9
const FIRST = 6

export function ProjectPage({
  project,
  nodes,
  basis,
}: {
  project: Project
  nodes: readonly TreeNode[]
  basis: number
}) {
  const top = childrenOf(nodes, null)
  const stamp = `${basis} ${useWorkspace((s) => s.revision)}`
  const pictured = top.length > PICTURED ? top.slice(0, FIRST) : top
  const kids = new Map<NodeId | null, number>()
  for (const n of nodes) kids.set(n.parentId, (kids.get(n.parentId) ?? 0) + 1)
  const mayAsk = project.lifecycle === 'draft' || nodes.some((n) => n.kind === 'app' || n.kind === 'browser')

  return (
    <article className="page home" aria-labelledby="page-title">
      <header className="home-head">
        <div className="home-title">
          <HeadIcon project={project} />
          <PageTitle rowKey={projectKey(project.id)} name={project.name} canRename={canNameProject(project)} />
        </div>
        <div className="home-people">
          <Members project={project} />
          <ShareButton projectId={project.id} />
        </div>
        <Standing project={project} />
      </header>

      {mayAsk ? <OnDemand of={asks} fallback={null} quiet props={{ project, nodes, stamp }} /> : null}

      {top.length ? (
        <ul className="thumbs" aria-label={text.main.topNodes}>
          {pictured.map((n) => (
            <Card key={n.id} node={n} kids={kids.get(n.id) ?? 0} stamp={stamp} />
          ))}
        </ul>
      ) : (
        <div className="home-empty">
          <p>{text.main.emptyProject}</p>
          {isReadOnly(project) ? null : (
            <MenuTrigger
              controller={rowMenu}
              payload={{ key: projectKey(project.id), mode: 'page-add' }}
              className="aina-button"
            >
              <AinaIcon name="add" />
              {text.main.addFirst}
            </MenuTrigger>
          )}
        </div>
      )}

      <div className="home-rows">
        {top.length > pictured.length ? (
          <details className="home-more">
            <summary className="home-row">
              <AinaIcon name="documents" />
              <span className="home-row-name">{text.main.more}</span>
              <span className="home-row-count">{text.main.pages(top.length - pictured.length)}</span>
              <AinaIcon name="alt-arrow-right" />
            </summary>
            <ul className="home-list">
              {top.slice(pictured.length).map((n) => (
                <li key={n.id}>
                  <PageLink node={n}>
                    <NodeIcon kind={n.kind} icon={n.icon} size={16} />
                    <span>{n.title}</span>
                  </PageLink>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <CalendarRow project={project} />
        <FilesRow project={project} />
        <AutomationRow project={project} />
        <PasswordsRow project={project} />
      </div>
    </article>
  )
}

/** Beside the name. Whoever may change it presses it; `data-icon-of` is where its menu opens the picker. */
function HeadIcon({ project }: { project: Project }) {
  const glyph = <ProjectIcon project={project} size={24} />
  if (!canNameProject(project)) return <span className="home-icon">{glyph}</span>
  const key = projectKey(project.id)
  return (
    <button
      type="button"
      className="home-icon"
      data-icon-of={key}
      aria-label={text.nodeMenu.changeIconOf(project.name)}
      onClick={(e) => void iconPicker.open({ payload: { key, icon: project.icon }, anchor: e.currentTarget })}
    >
      {glyph}
    </button>
  )
}

/** What is out of the ordinary about the project, and a way out of it. An active one of your own says nothing. */
function Standing({ project }: { project: Project }) {
  const retired = project.lifecycle === 'retired'
  const only = !can(project, 'use')
  const route = useRoute()
  // Came to turn the draft on, and it is on already.
  const already = route.name === 'project' && route.draft && project.lifecycle === 'active'
  if (already) {
    return (
      <div className="home-standing" role="status">
        <AinaIcon name="check" />
        <p>{text.main.alreadyActive}</p>
      </div>
    )
  }
  if (!retired && !only) return null
  return (
    <div className="home-standing">
      <AinaIcon name={retired ? 'archive' : 'eye'} />
      <p>{retired ? text.main.retiredNotice : text.main.viewOnly}</p>
      {retired && can(project, 'owner') ? (
        <Button small onClick={() => void changeLifecycle(project, 'active')}>
          {text.projectMenu.activate}
        </Button>
      ) : null}
    </div>
  )
}

type People = Output<'members.list'>
const known = new Map<string, People>()
const FACES = 4

/** Who is in it, once that is known. Alone, a person needs no picture of themselves. */
function Members({ project }: { project: Project }) {
  const revision = useWorkspace((s) => s.revision)
  const [people, setPeople] = useState(() => known.get(project.id))
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision means something was written
  useEffect(() => {
    let live = true
    setPeople(known.get(project.id))
    api.call('members.list', { projectId: project.id }).then(
      (r) => {
        known.set(project.id, r)
        if (live) setPeople(r)
      },
      // The button beside it opens the same list.
      () => {},
    )
    return () => {
      live = false
    }
  }, [project.id, revision])
  const all = people ? [people.owner, ...people.members] : []
  if (all.length < 2) return null
  const shown = all.length > FACES + 1 ? all.slice(0, FACES) : all
  return (
    <span className="avatars">
      {shown.map((p) => (
        <PersonAvatar key={p.userId} person={faceOf(p)} size={28} />
      ))}
      {all.length > shown.length ? <span className="home-others">+{all.length - shown.length}</span> : null}
    </span>
  )
}

function PageLink({ node, ...link }: { node: TreeNode } & ComponentProps<'a'>) {
  const to: Route = { name: 'node', projectId: node.projectId, nodeId: node.id }
  return (
    <a
      {...link}
      href={hrefOf(to)}
      onPointerEnter={(e) => approach(node, e)}
      onPointerLeave={passBy}
      onPointerDown={() => void fetchAhead(node)}
      onClick={(e) => {
        e.preventDefault()
        navigate(to)
      }}
    />
  )
}

function Card({ node, kids, stamp }: { node: TreeNode; kids: number; stamp: string }) {
  const { kind, icon, title } = node
  /** Whether an app is live, once that is known. */
  const [standing, say] = useState<string | null>(null)
  const sort = isNodeKind(kind) ? text.kindName[kind] : text.unknownKind
  // A browser is called 瀏覽器 until somebody renames it.
  const meta = [title !== sort && sort, standing, kids > 0 && text.main.pages(kids)].filter(Boolean)
  return (
    <li>
      <PageLink node={node} className="thumb">
        <span className="thumb-frame" aria-hidden="true">
          <OnDemand of={thumb} fallback={null} quiet props={{ node, stamp, say }} />
        </span>
        <Now node={node} />
        <NodeIcon kind={kind} icon={icon} size={18} />
        <span className="thumb-name">{title}</span>
        <span className="thumb-meta">{meta.join(' · ')}</span>
      </PageLink>
    </li>
  )
}

/** An agent at work in the project's browser or terminal, on the corner of its picture. */
function Now({ node }: { node: TreeNode }) {
  const browser = useBrowserActivity(node.projectId)
  const terminal = terminalActivity.use(node.projectId)
  const who = node.kind === 'browser' ? browser?.acting[0] : node.kind === 'terminal' ? terminal?.running[0] : undefined
  if (!who) return null
  return (
    <span className="thumb-now">
      <AgentAvatar agent={who} size={20} beside />
      {text.sidebar.doing(who.name, node.kind === 'browser' ? text.browser.badge.acting : text.terminal.badge)}
    </span>
  )
}
