import { AinaIcon, IconButton } from '@aina/ui'
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { useMemo } from 'react'
import { groupProjects, type Me, nodeKey, projectKey, sectionOf } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { useInstalled } from '../../state/install'
import { useNoticeMark, useNotices } from '../../state/notices'
import {
  allCalendarRoute,
  hrefOf,
  navigate,
  noticesRoute,
  openSettings,
  projectOfRoute,
  type Route,
} from '../../state/router'
import { reloadSaved } from '../../state/unsaved'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { leaveSafely } from '../account/WayIn'
import { leaveDrawer, setPanel, setSidebarAway } from '../overlays'
import { faceOf, PersonAvatar, SearchIcon } from '../parts'
import { CustomSection, NewSection } from './Sections'
import { SectionTree } from './SectionTree'
import { useProjectDrag } from './section-drag'

const HELP_ID = 'tree-help'
const APPLE = /Mac|iP(hone|ad|od)/.test(navigator.platform)
const SHORTCUT = APPLE ? '⌘K' : 'Ctrl K'
export const HIDE_SHORTCUT = APPLE ? '⌘\\' : 'Ctrl \\'
export const HIDE_KEYS = APPLE ? 'Meta+\\' : 'Control+\\'

function currentKeyOf(route: Route): string | null {
  if (route.name === 'project' || route.name === 'files' || route.name === 'calendar' || route.name === 'tool')
    return projectKey(route.projectId)
  if (route.name === 'node') return nodeKey(route.nodeId)
  return null
}

/**
 * The same list in three places: beside the content (`beside`), in the phone's drawer (`onClose`), and in
 * the panel under the project's name while it is put away.
 */
export function Sidebar({ route, beside, onClose }: { route: Route; beside?: boolean; onClose?: () => void }) {
  const projects = useWorkspace((s) => s.projects)
  const me = useWorkspace((s) => s.me)
  const sections = useWorkspace((s) => s.sections)
  const namingNew = useWorkspace((s) => s.namingSection === 'new')
  const dragged = useProjectDrag((d) => d?.project)
  const target = useProjectDrag((d) => d?.over?.section)
  const currentKey = currentKeyOf(route)

  /** The palette and the dialog take over the screen: the panel goes first, so they give the focus back to its button. */
  const open = (panel: 'palette' | 'newProject') => {
    if (beside || onClose) setPanel(panel, true)
    else leaveDrawer(() => setPanel(panel, true))
  }

  const { bySection, filed } = useMemo(() => groupProjects(projects, sections), [projects, sections])
  const owned = bySection.mine.length > 0 || projects.some((p) => sectionOf(p) === 'mine')
  const anyShared = bySection.shared.length > 0 || projects.some((p) => sectionOf(p) === 'shared')
  // Someone else's project on its way out of a section needs its own place to go, empty or not.
  const comingBack = projects.some((p) => p.id === dragged && !!p.sectionId && sectionOf(p) === 'shared')
  const tree = { currentKey, helpId: HELP_ID, beside }

  return (
    <nav className="sidebar" data-aina-on="side" aria-label={text.sidebar.label}>
      <div className="sidebar-header">
        <AccountMenu me={me} />
        {onClose ? (
          <IconButton label={text.sidebar.close} onClick={onClose}>
            <AinaIcon name="close" />
          </IconButton>
        ) : null}
        {beside ? (
          <IconButton
            className="sidebar-hide"
            label={text.sidebar.hide}
            title={`${text.sidebar.hide} (${HIDE_SHORTCUT})`}
            aria-keyshortcuts={HIDE_KEYS}
            onClick={() => setSidebarAway(true)}
          >
            <AinaIcon name="panel-left-close" />
          </IconButton>
        ) : null}
      </div>
      <button type="button" className="sidebar-search" onClick={() => open('palette')}>
        <SearchIcon />
        {text.sidebar.search}
        <span className="kbd" aria-hidden="true">
          {SHORTCUT}
        </span>
      </button>

      <a
        className="sidebar-calendar"
        href={hrefOf(allCalendarRoute)}
        aria-current={route.name === 'all-calendar' ? 'page' : undefined}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return
          e.preventDefault()
          setPanel('drawer', false)
          navigate(allCalendarRoute)
        }}
      >
        <AinaIcon name="calendar" />
        {text.calendar.title}
      </a>

      <NoticesLink current={route.name === 'notices'} />

      <p id={HELP_ID} hidden>
        {text.sidebar.treeHelp}
      </p>

      <div className="sidebar-scroll">
        {/* Hidden rather than gone when empty: its tree then sees a row leave, and follows it with the focus. */}
        <section
          className="sidebar-section"
          aria-labelledby="sec-drafts"
          hidden={!bySection.drafts.length}
          data-drop-section="drafts"
        >
          <div className="sidebar-section-head">
            <h2 id="sec-drafts" className="sidebar-section-title">
              {text.sidebar.drafts}
            </h2>
          </div>
          <SectionTree
            label={text.sidebar.drafts}
            projects={bySection.drafts}
            currentKey={currentKey}
            helpId={HELP_ID}
            beside={beside}
          />
        </section>

        {sections.map((s) => (
          <CustomSection key={s.id} section={s} projects={filed.get(s.id) ?? []} {...tree} />
        ))}
        {namingNew ? <NewSection /> : null}

        <section
          className="sidebar-section"
          aria-labelledby="sec-mine"
          data-drop-section="mine"
          data-drop-target={target === 'mine' ? '' : undefined}
        >
          <div className="sidebar-section-head">
            <h2 id="sec-mine" className="sidebar-section-title">
              {text.sidebar.mine}
            </h2>
            <span className="sidebar-section-actions">
              <Tooltip>
                <TooltipTrigger
                  className="aina-icon-button section-new"
                  data-small=""
                  aria-label={text.sections.add}
                  onClick={() => workspace.nameSection('new')}
                >
                  <AinaIcon name="add-folder" />
                </TooltipTrigger>
                <TooltipContent className="tooltip">{text.sections.add}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  className="aina-icon-button"
                  data-small=""
                  aria-label={text.sidebar.newProject}
                  onClick={() => open('newProject')}
                >
                  <AinaIcon name="add" />
                </TooltipTrigger>
                <TooltipContent className="tooltip">{text.sidebar.newProject}</TooltipContent>
              </Tooltip>
            </span>
          </div>
          {bySection.mine.length ? (
            <SectionTree label={text.sidebar.mine} projects={bySection.mine} section="mine" {...tree} />
          ) : (
            <p className="sidebar-empty">{owned ? text.sections.empty : text.sidebar.emptyMine}</p>
          )}
        </section>

        {/* With all of them filed it is hidden rather than gone: one dragged out of a section lands here. */}
        {anyShared ? (
          <section
            className="sidebar-section"
            aria-labelledby="sec-shared"
            data-drop-section="shared"
            data-drop-target={target === 'shared' ? '' : undefined}
            hidden={!bySection.shared.length && !comingBack}
          >
            <div className="sidebar-section-head">
              <h2 id="sec-shared" className="sidebar-section-title">
                {text.sidebar.shared}
              </h2>
            </div>
            <SectionTree label={text.sidebar.shared} projects={bySection.shared} section="shared" {...tree} />
            {bySection.shared.length ? null : <p className="sidebar-empty">{text.sections.empty}</p>}
          </section>
        ) : null}
      </div>

      <div className="sidebar-footer">
        {bySection.retired.length ? (
          <details
            className="sidebar-fold"
            open={bySection.retired.some((p) => projectOfRoute(route) === p.id) || undefined}
          >
            <summary>
              <AinaIcon name="alt-arrow-right" />
              <span>{text.sidebar.retired}</span>
              <span className="count">{bySection.retired.length}</span>
            </summary>
            <SectionTree
              label={text.sidebar.retired}
              projects={bySection.retired}
              currentKey={currentKey}
              helpId={HELP_ID}
              beside={beside}
            />
          </details>
        ) : null}
      </div>
    </nav>
  )
}

