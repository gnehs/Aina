import type { TreeReorderMessage } from "@ui-sdk/core"
import { MenuContextTrigger, MenuTrigger } from "@ui-sdk/react/menu"
import { usePart, usePrimitive } from "@ui-sdk/react/primitive"
import { ChevronRight, GripVertical, MoreHorizontal, Plus } from "lucide-react"
import { createContext, useContext, useMemo, useRef } from "react"
import { isReadOnly, type Project, type TreeNode } from "../../domain"
import { t } from "../../i18n/zh-TW"
import { notify } from "../../state/feedback"
import { navigate } from "../../state/router"
import { getWorkspace, useWorkspace, workspace } from "../../state/workspace"
import { dataAttrs } from "../dom"
import { InlineRename } from "../InlineRename"
import { rowMenu, setPanel } from "../overlays"
import { nodeTree, type RowMoveDetails } from "../tree/node-tree"
import { buildSection, landingOf, parseKey, type SectionModel } from "./rows"

type Handle = ReturnType<typeof usePrimitive<typeof nodeTree>>
const TreeContext = createContext<{
  handle: Handle
  model: SectionModel
  projects: Map<string, Project>
  nodes: Map<string, TreeNode>
} | null>(null)

export function SectionTree({
  label,
  projects,
  currentKey,
  helpId,
}: {
  label: string
  projects: Project[]
  currentKey: string | null
  helpId: string
}) {
  const nodes = useWorkspace((s) => s.nodes)
  const expanded = useWorkspace((s) => s.expanded)
  const model = useMemo(() => buildSection(projects, nodes, expanded, currentKey), [projects, nodes, expanded, currentKey])
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id as string, p])), [projects])
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id as string, n])), [nodes])
  const handleRef = useRef<Handle | null>(null)

  const projectOf = (key: string) => {
    const m = model.meta.get(key)
    return m ? projectMap.get(m.projectId) : undefined
  }

  const onMove = ({ key, parent, index }: RowMoveDetails): boolean => {
    const ref = parseKey(key)
    if (ref.kind !== "node" || !parent) {
      notify(t.reorder.topLevel, { type: "warning" })
      return false
    }
    const from = model.meta.get(key)?.projectId
    const target = parseKey(parent)
    const to = target.kind === "project" ? target.id : nodeMap.get(target.id)?.projectId
    if (!from || from !== to) {
      notify(t.reorder.crossProject, { type: "warning" })
      return false
    }
    void workspace.move(ref.id, target.kind === "node" ? target.id : null, index)
    return true
  }

  const focusRow = (key: string) => handleRef.current?.api.focus(key)

  const onRowKey = (e: KeyboardEvent, key: string): boolean => {
    const meta = model.meta.get(key)
    if (!meta) return false
    const ref = parseKey(key)
    const project = projectOf(key)
    const editable = project && !isReadOnly(project)
    switch (e.key) {
      case "Enter":
        activate(key)
        return true
      case "ArrowRight":
        if (e.altKey || e.metaKey || e.ctrlKey) return false
        if (meta.branch && !meta.expanded) workspace.expand(key)
        else if (meta.expanded) {
          const i = model.visible.findIndex((r) => r.key === key)
          const next = model.visible[i + 1]
          if (next) focusRow(next.key)
        }
        return true
      case "ArrowLeft":
        if (e.altKey || e.metaKey || e.ctrlKey) return false
        if (meta.expanded) workspace.toggle(key)
        else if (meta.parentKey) focusRow(meta.parentKey)
        return true
      case "F2":
        if (ref.kind === "node" && editable) workspace.startRename(ref.id, "tree")
        return true
      case "Delete":
        if (ref.kind === "node" && editable) void workspace.remove(ref.id)
        return true
      case "ContextMenu":
        void rowMenu.open({ payload: { key, mode: "all" }, anchor: e.target as HTMLElement })
        return true
      default:
        if (e.key === "F10" && e.shiftKey) {
          void rowMenu.open({ payload: { key, mode: "all" }, anchor: e.target as HTMLElement })
          return true
        }
        return false
    }
  }

  const activate = (key: string) => {
    const ref = parseKey(key)
    navigate(ref.kind === "project" ? { name: "project", id: ref.id } : { name: "node", id: ref.id })
    setPanel("drawer", false)
  }

  const message = (m: TreeReorderMessage) => {
    switch (m.type) {
      case "grab":
        return t.reorder.grab(m.label, m.level, m.position, m.total, m.parent)
      case "move":
        return t.reorder.move(m.label, m.level, m.position, m.total, m.parent)
      case "drop":
        return t.reorder.drop(m.label, m.position, m.total, m.parent)
      case "cancel":
        return t.reorder.cancel(m.label)
    }
  }

  const handle = usePrimitive(nodeTree, {
    rows: model.rows,
    meta: (key) => model.meta.get(key) ?? { label: "", branch: false, expanded: false, current: false, position: 1, setSize: 1 },
    canPickUp: (key) => {
      const project = projectOf(key)
      return parseKey(key).kind === "node" && !!project && !isReadOnly(project) && getWorkspace().renaming === null
    },
    onMove,
    onRowKey,
    onActivate: (key, event) => {
      if (event && (event.target as HTMLElement | null)?.closest?.("[data-no-press]")) return
      activate(key)
    },
    message,
  })
  handleRef.current = handle

  const visibleKeys = useMemo(() => new Set(model.visible.map((r) => r.key)), [model.visible])

  return (
    <TreeContext.Provider value={{ handle, model, projects: projectMap, nodes: nodeMap }}>
      {usePart(
        handle,
        "root",
        {},
        {
          "aria-label": label,
          "aria-describedby": helpId,
          className: "tree",
          children: ({ rows, moving }) => {
            const movingKey = moving?.key ?? null
            let invalid = false
            if (movingKey && moving!.keys.length > 0) {
              const landing = landingOf(rows, movingKey)
              invalid = !landing.parent || landing.root !== `p:${model.meta.get(movingKey)?.projectId}`
            }
            return (
              <>
                {rows
                  .filter((r) => visibleKeys.has(r.key))
                  .map((r) => (
                    <TreeRow key={r.key} rowKey={r.key} invalid={invalid} />
                  ))}
              </>
            )
          },
        },
        "div",
      )}
    </TreeContext.Provider>
  )
}

