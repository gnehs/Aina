import { Button, Field, Form, Inline, Input } from '@aina/ui'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { useState } from 'react'
import { isNameOf } from '../../../../server/src/core/lifecycle'
import { api } from '../../api/client'
import type { Project } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { getRoute, navigate, projectOfRoute } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { changeLifecycle } from '../sidebar/RowMenu'

/**
 * Only an archived project can go, and only by its name. One in use is told that first, with the way to
 * archive it; the question that follows is the same.
 */
export default function DeleteProject({
  project,
  open,
  onOpenChange,
}: {
  project: Project
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [archiving, setArchiving] = useState(false)
  const archived = project.lifecycle === 'retired'
  const archive = async () => {
    setArchiving(true)
    await changeLifecycle(project, 'retired')
    setArchiving(false)
  }
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogBackdrop className="aina-backdrop" />
      <AlertDialogContent className="aina-dialog" initialFocus={archived ? 'input' : 'button'}>
        <AlertDialogTitle className="aina-dialog-title">{text.share.deleteAsk(project.name)}</AlertDialogTitle>
        <AlertDialogDescription className="aina-dialog-description">
          {archived ? text.share.deleteWhat : text.share.deleteArchiveFirst}
        </AlertDialogDescription>
        {archived ? (
          <>
            <ul className="delete-list">
              {text.share.deleteList.map((what) => (
                <li key={what}>{what}</li>
              ))}
            </ul>
            <TypeName project={project} onDeleted={() => onOpenChange(false)} />
          </>
        ) : (
          <Inline end>
            <AlertDialogClose className="aina-button">{text.share.cancel}</AlertDialogClose>
            <Button busy={archiving} onClick={() => void archive()}>
              {text.projectMenu.retire}
            </Button>
          </Inline>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}

function TypeName({ project, onDeleted }: { project: Project; onDeleted: () => void }) {
  const [wrong, setWrong] = useState(false)
  const [busy, setBusy] = useState(false)

  const submit = async (form: FormData, formEl: HTMLFormElement) => {
    const name = String(form.get('name') ?? '')
    if (!isNameOf(name, project.name)) {
      setWrong(true)
      formEl.querySelector<HTMLInputElement>('[name=name]')?.focus()
      return
    }
    setBusy(true)
    try {
      await api.call('projects.delete', { projectId: project.id, name })
      onDeleted()
      // Its menu is there from any page; only one of its own has nothing left to show.
      const at = getRoute()
      if (projectOfRoute(at) === project.id) navigate({ name: 'home' }, { replace: true })
      notify(text.share.deleted(project.name), { type: 'success' })
      await workspace.refreshProjects()
    } catch (error) {
      reportFailure(error)
      setBusy(false)
    }
  }

  return (
    <Form onSubmit={submit} noValidate>
      <Field label={text.share.deleteType(project.name)} error={wrong ? text.share.deleteMismatch : null}>
        {/* It may replace the step that asked for archiving, under a dialog already open. */}
        <Input
          autoFocus
          name="name"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          onChange={() => setWrong(false)}
        />
      </Field>
      <Inline end>
        <AlertDialogClose className="aina-button" disabled={busy}>
          {text.share.cancel}
        </AlertDialogClose>
        <Button type="submit" variant="primary" danger disabled={busy}>
          {busy ? text.share.deleting : text.share.deleteConfirm}
        </Button>
      </Inline>
    </Form>
  )
}
