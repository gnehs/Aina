import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIcon,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from "@ui-sdk/react/menu"
import { ChevronRight, Pencil, Plus, SmilePlus, SquareArrowOutUpRight, Trash2 } from "lucide-react"
import { isReadOnly, NODE_KINDS, type NodeKind } from "../../domain"
import { t } from "../../i18n/zh-TW"
import { navigate } from "../../state/router"
import { getWorkspace, useWorkspace, workspace } from "../../state/workspace"
import { kindIcon } from "../icons"
import { emojiPicker, rowMenu, type RowMenuPayload, setPanel } from "../overlays"
import { parseKey } from "./rows"

function KindItems() {
  return NODE_KINDS.map((kind) => {
    const Icon = kindIcon[kind]
    return (
      <MenuItem key={kind} value={`add:${kind}`} className="menu-item">
        <MenuItemIcon className="menu-icon">
          <Icon size={16} strokeWidth={1.75} />
        </MenuItemIcon>
        {t.kindName[kind]}
      </MenuItem>
    )
  })
}

function targetOf(payload: RowMenuPayload | undefined) {
  if (!payload) return null
  const ref = parseKey(payload.key)
  const s = getWorkspace()
  if (ref.kind === "node") {
    const node = s.nodes.find((n) => n.id === ref.id)
    const project = node && s.projects.find((p) => p.id === node.projectId)
    return node && project ? { ref, node, project, name: node.name } : null
  }
  const project = s.projects.find((p) => p.id === ref.id)
  return project ? { ref, node: undefined, project, name: project.name } : null
}

export function RowMenu() {
  useWorkspace((s) => s.nodes)

  const onAction = (value: string) => {
    const target = targetOf(rowMenu.getPayload())
    if (!target) return
    const { ref, node, project } = target
    if (value === "open") {
      navigate(ref.kind === "project" ? { name: "project", id: ref.id } : { name: "node", id: ref.id })
      setPanel("drawer", false)
    } else if (value === "rename" && node) {
      workspace.startRename(node.id, "tree")
    } else if (value === "icon" && node) {
      const row = document.querySelector<HTMLElement>(`[data-row-key="n:${CSS.escape(node.id)}"]`)
      void emojiPicker.open({ payload: { id: node.id }, anchor: row ?? undefined })
    } else if (value === "delete" && node) {
      void workspace.remove(node.id)
    } else if (value.startsWith("add:")) {
      const kind = value.slice(4) as NodeKind
      void workspace.createNode(project.id, node ? node.id : null, kind).then((created) => {
        if (created) workspace.startRename(created.id, "tree")
      })
    }
  }

  return (
    <Menu controller={rowMenu} onAction={onAction}>
      <MenuContent<RowMenuPayload> className="menu" align="start" sideOffset={4}>
        {(state) => {
          const target = targetOf(state.payload)
          if (!target) return null
          const readOnly = isReadOnly(target.project)
          if (state.payload?.mode === "add") {
            return (
              <MenuGroup>
                <MenuGroupLabel className="menu-label">{t.sidebar.addChild(target.name)}</MenuGroupLabel>
                <KindItems />
              </MenuGroup>
            )
          }
          return (
            <>
              <MenuItem value="open" className="menu-item">
                <MenuItemIcon className="menu-icon">
                  <SquareArrowOutUpRight size={16} strokeWidth={1.75} />
                </MenuItemIcon>
                {t.nodeMenu.open}
              </MenuItem>
              {!readOnly && target.node ? (
                <>
                  <MenuItem value="rename" className="menu-item">
                    <MenuItemIcon className="menu-icon">
                      <Pencil size={16} strokeWidth={1.75} />
                    </MenuItemIcon>
                    {t.nodeMenu.rename}
                    <kbd className="menu-shortcut" aria-hidden="true">F2</kbd>
                  </MenuItem>
                  <MenuItem value="icon" className="menu-item">
                    <MenuItemIcon className="menu-icon">
                      <SmilePlus size={16} strokeWidth={1.75} />
                    </MenuItemIcon>
                    {t.nodeMenu.changeIcon}
                  </MenuItem>
                </>
              ) : null}
              {!readOnly ? (
                <MenuSub>
                  <MenuSubTrigger className="menu-item">
                    <MenuItemIcon className="menu-icon">
                      <Plus size={16} strokeWidth={1.75} />
                    </MenuItemIcon>
                    {t.nodeMenu.addChild}
                    <ChevronRight className="menu-sub-chevron" size={14} aria-hidden="true" />
                  </MenuSubTrigger>
                  <MenuSubContent className="menu">
                    <KindItems />
                  </MenuSubContent>
                </MenuSub>
              ) : null}
              {!readOnly && target.node ? (
                <>
                  <MenuSeparator className="menu-separator" />
                  <MenuItem value="delete" destructive className="menu-item">
                    <MenuItemIcon className="menu-icon">
                      <Trash2 size={16} strokeWidth={1.75} />
                    </MenuItemIcon>
                    {t.nodeMenu.delete}
                    <kbd className="menu-shortcut" aria-hidden="true">Del</kbd>
                  </MenuItem>
                </>
              ) : null}
            </>
          )
        }}
      </MenuContent>
    </Menu>
  )
}