function TreeRow({ rowKey, invalid }: { rowKey: string; invalid: boolean }) {
  const ctx = useContext(TreeContext)!
  const renaming = useWorkspace((s) => s.renaming)
  const meta = ctx.model.meta.get(rowKey)!
  const ref = parseKey(rowKey)
  const node = ref.kind === "node" ? ctx.nodes.get(ref.id) : undefined
  const project = ctx.projects.get(meta.projectId)!
  const readOnly = isReadOnly(project)
  const emoji = node ? node.emoji : project.emoji
  const name = node ? node.name : project.name
  const isRenaming = !!node && renaming?.id === node.id && renaming.where === "tree"
  const pending = !!node && node.rev < 0

  return usePart(
    ctx.handle,
    "row",
    { value: rowKey },
    {
      className: "tree-row",
      "aria-label": name,
      ...dataAttrs({
        "data-row-key": rowKey,
        "data-kind": node ? node.kind : "project",
        "data-invalid-drop": invalid,
        "data-pending": pending,
        "data-readonly": readOnly,
      }),
      children: (state) => (
        <MenuContextTrigger controller={rowMenu} payload={{ key: rowKey, mode: "all" }} className="tree-row-inner">
          <span className="tree-indent" aria-hidden="true" />
          {meta.branch ? (
            <span
              className="tree-chevron"
              aria-hidden="true"
              data-no-press=""
              data-expanded={state.expanded ? "" : undefined}
              onClick={(e) => {
                e.stopPropagation()
                workspace.toggle(rowKey)
              }}
            >
              <ChevronRight size={14} strokeWidth={2} />
            </span>
          ) : (
            <span className="tree-chevron" aria-hidden="true" data-leaf="" />
          )}
          <span className="tree-emoji" aria-hidden="true">
            {emoji}
          </span>
          {isRenaming ? (
            <InlineRename
              className="tree-rename"
              initial={name}
              onCommit={(value) => {
                workspace.stopRename()
                void workspace.rename(node.id, value)
                requestAnimationFrame(() => ctx.handle.api.focus(rowKey))
              }}
              onCancel={() => {
                workspace.stopRename()
                requestAnimationFrame(() => ctx.handle.api.focus(rowKey))
              }}
            />
          ) : (
            <span className="tree-label">{name}</span>
          )}
          {project.status === "draft" && !node && project.draftOrigin ? (
            <span className="tree-badge">{t.sidebar.draftBy(project.draftOrigin.agent)}</span>
          ) : null}
          {!isRenaming && !readOnly ? (
            <span className="tree-actions" aria-hidden="true" data-no-press="" data-no-drag="">
              <MenuTrigger
                controller={rowMenu}
                payload={{ key: rowKey, mode: "add" }}
                className="icon-button tree-action"
                aria-label={t.sidebar.addChild(name)}
                tabIndex={-1}
                data-no-press=""
              >
                <Plus size={15} strokeWidth={2} aria-hidden="true" />
              </MenuTrigger>
              <MenuTrigger
                controller={rowMenu}
                payload={{ key: rowKey, mode: "all" }}
                className="icon-button tree-action"
                aria-label={t.sidebar.more(name)}
                tabIndex={-1}
                data-no-press=""
              >
                <MoreHorizontal size={15} strokeWidth={2} aria-hidden="true" />
              </MenuTrigger>
            </span>
          ) : null}
          {node && !readOnly && !isRenaming ? (
            <span
              className="tree-grip"
              aria-hidden="true"
              data-no-press=""
              onPointerDown={(e) => {
                if (e.pointerType === "mouse") return
                ctx.handle.api.reorder.pointerdown(e.nativeEvent, rowKey)
              }}
            >
              <GripVertical size={16} strokeWidth={2} />
            </span>
          ) : null}
        </MenuContextTrigger>
      ),
    },
    "div",
  )
}