async function reload() {
  if (!(await reloadSaved())) notify(text.trouble.unsaved, { type: 'warning' })
}

async function signOut() {
  try {
    await workspace.signOut()
    navigate({ name: 'home' }, { replace: true })
  } catch (error) {
    reportFailure(error)
  }
}

function AccountMenu({ me }: { me: Me | null }) {
  const name = me?.displayName ?? ''
  const installed = useInstalled()
  const onAction = (value: string) => {
    if (value === 'settings') {
      setPanel('drawer', false)
      openSettings('profile')
    } else if (value === 'install') {
      setPanel('drawer', false)
      setPanel('install', true)
    } else if (value === 'reload') {
      void reload()
    } else if (value === 'signout') {
      void leaveSafely(() => void signOut())
    }
  }
  return (
    <Menu onAction={onAction}>
      <MenuTrigger className="account-button" aria-label={text.joins.labelled(text.account.menu, name)}>
        {me ? <PersonAvatar person={faceOf(me)} size={24} beside /> : null}
        <span className="account-name">{name}</span>
        <AinaIcon name="alt-arrow-down" />
      </MenuTrigger>
      <MenuContent className="aina-menu" align="start" sideOffset={4}>
        <MenuItem value="settings" className="aina-menu-item">
          <MenuItemIcon className="aina-menu-icon">
            <AinaIcon name="settings" />
          </MenuItemIcon>
          {text.settings.title}
        </MenuItem>
        {/* A window of its own has no reload button, and nothing left to install. */}
        {installed ? (
          <MenuItem value="reload" className="aina-menu-item">
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name="refresh" />
            </MenuItemIcon>
            {text.account.reload}
          </MenuItem>
        ) : (
          <MenuItem value="install" className="aina-menu-item">
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name="monitor-smartphone" />
            </MenuItemIcon>
            {text.account.install}
          </MenuItem>
        )}
        <MenuSeparator className="aina-menu-separator" />
        <MenuItem value="signout" className="aina-menu-item">
          <MenuItemIcon className="aina-menu-icon">
            <AinaIcon name="logout-2" />
          </MenuItemIcon>
          {text.account.signOut}
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}

/** To the page of notifications, with how much waits there, or a dot when something only went wrong. */
function NoticesLink({ current }: { current: boolean }) {
  const { notices } = useNotices()
  const mark = useNoticeMark()
  const waiting = notices?.waiting.length ?? 0
  return (
    <a
      className="sidebar-notices"
      href={hrefOf(noticesRoute())}
      aria-current={current ? 'page' : undefined}
      aria-label={
        mark === 'waiting' ? text.notices.markWaiting(waiting) : mark ? text.notices.markErrors : text.notices.title
      }
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        e.preventDefault()
        setPanel('drawer', false)
        navigate(noticesRoute())
      }}
    >
      <AinaIcon name="bell" />
      {text.notices.title}
      {mark === 'waiting' ? (
        <span className="count" aria-hidden="true">
          {waiting}
        </span>
      ) : mark ? (
        <span className="new-dot" aria-hidden="true" />
      ) : null}
    </a>
  )
}
