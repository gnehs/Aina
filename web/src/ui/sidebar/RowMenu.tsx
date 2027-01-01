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
import { type ComponentProps, Fragment, type ReactNode } from 'react'
import {
  can,
  canNameProject,
  canSeeHistory,
  isReadOnly,
  NODE_KINDS,
  type NodeKind,
  nodeKey,
  type Project,
  parseKey,
  projectKey,
  type RowKey,
  type SectionId,
  type Tool,
  type TreeNode,
  toolsFor,
} from '../../domain'
import { notify } from '../../state/feedback'
import { isPinned, pinPage, refreshHome, unpinPage, useHome } from '../../state/home'
import { pickAndImport } from '../../state/imports'
import { useOfferedTools } from '../../state/offered'
import {
  automationRoute,
  calendarRoute,
  filesRoute,
  linkAnswered,
  navigate,
  openProjectSettings,
  toolRoute,
} from '../../state/router'
import { nodeById, projectById, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { iconOfKind, ToolIcon } from '../icons'
import {
  canExport,
  canLink,
  detailsOpener,
  enterDrawer,
  iconPicker,
  leaveDetails,
  leaveDrawer,
  leaveSwitcher,
  nameAdded,
  openExport,
  openHistory,
  openLink,
  type RowMenuPayload,
  rowMenu,
  setPanel,
} from '../overlays'
import { openProject, soleAppOf } from './open-project'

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
  return NODE_KINDS.map((kind) => {
    const Icon = iconOfKind(kind)
    return (
      <Item key={kind} value={`add:${kind}`} icon={<Icon size={16} />}>
        {text.kindName[kind]}
      </Item>
    )
  })
}

/** What a menu is about: a project, or a node in one. */
function targetOf(payload: RowMenuPayload | undefined) {
  if (!payload) return null
  const { key } = payload
  const ref = parseKey(key)
  if (ref.kind === 'node') {
    const node = nodeById(ref.id)
    const project = node && projectById(node.projectId)
    return node && project
      ? { key, node, project, name: node.title, icon: node.icon, nameable: !isReadOnly(project) }
      : null
  }
  const project = projectById(ref.id)
  return project
    ? { key, node: undefined, project, name: project.name, icon: project.icon, nameable: canNameProject(project) }
    : null
}
type Target = NonNullable<ReturnType<typeof targetOf>>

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

/** No section id is this. */
const NONE = 'none'
/** A draft or an archived project is listed with those, so only the others go in a section. */
const canFile = (project: Project) => project.lifecycle === 'active'

/**
 * The row moves to another of the lists, each a tree of its own, so the focus is put on it once the menu has
 * closed and it is drawn there.
 */
const followRow = (key: RowKey) =>
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`.sidebar [data-row-key="${CSS.escape(key)}"]`)?.focus(),
    ),
  )

/** A new section with the project in it, named where its heading shows. */
function newSectionFor(project: Project) {
  const id = workspace.createSection(text.sections.unnamed, [project.id])
  const nameIt = () => workspace.nameSection(id)
  // Chosen on a page while the list is put away: it comes to show the name being typed.
  if (document.querySelector('.sidebar')) nameIt()
  else enterDrawer(nameIt)
}

