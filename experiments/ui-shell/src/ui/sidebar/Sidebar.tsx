import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator, MenuTrigger } from "@ui-sdk/react/menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { ChevronDown, ChevronRight, Plus, Search, X } from "lucide-react"
import { useMemo } from "react"
import { api, devControls } from "../../api/client"
import { type Project, sectionOf, type SidebarSection } from "../../domain"
import { t } from "../../i18n/zh-TW"
import { navigate, type Route } from "../../state/router"
import { useWorkspace } from "../../state/workspace"
import { setPanel } from "../overlays"
import { nodeKey, projectKey } from "./rows"
import { SectionTree } from "./SectionTree"

const HELP_ID = "tree-help"

function currentKeyOf(route: Route): string | null {
  if (route.name === "project") return projectKey(route.id)
  if (route.name === "node") return nodeKey(route.id)
  return null
}

export function Sidebar({ route, onClose }: { route: Route; onClose?: () => void }) {
  const projects = useWorkspace((s) => s.projects)
  const me = useWorkspace((s) => s.me)
  const currentKey = currentKeyOf(route)

  const bySection = useMemo(() => {
    const out: Record<SidebarSection, Project[]> = { notes: [], mine: [], shared: [], drafts: [], retired: [] }
    if (me) for (const p of projects) out[sectionOf(p, me)].push(p)
    return out
  }, [projects, me])

  return (
    <nav className="sidebar" aria-label={t.sidebar.label}>
      <div className="sidebar-header">
        <AccountMenu name={me?.name ?? ""} />
        <div className="sidebar-header-actions">
          <Tooltip>
            <TooltipTrigger className="icon-button" aria-label={t.sidebar.search} onClick={() => setPanel("palette", true)}>
              <Search size={17} strokeWidth={1.75} aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent className="tooltip" side="bottom">
              {t.sidebar.search} <kbd className="kbd">⌘K</kbd>
            </TooltipContent>
          </Tooltip>
          {onClose ? (
            <button type="button" className="icon-button" aria-label={t.sidebar.close} onClick={onClose}>
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <p id={HELP_ID} hidden>
        {t.sidebar.treeHelp}
      </p>

      <div className="sidebar-scroll">
        <SectionTree label={t.sidebar.notes} projects={bySection.notes} currentKey={currentKey} helpId={HELP_ID} />

        <section className="sidebar-section" aria-labelledby="sec-mine">
          <div className="sidebar-section-head">
            <h2 id="sec-mine" className="sidebar-section-title">
              {t.sidebar.mine}
            </h2>
            <Tooltip>
              <TooltipTrigger
                className="icon-button small"
                aria-label={t.sidebar.newProject}
                onClick={() => setPanel("newProject", true)}
              >
                <Plus size={15} strokeWidth={2} aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent className="tooltip">{t.sidebar.newProject}</TooltipContent>
            </Tooltip>
          </div>
          {bySection.mine.length ? (
            <SectionTree label={t.sidebar.mine} projects={bySection.mine} currentKey={currentKey} helpId={HELP_ID} />
          ) : (
            <p className="sidebar-empty">{t.sidebar.emptyMine}</p>
          )}
        </section>

        <section className="sidebar-section" aria-labelledby="sec-shared">
          <div className="sidebar-section-head">
            <h2 id="sec-shared" className="sidebar-section-title">
              {t.sidebar.shared}
            </h2>
          </div>
          {bySection.shared.length ? (
            <SectionTree label={t.sidebar.shared} projects={bySection.shared} currentKey={currentKey} helpId={HELP_ID} />
          ) : (
            <p className="sidebar-empty">{t.sidebar.emptyShared}</p>
          )}
        </section>
      </div>

      <div className="sidebar-footer">
        {(["drafts", "retired"] as const).map((section) =>
          bySection[section].length ? (
            <details key={section} className="sidebar-fold">
              <summary className="sidebar-fold-summary">
                <ChevronRight className="fold-closed" size={14} strokeWidth={2} aria-hidden="true" />
                <ChevronDown className="fold-open" size={14} strokeWidth={2} aria-hidden="true" />
                <span>{t.sidebar[section]}</span>
                <span className="count">{bySection[section].length}</span>
              </summary>
              <SectionTree label={t.sidebar[section]} projects={bySection[section]} currentKey={currentKey} helpId={HELP_ID} />
            </details>
          ) : null,
        )}
      </div>
    </nav>
  )
}

function AccountMenu({ name }: { name: string }) {
  const onAction = async (value: string) => {
    if (value === "signout") {
      await api.call("auth.signOut", {})
      navigate({ name: "login", token: null }, { replace: true })
    } else if (value === "fail") devControls?.failNext("*", "network")
    else if (value === "conflict") devControls?.failNext("*", "conflict")
    else if (value === "reset") {
      devControls?.reset()
      location.assign("/login")
    }
  }
  return (
    <Menu onAction={(v) => void onAction(v)}>
      <MenuTrigger className="account-button" aria-label={`${t.account.menu}：${name}`}>
        <span className="avatar" aria-hidden="true">
          {name.slice(0, 1)}
        </span>
        <span className="account-name">{name}</span>
        <ChevronDown size={14} strokeWidth={2} aria-hidden="true" className="account-chevron" />
      </MenuTrigger>
      <MenuContent className="menu" align="start" sideOffset={4}>
        {devControls ? (
          <>
        <MenuGroup>
          <MenuGroupLabel className="menu-label">{t.account.simulate}</MenuGroupLabel>
          <MenuItem value="fail" className="menu-item">
            {t.account.failNext}
          </MenuItem>
          <MenuItem value="conflict" className="menu-item">
            {t.account.conflictNext}
          </MenuItem>
          <MenuItem value="reset" className="menu-item">
            {t.account.reset}
          </MenuItem>
        </MenuGroup>
        <MenuSeparator className="menu-separator" />
          </>
        ) : null}
        <MenuItem value="signout" className="menu-item">
          {t.account.signOut}
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}
