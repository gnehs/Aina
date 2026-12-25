import { AinaIcon, IconButton } from '@aina/ui'
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { useMemo } from 'react'
import { type Me, nodeKey, type Project, projectKey, type SidebarSection, sectionOf } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { useInstalled } from '../../state/install'
import { navigate, openSettings, type Route } from '../../state/router'
import { reloadSaved } from '../../state/unsaved'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { leaveSafely } from '../account/WayIn'
import { leaveDrawer, setPanel, setSidebarAway } from '../overlays'
import { faceOf, PersonAvatar, SearchIcon } from '../parts'
import { SectionTree } from './SectionTree'

const HELP_ID = 'tree-help'
const APPLE = /Mac|iP(hone|ad|od)/.test(navigator.platform)
const SHORTCUT = APPLE ? '⌘K' : 'Ctrl K'
export const HIDE_SHORTCUT = APPLE ? '⌘\\' : 'Ctrl \\'
export const HIDE_KEYS = APPLE ? 'Meta+\\' : 'Control+\\'

function currentKeyOf(route: Route): string | null {
  if (route.name === 'project' || route.name === 'files') return projectKey(route.projectId)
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
  const currentKey = currentKeyOf(route)

  /** The palette and the dialog take over the screen: the panel goes first, so they give the focus back to its button. */
  const open = (panel: 'palette' | 'newProject') => {
    if (beside || onClose) setPanel(panel, true)
    else leaveDrawer(() => setPanel(panel, true))
  }

  const bySection = useMemo(() => {
    const out: Record<SidebarSection, Project[]> = { mine: [], shared: [], drafts: [], retired: [] }
    for (const p of projects) out[sectionOf(p)].push(p)
    return out
  }, [projects])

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

      <p id={HELP_ID} hidden>
        {text.sidebar.treeHelp}
      </p>

      <div className="sidebar-scroll">
        {/* Hidden rather than gone when empty: its tree then sees a row leave, and follows it with the focus. */}
        <section className="sidebar-section" aria-labelledby="sec-drafts" hidden={!bySection.drafts.length}>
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

        <section className="sidebar-section" aria-labelledby="sec-mine">
          <div className="sidebar-section-head">
            <h2 id="sec-mine" className="sidebar-section-title">
              {text.sidebar.mine}
            </h2>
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
          </div>
          {bySection.mine.length ? (
            <SectionTree
              label={text.sidebar.mine}
              projects={bySection.mine}
              currentKey={currentKey}
              helpId={HELP_ID}
              beside={beside}
            />
          ) : (
            <p className="sidebar-empty">{text.sidebar.emptyMine}</p>
          )}
        </section>

        {bySection.shared.length ? (
          <section className="sidebar-section" aria-labelledby="sec-shared">
            <div className="sidebar-section-head">
              <h2 id="sec-shared" className="sidebar-section-title">
                {text.sidebar.shared}
              </h2>
            </div>
            <SectionTree
              label={text.sidebar.shared}
              projects={bySection.shared}
              currentKey={currentKey}
              helpId={HELP_ID}
              beside={beside}
            />
          </section>
        ) : null}
      </div>

      <div className="sidebar-footer">
        {bySection.retired.length ? (
          <details
            className="sidebar-fold"
            open={bySection.retired.some((p) => route.name !== 'home' && route.projectId === p.id) || undefined}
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
