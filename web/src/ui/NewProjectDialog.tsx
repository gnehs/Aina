import { Button, Dialog, DialogClose, Field, Form, Inline, Input, List, ListItem } from '@aina/ui'
import { isComposing } from '@ui-sdk/core'
import { useState } from 'react'
import { type SampleKind, sampleKinds } from '../../../server/src/core/starters'
import type { NodeId } from '../domain'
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
  const [adding, setAdding] = useState<SampleKind | null>(null)

  const reset = () => {
    setName('')
    setError(null)
    setBusy(false)
    setAdding(null)
  }

  const addSample = async (sample: SampleKind) => {
    if (adding || busy) return
    setAdding(sample)
    const made = await workspace.addSample(sample)
    setAdding(null)
    if (!made) return
    setPanel('newProject', false)
    setPanel('drawer', false)
    workspace.expand(`p:${made.projectId}`)
    navigate({ name: 'node', projectId: made.projectId, nodeId: made.nodeId as NodeId })
    notify(text.toast.created(text.newProject.sample[sample].name), { type: 'success' })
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
      <section className="samples" aria-label={text.newProject.samples}>
        <h3 className="samples-title">{text.newProject.samples}</h3>
        <List label={text.newProject.samples}>
          {sampleKinds.map((sample) => (
            <ListItem
              key={sample}
              title={text.newProject.sample[sample].name}
              meta={adding === sample ? text.newProject.addingSample : text.newProject.sample[sample].hint}
              onClick={() => void addSample(sample)}
            />
          ))}
        </List>
      </section>
    </Dialog>
  )
}
