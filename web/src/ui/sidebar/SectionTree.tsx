import { AinaIcon, IconButton } from '@aina/ui'
import type { TreeReorderMessage } from '@ui-sdk/core'
import { MenuContextTrigger, MenuTrigger } from '@ui-sdk/react/menu'
import { usePart, usePrimitive } from '@ui-sdk/react/primitive'
import {
  createContext,
  type DragEvent,
  type PointerEvent,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  canNameProject,
  isNodeKind,
  isPrivate,
  isReadOnly,
  nodeKey,
  type Project,
  type ProjectId,
  parseKey,
  projectKey,
  type RowKey,
  type TreeNode,
} from '../../domain'
import { useNewDrafts } from '../../state/drafts'
import { notify } from '../../state/feedback'
import { receiveFiles } from '../../state/imports'
import { useTools } from '../../state/offered'
import { filesRoute, navigate, toolRoute } from '../../state/router'
import { useToolsNow } from '../../state/tools'
import { getWorkspace, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { dataAttrs } from '../dom'
import { carriesFiles, readDrop } from '../files/drop'
import { useMediaQuery } from '../hooks'
import { InlineRename } from '../InlineRename'
import { NodeIcon, ProjectIcon } from '../icons'
import {
  approach,
  approachFiles,
  approachProject,
  approachTool,
  fetchAhead,
  fetchProjectAhead,
  passBy,
} from '../kinds/ahead'
import { writeIn } from '../main/writing'
import { leaveSwitcher, rowMenu, setPanel } from '../overlays'
import { AgentAvatar, faceOf } from '../parts'
import { nodeTree, type RowMeta, type RowMoveDetails } from '../tree/node-tree'
import { placeFor, type Zone, zoneAt } from './file-drop'
import { useFoldWhileDragging } from './fold-while-dragging'
import { holdToDrag } from './long-press'
import { openProject, soleAppOf, unfoldProject } from './open-project'
import { buildSection, landingOf, pageUnder, type SectionModel } from './rows'
import { followProject, getProjectDrag, useProjectDrag } from './section-drag'

type Handle = ReturnType<typeof usePrimitive<typeof nodeTree>>
type Ctx = {
  handle: Handle
  model: SectionModel
  projects: Map<string, Project>
  nodes: Map<string, TreeNode>
  fileOver: FileOver | null
  canPickUp: (key: string) => boolean
  /** Null where the list goes away on the first press of two. */
  renameOnDoubleClick: ((key: RowKey) => void) | null
  unfold: (key: string) => void
  /** The drafts this person has not opened. */
  fresh: ReadonlySet<string>
}
/** The row a dragged file is over, and which part of it. */
type FileOver = { readonly key: string; readonly zone: Zone }
const TreeContext = createContext<Ctx | null>(null)

const noneOpen: readonly string[] = []

const emptyMeta: RowMeta = { label: '', branch: false, expanded: false, current: false, position: 1, setSize: 1 }

export function SectionTree({
  label,
  projects,
  currentKey,
  helpId,
  beside = false,
  section = null,
}: {
  label: string
  projects: Project[]
  currentKey: string | null
  helpId: string
  /** The list stays beside the content when a row is pressed. */
  beside?: boolean
  /** Where its projects can be dragged from and to: 'mine', 'shared' or one of the person's own. */
  section?: string | null
}) {
  const trees = useWorkspace((s) => s.trees)
  const expanded = useWorkspace((s) => s.expanded)
  const root = useRef<HTMLDivElement>(null)
  const fold = useFoldWhileDragging(root)
  // Folded for the drag only: what is open is saved on the device and stays as it is.
  const open = fold.folded ? noneOpen : expanded
  const renaming = useWorkspace((s) => s.renaming)
  const model = useMemo(
    () => buildSection(projects, trees, open, currentKey, renaming),
    [projects, trees, open, currentKey, renaming],
  )
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id as string, p])), [projects])
  const nodeMap = useMemo(() => {
    const m = new Map<string, TreeNode>()
    for (const p of projects) {
      const t = trees[p.id]
      if (t?.status === 'ready') for (const n of t.nodes) m.set(n.id, n)
    }
    return m
  }, [projects, trees])
  const handleRef = useRef<Handle | null>(null)
  const me = useWorkspace((s) => s.me?.id)
  const fresh = useNewDrafts(me, projects)

  const projectOf = (key: string) => {
    const m = model.meta.get(key)
    return m ? projectMap.get(m.projectId) : undefined
  }

  /**
   * A project moves among those of its section and between sections, anyone's to arrange. A page needs a
   * project that can be written to.
   */
  const canPickUp = (key: string): boolean => {
    if (getWorkspace().renaming !== null) return false
    const ref = parseKey(key)
    if (ref.kind === 'project') return projects.length > 1 || (!!section && getWorkspace().sections.length > 0)
    const project = projectOf(key)
    return !!project && !isReadOnly(project) && !nodeMap.get(ref.id)?.pending
  }

  const startRename = (key: RowKey) => {
    const project = projectOf(key)
    if (!project) return
    const allowed = parseKey(key).kind === 'node' ? !isReadOnly(project) : canNameProject(project)
    if (allowed) workspace.startRename(key, 'tree')
  }

  const onMove = ({ key, parent, index }: RowMoveDetails): boolean => {
    const ref = parseKey(key)
    if (ref.kind === 'project') {
      // Let go over another section: section-drag.ts moves it there.
      if (getProjectDrag()?.over) return false
      // `index` counts the section's projects without this one.
      const before = projects.filter((p) => p.id !== ref.id)[index - 1]
      void workspace.moveProject(ref.id, before?.id ?? null)
      return true
    }
    if (!parent) {
      notify(text.reorder.topLevel, { type: 'warning' })
      return false
    }
    const from = model.meta.get(key)?.projectId
    const target = parseKey(parent)
    const to = target.kind === 'project' ? target.id : nodeMap.get(target.id)?.projectId
    if (!from || from !== to) {
      notify(text.reorder.crossProject, { type: 'warning' })
      return false
    }
    void workspace.move(ref.id, pageUnder(model.meta, parent), index)
    return true
  }

  const focusRow = (key: string) => handleRef.current?.api.focus(key)

  /** The row that keeps the focus when `key` goes with all that is in it: the next one, or the one above. */
  const besides = (key: string): string => {
    const at = model.visible.findIndex((r) => r.key === key)
    const inside = (k: string | null | undefined): boolean => !!k && (k === key || inside(model.meta.get(k)?.parentKey))
    const next = model.visible.slice(at).find((r) => !inside(r.key)) ?? model.visible[at - 1]
    return next?.key ?? key
  }

  /** The row that has the focus, and the tree it was in: when someone else deletes it, the focus stays beside it. */
  const focused = useRef<string | null>(null)
  const shown = useRef(model)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new model takes a row away
  useLayoutEffect(() => {
    const before = shown.current.visible
    shown.current = model
    const key = focused.current
    if (!key || model.meta.has(key)) return
    // An app that is all there is again: its project's row stands for it.
    const standsIn = [...model.meta].find(([, m]) => m.app && nodeKey(m.app.id) === key)?.[0]
    if (standsIn) return focusRow(standsIn)
    // Moved to another section, a draft that was just activated say: the focus goes with it.
    const moved = root.current?.closest('.sidebar')?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`)
    if (moved) {
      // Into a folded section, its heading stands for it.
      if (moved.getClientRects().length) return moved.focus()
      return moved.closest('.sidebar-section')?.querySelector<HTMLElement>('.section-toggle')?.focus()
    }
    const at = before.findIndex((r) => r.key === key)
    const stays = (r: { key: string }) => model.meta.has(r.key)
    const next = before.slice(at + 1).find(stays) ?? before.slice(0, at).findLast(stays)
    if (next) focusRow(next.key)
  }, [model])

  const activate = (key: string) => {
    const ref = parseKey(key)
    const projectId = model.meta.get(key)?.projectId
    if (!projectId) return
    if (ref.kind === 'project') return openProject(projectId)
    navigate({ name: 'node', projectId, nodeId: ref.id })
    setPanel('drawer', false)
  }

  const unfold = (key: string) => {
    const ref = parseKey(key)
    if (ref.kind === 'project') unfoldProject(ref.id)
    else workspace.expand(key)
  }

  const openMenu = (key: RowKey, anchor: HTMLElement) => {
    void rowMenu.open({ payload: { key, mode: 'all' }, anchor })
  }

  const onRowKey = (e: KeyboardEvent, rowKey: string): boolean => {
    const key = rowKey as RowKey
    const meta = model.meta.get(key)
    if (!meta) return false
    const ref = parseKey(key)
    const project = projectOf(key)
    const editable = project && !isReadOnly(project)
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z')
      return !(e.target instanceof HTMLInputElement) && workspace.undoRemove()
    switch (e.key) {
      case 'Enter':
        activate(key)
        return true
      case 'ArrowRight':
        if (e.altKey || e.metaKey || e.ctrlKey) return false
        if (meta.branch && !meta.expanded) unfold(key)
        else if (meta.expanded) {
          const i = model.visible.findIndex((r) => r.key === key)
          const next = model.visible[i + 1]
          if (next) focusRow(next.key)
        }
        return true
      case 'ArrowLeft':
        if (e.altKey || e.metaKey || e.ctrlKey) return false
        if (meta.expanded) workspace.toggle(meta.fold)
        else if (meta.parentKey) focusRow(meta.parentKey)
        return true
      case 'F2':
        startRename(key)
        return true
      case 'Delete':
        if (ref.kind === 'node' && editable) {
          focusRow(besides(key))
          void workspace.remove(ref.id)
        }
        return true
      case 'ContextMenu':
        openMenu(key, e.target as HTMLElement)
        return true
      default:
        if (e.key === 'F10' && e.shiftKey) {
          openMenu(key, e.target as HTMLElement)
          return true
        }
        return false
    }
  }

  const message = (m: TreeReorderMessage) => {
    const over = getProjectDrag()?.over
    if (over && m.type !== 'grab') {
      // The list is left where it was; the focus, which goes with the row, brings the row into view.
      if (m.type !== 'move') fold.ended('cancel')
      if (over.section) return text.sections.moved(m.label, sectionName(over.section))
      return text.reorder.cancel(m.label)
    }
    switch (m.type) {
      case 'grab':
        return text.reorder.grab(m.label, m.level, m.position, m.total, m.parent)
      case 'move':
        return text.reorder.move(m.label, m.level, m.position, m.total, m.parent)
      case 'drop':
        fold.ended('drop')
        return text.reorder.drop(m.label, m.position, m.total, m.parent)
      case 'cancel':
        fold.ended('cancel')
        return text.reorder.cancel(m.label)
    }
  }

  const handle = usePrimitive(nodeTree, {
    rows: model.rows,
    meta: (key) => model.meta.get(key) ?? emptyMeta,
    canPickUp,
    onMove,
    onRowKey,
    onActivate: (key, event) => {
      if (event && (event.target as HTMLElement | null)?.closest?.('[data-no-press]')) return
      activate(key)
    },
    message,
  })
  handleRef.current = handle

  const [fileOver, setFileOver] = useState<FileOver | null>(null)
  /**
   * Where a file would land: null outside a row, 'refused' over a project the person cannot write to.
   * Taking the event either way keeps an open file library behind from claiming the same file.
   */
  const landingFile = (e: DragEvent): FileOver | 'refused' | null => {
    const row = (e.target as Element).closest<HTMLElement>('[data-row-key]')
    const key = row?.dataset.rowKey
    const project = key ? projectOf(key) : undefined
    if (!row || !key || !project) return null
    if (isReadOnly(project)) return 'refused'
    if (parseKey(key).kind === 'project') return { key, zone: 'into' }
    const { top, height } = row.getBoundingClientRect()
    return { key, zone: zoneAt((e.clientY - top) / height) }
  }
  const onFileOver = (e: DragEvent) => {
    if (!carriesFiles(e.nativeEvent)) return
    const at = landingFile(e)
    if (!at) return setFileOver(null)
    e.preventDefault()
    e.dataTransfer.dropEffect = at === 'refused' ? 'none' : 'copy'
    if (at === 'refused') setFileOver(null)
    else if (at.key !== fileOver?.key || at.zone !== fileOver.zone) setFileOver(at)
  }
  const onFileDrop = (e: DragEvent) => {
    if (!carriesFiles(e.nativeEvent)) return
    setFileOver(null)
    const at = landingFile(e)
    if (!at) return
    e.preventDefault()
    if (at === 'refused') return
    const ref = parseKey(at.key)
    const project = projectOf(at.key)
    if (!project) return
    const node = ref.kind === 'node' ? nodeMap.get(ref.id) : undefined
    const tree = trees[project.id]
    const nodes = tree?.status === 'ready' ? tree.nodes : []
    const place = placeFor(at.zone, node, nodes, model.meta.get(at.key)?.expanded ?? false)
    setPanel('drawer', false)
    void readDrop(e.dataTransfer, '').then((picked) => receiveFiles(project.id, { kind: 'new', place }, picked))
  }

  /** While it is held over another section, this one looks as it did before it was picked up. */
  const away = useProjectDrag((d) => !!d?.over && projects.some((p) => p.id === d.project))

  const visibleKeys = useMemo(() => new Set(model.visible.map((r) => r.key)), [model.visible])

  return (
    <TreeContext.Provider
      value={{
        handle,
        model,
        projects: projectMap,
        nodes: nodeMap,
        fileOver,
        canPickUp,
        renameOnDoubleClick: beside ? startRename : null,
        unfold,
        fresh,
      }}
    >
      {/* Files from outside the page. Rows are reordered with the pointer, which never comes through here. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: files are dragged here; the menus import without dragging */}
      <div
        ref={root}
        style={fold.style}
        onFocus={(e) => {
          focused.current = e.target.dataset.rowKey ?? null
        }}
        onBlur={() => {
          focused.current = null
        }}
        onDragOver={onFileOver}
        onDrop={onFileDrop}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFileOver(null)
        }}
      >
        {usePart(
          handle,
          'root',
          {},
          {
            'aria-label': label,
            'aria-describedby': helpId,
            className: 'tree',
            children: ({ rows, moving }) => {
              const movingKey = moving?.key ?? null
              let invalid = false
              // A project has one kind of place to land, so only a page can be over a wrong one.
              if (movingKey && moving && moving.keys.length > 0 && parseKey(movingKey).kind === 'node') {
                const landing = landingOf(rows, movingKey)
                invalid = !landing.parent || landing.root !== `p:${model.meta.get(movingKey)?.projectId}`
              }
              return (
                <>
                  {moving?.keys.length ? <HoldTrees /> : null}
                  {movingKey && moving?.pointer && moving.keys.length && parseKey(movingKey).kind === 'project' ? (
                    <FoldProjects start={() => fold.start(movingKey)} stop={fold.stop} />
                  ) : null}
                  {section &&
                  movingKey &&
                  moving?.pointer &&
                  moving.keys.length &&
                  parseKey(movingKey).kind === 'project' ? (
                    <FollowProject id={movingKey.slice(2) as ProjectId} from={root} />
                  ) : null}
                  {(away ? model.visible : rows)
                    .filter((r) => visibleKeys.has(r.key))
                    .map((r) => (
                      <TreeRow key={r.key} rowKey={r.key as RowKey} invalid={invalid} />
                    ))}
                </>
              )
            },
          },
          'div',
        )}
      </div>
    </TreeContext.Provider>
  )
}

function HoldTrees() {
  useEffect(workspace.holdTrees, [])
  return null
}

/** There for as long as a project is being dragged: it may be let go in another section. */
function FollowProject({ id, from }: { id: ProjectId; from: RefObject<HTMLElement | null> }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: one drag, followed once
  useEffect(() => {
    const sidebar = from.current?.closest('.sidebar')
    return sidebar ? followProject(id, sidebar) : undefined
  }, [])
  return null
}

/** There for as long as a project is being dragged. */
function FoldProjects({ start, stop }: { start: () => void; stop: () => void }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: one drag, measured once
  useLayoutEffect(() => {
    start()
    return stop
  }, [])
  return null
}

const sectionName = (section: string) =>
  section === 'mine'
    ? text.sidebar.mine
    : section === 'shared'
      ? text.sidebar.shared
      : (getWorkspace().sections.find((s) => s.id === section)?.name ?? '')

/** A name cut short can be read whole by resting on it. Everywhere else it already is: on its page, and to a screen reader. */
function tellFullName(row: HTMLElement) {
  const label = row.querySelector<HTMLElement>('.tree-label')
  if (label) label.title = label.scrollWidth > label.clientWidth ? (label.textContent ?? '') : ''
}

function TreeRow({ rowKey, invalid }: { rowKey: RowKey; invalid: boolean }) {
  const ctx = useContext(TreeContext)
  const renaming = useWorkspace((s) => s.renaming)
  // On touch a hold picks the row up; the "⋯" button is the way to its menu, so the hold-to-open menu is off.
  const touch = useMediaQuery('(pointer: coarse)')
  if (!ctx) throw new Error('TreeRow outside SectionTree')
  const meta = ctx.model.meta.get(rowKey) ?? {
    ...emptyMeta,
    projectId: '',
    parentKey: null,
    fold: rowKey,
    app: null,
  }
  const ref = parseKey(rowKey)
  const node = ref.kind === 'node' ? ctx.nodes.get(ref.id) : undefined
  const project = ctx.projects.get(meta.projectId)
  const readOnly = !project || isReadOnly(project)
  /** The page that pressing the row opens. */
  const opens = node ?? meta.app
  const name = node ? node.title : (project?.name ?? '')
  const isRenaming = renaming?.key === rowKey && renaming.where === 'tree'
  const locked = !node && !!project && isPrivate(project)
  const me = useWorkspace((s) => s.me)
  const draft = !node && project?.lifecycle === 'draft' ? project.draft : null
  const maker = draft ? text.agents.label(draft.agentName, draft.agentSystem) : null
  const fresh = !node && !!project && ctx.fresh.has(project.id)
  const called = locked ? text.sidebar.privateBadge(name) : name
  const said = fresh ? text.sidebar.newDraft(called) : called
  // What agents do in a project's terminal and browser is marked on its row, open or folded: they have no row.
  const [now] = useToolsNow(meta.projectId, useTools(node ? undefined : project))
  const dropLine = useProjectDrag((d) => (d?.over?.line?.key === rowKey ? d.over.line.edge : null))

  /** Back to this row after its name is typed; an app that is all there is has given it up to its project. */
  const focusAgain = () =>
    requestAnimationFrame(() =>
      ctx.handle.api.focus(node && soleAppOf(node.projectId)?.id === node.id ? projectKey(node.projectId) : rowKey),
    )

  return usePart(
    ctx.handle,
    'row',
    { value: rowKey },
    {
      className: 'tree-row',
      'aria-label': now ? now.label(said) : said,
      'aria-description': node
        ? isNodeKind(node.kind)
          ? text.kindName[node.kind]
          : text.unknownKind
        : maker
          ? text.sidebar.madeBy(maker)
          : project?.ownerName
            ? text.sidebar.ownedBy(project.ownerName)
            : undefined,
      ...dataAttrs({
        'data-row-key': rowKey,
        'data-kind': node ? node.kind : 'project',
        'data-invalid-drop': invalid,
        'data-pending': !!node?.pending,
        'data-file-drop': ctx.fileOver?.key === rowKey ? ctx.fileOver.zone : false,
        'data-project-drop': dropLine ?? false,
        'data-open': meta.expanded,
      }),
      children: (state) => (
        <MenuContextTrigger
          controller={rowMenu}
          payload={{ key: rowKey, mode: 'all' }}
          className="tree-row-inner"
          disabled={touch}
          onPointerEnter={(e: PointerEvent<HTMLElement>) => {
            tellFullName(e.currentTarget)
            if (opens) approach(opens, e)
            else if (!node && project) approachProject(project.id, e)
          }}
          onPointerLeave={passBy}
          onPointerDown={(e: PointerEvent<HTMLElement>) => {
            if ((e.target as HTMLElement).closest('[data-no-press]')) return
            if (opens) void fetchAhead(opens)
            else if (!node && project) fetchProjectAhead(project.id)
            if (!ctx.canPickUp(rowKey)) return
            holdToDrag(e.nativeEvent, (down) => ctx.handle.api.reorder.pointerdown(down, rowKey))
          }}
        >
          {meta.branch ? (
            <span
              className="tree-chevron"
              aria-hidden="true"
              data-no-press=""
              data-expanded={state.expanded ? '' : undefined}
              onClick={(e) => {
                e.stopPropagation()
                if (meta.expanded) workspace.toggle(meta.fold)
                else ctx.unfold(rowKey)
              }}
            >
              <AinaIcon name="alt-arrow-right" />
            </span>
          ) : (
            <span className="tree-chevron" aria-hidden="true" data-leaf="" />
          )}
          <span className="tree-icon">
            {node ? <NodeIcon kind={node.kind} icon={node.icon} /> : project ? <ProjectIcon project={project} /> : null}
          </span>
          {isRenaming ? (
            <InlineRename
              className="tree-rename"
              initial={name}
              onCommit={(value) => {
                workspace.stopRename()
                void workspace.rename(rowKey, value)
                focusAgain()
              }}
              onCancel={() => {
                workspace.stopRename()
                focusAgain()
              }}
              onEnter={renaming.isNew && node?.kind === 'doc' ? () => leaveSwitcher(() => writeIn(node.id)) : undefined}
            />
          ) : (
            // biome-ignore lint/a11y/noStaticElementInteractions: the keyboard renames with F2, on the row
            <span className="tree-label" onDoubleClick={() => ctx.renameOnDoubleClick?.(rowKey)}>
              {name}
            </span>
          )}
          {locked ? <AinaIcon name="lock" className="tree-lock" /> : null}
          {project?.ownerName && !node ? (
            <span className="tree-owner" title={text.sidebar.ownedBy(project.ownerName)}>
              {project.ownerName}
            </span>
          ) : null}
          {fresh ? <span className="new-dot" aria-hidden="true" /> : null}
          {draft && maker && project?.createdByAgent && me ? (
            // Only its owner sees a draft, so the agent is theirs.
            <span className="tree-maker" title={text.sidebar.madeBy(maker)}>
              <AgentAvatar
                agent={{ ...draft, id: project.createdByAgent, name: draft.agentName, owner: faceOf(me) }}
                size={20}
                beside
              />
            </span>
          ) : null}
          {now && project && !node ? (
            // Pressed, it goes there. The keyboard and a screen reader have the same in the project's menu.
            <button
              type="button"
              className="tree-badge"
              data-now={now.is}
              title={now.who ? text.sidebar.doing(now.who.name, now.badge) : now.badge}
              tabIndex={-1}
              aria-hidden="true"
              data-no-press=""
              data-no-drag=""
              // It is hidden from screen readers, so the pointer must not leave the focus on it either.
              onMouseDown={(e) => e.preventDefault()}
              onPointerEnter={() => approachTool(now.tool)}
              onPointerLeave={passBy}
              onClick={(e) => {
                e.stopPropagation()
                navigate(toolRoute(project.id, now.tool))
                setPanel('drawer', false)
              }}
            >
              {now.is === 'acting' && now.who ? null : <span className="tree-badge-words">{now.badge}</span>}
              {now.who ? <AgentAvatar agent={now.who} size={20} beside /> : null}
            </button>
          ) : null}
          {!isRenaming ? (
            // Buttons inside a treeitem are hidden from screen readers (nested interactive roles). The same
            // actions are on F2, Delete, Shift+F10 and the page header's own actions button.
            <span className="tree-actions" aria-hidden="true" data-no-press="" data-no-drag="">
              {project && !node ? (
                <IconButton
                  className="tree-action tree-action-files"
                  label={text.files.openFor(name)}
                  title={text.files.title}
                  tabIndex={-1}
                  data-no-press=""
                  onPointerEnter={() => approachFiles(project.id)}
                  onPointerLeave={passBy}
                  onClick={(e) => {
                    e.stopPropagation()
                    navigate(filesRoute(project.id))
                    setPanel('drawer', false)
                  }}
                >
                  <AinaIcon name="folder" />
                </IconButton>
              ) : null}
              {!readOnly ? (
                <MenuTrigger
                  controller={rowMenu}
                  payload={{ key: rowKey, mode: 'add' }}
                  className="aina-icon-button tree-action tree-action-add"
                  aria-label={text.sidebar.addChild(name)}
                  tabIndex={-1}
                  data-no-press=""
                >
                  <AinaIcon name="add" />
                </MenuTrigger>
              ) : null}
              <MenuTrigger
                controller={rowMenu}
                payload={{ key: rowKey, mode: 'all' }}
                className="aina-icon-button tree-action"
                aria-label={text.sidebar.more(name)}
                tabIndex={-1}
                data-no-press=""
              >
                <AinaIcon name="menu-dots" />
              </MenuTrigger>
            </span>
          ) : null}
        </MenuContextTrigger>
      ),
    },
    'div',
  )
}
