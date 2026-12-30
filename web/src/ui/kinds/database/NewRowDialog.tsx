/**
 * Filling in a new row, one column under another, before there is a row: nothing is in the table until it is
 * handed in, and then all of it is one change. `RowDialog` is for a row that is there, and saves each cell.
 */
import { AinaIcon, Button, Checkbox, Field, Inline, Input, Textarea } from '@aina/ui'
import { DateInput } from '@aina/ui/date'
import { noAutofill } from '@aina/ui/no-autofill'
import { isComposing } from '@ui-sdk/core'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { type KeyboardEvent, type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  type CellValue,
  type Column,
  cellText,
  idsOf,
  type Option,
  type Ref,
  sameKind,
} from '../../../../../server/src/kinds/database/model'
import type { ProjectId } from '../../../domain'
import type { FileInfo } from '../../../state/files'
import { addUploads, whenUploaded } from '../../../state/uploads'
import { text } from '../../../text'
import { GuardedDialog } from '../../GuardedDialog'
import { useMediaQuery } from '../../hooks'
import { type Answer, type Answers, isRaw, missingIn, questionsOf, readAnswers, touched } from './answers'
import { type CellActions, CellPanel } from './CellPanel'
import type { Leave, OpenEditor } from './editing'
import { hasRoom, refOfFile } from './linked'
import type { CellFill } from './session'
import { CellContent, Chip } from './values'

const t = text.database
const f = t.form

/** A row being asked for, and what is filled in already. */
export type NewRow = { readonly start: Answers }

type Picked = ReadonlyMap<string, readonly Ref[]>

type FormProps = {
  readonly projectId: ProjectId
  readonly columns: readonly Column[]
  readonly editable: boolean
  readonly notice?: string | undefined
  /** Makes the row and says its id. `picked`: what the rows and files chosen for it are called. */
  readonly onAdd: (cells: readonly Omit<CellFill, 'rowId'>[], picked: Picked) => string
  /** A file that arrived after its row was made. */
  readonly onFile: (rowId: string, column: Column, file: FileInfo) => void
  readonly onCreateOption: (column: Column, name: string) => Promise<Option | null>
  readonly onPreview: CellActions['onPreview']
  readonly onRefused: (typed: string, why: string) => void
  readonly onClose: () => void
}

export function NewRowDialog({
  open,
  onClosed,
  finalFocus,
  onAdd,
  ...form
}: FormProps & {
  open: NewRow | null
  /** It has gone from the screen. `rowId`: the last row it added. */
  onClosed?: ((rowId: string | null) => void) | undefined
  finalFocus?: (() => HTMLElement | null) | undefined
}) {
  // What stays on screen while the dialog fades out.
  const [shown, setShown] = useState({ row: open, n: 0 })
  if (open && open !== shown.row) setShown({ row: open, n: shown.n + 1 })
  const added = useRef<string | null>(null)
  return (
    <GuardedDialog
      title={f.title}
      open={open !== null}
      onClose={form.onClose}
      onClosed={() => {
        setShown((now) => ({ ...now, row: null }))
        onClosed?.(added.current)
        added.current = null
      }}
      closeAsks
      className="db-form-dialog"
      finalFocus={finalFocus}
    >
      {(onDirty) =>
        shown.row ? (
          <RowForm
            key={shown.n}
            {...form}
            start={shown.row.start}
            onDirty={onDirty}
            onAdd={(cells, picked) => {
              added.current = onAdd(cells, picked)
              return added.current
            }}
          />
        ) : null
      }
    </GuardedDialog>
  )
}

/** What the keyboard goes to in a question: what is chosen in it, or the first there is. */
const controlIn = (question: Element | null | undefined) =>
  question?.querySelector<HTMLElement>('input:checked:not([type="checkbox"])') ??
  question?.querySelector<HTMLElement>('input, textarea, button')

