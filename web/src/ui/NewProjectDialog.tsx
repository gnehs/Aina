import { isComposing } from '@ui-sdk/core'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { useState } from 'react'
import { notify } from '../state/feedback'
import { navigate } from '../state/router'
import { workspace } from '../state/workspace'
import { text } from '../text'
import { setPanel, usePanel } from './overlays'

export default function NewProjectDialog() {
  const open = usePanel('newProject')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const reset = () => {
    setName('')
    setError(null)
    setBusy(false)
  }

  const submit = async () => {
    if (!name.trim()) {
      setError(text.newProject.nameRequired)
      return
    }
    setBusy(true)
    const project = await workspace.createProject(name.trim())
    setBusy(false)
    if (!project) return
    setPanel('newProject', false)
    setPanel('drawer', false)
    workspace.expand(`p:${project.id}`)
    navigate({ name: 'project', projectId: project.id })
    notify(text.toast.created(project.name), { type: 'success' })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => setPanel('newProject', o)} onOpenChangeComplete={(o) => !o && reset()}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog">
        <DialogTitle className="dialog-title">{text.newProject.title}</DialogTitle>
        <DialogDescription className="dialog-description">{text.newProject.description}</DialogDescription>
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
              {text.newProject.name}
            </label>
            <input
              id="project-name"
              className="input"
              value={name}
              autoComplete="off"
              placeholder={text.newProject.namePlaceholder}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'project-name-error' : undefined}
              onChange={(e) => {
                setName(e.target.value)
                setError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
              }}
            />
            {error ? (
              <p id="project-name-error" className="field-error">
                {error}
              </p>
            ) : null}
          </div>
          <div className="dialog-actions">
            <DialogClose className="button" type="button">
              {text.newProject.cancel}
            </DialogClose>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? text.newProject.creating : text.newProject.create}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
