import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { History, Menu as MenuIcon, Plus } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { api } from "../../api/client"
import {
  ancestorsOf,
  childrenOf,
  isReadOnly,
  NODE_KINDS,
  type NodeKind,
  type Project,
  type ProjectId,
  type RestorePoint,
  type TreeNode,
} from "../../domain"
import { t } from "../../i18n/zh-TW"
import { actorName } from "../../state/feedback"
import { navigate, type Route } from "../../state/router"
import { useWorkspace, workspace } from "../../state/workspace"
import { absoluteTime, relativeTime } from "../format"
import { kindIcon } from "../icons"
import { InlineRename } from "../InlineRename"
import { emojiPicker, setPanel } from "../overlays"

export function projectIdOf(route: Route, nodes: readonly TreeNode[]): ProjectId | null {
  if (route.name === "project") return route.id
  if (route.name === "node") return nodes.find((n) => n.id === route.id)?.projectId ?? null
  return null
}

export function Main({ route, showMenuButton }: { route: Route; showMenuButton: boolean }) {
  const projects = useWorkspace((s) => s.projects)
  const nodes = useWorkspace((s) => s.nodes)
  const node = route.name === "node" ? nodes.find((n) => n.id === route.id) : undefined
  const projectId = projectIdOf(route, nodes)
  const project = projects.find((p) => p.id === projectId)
  const crumbs = node ? ancestorsOf(nodes, node.id) : []

  return (
    <main className="main" id="main">
      <header className="titlebar">
        {showMenuButton ? (
          <button
            type="button"
            className="icon-button"
            aria-label={t.sidebar.open}
            onClick={() => setPanel("drawer", true)}
          >
            <MenuIcon size={19} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}
        <nav className="breadcrumb" aria-label={t.main.breadcrumb}>
          {project ? (
            <ol>
              <li>
                <a
                  href={`/p/${project.id}`}
                  onClick={(e) => {
                    e.preventDefault()
                    navigate({ name: "project", id: project.id })
                  }}
                  aria-current={!node ? "page" : undefined}
                >
                  <span aria-hidden="true">{project.emoji}</span> {project.name}
                </a>
              </li>
              {crumbs.map((c) => (
                <li key={c.id} className="crumb-mid">
                  <a
                    href={`/n/${c.id}`}
                    onClick={(e) => {
                      e.preventDefault()
                      navigate({ name: "node", id: c.id })
                    }}
                  >
                    <span aria-hidden="true">{c.emoji}</span> {c.name}
                  </a>
                </li>
              ))}
              {node ? (
                <li>
                  <span aria-current="page">
                    <span aria-hidden="true">{node.emoji}</span> {node.name}
                  </span>
                </li>
              ) : null}
            </ol>
          ) : null}
        </nav>
        {project ? (
          <Tooltip>
            <TooltipTrigger
              className="button ghost titlebar-action"
              aria-label={t.main.timeMachine}
              onClick={() => setPanel("timeMachine", true)}
            >
              <History size={16} strokeWidth={1.75} aria-hidden="true" />
              <span className="label-wide">{t.main.timeMachine}</span>
            </TooltipTrigger>
            <TooltipContent className="tooltip" side="bottom">
              {t.timeMachine.description.split("。")[0]}
            </TooltipContent>
          </Tooltip>
        ) : null}
      </header>

      <div className="main-scroll">
        {node && project ? (
          <NodePage node={node} project={project} />
        ) : project ? (
          <ProjectPage project={project} nodes={nodes} />
        ) : route.name === "node" || route.name === "project" ? (
          <EmptyHero title={t.main.notFound} body={t.main.notFoundBody} />
        ) : (
          <EmptyHero title={t.main.nothingSelected} body={t.main.nothingSelectedBody} />
        )}
      </div>
    </main>
  )
}

function EmptyHero({ title, body }: { title: string; body: string }) {
  return (
    <div className="page">
      <div className="empty-hero">
        <h1>{title}</h1>
        <p>{body}</p>
      </div>
    </div>
  )
}

function NodePage({ node, project }: { node: TreeNode; project: Project }) {
  const renaming = useWorkspace((s) => s.renaming)
  const me = useWorkspace((s) => s.me)
  const readOnly = isReadOnly(project)
  const editing = renaming?.id === node.id && renaming.where === "title"
  const Icon = kindIcon[node.kind]
  const empty = t.kindEmpty[node.kind]

  return (
    <article className="page" aria-labelledby="page-title">
      <div className="page-head">
        <button
          type="button"
          className="page-emoji"
          aria-label={t.nodeMenu.changeIcon}
          disabled={readOnly}
          onClick={(e) => void emojiPicker.open({ payload: { id: node.id }, anchor: e.currentTarget })}
        >
          {node.emoji}
        </button>
        {editing ? (
          <InlineRename
            className="page-title-input"
            initial={node.name}
            onCommit={(v) => {
              workspace.stopRename()
              void workspace.rename(node.id, v)
            }}
            onCancel={() => workspace.stopRename()}
          />
        ) : (
          <h1 id="page-title" className="page-title">
            {readOnly ? (
              node.name
            ) : (
              <button
                type="button"
                className="title-button"
                aria-description={t.nodeMenu.rename}
                onClick={() => workspace.startRename(node.id, "title")}
              >
                {node.name}
              </button>
            )}
          </h1>
        )}
        <p className="page-meta">
          <span className="kind-chip">
            <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
            {t.kindName[node.kind]}
          </span>
          <span>{t.main.lastEdit(actorName(node.updatedBy, me?.id ?? ""), relativeTime(node.updatedAt))}</span>
        </p>
      </div>
      <div className="empty-state" data-kind={node.kind}>
        <div className="empty-icon" aria-hidden="true">
          <Icon size={28} strokeWidth={1.5} />
        </div>
        <h2>{empty.title}</h2>
        <p>{empty.body}</p>
      </div>
    </article>
  )
}

function ProjectPage({ project, nodes }: { project: Project; nodes: readonly TreeNode[] }) {
  const pointsVersion = useWorkspace((s) => s.pointsVersion)
  const me = useWorkspace((s) => s.me)
  const [points, setPoints] = useState<RestorePoint[] | null>(null)
  const top = useMemo(() => childrenOf(nodes, project.id, null), [nodes, project.id])
  const counts = useMemo(() => {
    const c = new Map<NodeKind, number>()
    for (const n of nodes) if (n.projectId === project.id) c.set(n.kind, (c.get(n.kind) ?? 0) + 1)
    return c
  }, [nodes, project.id])
  const readOnly = isReadOnly(project)

  useEffect(() => {
    let live = true
    api.call("restorePoint.list", { projectId: project.id }).then(
      (p) => live && setPoints(p),
      () => live && setPoints([]),
    )
    return () => {
      live = false
    }
  }, [project.id, pointsVersion])

  const status =
    project.status === "draft" ? t.main.statusDraft : project.status === "retired" ? t.main.statusRetired : t.main.statusActive

  const add = async (kind: NodeKind) => {
    const created = await workspace.createNode(project.id, null, kind)
    if (created) {
      navigate({ name: "node", id: created.id })
      workspace.startRename(created.id, "title")
    }
  }

  return (
    <article className="page" aria-labelledby="page-title">
      <div className="page-head">
        <span className="page-emoji static" aria-hidden="true">
          {project.emoji}
        </span>
        <h1 id="page-title" className="page-title">
          {project.name}
        </h1>
        <p className="page-meta">
          <span className="status-chip" data-status={project.status}>
            {status}
          </span>
          <span>{t.main.owner(project.owner.id === me?.id ? t.actor.me : project.owner.name)}</span>
        </p>
      </div>

      {project.status === "draft" && project.draftOrigin ? (
        <div className="notice">
          <p>{t.main.draftNotice(project.draftOrigin.agent, project.draftOrigin.reason)}</p>
        </div>
      ) : null}
      {readOnly ? (
        <div className="notice">
          <p>{t.main.retiredNotice}</p>
        </div>
      ) : null}

      <section className="block" aria-labelledby="sec-content">
        <h2 id="sec-content" className="block-title">
          {t.main.topNodes}
        </h2>
        {top.length ? (
          <ul className="card-grid">
            {top.map((n) => {
              const Icon = kindIcon[n.kind]
              const kids = childrenOf(nodes, project.id, n.id).length
              return (
                <li key={n.id}>
                  <a
                    className="node-card"
                    href={`/n/${n.id}`}
                    onClick={(e) => {
                      e.preventDefault()
                      navigate({ name: "node", id: n.id })
                    }}
                  >
                    <span className="node-card-emoji" aria-hidden="true">
                      {n.emoji}
                    </span>
                    <span className="node-card-name">{n.name}</span>
                    <span className="node-card-meta">
                      <Icon size={13} strokeWidth={1.75} aria-hidden="true" />
                      {t.kindName[n.kind]}
                      {kids ? ` · ${kids}` : ""}
                    </span>
                  </a>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="muted">{t.main.emptyProject}</p>
        )}
        {!readOnly ? (
          <div className="add-row" role="group" aria-label={t.main.addNode}>
            {NODE_KINDS.map((kind) => {
              const Icon = kindIcon[kind]
              return (
                <button key={kind} type="button" className="button subtle" onClick={() => void add(kind)}>
                  <Plus size={14} strokeWidth={2} aria-hidden="true" />
                  <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                  {t.kindName[kind]}
                </button>
              )
            })}
          </div>
        ) : null}
      </section>

      <section className="block" aria-labelledby="sec-counts">
        <h2 id="sec-counts" className="block-title">
          {t.main.counts}
        </h2>
        <ul className="stat-row">
          {NODE_KINDS.map((kind) => {
            const Icon = kindIcon[kind]
            return (
              <li key={kind} className="stat">
                <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>{t.kindName[kind]}</span>
                <strong>{counts.get(kind) ?? 0}</strong>
              </li>
            )
          })}
        </ul>
      </section>

      <section className="block" aria-labelledby="sec-points">
        <div className="block-head">
          <h2 id="sec-points" className="block-title">
            {t.main.recentPoints}
          </h2>
          <button type="button" className="button ghost small" onClick={() => setPanel("timeMachine", true)}>
            <History size={14} strokeWidth={1.75} aria-hidden="true" />
            {t.main.seeAll}
          </button>
        </div>
        {points === null ? (
          <p className="muted">{t.timeMachine.loading}</p>
        ) : points.length === 0 ? (
          <p className="muted">{t.timeMachine.empty}</p>
        ) : (
          <ul className="point-list compact">
            {points.slice(0, 3).map((p) => (
              <li key={p.id} className="point">
                <span className="point-badge" data-trigger={p.trigger}>
                  {p.trigger === "manual" ? t.timeMachine.manual : t.timeMachine.auto}
                </span>
                <span className="point-text">
                  <span className="point-title">{p.name ?? p.summary}</span>
                  <span className="point-meta">
                    {actorName(p.by, me?.id ?? "")} · <time dateTime={p.at}>{relativeTime(p.at)}</time>
                    <span className="muted"> （{absoluteTime(p.at)}）</span>
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  )
}