function RowForm({
  projectId,
  start,
  columns,
  editable,
  notice,
  onDirty,
  onAdd,
  onFile,
  onCreateOption,
  onPreview,
  onRefused,
  onClose,
}: FormProps & { start: Answers; onDirty: (dirty: boolean) => void }) {
  const form = useRef<HTMLFormElement>(null)
  const panel = useRef<OpenEditor | null>(null)
  const questions = questionsOf(columns)

  const [answers, setAnswers] = useState(start)
  /** As `answers`, for what is handed in in the same moment as an open list is closed. */
  const latest = useRef(start)
  const [picked, setPicked] = useState<Picked>(new Map())
  /** What is wrong with an answer, by its column. */
  const [wrong, setWrong] = useState<ReadonlyMap<string, string>>(new Map())
  const [nothing, setNothing] = useState(false)
  const [made, setMade] = useState<{ readonly n: number; readonly name: string }>({ n: 0, name: '' })
  /** The row this round of answers becomes: files still on their way then go there. */
  const round = useRef<{ rowId: string | null }>({ rowId: null })
  const [coming, setComing] = useState<ReadonlyMap<string, number>>(new Map())

  const dirty = touched(answers, start) || [...coming.values()].some((n) => n > 0)
  useLayoutEffect(() => onDirty(dirty), [dirty, onDirty])

  const right = (id: string) => setWrong((now) => new Map([...now].filter(([other]) => other !== id)))
  const answer = (a: Answer) => {
    latest.current = new Map(latest.current).set(a.column.id, a)
    setAnswers(latest.current)
    setNothing(false)
    right(a.column.id)
  }
  const chosenIn = (column: Column): CellValue | null => {
    const a = latest.current.get(column.id)
    return a && 'value' in a && sameKind(a.column, column) ? a.value : null
  }
  const include = (column: Column, id: string) =>
    answer({ column, value: [...new Set([...idsOf(chosenIn(column) ?? []), id])] })
  const pick = (columnId: string, refs: readonly Ref[]) =>
    setPicked((now) => new Map(now).set(columnId, [...(now.get(columnId) ?? []), ...refs]))

  const upload = (column: Column, files: readonly File[]) => {
    if (!hasRoom(idsOf(chosenIn(column) ?? []).length + (coming.get(column.id) ?? 0), files.length)) return
    const here = round.current
    const count = (by: number) => setComing((now) => new Map(now).set(column.id, (now.get(column.id) ?? 0) + by))
    count(files.length)
    right(column.id)
    for (const id of addUploads(
      projectId,
      files.map((file) => ({ file, folder: '' })),
    )) {
      void whenUploaded(id).then((file) => {
        if (here === round.current) count(-1)
        if (!file) return
        if (here.rowId) return onFile(here.rowId, column, file)
        pick(column.id, [refOfFile(file)])
        include(column, file.id)
      })
    }
  }

  const questionAt = (id: string) => form.current?.querySelector(`[data-question="${CSS.escape(id)}"]`)
  /** The control of the question beside this one; after the last of them, the button that hands it in. */
  const beside = (id: string | undefined, by: 1 | -1) => {
    const at = questions.findIndex((c) => c.id === id) + by
    const next = questions[at]
    return next
      ? controlIn(questionAt(next.id))
      : at < 0
        ? null
        : form.current?.querySelector<HTMLElement>('[type="submit"]')
  }

  const submit = (again: boolean) => {
    if (round.current.rowId || !editable) return
    panel.current?.close()
    const { cells, wrong: unread } = readAnswers(latest.current, columns)
    const bad = new Set(unread)
    // A date typed halfway has no value, and only its field knows of it.
    for (const input of form.current?.querySelectorAll('input') ?? []) {
      const id = input.validity.badInput && input.closest<HTMLElement>('[data-question]')?.dataset.question
      if (id) bad.add(id)
    }
    const uploading = new Set([...coming].flatMap(([id, n]) => (n > 0 ? [id] : [])))
    const missing = new Set(missingIn(latest.current, columns, uploading))
    const first = questions.find((c) => bad.has(c.id) || missing.has(c.id))
    if (first) {
      const says = questions.flatMap((c): [string, string][] =>
        bad.has(c.id) ? [[c.id, t.edit.bad[c.type]]] : missing.has(c.id) ? [[c.id, f.missing]] : [],
      )
      setWrong(new Map(says))
      return controlIn(questionAt(first.id))?.focus()
    }
    if (!dirty && !touched(latest.current, start)) {
      setNothing(true)
      return controlIn(form.current)?.focus()
    }
    // Its column has gone while it was typed, and it was no value of that either.
    for (const id of bad) {
      const a = latest.current.get(id)
      if (a && 'raw' in a) onRefused(a.raw, t.edit.bad[a.column.type])
    }
    round.current.rowId = onAdd(cells, picked)
    if (!again) return onClose()
    const [title] = columns
    const name = cells.find((c) => c.column.id === title?.id)
    round.current = { rowId: null }
    latest.current = start
    setAnswers(start)
    setPicked(new Map())
    setComing(new Map())
    setWrong(new Map())
    setNothing(false)
    setMade({ n: made.n + 1, name: name?.value ? cellText(name.value, name.column).slice(0, 40) : '' })
  }
  useLayoutEffect(() => {
    if (!made.n) return
    controlIn(form.current)?.focus({ preventScroll: true })
    form.current?.closest('.aina-dialog')?.scrollTo({ top: 0 })
  }, [made.n])

  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    const target = e.target as HTMLElement
    if (e.key !== 'Enter' || e.defaultPrevented || isComposing(e)) return
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault()
      return submit(e.shiftKey)
    }
    if (!target.matches('input, textarea') || e.shiftKey || target.dataset.breaks !== undefined) return
    e.preventDefault()
    // An open list is inside its question. An Enter it had no use for is not one for the form.
    if (target.closest('.db-editor')) return
    beside(target.closest<HTMLElement>('[data-question]')?.dataset.question, 1)?.focus()
  }

  return (
    <form
      ref={form}
      className="aina-form db-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (e.target === form.current) submit(false)
      }}
      onKeyDown={onKeyDown}
    >
      <div className="db-form-said" role="status">
        {made.n ? (
          <p>
            <AinaIcon name="check-circle" />
            {f.added(made.name, made.n)}
          </p>
        ) : null}
      </div>
      {editable && !notice ? null : (
        <p className="db-row-notice" role="status">
          {editable ? notice : t.readOnly}
        </p>
      )}
      {questions.map((column, i) => {
        const refs = picked.get(column.id)
        const given = answers.get(column.id)
        const typed = given && 'raw' in given ? given.raw : ''
        const own = {
          column: refs ? { ...column, refs: [...(column.refs ?? []), ...refs] } : column,
          error: wrong.get(column.id),
        }
        return (
          <div key={`${made.n} ${column.id} ${column.type}`} data-question={column.id}>
            {column.type === 'date' ? (
              <DateQuestion {...own} typed={typed} onType={(raw) => answer({ column, raw })} />
            ) : isRaw(column) ? (
              <TypedQuestion {...own} title={i === 0} typed={typed} onType={(raw) => answer({ column, raw })} />
            ) : column.type === 'bool' ? (
              <Checkbox
                checked={chosenIn(column) === true}
                onChange={(e) => answer({ column, value: e.currentTarget.checked || null })}
              >
                {column.name}
              </Checkbox>
            ) : (
              <PickedQuestion
                {...own}
                projectId={projectId}
                value={chosenIn(column)}
                editor={panel}
                coming={coming.get(column.id) ?? 0}
                onValue={(value) => answer({ column, value })}
                onRefused={onRefused}
                beside={(by) => beside(column.id, by) ?? null}
                actions={{
                  onPick: pick,
                  onUpload: (files) => upload(column, files),
                  onPreview,
                  onCreate: (name) => onCreateOption(column, name),
                  onCreatedLate: (id) =>
                    column.type === 'multi' ? include(column, id) : answer({ column, value: id }),
                }}
              />
            )}
          </div>
        )
      })}
      {nothing ? (
        <p className="aina-error" role="alert">
          {f.nothing}
        </p>
      ) : null}
      <Inline end>
        <Button disabled={!editable} title={f.againKeys} onClick={() => submit(true)}>
          {f.again}
        </Button>
        <Button type="submit" variant="primary" disabled={!editable} title={f.submitKeys}>
          {f.submit}
        </Button>
      </Inline>
    </form>
  )
}

