import { AinaIcon, Button } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { useEffect, useId, useRef, useState } from 'react'
import { text } from '../../text'
import { copyText } from '../clipboard'

export const grantRoles = ['view', 'use', 'develop'] as const
export type GrantRole = (typeof grantRoles)[number]
/** Days a token may last; null for one that does not expire. */
export const expiryChoices = [null, 7, 30, 90] as const

/**
 * What a username may be, as the server has it (server/src/core/schema.ts). The length is not in the pattern:
 * iCloud Passwords takes a field whose pattern allows “123456” but not “a” for a one-time code.
 */
export const usernameRule = { pattern: '[A-Za-z0-9][A-Za-z0-9._\\-]*', minLength: 2, maxLength: 32 } as const

/** A role picker with the spec's names. Where Aina draws the open list, it says what each role may do. */
export function RoleSelect({
  value,
  onChange,
  label,
  id,
  disabled,
}: {
  value: GrantRole
  onChange: (role: GrantRole) => void
  label?: string
  id?: string
  disabled?: boolean
}) {
  return (
    <select
      className="aina-input aina-select quiet-select"
      id={id}
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.currentTarget.value as GrantRole)}
    >
      {grantRoles.map((r) => (
        <option key={r} value={r} data-hint={text.roleHints[r]}>
          {text.roles[r]}
        </option>
      ))}
    </select>
  )
}

/**
 * A read-only value with a copy button. The field stays selectable, to copy by hand where the browser
 * refuses. The message beside the button is the live region, outside the button, so screen readers
 * announce it.
 */
export function CopyField({
  label,
  value,
  copyLabel,
  multiline = false,
  labelled = false,
}: {
  label: string
  value: string
  copyLabel: string
  multiline?: boolean
  /** What is beside it already says what the value is, to those who see it. */
  labelled?: boolean
}) {
  const id = useId()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    clearTimeout(timer.current)
    setState((await copyText(value)) === 'copied' ? 'copied' : 'failed')
    timer.current = setTimeout(() => setState('idle'), 2000)
  }
  const select = (e: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => e.currentTarget.select()
  return (
    <div className="copy-field">
      <label className={labelled ? 'visually-hidden' : 'aina-label'} htmlFor={id}>
        {label}
      </label>
      <div className="copy-row">
        {multiline ? (
          <textarea
            className="aina-input mono"
            {...noAutofill}
            id={id}
            value={value}
            readOnly
            rows={value.split('\n').length}
            onFocus={select}
          />
        ) : (
          <input className="aina-input mono" {...noAutofill} id={id} value={value} readOnly onFocus={select} />
        )}
        <Button data-copied={state === 'copied' || undefined} onClick={() => void copy()}>
          <AinaIcon name={state === 'copied' ? 'check' : 'copy'} />
          {copyLabel}
        </Button>
      </div>
      <span className="copy-status" role="status">
        {state === 'copied' ? text.agents.copied : state === 'failed' ? text.agents.copyFailed : ''}
      </span>
    </div>
  )
}

/** A yes/no question before something that is hard to take back. The safe answer has focus. */
export function Confirm({
  open,
  title,
  body,
  confirm,
  danger = false,
  onConfirm,
  onClose,
}: {
  open: boolean
  title: string
  body: string
  confirm: string
  danger?: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogBackdrop className="aina-backdrop" />
      <AlertDialogContent className="aina-dialog">
        <AlertDialogTitle className="aina-dialog-title">{title}</AlertDialogTitle>
        <AlertDialogDescription className="aina-dialog-description">{body}</AlertDialogDescription>
        <div className="aina-inline" data-end="">
          <AlertDialogClose className="aina-button" autoFocus>
            {text.share.cancel}
          </AlertDialogClose>
          <Button variant="primary" danger={danger} onClick={onConfirm}>
            {confirm}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
