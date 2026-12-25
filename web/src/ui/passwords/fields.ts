import { type FormEvent, useId, useState } from 'react'
import { failureOf, reportFailure } from '../../state/feedback'

/** The sites as they were typed, one by one. */
export const sitesOf = (typed: string) => typed.split(/[\s,，、;；]+/).filter(Boolean)

/** A form that is sent once at a time, and takes what the server says is wrong back to its field. */
export function useFields(
  send: (form: FormData) => Promise<void>,
  /** Which input, by its name, is about what the server points at. */
  inputOf: (path: string) => string = (path) => path.split('.')[0] ?? '',
) {
  const id = useId()
  const [problem, setProblem] = useState<{ field: string; message: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    setBusy(true)
    setProblem(null)
    try {
      await send(new FormData(form))
    } catch (error) {
      setBusy(false)
      const failure = failureOf(error)
      const issue = failure.code === 'invalid' ? failure.issues?.[0] : undefined
      const name = issue ? inputOf(issue.path) : ''
      const field = issue && form.elements.namedItem(name)
      // `fields` is all of them together, which has no one input.
      if (!issue || !(field instanceof HTMLElement || name === 'fields')) return reportFailure(error)
      setProblem({ field: name, message: issue.message })
      if (field instanceof HTMLElement) requestAnimationFrame(() => field.focus())
    }
  }
  return {
    id,
    busy,
    submit: (e: FormEvent<HTMLFormElement>) => void submit(e),
    /** `hinted`: a line under the field says more about it, with the id `<name>-hint`. */
    field: (name: string, hinted = false) => ({
      id: `${id}-${name}`,
      name,
      'aria-invalid': problem?.field === name || undefined,
      'aria-describedby':
        [problem?.field === name && `${id}-problem`, hinted && `${id}-${name}-hint`].filter(Boolean).join(' ') ||
        undefined,
    }),
    wrong: (name: string) => (problem?.field === name ? { id: `${id}-problem`, message: problem.message } : null),
  }
}
