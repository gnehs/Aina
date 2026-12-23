import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIcon,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from '@ui-sdk/react/menu'
import {
  Archive,
  ArchiveRestore,
  Bot,
  Check,
  ChevronRight,
  Download,
  FileInput,
  Folder,
  History,
  Link,
  Pencil,
  Plus,
  SmilePlus,
  SquareArrowOutUpRight,
  Trash2,
  Zap,
} from 'lucide-react'
import {
  type AgentAccess,
  agentAccesses,
  can,
  canSeeHistory,
  isReadOnly,
  NODE_KINDS,
  type NodeKind,
  type Project,
} from '../../domain'
import { notify } from '../../state/feedback'
import { pickAndImport } from '../../state/imports'
import { automationRoute, filesRoute, navigate } from '../../state/router'
import { nodeById, projectById, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { iconOfKind } from '../icons'
import {
  canExport,
  canLink,
  iconPicker,
  leaveDetails,
  openExport,
  openHistory,
  openLink,
  type RowMenuPayload,
  rowMenu,
  setPanel,
} from '../overlays'
import { parseKey } from './rows'

/** Everything that can be added under a row: a blank one of each kind, or one made from a file. */
function AddItems() {
  return (
    <>
      <KindItems />
      <MenuSeparator className="aina-menu-separator" />
      <MenuItem value="import" className="aina-menu-item">
        <MenuItemIcon className="aina-menu-icon">
          <FileInput size={16} strokeWidth={1.75} />
        </MenuItemIcon>
        {text.imports.add}
      </MenuItem>
    </>
  )
}

function KindItems() {
  return NODE_KINDS.map((kind) => {
    const Icon = iconOfKind(kind)
    return (
      <MenuItem key={kind} value={`add:${kind}`} className="aina-menu-item">
        <MenuItemIcon className="aina-menu-icon">
          <Icon size={16} strokeWidth={1.75} />
        </MenuItemIcon>
        {text.kindName[kind]}
      </MenuItem>
    )
  })
}

function targetOf(payload: RowMenuPayload | undefined) {
  if (!payload) return null
  const ref = parseKey(payload.key)
  if (ref.kind === 'node') {
    const node = nodeById(ref.id)
    const project = node && projectById(node.projectId)
    return node && project ? { node, project, name: node.title } : null
  }
  const project = projectById(ref.id)
  return project ? { node: undefined, project, name: project.name } : null
}

const canRetire = (p: Project) => p.lifecycle === 'active' && can(p, 'owner')
const canActivate = (p: Project) => p.lifecycle !== 'active' && can(p, 'owner')

export async function changeLifecycle(project: Project, to: 'retired' | 'active') {
  if (!(await workspace.setLifecycle(project, to))) return
  if (to === 'retired') {
    notify(text.projectMenu.retired(project.name), {
      type: 'success',
      action: { label: text.projectMenu.activate, onAction: () => void changeLifecycle(project, 'active') },
    })
  } else {
    notify(text.projectMenu.activated(project.name), { type: 'success' })
  }
}

/** The same setting as in the project's 成員與分享, where the owner's own limit is explained. */
function AgentAccessMenu({ project }: { project: Project }) {
  return (
    <MenuSub>
      <MenuSubTrigger className="aina-menu-item">
        <MenuItemIcon className="aina-menu-icon">
          <Bot size={16} strokeWidth={1.75} />
        </MenuItemIcon>
        {text.share.agentsTitle}
        <ChevronRight className="menu-sub-chevron" size={14} aria-hidden="true" />
      </MenuSubTrigger>
      <MenuSubContent className="aina-menu">
        <MenuRadioGroup<AgentAccess>
          name="agent-access"
          aria-label={text.share.agentsTitle}
          value={project.agentAccess?.mine ?? 'write'}
          onValueChange={(access) => {
            void workspace.setAgentAccess(project, access).then((done) => {
              if (done) notify(text.share.agentAccessSet[access], { type: 'success' })
            })
          }}
        >
          {agentAccesses.map((a) => (
            <MenuRadioItem key={a} value={a} closeOnSelect className="aina-menu-item">
              <span className="aina-menu-icon menu-check" aria-hidden="true">
                <MenuItemIndicator>
                  <Check size={16} strokeWidth={2} />
                </MenuItemIndicator>
              </span>
              {text.agentAccess[a]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuSubContent>
    </MenuSub>
  )
}

export function RowMenu() {
  useWorkspace((s) => s.trees)

  const onAction = (value: string) => {
    const payload = rowMenu.getPayload()
    if (payload?.mode === 'page') leaveDetails(() => act(value, payload))
    else act(value, payload)
  }

  const act = (value: string, payload: RowMenuPayload | undefined) => {
    const target = targetOf(payload)
    if (!target) return
    const { node, project } = target
    const onPage = payload?.mode === 'page' || payload?.mode === 'page-add'
    if (value === 'open') {
      navigate(
        node ? { name: 'node', projectId: project.id, nodeId: node.id } : { name: 'project', projectId: project.id },
      )
      setPanel('drawer', false)
    } else if (value === 'files') {
      navigate(filesRoute(project.id))
      setPanel('drawer', false)
    } else if (value === 'automation') {
      navigate(automationRoute(project.id))
      setPanel('drawer', false)
    } else if (value === 'rename' && node) {
      workspace.startRename(node.id, onPage ? 'title' : 'tree')
    } else if (value === 'icon' && node) {
      const row = document.querySelector<HTMLElement>(`[data-row-key="n:${CSS.escape(node.id)}"]`)
      void iconPicker.open({ payload: { id: node.id, icon: node.icon }, anchor: row ?? undefined })
    } else if (value === 'history') {
      openHistory({ projectId: project.id, nodeId: node ? node.id : null })
    } else if (value === 'export' && node && canExport(node.kind)) {
      openExport({ projectId: project.id, nodeId: node.id, kind: node.kind, name: node.title })
    } else if (value === 'link' && node) {
      openLink({ projectId: project.id, nodeId: node.id, name: node.title })
    } else if (value === 'delete' && node) {
      void workspace.remove(node.id)
    } else if (value === 'retire') {
      void changeLifecycle(project, 'retired')
    } else if (value === 'activate') {
      void changeLifecycle(project, 'active')
    } else if (value === 'import') {
      setPanel('drawer', false)
      pickAndImport(project.id, { kind: 'new', place: { parentId: node ? node.id : null } })
    } else if (value === 'import-rows' && node) {
      setPanel('drawer', false)
      pickAndImport(project.id, { kind: 'rows', nodeId: node.id })
    } else if (value.startsWith('add:')) {
      const kind = value.slice(4) as NodeKind
      void workspace.createNode(project.id, node ? node.id : null, kind).then((created) => {
        if (!created) return
        if (onPage) navigate({ name: 'node', projectId: project.id, nodeId: created })
        workspace.startRename(created, onPage ? 'title' : 'tree')
      })
    }
  }

  return (
    <Menu controller={rowMenu} onAction={onAction}>
      <MenuContent<RowMenuPayload> className="aina-menu" align="start" sideOffset={4}>
        {(state) => {
          const target = targetOf(state.payload)
          if (!target) return null
          const readOnly = isReadOnly(target.project)
          const onPage = state.payload?.mode === 'page'
          if (state.payload?.mode === 'add' || state.payload?.mode === 'page-add') {
            return (
              <MenuGroup>
                <MenuGroupLabel className="aina-menu-label">{text.sidebar.addChild(target.name)}</MenuGroupLabel>
                <AddItems />
              </MenuGroup>
            )
          }
          return (
            <>
              {onPage ? null : (
                <MenuItem value="open" className="aina-menu-item">
                  <MenuItemIcon className="aina-menu-icon">
                    <SquareArrowOutUpRight size={16} strokeWidth={1.75} />
                  </MenuItemIcon>
                  {text.nodeMenu.open}
                </MenuItem>
              )}
              {target.node ? null : (
                <MenuItem value="files" className="aina-menu-item">
                  <MenuItemIcon className="aina-menu-icon">
                    <Folder size={16} strokeWidth={1.75} />
                  </MenuItemIcon>
                  {text.files.menu}
                </MenuItem>
              )}
              {!target.node && can(target.project, 'develop') ? (
                <MenuItem value="automation" className="aina-menu-item">
                  <MenuItemIcon className="aina-menu-icon">
                    <Zap size={16} strokeWidth={1.75} />
                  </MenuItemIcon>
                  {text.automation.title}
                </MenuItem>
              ) : null}
              {target.node ? null : <AgentAccessMenu project={target.project} />}
              {!readOnly && target.node ? (
                <>
                  <MenuItem value="rename" className="aina-menu-item">
                    <MenuItemIcon className="aina-menu-icon">
                      <Pencil size={16} strokeWidth={1.75} />
                    </MenuItemIcon>
                    {text.nodeMenu.rename}
                    {onPage ? null : <kbd className="menu-shortcut">F2</kbd>}
                  </MenuItem>
                  {onPage ? null : (
                    <MenuItem value="icon" className="aina-menu-item">
                      <MenuItemIcon className="aina-menu-icon">
                        <SmilePlus size={16} strokeWidth={1.75} />
                      </MenuItemIcon>
                      {text.nodeMenu.changeIcon}
                    </MenuItem>
                  )}
                </>
              ) : null}
              {!readOnly ? (
                <MenuSub>
                  <MenuSubTrigger className="aina-menu-item">
                    <MenuItemIcon className="aina-menu-icon">
                      <Plus size={16} strokeWidth={1.75} />
                    </MenuItemIcon>
                    {text.nodeMenu.addChild}
                    <ChevronRight className="menu-sub-chevron" size={14} aria-hidden="true" />
                  </MenuSubTrigger>
                  <MenuSubContent className="aina-menu">
                    <AddItems />
                  </MenuSubContent>
                </MenuSub>
              ) : null}
              {!readOnly && target.node?.kind === 'database' ? (
                <MenuItem value="import-rows" className="aina-menu-item">
                  <MenuItemIcon className="aina-menu-icon">
                    <FileInput size={16} strokeWidth={1.75} />
                  </MenuItemIcon>
                  {text.imports.intoDatabase}
                </MenuItem>
              ) : null}
              {canSeeHistory(target.project) ? (
                <MenuItem value="history" className="aina-menu-item">
                  <MenuItemIcon className="aina-menu-icon">
                    <History size={16} strokeWidth={1.75} />
                  </MenuItemIcon>
                  {text.history.title}
                </MenuItem>
              ) : null}
              {target.node && canExport(target.node.kind) ? (
                <MenuItem value="export" className="aina-menu-item">
                  <MenuItemIcon className="aina-menu-icon">
                    <Download size={16} strokeWidth={1.75} />
                  </MenuItemIcon>
                  {text.nodeMenu.export}
                </MenuItem>
              ) : null}
              {target.node && canLink(target.node.kind) && can(target.project, 'owner') ? (
                <MenuItem value="link" className="aina-menu-item">
                  <MenuItemIcon className="aina-menu-icon">
                    <Link size={16} strokeWidth={1.75} />
                  </MenuItemIcon>
                  {text.links.menu}
                </MenuItem>
              ) : null}
              {!target.node && (canRetire(target.project) || canActivate(target.project)) ? (
                <>
                  <MenuSeparator className="aina-menu-separator" />
                  {canRetire(target.project) ? (
                    <MenuItem value="retire" className="aina-menu-item">
                      <MenuItemIcon className="aina-menu-icon">
                        <Archive size={16} strokeWidth={1.75} />
                      </MenuItemIcon>
                      {text.projectMenu.retire}
                    </MenuItem>
                  ) : (
                    <MenuItem value="activate" className="aina-menu-item">
                      <MenuItemIcon className="aina-menu-icon">
                        <ArchiveRestore size={16} strokeWidth={1.75} />
                      </MenuItemIcon>
                      {target.project.lifecycle === 'draft' ? text.projectMenu.keepDraft : text.projectMenu.activate}
                    </MenuItem>
                  )}
                </>
              ) : null}
              {!readOnly && target.node ? (
                <>
                  <MenuSeparator className="aina-menu-separator" />
                  <MenuItem value="delete" destructive className="aina-menu-item">
                    <MenuItemIcon className="aina-menu-icon">
                      <Trash2 size={16} strokeWidth={1.75} />
                    </MenuItemIcon>
                    {text.nodeMenu.delete}
                    {onPage ? null : <kbd className="menu-shortcut">Del</kbd>}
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
