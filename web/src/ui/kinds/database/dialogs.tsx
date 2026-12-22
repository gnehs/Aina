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
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { type Column, nextColor, type OptionColor, optionColors } from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import type { ColumnOp, Preview } from './session'
import { type DatabaseChoice, DatabaseSelect } from './Toolbar'
import { keepComposing } from './values'

const t = text.database

/** Which database a column turned into a relation points at, or where a relation points instead. */
export function RelateDialog({
  column,
  databases,
  onClose,
  onRelate,
}: {
  column: Column | null
  databases: readonly DatabaseChoice[]
  onClose: () => void
  onRelate: (column: Column, database: string) => void
}) {
  return (
    <Dialog open={column !== null} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog">
        {column ? <RelateForm key={column.id} column={column} databases={databases} onRelate={onRelate} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function RelateForm({
  column,
  databases,
  onRelate,
}: Omit<Parameters<typeof RelateDialog>[0], 'column' | 'onClose'> & { column: Column }) {
  const now = databases.find((d) => d.id === column.target) ?? databases[0]
  const [database, setDatabase] = useState(now?.id ?? '')
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault()
        onRelate(column, database)
      }}
    >
      <div>
        <DialogTitle className="dialog-title">{t.links.relateTitle(column.name)}</DialogTitle>
        <DialogDescription className="dialog-description">{t.links.relateHint}</DialogDescription>
      </div>
      <DatabaseSelect databases={databases} value={database} onChange={setDatabase} />
      <div className="dialog-actions">
        <DialogClose className="button">{t.links.cancel}</DialogClose>
        <button type="submit" className="button primary">
          {t.links.relate}
        </button>
      </div>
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
      <AlertDialogBackdrop className="dialog-backdrop" />
      <AlertDialogContent className="dialog confirm">
        {pending && effect && words ? (
          <>
            <AlertDialogTitle className="dialog-title">{words.title}</AlertDialogTitle>
            <AlertDialogDescription className="dialog-description">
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
            <div className="dialog-actions">
              <AlertDialogClose className="button">{c.cancel}</AlertDialogClose>
              <button
                type="button"
                className={effect.lost ? 'button db-danger' : 'button primary'}
                disabled={busy}
                onClick={() => onConfirm(pending)}
              >
                {words.submit}
              </button>
            </div>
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
  return (
    <Dialog open={column !== null} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog">
        {column ? <OptionsForm key={column.id} column={column} onSave={onSave} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function OptionsForm({ column, onSave }: { column: Column; onSave: Parameters<typeof OptionsDialog>[0]['onSave'] }) {
  const o = t.options
  const [list, setList] = useState<readonly Draft[]>(() =>
    column.options.map((x) => ({ key: x.id, from: x.id, name: x.name, color: x.color })),
  )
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
      className="form"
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
      <div>
        <DialogTitle className="dialog-title">{o.title(column.name)}</DialogTitle>
        <DialogDescription className="dialog-description">{o.description}</DialogDescription>
      </div>
      {list.length === 0 ? <p className="muted">{o.empty}</p> : null}
      <ul className="db-option-list">
        {list.map((d, i) => (
          <li key={d.key}>
            <span className="db-chip db-swatch" data-color={d.color} aria-hidden="true" />
            <input
              className="input"
              aria-label={o.name(i + 1)}
              value={d.name}
              maxLength={100}
              // biome-ignore lint/a11y/noAutofocus: only a line the person just added is empty
              autoFocus={d.name === ''}
              onKeyDown={keepComposing}
              onChange={(e) => patch(d.key, { name: e.currentTarget.value })}
            />
            <select
              className="input select"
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
            <button
              type="button"
              className="icon-button"
              aria-label={o.up(d.name)}
              disabled={i === 0}
              onClick={() => swap(i, -1)}
            >
              <ArrowUp size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={o.down(d.name)}
              disabled={i === list.length - 1}
              onClick={() => swap(i, 1)}
            >
              <ArrowDown size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={o.remove(d.name)}
              onClick={() => setList(list.filter((x) => x.key !== d.key))}
            >
              <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {wrong ? (
        <p className="field-error" id={errorId} role="alert">
          {o.duplicate}
        </p>
      ) : null}
      <button
        type="button"
        className="button small subtle db-start"
        onClick={() =>
          setList([
            ...list,
            { key: `new-${Date.now()}`, name: '', color: nextColor(list.map((d) => ({ ...d, id: d.key }))) },
          ])
        }
      >
        <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
        {o.add}
      </button>
      <div className="dialog-actions">
        <DialogClose className="button">{o.cancel}</DialogClose>
        <button type="submit" className="button primary">
          {o.save}
        </button>
      </div>
    </form>
  )
}
