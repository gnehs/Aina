import { AinaIcon, IconButton } from '@aina/ui'
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { useMemo } from 'react'
import { type Me, type Project, type SidebarSection, sectionOf } from '../../domain'
import { reportFailure } from '../../state/feedback'
import { navigate, openSettings, type Route } from '../../state/router'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { leaveSafely } from '../account/WayIn'
import { setPanel } from '../overlays'
import { faceOf, PersonAvatar, SearchIcon } from '../parts'
import { nodeKey, projectKey } from './rows'
import { SectionTree } from './SectionTree'

const HELP_ID = 'tree-help'
const SHORTCUT = /Mac|iP(hone|ad|od)/.test(navigator.platform) ? '⌘K' : 'Ctrl K'

function currentKeyOf(route: Route): string | null {
  if (route.name === 'project' || route.name === 'files') return projectKey(route.projectId)
  if (route.name === 'node') return nodeKey(route.nodeId)
  return null
}

export function Sidebar({ route, onClose }: { route: Route; onClose?: () => void }) {
  const projects = useWorkspace((s) => s.projects)
  const me = useWorkspace((s) => s.me)
  const currentKey = currentKeyOf(route)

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
      </div>
      <button type="button" className="sidebar-search" onClick={() => setPanel('palette', true)}>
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
                onClick={() => setPanel('newProject', true)}
              >
                <AinaIcon name="add" />
              </TooltipTrigger>
              <TooltipContent className="tooltip">{text.sidebar.newProject}</TooltipContent>
            </Tooltip>
          </div>
          {bySection.mine.length ? (
            <SectionTree label={text.sidebar.mine} projects={bySection.mine} currentKey={currentKey} helpId={HELP_ID} />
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
            />
          </section>
        ) : null}
      </div>

      <div className="sidebar-footer">
        {(['drafts', 'retired'] as const).map((section) =>
          bySection[section].length ? (
            <details
              key={section}
              className="sidebar-fold"
              open={bySection[section].some((p) => currentKey === projectKey(p.id)) || undefined}
            >
              <summary>
                <AinaIcon name="alt-arrow-right" />
                <span>{text.sidebar[section]}</span>
                <span className="count">{bySection[section].length}</span>
              </summary>
              <SectionTree
                label={text.sidebar[section]}
                projects={bySection[section]}
                currentKey={currentKey}
                helpId={HELP_ID}
              />
            </details>
          ) : null,
        )}
      </div>
    </nav>
  )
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
  const onAction = (value: string) => {
    if (value === 'settings') {
      setPanel('drawer', false)
      openSettings('profile')
    } else if (value === 'signout') {
      void leaveSafely(() => void signOut())
    }
  }
  return (
    <Menu onAction={onAction}>
      <MenuTrigger className="account-button" aria-label={`${text.account.menu}：${name}`}>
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
