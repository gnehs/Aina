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
import { navigate } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { SettingRow } from '../parts'
import { changeLifecycle } from '../sidebar/RowMenu'

/** Last in the project's settings, for its owner. Only an archived project can go, and only by its name. */
export function DeleteProject({ project, onDeleted }: { project: Project; onDeleted: () => void }) {
  const [open, setOpen] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const archived = project.lifecycle === 'retired'
  const press = async () => {
    if (archived) return setOpen(true)
    setArchiving(true)
    await changeLifecycle(project, 'retired')
    setArchiving(false)
  }
  const label = archived ? text.share.deleteOpen : text.projectMenu.retire
  return (
    <section aria-label={text.share.deleteTitle}>
      <SettingRow
        title={text.share.deleteTitle}
        hint={archived ? text.share.deleteLead : text.share.deleteArchiveFirst}
      >
        {(tied) => (
          <Button {...tied} aria-label={label} danger={archived} busy={archiving} onClick={() => void press()}>
            {label}
          </Button>
        )}
      </SettingRow>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogBackdrop className="aina-backdrop" />
        <AlertDialogContent className="aina-dialog" initialFocus="input">
          <AlertDialogTitle className="aina-dialog-title">{text.share.deleteAsk(project.name)}</AlertDialogTitle>
          <AlertDialogDescription className="aina-dialog-description">{text.share.deleteWhat}</AlertDialogDescription>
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
      navigate({ name: 'home' }, { replace: true })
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
        <Input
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