/** `fromRow`: chosen from the menu of its row, which the focus goes back to. */
function SectionMenu({ project, fromRow }: { project: Project; fromRow: boolean }) {
  const sections = useWorkspace((s) => s.sections)
  return (
    <MenuSub>
      <MenuSubTrigger className="aina-menu-item">
        <MenuItemIcon className="aina-menu-icon">
          <AinaIcon name="move-to-folder" />
        </MenuItemIcon>
        {text.sections.move}
        <AinaIcon className="menu-sub-chevron" name="alt-arrow-right" />
      </MenuSubTrigger>
      <MenuSubContent className="aina-menu">
        <MenuRadioGroup<string>
          name="section"
          aria-label={text.sections.move}
          value={project.sectionId ?? NONE}
          onValueChange={(value) => {
            const id = value === NONE ? null : (value as SectionId)
            void workspace.fileProject(project.id, id)
            if (fromRow) followRow(projectKey(project.id))
          }}
        >
          {[...sections, { id: NONE, name: text.sections.none }].map((s) => (
            <MenuRadioItem key={s.id} value={s.id} closeOnSelect className="aina-menu-item">
              <span className="aina-menu-icon menu-check" aria-hidden="true">
                <MenuItemIndicator>
                  <AinaIcon name="check" />
                </MenuItemIndicator>
              </span>
              {s.name}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator className="aina-menu-separator" />
        <Item value="new-section" icon={<AinaIcon name="add-folder" />}>
          {text.sections.addInMenu}
        </Item>
      </MenuSubContent>
    </MenuSub>
  )
}

export function RowMenu() {
  useWorkspace((s) => s.trees)
  useHome()
  const offered = useOfferedTools()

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
    if (value === 'open' && !node) {
      openProject(project.id)
    } else if (value === 'open' || value === 'home') {
      navigate(
        node && value === 'open'
          ? { name: 'node', projectId: project.id, nodeId: node.id }
          : { name: 'project', projectId: project.id },
      )
      setPanel('drawer', false)
    } else if (value === 'files') {
      navigate(filesRoute(project.id))
      setPanel('drawer', false)
    } else if (value === 'calendar') {
      navigate(calendarRoute(project.id))
      setPanel('drawer', false)
    } else if (value.startsWith('tool:')) {
      navigate(toolRoute(project.id, value.slice('tool:'.length) as Tool))
      setPanel('drawer', false)
    } else if (value === 'automation') {
      navigate(automationRoute(project.id))
      setPanel('drawer', false)
    } else if (value === 'rename') {
      workspace.startRename(target.key, onPage ? 'title' : 'tree')
    } else if (value === 'new-section') {
      newSectionFor(project)
    } else if (value === 'pin' || value === 'unpin') {
      // On a project's row that stands for an app, it is the app.
      const page = node ?? soleAppOf(project.id)
      if (!page) return
      const at = { projectId: project.id, nodeId: page.id }
      if (value === 'unpin') void unpinPage(at)
      else void pinPage({ ...at, kind: page.kind, title: page.title, icon: page.icon })
    } else if (value === 'icon') {
      // The picker opens beside what is still there: the row in the tree, or for the node's page the details.
      const beside = onPage
        ? detailsOpener()
        : document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(target.key)}"]`)
      void iconPicker.open({ payload: { key: target.key, icon: target.icon }, anchor: beside ?? undefined })
    } else if (value.startsWith('extra:')) {
      payload?.extra?.[Number(value.slice('extra:'.length))]?.run()
    } else if (value === 'settings') {
      leaveDrawer(() => openProjectSettings({ projectId: project.id, section: 'general' }))
    } else if (value === 'history') {
      leaveSwitcher(() => openHistory({ projectId: project.id, nodeId: node ? node.id : null }))
    } else if (value === 'export' && node && canExport(node.kind)) {
      const { id: nodeId, kind, title: name } = node
      leaveSwitcher(() => openExport({ projectId: project.id, nodeId, kind, name }))
    } else if (value === 'link' && node) {
      leaveSwitcher(() => openLink({ projectId: project.id, nodeId: node.id, name: target.name }))
    } else if (value === 'delete' && node) {
      void workspace.remove(node.id)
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
          workspace.startRename(nodeKey(created), where, true)
        }
        if (onPage) show('title')
        else nameAdded(show)
      })
    }
  }

  return (
    // Another device may have pinned or unpinned since the last look.
    <Menu controller={rowMenu} onAction={onAction} onOpenChange={(open) => open && void refreshHome()}>
      <MenuContent<RowMenuPayload> className="aina-menu" align="start" sideOffset={4}>
        {(state) => {
          const target = targetOf(state.payload)
          if (!target) return null
          if (state.payload?.mode === 'add' || state.payload?.mode === 'page-add') {
            return (
              <MenuGroup>
                <MenuGroupLabel className="aina-menu-label">{text.sidebar.addChild(target.name)}</MenuGroupLabel>
                <AddItems />
              </MenuGroup>
            )
          }
          const onPage = state.payload?.mode === 'page'
          const extra = (state.payload?.extra ?? []).map((x, i) => (
            <Item key={x.label} value={`extra:${i}`} icon={<AinaIcon name={x.icon} />}>
              {x.label}
            </Item>
          ))
          const own = state.payload?.icon === true
          const groups = (
            target.node
              ? nodeGroups(target, onPage, own, extra)
              : projectGroups(target, onPage, toolsFor(target.project, offered))
          )
            .map((items) => items.filter(Boolean))
            .filter((items) => items.length)
          return groups.map((items, i) => (
            // The order of the groups is fixed, and one that is empty for this person is not there at all.
            // biome-ignore lint/suspicious/noArrayIndexKey: a menu is drawn anew each time it opens
            <Fragment key={i}>
              {i ? <MenuSeparator className="aina-menu-separator" /> : null}
              {items}
            </Fragment>
          ))
        }}
      </MenuContent>
    </Menu>
  )
}

