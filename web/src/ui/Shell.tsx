import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable'
import { useEffect, useState } from 'react'
import { landingProject } from '../domain'
import { watchBrowsers } from '../state/browsers'
import { noteDrafts } from '../state/drafts'
import { closeImport, useImportRequest } from '../state/imports'
import { rememberPage } from '../state/lastView'
import { watchNotices } from '../state/notices'
import { arrivesHere, useSeen } from '../state/push'
import {
  closeSettings,
  navigate,
  projectOfRoute,
  useProjectSettings,
  useRoute,
  useSettingsSection,
} from '../state/router'
import { terminalActivity } from '../state/terminals'
import { useUploads } from '../state/uploads'
import { useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'
import { ResetNotice } from './account/ResetNotice'
import { WayIn } from './account/WayIn'
import { CommandPalette } from './CommandPalette'
import { useIsWide } from './hooks'
import { IconPicker } from './IconPicker'
import { warmUp } from './kinds/ahead'
import { Main } from './main/Main'
import { homeAhead } from './main/ProjectPage'
import { type Chunk, chunk, preload } from './OnDemand'
import { OnOpen } from './OnOpen'
import { hasArrived, hasLeft, setPanel, toggleSidebar, usePanel, useSidebarAway } from './overlays'
import { AddedNotices } from './share/AddedNotices'
import { AppNotices } from './share/AppNotices'
import { RowMenu } from './sidebar/RowMenu'
import { Sidebar } from './sidebar/Sidebar'

const exportDialog = chunk(() => import('./ExportDialog'))
const linkDialog = chunk(() => import('./share/LinkDialog'))
const installDialog = chunk(() => import('./InstallDialog'))
const importDialog = chunk(() => import('./import/ImportDialog'))
const historyPanel = chunk(() => import('./HistoryPanel'))
const uploadTray = chunk(() => import('./files/UploadTray'))
const newProjectDialog = chunk(() => import('./NewProjectDialog'))
const settingsDialog = chunk(() => import('./settings/SettingsDialog'))
const projectSettingsDialog = chunk(() => import('./project-settings/ProjectSettingsDialog'))
/** Each is one press away on every page. */
const likely = [settingsDialog, historyPanel, newProjectDialog].map((of) => () => preload(of))

function Panel({ of, name }: { of: Chunk; name: Parameters<typeof setPanel>[0] }) {
  return <OnOpen of={of} open={usePanel(name)} props={{}} onClose={() => setPanel(name, false)} />
}

export default function Shell() {
  const route = useRoute()
  const projects = useWorkspace((s) => s.projects)
  const me = useWorkspace((s) => s.me?.id)
  const uploading = useUploads().length > 0
  const importing = useImportRequest()
  const wide = useIsWide()
  const drawerOpen = usePanel('drawer')
  const away = useSidebarAway()
  /** Whether the put-away sidebar has finished sliding out. It is not kept: the panel shows the same list. */
  const [gone, setGone] = useState(away)

  useEffect(() => {
    // Signed in, `me` comes with the projects, so an empty list is one that is empty.
    if (me) noteDrafts(me, projects, projectOfRoute(route) ?? null)
  }, [me, projects, route])

  useEffect(() => {
    const project = projectOfRoute(route)
    if (project) workspace.expand(`p:${project}`)
    if (route.name === 'node' && me && !route.at) rememberPage(me, route.projectId, route.nodeId)
  }, [route, me])

  useEffect(() => {
    if (route.name !== 'home') return
    const first = landingProject(projects)
    if (first) navigate({ name: 'project', projectId: first.id }, { replace: true })
  }, [route, projects])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPanel('palette', true)
      } else if (e.key === '\\' || e.code === 'Backslash') {
        // A terminal has taken its own Ctrl+\ (SIGQUIT) before it gets here (docs/decisions/15-10).
        if (e.defaultPrevented || e.isComposing || e.repeat || !matchMedia('(min-width: 768px)').matches) return
        e.preventDefault()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const kinds = useWorkspace((s) => {
    const project = projectOfRoute(route)
    const tree = project ? s.trees[project] : undefined
    return tree?.status === 'ready' ? [...new Set(tree.nodes.map((n) => n.kind))].sort().join() : null
  })
  useEffect(() => {
    if (kinds !== null) return warmUp([...homeAhead, ...likely], kinds.split(','))
  }, [kinds])

  // The screens a notification leads to say when someone is at them.
  const onApp = useWorkspace((s) => {
    if (route.name !== 'node' || route.at) return false
    const tree = s.trees[route.projectId]
    return tree?.status === 'ready' && tree.nodes.find((n) => n.id === route.nodeId)?.kind === 'app'
  })
  useSeen(
    route.name === 'automation'
      ? { automation: route.projectId }
      : route.name === 'tool' && route.tool === 'browser'
        ? { browser: route.projectId }
        : route.name === 'node' && onApp
          ? { node: route.nodeId }
          : null,
  )

  useEffect(() => void arrivesHere().catch(() => {}), [])

  useEffect(watchBrowsers, [])
  useEffect(watchNotices, [])
  useEffect(terminalActivity.watch, [])
  // After them, so that its first question is about them as well.
  useEffect(workspace.watchProjects, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the drawer and the panel do not turn into each other
  useEffect(() => setPanel('drawer', false), [wide])

  useEffect(() => {
    if (!away) return setGone(false)
    let still = true
    const sliding = document.querySelector('.split-sidebar')?.getAnimations() ?? []
    void Promise.allSettled(sliding.map((a) => a.finished)).then(() => still && setGone(true))
    return () => {
      still = false
    }
  }, [away])

  return (
    <div className="shell">
      {/* The page keeps its place here at every width: put anywhere else, an app in it would load again. */}
      <Resizable className="split" autoSaveId="aina-sidebar" data-away={wide && away ? '' : undefined}>
        {wide ? (
          <>
            <ResizablePanel id="sidebar" className="split-sidebar" defaultSize="256px" minSize="208px" maxSize="420px">
              {away && gone ? null : <Sidebar route={route} beside />}
            </ResizablePanel>
            <ResizableHandle className="split-handle" aria-label={text.sidebar.resize} />
          </>
        ) : null}
        <ResizablePanel id="content" className="split-main">
          <Main route={route} wide={wide} />
        </ResizablePanel>
      </Resizable>
      {wide ? null : (
        <Drawer
          open={drawerOpen}
          onOpenChange={(o) => setPanel('drawer', o)}
          onOpenChangeComplete={(o) => (o ? hasArrived() : hasLeft('drawer'))}
          side="left"
        >
          <DrawerBackdrop className="drawer-backdrop" />
          <DrawerContent className="nav-drawer" initialFocus="content">
            <DrawerTitle className="visually-hidden">{text.sidebar.label}</DrawerTitle>
            <Sidebar route={route} onClose={() => setPanel('drawer', false)} />
          </DrawerContent>
        </Drawer>
      )}
      <RowMenu />
      <AddedNotices />
      <AppNotices />
      <IconPicker />
      <OnOpen of={uploadTray} open={uploading} props={{}} />
      <OnOpen
        of={importDialog}
        open={importing !== null}
        props={{}}
        onClose={() => importing && closeImport(importing.key)}
      />
      <Panel of={historyPanel} name="history" />
      <Panel of={exportDialog} name="export" />
      <Panel of={linkDialog} name="link" />
      <Panel of={installDialog} name="install" />
      <CommandPalette />
      <Panel of={newProjectDialog} name="newProject" />
      <OnOpen of={settingsDialog} open={useSettingsSection() !== null} props={{}} onClose={closeSettings} />
      <OnOpen of={projectSettingsDialog} open={useProjectSettings() !== null} props={{}} onClose={closeSettings} />
      <ResetNotice />
      <WayIn />
    </div>
  )
}
