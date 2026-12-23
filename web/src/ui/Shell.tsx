import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable'
import { type ComponentType, lazy, Suspense, useEffect, useState } from 'react'
import { landingProject } from '../domain'
import { watchBrowsers } from '../state/browsers'
import { useImportRequest } from '../state/imports'
import { navigate, useRoute, useSettingsSection } from '../state/router'
import { terminalActivity } from '../state/terminals'
import { useUploads } from '../state/uploads'
import { useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'
import { ResetNotice } from './account/ResetNotice'
import { useIsWide } from './hooks'
import { IconPicker } from './IconPicker'
import { Main } from './main/Main'
import { setPanel, usePanel } from './overlays'
import { AddedNotices } from './share/AddedNotices'
import { RowMenu } from './sidebar/RowMenu'
import { Sidebar } from './sidebar/Sidebar'

const ExportDialog = lazy(() => import('./ExportDialog'))
const LinkDialog = lazy(() => import('./share/LinkDialog'))
const ImportDialog = lazy(() => import('./import/ImportDialog'))
const HistoryPanel = lazy(() => import('./HistoryPanel'))
const CommandPalette = lazy(() => import('./CommandPalette'))
const UploadTray = lazy(() => import('./files/UploadTray'))
const NewProjectDialog = lazy(() => import('./NewProjectDialog'))
const SettingsDialog = lazy(() => import('./settings/SettingsDialog'))

/** Loads a panel's code the first time it opens and keeps it mounted after, so closing still animates. */
function OnDemand({ open, component: C }: { open: boolean; component: ComponentType }) {
  const [wanted, setWanted] = useState(open)
  useEffect(() => {
    if (open) setWanted(true)
  }, [open])
  return wanted ? (
    <Suspense fallback={null}>
      <C />
    </Suspense>
  ) : null
}

export default function Shell() {
  const route = useRoute()
  const projects = useWorkspace((s) => s.projects)
  const uploading = useUploads().length > 0
  const wide = useIsWide()
  const drawerOpen = usePanel('drawer')

  useEffect(() => {
    if (route.name !== 'home') workspace.expand(`p:${route.projectId}`)
  }, [route])

  useEffect(() => {
    if (route.name !== 'home') return
    const first = landingProject(projects)
    if (first) navigate({ name: 'project', projectId: first.id }, { replace: true })
  }, [route, projects])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        setPanel('palette', true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(watchBrowsers, [])
  useEffect(terminalActivity.watch, [])

  useEffect(() => {
    if (wide) setPanel('drawer', false)
  }, [wide])

  return (
    <div className="shell">
      {wide ? (
        <Resizable className="split" autoSaveId="aina-sidebar">
          <ResizablePanel id="sidebar" className="split-sidebar" defaultSize="264px" minSize="208px" maxSize="420px">
            <Sidebar route={route} />
          </ResizablePanel>
          <ResizableHandle className="split-handle" aria-label={text.sidebar.resize} />
          <ResizablePanel id="content" className="split-main">
            <Main route={route} showMenuButton={false} />
          </ResizablePanel>
        </Resizable>
      ) : (
        <>
          <Main route={route} showMenuButton />
          <Drawer open={drawerOpen} onOpenChange={(o) => setPanel('drawer', o)} side="left">
            <DrawerBackdrop className="drawer-backdrop" />
            <DrawerContent className="nav-drawer" initialFocus="content">
              <DrawerTitle className="visually-hidden">{text.sidebar.label}</DrawerTitle>
              <Sidebar route={route} onClose={() => setPanel('drawer', false)} />
            </DrawerContent>
          </Drawer>
        </>
      )}
      <RowMenu />
      <AddedNotices />
      <IconPicker />
      <OnDemand open={uploading} component={UploadTray} />
      <OnDemand open={useImportRequest() !== null} component={ImportDialog} />
      <OnDemand open={usePanel('history')} component={HistoryPanel} />
      <OnDemand open={usePanel('export')} component={ExportDialog} />
      <OnDemand open={usePanel('link')} component={LinkDialog} />
      <OnDemand open={usePanel('palette')} component={CommandPalette} />
      <OnDemand open={usePanel('newProject')} component={NewProjectDialog} />
      <OnDemand open={useSettingsSection() !== null} component={SettingsDialog} />
      <ResetNotice />
    </div>
  )
}