/** Open, then what changes the thing itself: the same items in the same places for a project and a node. */
function naming(target: Target, onPage: boolean, iconHere = !onPage): ReactNode[] {
  const { node } = target
  return [
    target.nameable ? (
      <Item key="rename" value="rename" icon={<AinaIcon name="pen" />}>
        {text.nodeMenu.rename}
        {onPage ? null : <kbd className="menu-shortcut">F2</kbd>}
      </Item>
    ) : null,
    // Most nodes' pages have it in the details column that holds this menu. A project's is in its settings.
    target.nameable && node && iconHere ? (
      <Item key="icon" value="icon" icon={<AinaIcon name="smile-circle" />}>
        {text.nodeMenu.changeIcon}
      </Item>
    ) : null,
    // Nothing goes under the document of a row.
    isReadOnly(target.project) || node?.row ? null : (
      <MenuSub key="add">
        <MenuSubTrigger className="aina-menu-item" aria-label={text.sidebar.addChild(target.name)}>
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
    ),
  ]
}

const open = (onPage: boolean) =>
  onPage ? null : (
    <Item key="open" value="open" icon={<AinaIcon name="square-arrow-right-up" />}>
      {text.nodeMenu.open}
    </Item>
  )

const history = (project: Project) =>
  canSeeHistory(project) ? (
    <Item key="history" value="history" icon={<AinaIcon name="history" />}>
      {text.history.title}
    </Item>
  ) : null

/** Keeps a page on the home page. Nothing of an archived project is shown there. */
function pinning(page: TreeNode, project: Project): ReactNode {
  if (page.pending || project.lifecycle === 'retired') return null
  const pinned = isPinned(page.id)
  return (
    <Item key="pin" value={pinned ? 'unpin' : 'pin'} icon={<AinaIcon name={pinned ? 'pin-off' : 'pin'} />}>
      {pinned ? text.home.unpin : text.home.pin}
    </Item>
  )
}

function projectGroups(target: Target, onPage: boolean, tools: readonly Tool[]): ReactNode[][] {
  const { project } = target
  const app = onPage ? null : soleAppOf(project.id)
  return [
    [
      open(onPage),
      // Where the row opens an app, the project's own page is here.
      app ? (
        <Item key="home" value="home" icon={<AinaIcon name="home-2" />}>
          {text.projectMenu.home}
        </Item>
      ) : null,
      app ? pinning(app, project) : null,
    ],
    [
      ...naming(target, onPage),
      canFile(project) ? <SectionMenu key="section" project={project} fromRow={!onPage} /> : null,
    ],
    [
      <Item key="files" value="files" icon={<AinaIcon name="folder" />}>
        {text.files.menu}
      </Item>,
      <Item key="calendar" value="calendar" icon={<AinaIcon name="calendar" />}>
        {text.calendar.title}
      </Item>,
      ...tools.map((tool) => (
        <Item key={tool} value={`tool:${tool}`} icon={<ToolIcon tool={tool} />}>
          {text[tool].label}
        </Item>
      )),
      can(project, 'develop') ? (
        <Item key="automation" value="automation" icon={<AinaIcon name="bolt" />}>
          {text.automation.title}
        </Item>
      ) : null,
      history(project),
    ],
    [
      <Item key="settings" value="settings" icon={<AinaIcon name="settings" />}>
        {text.projectMenu.settings}
      </Item>,
      canActivate(project) ? (
        <Item key="activate" value="activate" icon={<AinaIcon name="archive-up" />}>
          {project.lifecycle === 'draft' ? text.projectMenu.keepDraft : text.projectMenu.activate}
        </Item>
      ) : null,
    ],
  ]
}

function nodeGroups(target: Target, onPage: boolean, own: boolean, extra: ReactNode[]): ReactNode[][] {
  const { node, project } = target
  if (!node) return []
  const readOnly = isReadOnly(project)
  return [
    [open(onPage), pinning(node, project)],
    [
      ...naming(target, onPage, !onPage || own),
      !readOnly && node.kind === 'database' ? (
        <Item key="rows" value="import-rows" icon={<AinaIcon name="upload-minimalistic" />}>
          {text.imports.intoDatabase}
        </Item>
      ) : null,
    ],
    [
      history(project),
      canExport(node.kind) ? (
        <Item key="export" value="export" icon={<AinaIcon name="download-minimalistic" />}>
          {text.nodeMenu.export}
        </Item>
      ) : null,
    ],
    [
      canLink(node.kind) && !node.row && can(project, 'owner') ? (
        <Item key="link" value="link" icon={<AinaIcon name="link" />}>
          {text.links.menu}
        </Item>
      ) : null,
    ],
    extra,
    [
      readOnly ? null : (
        <Item key="delete" value="delete" destructive icon={<AinaIcon name="trash-bin-trash" />}>
          {text.nodeMenu.delete}
          {onPage ? null : <kbd className="menu-shortcut">Del</kbd>}
        </Item>
      ),
    ],
  ]
}
