import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { type FormEvent, useId, useState } from 'react'
import { isNameOf } from '../../../../server/src/core/lifecycle'
import { api } from '../../api/client'
import type { Project } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { navigate } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'

/** Last in the project's settings, for its owner. Only an archived project can go, and only by its name. */
export function DeleteProject({ project, onDeleted }: { project: Project; onDeleted: () => void }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const archived = project.lifecycle === 'retired'
  return (
    <section className="share-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="share-title">
        {text.share.deleteTitle}
      </h2>
      <div className="share-delete">
        <p className="field-hint">{archived ? text.share.deleteLead : text.share.deleteArchiveFirst}</p>
        {archived ? (
          <button type="button" className="button small danger" onClick={() => setOpen(true)}>
            {text.share.deleteOpen}
          </button>
        ) : null}
      </div>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogBackdrop className="dialog-backdrop" />
        <AlertDialogContent className="dialog confirm" initialFocus="input">
          <AlertDialogTitle className="dialog-title">{text.share.deleteAsk(project.name)}</AlertDialogTitle>
          <AlertDialogDescription className="dialog-description">{text.share.deleteWhat}</AlertDialogDescription>
          <ul className="delete-list">
            {text.share.deleteList.map((what) => (
              <li key={what}>{what}</li>
            ))}
          </ul>
          <TypeName project={project} onDeleted={onDeleted} />
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

function TypeName({ project, onDeleted }: { project: Project; onDeleted: () => void }) {
  const id = useId()
  const [wrong, setWrong] = useState(false)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const input = e.currentTarget.elements.namedItem('name') as HTMLInputElement
    if (!isNameOf(input.value, project.name)) {
      setWrong(true)
      input.focus()
      return
    }
    setBusy(true)
    try {
      await api.call('projects.delete', { projectId: project.id, name: input.value })
      onDeleted()
      navigate({ name: 'home' }, { replace: true })
      notify(text.share.deleted(project.name), { type: 'success' })
      await workspace.refreshProjects()
    } catch (error) {
      reportFailure(error)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      <div className="field">
        <label className="field-label" htmlFor={id}>
          {text.share.deleteType(project.name)}
        </label>
        <input
          className="input"
          id={id}
          name="name"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          aria-invalid={wrong || undefined}
          aria-describedby={`${id}-wrong`}
          onChange={() => setWrong(false)}
        />
        <p className="field-error" id={`${id}-wrong`} role="alert">
          {wrong ? text.share.deleteMismatch : null}
        </p>
      </div>
      <div className="dialog-actions">
        <AlertDialogClose className="button" disabled={busy}>
          {text.share.cancel}
        </AlertDialogClose>
        <button type="submit" className="button danger" disabled={busy}>
          {busy ? text.share.deleting : text.share.deleteConfirm}
        </button>
      </div>
    </form>
  )
}