/** What a question asks for, and whether it can be left blank. */
const Asked = ({ column }: { column: Column }) => (
  <>
    <span>{column.name}</span>
    {column.required ? <span className="db-form-required">{f.required}</span> : null}
  </>
)

type QuestionProps = { readonly column: Column; readonly error: string | undefined }
type TypedProps = QuestionProps & { readonly typed: string; readonly onType: (raw: string) => void }

/** Holds what is typed by itself, for the reason said at `useTyped`. */
function TypedQuestion({ column, error, title, typed, onType }: TypedProps & { title: boolean }) {
  // A phone's Enter has no Shift to go with it, so there it breaks the line; a row's name has only one.
  const breaks = useMediaQuery('(pointer: coarse)') && !title
  const common = { autoCapitalize: 'off', spellCheck: false, defaultValue: typed } as const
  return (
    <Field label={<Asked column={column} />} error={error}>
      {column.type === 'text' ? (
        <Textarea
          {...common}
          autoComplete="off"
          rows={1}
          enterKeyHint={breaks ? 'enter' : 'next'}
          data-breaks={breaks ? '' : undefined}
          onChange={(e) => onType(e.currentTarget.value)}
        />
      ) : (
        <Input
          {...common}
          autoComplete="off"
          inputMode={column.type === 'number' ? 'decimal' : 'url'}
          enterKeyHint="next"
          onChange={(e) => onType(e.currentTarget.value)}
        />
      )}
    </Field>
  )
}

