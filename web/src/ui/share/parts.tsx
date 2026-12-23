import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Check, Copy } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { can, type Project } from '../../domain'
import { text } from '../../text'
import { copyText } from '../clipboard'

export const grantRoles = ['view', 'use', 'develop'] as const
export type GrantRole = (typeof grantRoles)[number]
/** The highest role an agent can be given in a project: the person's own, and never above develop. */
export const maxRoleIn = (p: Project): GrantRole => (can(p, 'develop') ? 'develop' : can(p, 'use') ? 'use' : 'view')
/** Days a token may last; null for one that does not expire. */
export const expiryChoices = [null, 7, 30, 90] as const

/** A role picker with the spec's names; the hint says what each role may do. */
export function RoleSelect({
  value,
  onChange,
  label,
  id,
  disabled,
  max = 'develop',
}: {
  value: GrantRole
  onChange: (role: GrantRole) => void
  label?: string
  id?: string
  disabled?: boolean
  /** The highest role offered: an agent can never be given more than its person holds. */
  max?: GrantRole
}) {
  const offered = grantRoles.slice(0, grantRoles.indexOf(max) + 1)
  return (
    <select
      className="input select role-select"
      id={id}
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.currentTarget.value as GrantRole)}
    >
      {offered.map((r) => (
        <option key={r} value={r}>
          {text.roles[r]}：{text.roleHints[r]}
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
      <label className={labelled ? 'visually-hidden' : 'field-label'} htmlFor={id}>
        {label}
      </label>
      <div className="copy-row">
        {multiline ? (
          <textarea
            className="input mono"
            id={id}
            value={value}
            readOnly
            rows={value.split('\n').length}
            onFocus={select}
          />
        ) : (
          <input className="input mono" id={id} value={value} readOnly onFocus={select} />
        )}
        <button
          type="button"
          className="button"
          data-copied={state === 'copied' || undefined}
          onClick={() => void copy()}
        >
          {state === 'copied' ? (
            <Check size={15} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Copy size={15} strokeWidth={1.75} aria-hidden="true" />
          )}
          {copyLabel}
        </button>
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
      <AlertDialogBackdrop className="dialog-backdrop" />
      <AlertDialogContent className="dialog confirm">
        <AlertDialogTitle className="dialog-title">{title}</AlertDialogTitle>
        <AlertDialogDescription className="dialog-description">{body}</AlertDialogDescription>
        <div className="dialog-actions">
          <AlertDialogClose className="button" autoFocus>
            {text.share.cancel}
          </AlertDialogClose>
          <button type="button" className={danger ? 'button danger' : 'button primary'} onClick={onConfirm}>
            {confirm}
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
