import { AinaIcon, Button, IconButton, Inline } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { useId, useLayoutEffect, useState } from 'react'
import { type Column, nextColor, type OptionColor, optionColors } from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { GuardedDialog } from '../../GuardedDialog'
import type { ColumnOp, Preview } from './session'
import { type TableChoice, TableSelect } from './Toolbar'
import { keepComposing } from './values'

const t = text.database

/** Which table a column turned into a relation points at, or where a relation points instead. */
export function RelateDialog({
  column,
  targets,
  onClose,
  onRelate,
}: {
  column: Column | null
  targets: readonly TableChoice[]
  onClose: () => void
  onRelate: (column: Column, table: string) => void
}) {
  return (
    <Dialog presentation="auto" open={column !== null} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent className="aina-dialog">
        {column ? <RelateForm key={column.id} column={column} targets={targets} onRelate={onRelate} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function RelateForm({
  column,
  targets,
  onRelate,
}: Omit<Parameters<typeof RelateDialog>[0], 'column' | 'onClose'> & { column: Column }) {
  const [chosen, setChosen] = useState<string>()
  const table = chosen ?? (targets.find((c) => c.id === column.target) ?? targets[0])?.id ?? ''
  return (
    <form
      className="aina-form"
      onSubmit={(e) => {
        e.preventDefault()
        onRelate(column, table)
      }}
    >
      <div>
        <DialogTitle className="aina-dialog-title">{t.links.relateTitle(column.name)}</DialogTitle>
        <DialogDescription className="aina-dialog-description">{t.links.relateHint}</DialogDescription>
      </div>
      <TableSelect choices={targets} value={table} onChange={setChosen} />
      <Inline end>
        <DialogClose className="aina-button">{t.links.cancel}</DialogClose>
        <Button type="submit" variant="primary">
          {t.links.relate}
        </Button>
      </Inline>
    </form>
  )
}

export type Pending = {
  readonly column: Column
  readonly op: ColumnOp
  readonly preview: Preview
  /** They agreed once already, to numbers that were no longer true. */
  readonly again: boolean
}

const wording = ({ column, op }: Pending, lost: number) => {
  const c = t.confirm
  switch (op.op) {
    case 'retype':
      return { title: c.retypeTitle(column.name, t.types[op.type]), lost: c.lost(lost), submit: c.retype }
    case 'delete':
      return { title: c.deleteTitle(column.name), lost: c.lostDelete(lost), submit: c.delete }
    default:
      return { title: c.optionsTitle(column.name), lost: c.lostOptions(lost), submit: c.options }
  }
}

/** What a change to a column does to the values in it, before it happens. */
export function ConfirmChange({
  pending,
  busy,
  onCancel,
  onConfirm,
}: {
  pending: Pending | null
  busy: boolean
  onCancel: () => void
  onConfirm: (p: Pending) => void
}) {
  const c = t.confirm
  const effect = pending?.preview.effects[0]
  const words = pending && effect && wording(pending, effect.lost)
  const kept = effect ? effect.filled - effect.lost - effect.rewritten : 0
  return (
    <AlertDialog open={pending !== null} onOpenChange={(o) => (o ? undefined : onCancel())}>
      <AlertDialogBackdrop className="aina-backdrop" />
      <AlertDialogContent className="aina-dialog">
        {pending && effect && words ? (
          <>
            <AlertDialogTitle className="aina-dialog-title">{words.title}</AlertDialogTitle>
            <AlertDialogDescription className="aina-dialog-description">
              {[
                effect.lost ? words.lost : '',
                effect.rewritten ? c.rewritten(effect.rewritten) : '',
                kept > 0 ? c.kept(kept) : '',
              ].join('')}
            </AlertDialogDescription>
            {pending.again ? (
              <p className="db-again" role="status">
                {c.again}
              </p>
            ) : null}
            {effect.samples.length ? (
              <div className="db-samples">
                <p>{c.samples}</p>
                <ul>
                  {effect.samples.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="dialog-reassure">{c.restorePoint}</p>
            <Inline end>
              <AlertDialogClose className="aina-button">{c.cancel}</AlertDialogClose>
              <Button variant="primary" danger={effect.lost > 0} disabled={busy} onClick={() => onConfirm(pending)}>
                {words.submit}
              </Button>
            </Inline>
          </>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  )
}

type Draft = { readonly key: string; readonly from?: string; readonly name: string; readonly color: OptionColor }

export function OptionsDialog({
  column,
  onClose,
  onSave,
}: {
  column: Column | null
  onClose: () => void
  onSave: (column: Column, options: Extract<ColumnOp, { op: 'set_options' }>['options']) => void
}) {
  // What stays on screen while the dialog fades out.
  const [last, setLast] = useState(column)
  if (column && column !== last) setLast(column)
  return (
    <GuardedDialog
      title={last ? t.options.title(last.name) : ''}
      open={column !== null}
      onClose={onClose}
      onClosed={() => setLast(null)}
    >
      {(onDirty) =>
        last ? <OptionsForm key={last.id} column={last} onDirty={onDirty} onClose={onClose} onSave={onSave} /> : null
      }
    </GuardedDialog>
  )
}

function OptionsForm({
  column,
  onDirty,
  onClose,
  onSave,
}: Omit<Parameters<typeof OptionsDialog>[0], 'column'> & { column: Column; onDirty: (dirty: boolean) => void }) {
  const o = t.options
  const [began] = useState<readonly Draft[]>(() =>
    column.options.map((x) => ({ key: x.id, from: x.id, name: x.name, color: x.color })),
  )
  const [list, setList] = useState(began)
  const dirty = JSON.stringify(list) !== JSON.stringify(began)
  useLayoutEffect(() => onDirty(dirty), [dirty, onDirty])
  const [wrong, setWrong] = useState(false)
  const errorId = useId()
  const patch = (key: string, change: Partial<Draft>) => {
    setWrong(false)
    setList((now) => now.map((d) => (d.key === key ? { ...d, ...change } : d)))
  }
  const swap = (i: number, by: number) =>
    setList((now) => {
      const [a, b] = [now[i], now[i + by]]
      return a && b ? now.with(i, b).with(i + by, a) : now
    })
  return (
    <form
      className="aina-form"
      onSubmit={(e) => {
        e.preventDefault()
        const names = list.map((d) => d.name.trim())
        if (names.some((n) => n === '') || new Set(names).size < names.length) return setWrong(true)
        onSave(
          column,
          list.map((d) => ({ name: d.name.trim(), color: d.color, ...(d.from ? { from: d.from } : {}) })),
        )
      }}
    >
      <DialogDescription className="aina-dialog-description">{o.description}</DialogDescription>
      {list.length === 0 ? <p className="muted">{o.empty}</p> : null}
      <ul className="db-option-list">
        {list.map((d, i) => (
          <li key={d.key}>
            <span className="db-chip db-swatch" data-color={d.color} aria-hidden="true" />
            <input
              className="aina-input"
              {...noAutofill}
              aria-label={o.name(i + 1)}
              value={d.name}
              maxLength={100}
              // biome-ignore lint/a11y/noAutofocus: only a line the person just added is empty
              autoFocus={d.name === ''}
              onKeyDown={keepComposing}
              onChange={(e) => patch(d.key, { name: e.currentTarget.value })}
            />
            <select
              className="aina-input aina-select"
              aria-label={o.color(d.name)}
              value={d.color}
              onChange={(e) => patch(d.key, { color: optionColors.find((c) => c === e.currentTarget.value) ?? 'gray' })}
            >
              {optionColors.map((c) => (
                <option key={c} value={c}>
                  {t.colors[c]}
                </option>
              ))}
            </select>
            <IconButton label={o.up(d.name)} disabled={i === 0} onClick={() => swap(i, -1)}>
              <AinaIcon name="arrow-up" />
            </IconButton>
            <IconButton label={o.down(d.name)} disabled={i === list.length - 1} onClick={() => swap(i, 1)}>
              <AinaIcon name="arrow-down" />
            </IconButton>
            <IconButton label={o.remove(d.name)} onClick={() => setList(list.filter((x) => x.key !== d.key))}>
              <AinaIcon name="trash-bin-minimalistic" />
            </IconButton>
          </li>
        ))}
      </ul>
      {wrong ? (
        <p className="aina-error" id={errorId} role="alert">
          {o.duplicate}
        </p>
      ) : null}
      <Button
        className="db-start"
        small
        variant="subtle"
        onClick={() =>
          setList([
            ...list,
            { key: `new-${Date.now()}`, name: '', color: nextColor(list.map((d) => ({ ...d, id: d.key }))) },
          ])
        }
      >
        <AinaIcon name="add" />
        {o.add}
      </Button>
      <Inline end>
        <Button onClick={onClose}>{o.cancel}</Button>
        <Button type="submit" variant="primary">
          {o.save}
        </Button>
      </Inline>
    </form>
  )
}
