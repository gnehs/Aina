import { isComposing } from "@ui-sdk/core"
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog"
import { useState } from "react"
import { t } from "../i18n/zh-TW"
import { notify } from "../state/feedback"
import { navigate } from "../state/router"
import { workspace } from "../state/workspace"
import { setPanel, usePanel } from "./overlays"

const ICONS = ["🌱", "🌸", "✈️", "🏠", "💰", "📚", "🧪", "🎒", "🍳", "🎵", "📷", "🛠️"]

export function NewProjectDialog() {
  const open = usePanel("newProject")
  const [name, setName] = useState("")
  const [emoji, setEmoji] = useState(ICONS[0]!)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const reset = () => {
    setName("")
    setEmoji(ICONS[0]!)
    setError(null)
    setBusy(false)
  }

  const submit = async () => {
    if (!name.trim()) {
      setError(t.newProject.nameRequired)
      return
    }
    setBusy(true)
    const project = await workspace.createProject(name, emoji)
    setBusy(false)
    if (!project) return
    setPanel("newProject", false)
    setPanel("drawer", false)
    workspace.expand(`p:${project.id}`)
    navigate({ name: "project", id: project.id })
    notify(t.toast.created(project.name), { type: "success" })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => setPanel("newProject", o)}
      onOpenChangeComplete={(o) => !o && reset()}
    >
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog">
        <DialogTitle className="dialog-title">{t.newProject.title}</DialogTitle>
        <DialogDescription className="dialog-description">{t.newProject.description}</DialogDescription>
        <form
          className="form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy) void submit()
          }}
        >
          <div className="field">
            <label className="field-label" htmlFor="project-name">
              {t.newProject.name}
            </label>
            <input
              id="project-name"
              className="input"
              value={name}
              autoFocus
              autoComplete="off"
              placeholder={t.newProject.namePlaceholder}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "project-name-error" : undefined}
              onChange={(e) => {
                setName(e.target.value)
                setError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && isComposing(e)) e.preventDefault()
              }}
            />
            {error ? (
              <p id="project-name-error" className="field-error">
                {error}
              </p>
            ) : null}
          </div>
          <fieldset className="field">
            <legend className="field-label">{t.newProject.icon}</legend>
            <div className="icon-choices">
              {ICONS.map((i) => (
                <label key={i} className="icon-choice">
                  <input type="radio" name="project-icon" value={i} checked={emoji === i} onChange={() => setEmoji(i)} />
                  <span aria-hidden="true">{i}</span>
                  <span className="visually-hidden">{i}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="dialog-actions">
            <DialogClose className="button" type="button">
              {t.newProject.cancel}
            </DialogClose>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? t.newProject.creating : t.newProject.create}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
