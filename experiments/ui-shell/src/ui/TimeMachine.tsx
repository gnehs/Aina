import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle } from "@ui-sdk/react/drawer"
import { RotateCcw, X } from "lucide-react"
import { useEffect, useState } from "react"
import { api } from "../api/client"
import { isReadOnly, type Project, type RestorePoint } from "../domain"
import { t } from "../i18n/zh-TW"
import { actorName, notify } from "../state/feedback"
import { useWorkspace, workspace } from "../state/workspace"
import { absoluteTime, relativeTime } from "./format"
import { useIsWide } from "./hooks"
import { setPanel, usePanel } from "./overlays"

type Load = { status: "loading" } | { status: "failed" } | { status: "ready"; points: RestorePoint[] }

export function TimeMachine({ project }: { project: Project | undefined }) {
  const open = usePanel("timeMachine")
  const wide = useIsWide()
  const me = useWorkspace((s) => s.me)
  const pointsVersion = useWorkspace((s) => s.pointsVersion)
  const [load, setLoad] = useState<Load>({ status: "loading" })
  const [name, setName] = useState("")
  const [creating, setCreating] = useState(false)
  const [confirming, setConfirming] = useState<RestorePoint | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!open || !project) return
    let live = true
    setLoad((l) => (l.status === "ready" ? l : { status: "loading" }))
    api.call("restorePoint.list", { projectId: project.id }).then(
      (points) => live && setLoad({ status: "ready", points }),
      () => live && setLoad({ status: "failed" }),
    )
    return () => {
      live = false
    }
  }, [open, project?.id, pointsVersion, attempt])

  if (!project) return null
  const readOnly = isReadOnly(project)

  const create = async () => {
    setCreating(true)
    const point = await workspace.createRestorePoint(project.id, name)
    setCreating(false)
    if (point) {
      notify(point.name ? t.timeMachine.created(point.name) : t.timeMachine.createdUnnamed, { type: "success" })
      setName("")
    }
  }

  const rewind = async (point: RestorePoint) => {
    const label = t.timeMachine.pointLabel(point.name, absoluteTime(point.at))
    const undoPoint = await workspace.rewind(project.id, point)
    if (!undoPoint) return
    notify(t.timeMachine.rewound(label), {
      type: "success",
      duration: 12000,
      action: {
        label: t.timeMachine.undoRewind,
        onAction: async () => {
          if (await workspace.rewind(project.id, undoPoint)) notify(t.timeMachine.undone, { type: "success" })
        },
      },
    })
  }

  return (
    <>
      <Drawer open={open} onOpenChange={(o) => setPanel("timeMachine", o)} side={wide ? "right" : "bottom"}>
        <DrawerBackdrop className="drawer-backdrop" />
        <DrawerContent className="panel time-machine" data-side={wide ? "right" : "bottom"}>
          <div className="panel-head">
            <DrawerTitle className="panel-title">
              {t.timeMachine.title}
              <span className="panel-subtitle">
                {project.emoji} {project.name}
              </span>
            </DrawerTitle>
            <DrawerClose className="icon-button" aria-label={t.timeMachine.close}>
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </DrawerClose>
          </div>
          <div className="panel-body">
            <DrawerDescription className="panel-description">{t.timeMachine.description}</DrawerDescription>
            {!readOnly ? (
              <form
                className="point-create"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!creating) void create()
                }}
              >
                <label className="field-label" htmlFor="point-name">
                  {t.timeMachine.createLabel}
                </label>
                <div className="field-row">
                  <input
                    id="point-name"
                    className="input"
                    value={name}
                    placeholder={t.timeMachine.createPlaceholder}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault()
                    }}
                  />
                  <button type="submit" className="button primary" disabled={creating}>
                    {creating ? t.timeMachine.creating : t.timeMachine.create}
                  </button>
                </div>
              </form>
            ) : null}

            <h3 className="block-title">{t.timeMachine.list}</h3>
            {load.status === "loading" ? (
              <p className="muted">{t.timeMachine.loading}</p>
            ) : load.status === "failed" ? (
              <p className="muted">
                {t.timeMachine.loadFailed}{" "}
                <button type="button" className="link-button" onClick={() => setAttempt((a) => a + 1)}>
                  {t.timeMachine.retry}
                </button>
              </p>
            ) : load.points.length === 0 ? (
              <p className="muted">{t.timeMachine.empty}</p>
            ) : (
              <ol className="point-list" aria-label={t.timeMachine.list}>
                {load.points.map((p) => (
                  <li key={p.id} className="point">
                    <span className="point-badge" data-trigger={p.trigger}>
                      {p.trigger === "manual" ? t.timeMachine.manual : t.timeMachine.auto}
                    </span>
                    <span className="point-text">
                      <span className="point-title">{p.name ?? p.summary}</span>
                      {p.name ? <span className="point-summary">{p.summary}</span> : null}
                      <span className="point-meta">
                        {actorName(p.by, me?.id ?? "")} · <time dateTime={p.at}>{relativeTime(p.at)}</time>
                        <span className="point-abs">（{absoluteTime(p.at)}）</span>
                      </span>
                    </span>
                    {!readOnly ? (
                      <button type="button" className="button small" onClick={() => setConfirming(p)}>
                        <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
                        {t.timeMachine.rewind}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </DrawerContent>
      </Drawer>

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(o, details) => {
          if (!o) {
            const point = confirming
            setConfirming(null)
            if (details.returnValue === "confirm" && point) void rewind(point)
          }
        }}
      >
        <AlertDialogBackdrop className="dialog-backdrop" />
        <AlertDialogContent className="dialog confirm">
          <AlertDialogTitle className="dialog-title">
            {confirming ? t.timeMachine.confirmTitle(t.timeMachine.pointLabel(confirming.name, absoluteTime(confirming.at))) : ""}
          </AlertDialogTitle>
          <AlertDialogDescription className="dialog-description">
            {t.timeMachine.confirmBody}
            <span className="dialog-reassure">{t.timeMachine.confirmUndo}</span>
          </AlertDialogDescription>
          <div className="dialog-actions">
            <AlertDialogClose className="button" autoFocus>
              {t.timeMachine.confirmCancel}
            </AlertDialogClose>
            <AlertDialogClose className="button primary" value="confirm">
              {t.timeMachine.confirmOk}
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
