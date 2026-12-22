import { Button, Dialog, DialogClose, Field, Form, Inline, Input } from '@aina/ui'
import { isComposing } from '@ui-sdk/core'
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
    <Dialog
      open={open}
      onOpenChange={(o) => setPanel('newProject', o)}
      onClosed={reset}
      title={text.newProject.title}
      description={text.newProject.description}
    >
      <Form noValidate onSubmit={submit}>
        <Field label={text.newProject.name} error={error}>
          <Input
            value={name}
            autoComplete="off"
            placeholder={text.newProject.namePlaceholder}
            onChange={(e) => {
              setName(e.currentTarget.value)
              setError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
            }}
          />
        </Field>
        <Inline end>
          <DialogClose>{text.newProject.cancel}</DialogClose>
          <Button type="submit" variant="primary" busy={busy}>
            {busy ? text.newProject.creating : text.newProject.create}
          </Button>
        </Inline>
      </Form>
    </Dialog>
  )
}
