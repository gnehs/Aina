import { AinaIcon, Button, Form, IconButton, Input, Loading, Menu } from '@aina/ui'
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { SettingRow } from '../parts'

/**
 * Reads what a part of a page shows, once and again whenever `read` is another one. `read` keeps what it
 * got itself; it is null while there is nothing to read for. Until it got something, `Reading` stands in its place and says so when it could not be read;
 * after that, what is on the page stays and a notice says that it is no longer the latest.
 */
export function useReading(read: (() => Promise<void>) | null) {
  const [failed, setFailed] = useState(false)
  const had = useRef(false)
  const again = useCallback(async () => {
    if (!read) return
    setFailed(false)
    try {
      await read()
      had.current = true
    } catch (error) {
      const { code } = failureOf(error)
      if (code !== 'network' && code !== 'internal') reportFailure(error)
      else if (had.current) notify(text.settings.unread, { type: 'error' })
      setFailed(true)
    }
  }, [read])
  useEffect(() => {
    void again()
  }, [again])
  return { failed, again }
}
export type Reads = ReturnType<typeof useReading>

/** Stands where something will be once it is read. */
export function Reading({ of }: { of: Reads }) {
  if (!of.failed) return <Loading of="list">{text.main.loading}</Loading>
  return (
    <div className="settings-unread">
      <p role="alert">{text.settings.unread}</p>
      <Button small onClick={() => void of.again()}>
        {text.settings.readAgain}
      </Button>
    </div>
  )
}

/** A part of a settings page. Without a title it is the first thing on the page, whose title is above it. */
export function Section({
  title,
  label,
  lead,
  action,
  children,
}: {
  title?: ReactNode
  /** Its name for who cannot see that it is the first or the only one. */
  label?: string
  lead?: ReactNode
  /** What starts something new here. It stands at the end of the title. */
  action?: ReactNode
  children?: ReactNode
}) {
  const id = useId()
  return (
    <section
      className="settings-section"
      aria-labelledby={title ? id : undefined}
      aria-label={title ? undefined : label}
    >
      {title || lead || action ? (
        <div className="settings-section-head">
          <div>
            {title ? <h3 id={id}>{title}</h3> : null}
            {lead ? <p>{lead}</p> : null}
          </div>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  )
}

/** What else can be done to one thing in a list, behind three dots at the end of its row. */
export function MoreMenu({ label, id, children }: { label: string; id?: string; children: ReactNode }) {
  return (
    <Menu
      trigger={
        <IconButton label={label} id={id}>
          <AinaIcon name="menu-dots" />
        </IconButton>
      }
    >
      {children}
    </Menu>
  )
}

/** A setting in words. The button that keeps it is there once it says something else. */
export function EditRow({
  title,
  hint,
  value,
  maxLength,
  autoComplete = 'off',
  onSave,
}: {
  title: string
  hint?: ReactNode
  value: string
  maxLength: number
  autoComplete?: string
  onSave: (value: string) => Promise<unknown>
}) {
  const [draft, setDraft] = useState(value)
  const [refused, setRefused] = useState<string | null>(null)
  useEffect(() => setDraft(value), [value])
  const save = async () => {
    setRefused(null)
    try {
      await onSave(draft.trim())
    } catch (error) {
      const failure = failureOf(error)
      if (failure.code === 'invalid') setRefused(failure.issues.map((i) => i.message).join('；') || failure.message)
      else reportFailure(error)
    }
  }
  return (
    <SettingRow title={title} hint={hint}>
      {(tied) => (
        <Form className="setting-edit" onSubmit={save}>
          <div>
            <Input
              {...tied}
              value={draft}
              maxLength={maxLength}
              autoComplete={autoComplete}
              required
              aria-invalid={refused !== null || undefined}
              aria-errormessage={refused ? `${tied.id}-error` : undefined}
              onChange={(e) => {
                setRefused(null)
                setDraft(e.currentTarget.value)
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Escape' || draft === value) return
                // The dialog around it stays open.
                e.preventDefault()
                e.stopPropagation()
                setDraft(value)
              }}
            />
            {draft === value ? null : <Button type="submit">{text.settings.save}</Button>}
          </div>
          <p className="aina-error" id={`${tied.id}-error`} role="alert">
            {refused}
          </p>
        </Form>
      )}
    </SettingRow>
  )
}
