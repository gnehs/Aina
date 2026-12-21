import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from "@ui-sdk/react/drawer"
import { Resizable, ResizableHandle, ResizablePanel } from "@ui-sdk/react/resizable"
import { useEffect } from "react"
import { sectionOf } from "../domain"
import { t } from "../i18n/zh-TW"
import { navigate, type Route } from "../state/router"
import { useWorkspace, workspace } from "../state/workspace"
import { CommandPalette } from "./CommandPalette"
import { EmojiPicker } from "./EmojiPicker"
import { useIsWide } from "./hooks"
import { Main, projectIdOf } from "./main/Main"
import { NewProjectDialog } from "./NewProjectDialog"
import { setPanel, usePanel } from "./overlays"
import { RowMenu } from "./sidebar/RowMenu"
import { Sidebar } from "./sidebar/Sidebar"
import { TimeMachine } from "./TimeMachine"

export function Shell({ route }: { route: Route }) {
  const status = useWorkspace((s) => s.status)
  const projects = useWorkspace((s) => s.projects)
  const nodes = useWorkspace((s) => s.nodes)
  const me = useWorkspace((s) => s.me)
  const wide = useIsWide()
  const drawerOpen = usePanel("drawer")

  useEffect(() => {
    void workspace.load().then((ok) => {
      if (!ok) navigate({ name: "login", token: null }, { replace: true })
    })
  }, [])

  useEffect(() => {
    if (status !== "ready" || route.name !== "home" || !me) return
    const first = projects.find((p) => sectionOf(p, me) === "mine")
    if (first) navigate({ name: "project", id: first.id }, { replace: true })
  }, [status, route.name, projects, me])

  useEffect(() => {
    if (wide) setPanel("drawer", false)
  }, [wide])

  if (status !== "ready") {
    return <div className="boot" aria-busy="true" />
  }

  const project = projects.find((p) => p.id === projectIdOf(route, nodes))

  return (
    <div className="shell">
      {wide ? (
        <Resizable className="split" autoSaveId="aina-sidebar">
          <ResizablePanel id="sidebar" className="split-sidebar" defaultSize="264px" minSize="208px" maxSize="420px">
            <Sidebar route={route} />
          </ResizablePanel>
          <ResizableHandle className="split-handle" aria-label={t.sidebar.resize} />
          <ResizablePanel id="content" className="split-main">
            <Main route={route} showMenuButton={false} />
          </ResizablePanel>
        </Resizable>
      ) : (
        <>
          <Main route={route} showMenuButton />
          <Drawer open={drawerOpen} onOpenChange={(o) => setPanel("drawer", o)} side="left">
            <DrawerBackdrop className="drawer-backdrop" />
            <DrawerContent className="nav-drawer" initialFocus="content">
              <DrawerTitle className="visually-hidden">{t.sidebar.label}</DrawerTitle>
              <Sidebar route={route} onClose={() => setPanel("drawer", false)} />
            </DrawerContent>
          </Drawer>
        </>
      )}
      <RowMenu />
      <EmojiPicker />
      <TimeMachine project={project} />
      <CommandPalette project={project} />
      <NewProjectDialog />
    </div>
  )
}