function DateQuestion({ column, error, typed, onType }: TypedProps) {
  const [timed, setTimed] = useState(typed.length > 10)
  return (
    <Field label={<Asked column={column} />} error={error}>
      <div className="db-form-date">
        <DateInput
          key={String(timed)}
          time={timed}
          defaultValue={typed}
          onChange={(e) => onType(e.currentTarget.value)}
        />
        <label className="db-check-line">
          <input
            type="checkbox"
            checked={timed}
            onChange={(e) => {
              const day = typed.slice(0, 10)
              setTimed(e.currentTarget.checked)
              onType(day && e.currentTarget.checked ? `${day}T09:00` : day)
            }}
          />
          {t.edit.withTime}
        </label>
      </div>
    </Field>
  )
}

/** Up to this many options are all in sight; more of them are looked for in a list. */
const IN_SIGHT = 8

type PanelProps = QuestionProps & {
  readonly projectId: ProjectId
  readonly value: CellValue | null
  readonly editor: RefObject<OpenEditor | null>
  readonly actions: CellActions
  readonly onValue: (value: CellValue | null) => void
  readonly onRefused: FormProps['onRefused']
  readonly beside: (by: 1 | -1) => HTMLElement | null
}

/** Options, rows and files: chosen from what there is. */
function PickedQuestion({ coming, ...props }: PanelProps & { coming: number }) {
  const { column, error, value, onValue } = props
  const id = useId()
  const label = `${id}-label`
  const wrong = error ? `${id}-wrong` : undefined
  const listed = column.type === 'select' || column.type === 'multi'
  const inSight = listed && column.options.length > 0 && column.options.length <= IN_SIGHT
  const chosen = value === null ? [] : idsOf(value)
  return (
    <fieldset className="aina-choices" aria-describedby={wrong}>
      <legend className="aina-label" id={label}>
        <Asked column={column} />
      </legend>
      {inSight ? (
        <div className="db-form-options">
          {column.options.map((o) => (
            <label key={o.id} className="db-form-option">
              <input
                {...noAutofill}
                type={column.type === 'select' ? 'radio' : 'checkbox'}
                className="aina-box"
                name={id}
                checked={chosen.includes(o.id)}
                onChange={(e) => {
                  if (column.type === 'select') return onValue(o.id)
                  onValue(e.currentTarget.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id))
                }}
              />
              <Chip option={o} />
            </label>
          ))}
          {column.type === 'select' && value !== null ? (
            <Button small variant="ghost" onClick={() => onValue(null)}>
              {t.edit.clear}
            </Button>
          ) : null}
          <PanelButton {...props} className="aina-button" label={label}>
            <AinaIcon name="add" />
            {t.options.add}
          </PanelButton>
        </div>
      ) : (
        <PanelButton {...props} className="aina-input db-form-pick" label={label}>
          {chosen.length ? (
            <CellContent value={value ?? undefined} column={column} />
          ) : (
            <span className="db-blank">{f.choose}</span>
          )}
          <AinaIcon name="alt-arrow-down" />
        </PanelButton>
      )}
      {coming > 0 ? (
        <p className="aina-hint" role="status">
          {f.uploading(coming)}
        </p>
      ) : null}
      {error ? (
        <p className="aina-error" id={wrong} role="alert">
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}

/** Opens the same list a cell of the table does. */
function PanelButton({
  className,
  label,
  children,
  beside,
  editor,
  onValue,
  error: _,
  ...panel
}: PanelProps & { className: string; label: string; children: ReactNode }) {
  const compact = useMediaQuery('(max-width: 640px), (pointer: coarse)')
  const [open, setOpen] = useState(false)
  const own = useId()
  const button = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLElement | null>(null)
  const go = (how: Leave) => {
    next.current = how === 'stay' ? null : beside(how === 'next' ? 1 : -1)
    setOpen(false)
  }
  return (
    <Popover
      open={open}
      presentation={compact ? 'sheet' : 'popover'}
      onOpenChange={(o, details) => {
        if (o) {
          next.current = null
          return setOpen(true)
        }
        if (details.reason === 'escape-key') editor.current?.drop()
        else editor.current?.close()
        setOpen(false)
      }}
    >
      <PopoverTrigger
        ref={button}
        id={own}
        type="button"
        className={className}
        aria-labelledby={`${label} ${own}`}
        {...(className === 'aina-button' ? { 'data-small': '', 'data-variant': 'ghost' } : {})}
      >
        {children}
      </PopoverTrigger>
      <PopoverContent
        className="aina-popover db-editor"
        align="start"
        sideOffset={4}
        initialFocus="input:not([type='file'])"
        finalFocus={() => next.current ?? button.current}
      >
        <PopoverTitle className={compact ? 'aina-popover-title' : 'visually-hidden'}>{panel.column.name}</PopoverTitle>
        <CellPanel
          {...panel}
          editable
          open={editor}
          onCommit={(value, how) => {
            onValue(value)
            go(how)
          }}
          onCancel={() => go('stay')}
        />
      </PopoverContent>
    </Popover>
  )
}
