import { AinaIcon } from '@aina/ui'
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
import type { ComponentProps, ReactNode } from 'react'
import {
  type AgentAccess,
  agentAccesses,
  can,
  canSeeHistory,
  isReadOnly,
  type NodeKind,
  type Project,
} from '../../domain'
import { notify } from '../../state/feedback'
import { pickAndImport } from '../../state/imports'
import { useOfferedKinds } from '../../state/offered'
import { automationRoute, filesRoute, linkAnswered, navigate } from '../../state/router'
import { nodeById, projectById, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { iconOfKind } from '../icons'
import {
  canExport,
  canLink,
  iconPicker,
  leaveDetails,
  leaveDrawer,
  openExport,
  openHistory,
  openLink,
  type RowMenuPayload,
  rowMenu,
  setPanel,
} from '../overlays'
import { parseKey } from './rows'

function Item({
  icon,
  children,
  ...item
}: Omit<ComponentProps<typeof MenuItem>, 'children'> & { icon: ReactNode; children: ReactNode }) {
  return (
    <MenuItem {...item} className="aina-menu-item">
      <MenuItemIcon className="aina-menu-icon">{icon}</MenuItemIcon>
      {children}
    </MenuItem>
  )
}

/** Everything that can be added under a row: a blank one of each kind, or one made from a file. */
function AddItems() {
  return (
    <>
      <KindItems />
      <MenuSeparator className="aina-menu-separator" />
      <Item value="import" icon={<AinaIcon name="upload-minimalistic" />}>
        {text.imports.add}
      </Item>
    </>
  )
}

function KindItems() {
  return useOfferedKinds().map((kind) => {
    const Icon = iconOfKind(kind)
    return (
      <Item key={kind} value={`add:${kind}`} icon={<Icon size={16} />}>
        {text.kindName[kind]}
      </Item>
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
  linkAnswered()
  if (to === 'retired') {
    notify(text.projectMenu.retired(project.name), {
      type: 'success',
      action: { label: text.projectMenu.activate, onAction: () => void changeLifecycle(project, 'active') },
    })
  } else {
    const said = project.lifecycle === 'draft' ? text.projectMenu.draftKept : text.projectMenu.activated
    notify(said(project.name), { type: 'success' })
  }
}

/** The same setting as in the project's 成員與分享, where the owner's own limit is explained. */
function AgentAccessMenu({ project }: { project: Project }) {
  return (
    <MenuSub>
      <MenuSubTrigger className="aina-menu-item">
        <MenuItemIcon className="aina-menu-icon">
          <AinaIcon name="leaf" />
        </MenuItemIcon>
        {text.share.agentsTitle}
        <AinaIcon className="menu-sub-chevron" name="alt-arrow-right" />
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
                  <AinaIcon name="check" />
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
        const show = (where: 'title' | 'tree') => {
          navigate({ name: 'node', projectId: project.id, nodeId: created })
          workspace.startRename(created, where, true)
        }
        if (onPage) show('title')
        else leaveDrawer(show)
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
                <Item value="open" icon={<AinaIcon name="square-arrow-right-up" />}>
                  {text.nodeMenu.open}
                </Item>
              )}
              {target.node ? null : (
                <Item value="files" icon={<AinaIcon name="folder" />}>
                  {text.files.menu}
                </Item>
              )}
              {!target.node && can(target.project, 'develop') ? (
                <Item value="automation" icon={<AinaIcon name="bolt" />}>
                  {text.automation.title}
                </Item>
              ) : null}
              {target.node ? null : <AgentAccessMenu project={target.project} />}
              {!readOnly && target.node ? (
                <>
                  <Item value="rename" icon={<AinaIcon name="pen" />}>
                    {text.nodeMenu.rename}
                    {onPage ? null : <kbd className="menu-shortcut">F2</kbd>}
                  </Item>
                  {onPage ? null : (
                    <Item value="icon" icon={<AinaIcon name="smile-circle" />}>
                      {text.nodeMenu.changeIcon}
                    </Item>
                  )}
                </>
              ) : null}
              {!readOnly ? (
                <MenuSub>
                  <MenuSubTrigger className="aina-menu-item">
                    <MenuItemIcon className="aina-menu-icon">
                      <AinaIcon name="add" />
                    </MenuItemIcon>
                    {text.nodeMenu.addChild}
                    <AinaIcon className="menu-sub-chevron" name="alt-arrow-right" />
                  </MenuSubTrigger>
                  <MenuSubContent className="aina-menu">
                    <AddItems />
                  </MenuSubContent>
                </MenuSub>
              ) : null}
              {!readOnly && target.node?.kind === 'database' ? (
                <Item value="import-rows" icon={<AinaIcon name="upload-minimalistic" />}>
                  {text.imports.intoDatabase}
                </Item>
              ) : null}
              {canSeeHistory(target.project) ? (
                <Item value="history" icon={<AinaIcon name="history" />}>
                  {text.history.title}
                </Item>
              ) : null}
              {target.node && canExport(target.node.kind) ? (
                <Item value="export" icon={<AinaIcon name="download-minimalistic" />}>
                  {text.nodeMenu.export}
                </Item>
              ) : null}
              {target.node && canLink(target.node.kind) && can(target.project, 'owner') ? (
                <Item value="link" icon={<AinaIcon name="link" />}>
                  {text.links.menu}
                </Item>
              ) : null}
              {!target.node && (canRetire(target.project) || canActivate(target.project)) ? (
                <>
                  <MenuSeparator className="aina-menu-separator" />
                  {canRetire(target.project) ? (
                    <Item value="retire" icon={<AinaIcon name="archive" />}>
                      {text.projectMenu.retire}
                    </Item>
                  ) : (
                    <Item value="activate" icon={<AinaIcon name="archive-up" />}>
                      {target.project.lifecycle === 'draft' ? text.projectMenu.keepDraft : text.projectMenu.activate}
                    </Item>
                  )}
                </>
              ) : null}
              {!readOnly && target.node ? (
                <>
                  <MenuSeparator className="aina-menu-separator" />
                  <Item value="delete" destructive icon={<AinaIcon name="trash-bin-trash" />}>
                    {text.nodeMenu.delete}
                    {onPage ? null : <kbd className="menu-shortcut">Del</kbd>}
                  </Item>
                </>
              ) : null}
            </>
          )
        }}
      </MenuContent>
    </Menu>
  )
}
