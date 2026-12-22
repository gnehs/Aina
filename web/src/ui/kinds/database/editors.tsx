/**
 * Editing one cell. On a desktop, words, numbers and addresses are typed right in the cell; dates and
 * options open beside it. On touch screens every kind opens as a sheet with room to type. Whatever way
 * an editor closes, other than Escape, keeps what was entered.
 */
import { isComposing } from '@ui-sdk/core'
import {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
} from '@ui-sdk/react/calendar'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { Check, ChevronLeft, ChevronRight, ExternalLink, Plus, X } from 'lucide-react'
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  type CellValue,
  type Column,
  cellText,
  idsOf,
  type Option,
  optionNamed,
  readCell,
} from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { CellContent, Chip } from './values'

const t = text.database.edit

/** Where the editor was left: which way to go next. */
export type Leave = 'stay' | 'next' | 'previous'
export type Commit = (value: CellValue | null, leave: Leave) => void

/** Types whose value is typed as one piece of text. */
export const isTyped = (c: Column) => c.type === 'text' || c.type === 'number' || c.type === 'url'

const inputModeOf = (c: Column) => (c.type === 'number' ? 'decimal' : c.type === 'url' ? 'url' : 'text')

type TypedProps = {
  readonly column: Column
  readonly value: CellValue | null
  readonly onCommit: Commit
  readonly onCancel: () => void
  /** Closed with something the column cannot hold: said out loud, since it was not kept. */
  readonly onRefused: (typed: string, why: string) => void
}

/** Shared by the in-cell and the sheet editor: Enter saves, Shift+Enter breaks a line, Escape gives up. */
function useTyped({ column, value, onCommit, onCancel, onRefused }: TypedProps) {
  const [draft, setDraft] = useState(cellText(value ?? undefined, column))
  const [wrong, setWrong] = useState(false)
  const composing = useRef(false)
  const settled = useRef(false)
  const latest = useRef(draft)
  const [opened] = useState(draft)

  const finish = (leave: Leave, closing: boolean) => {
    if (settled.current) return
    const typed = latest.current
    const r = readCell(typed, column)
    if (!r.ok && !closing) return setWrong(true)
    settled.current = true
    if (r.ok) onCommit(r.value, leave)
    else {
      onRefused(typed, t.bad[column.type])
      onCancel()
    }
  }
  // The page can go away under the editor, when its project does, without the field losing focus first.
  const leaving = useRef(finish)
  useEffect(() => {
    leaving.current = finish
  })
  useEffect(
    () => () => {
      if (latest.current !== opened) leaving.current('stay', true)
    },
    [opened],
  )
  return {
    wrong,
    finish,
    field: {
      value: draft,
      'aria-invalid': wrong || undefined,
      inputMode: inputModeOf(column) as 'text' | 'decimal' | 'url',
      enterKeyHint: 'done' as const,
      autoCapitalize: 'off',
      spellCheck: false,
      onChange: (e: { currentTarget: { value: string } }) => {
        latest.current = e.currentTarget.value
        setDraft(e.currentTarget.value)
        setWrong(false)
      },
      onCompositionStart: () => {
        composing.current = true
      },
      onCompositionEnd: () => {
        composing.current = false
      },
      onKeyDown: (e: KeyboardEvent) => {
        // Enter, Escape and Tab belong to the input method while it is choosing characters.
        if (composing.current || isComposing(e)) return
        if (e.key === 'Enter' && !(e.shiftKey && column.type === 'text')) {
          e.preventDefault()
          finish('stay', false)
        } else if (e.key === 'Tab') {
          e.preventDefault()
          finish(e.shiftKey ? 'previous' : 'next', false)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          settled.current = true
          onCancel()
        }
      },
    },
  }
}

/** Typed in the cell itself; it grows downward over the rows below while there is more text than fits. */
export function CellInput(props: TypedProps) {
  const { field, finish, wrong } = useTyped(props)
  const ref = useRef<HTMLTextAreaElement>(null)
  const errorId = useId()
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  return (
    <div className="db-input" data-editor="">
      <textarea
        ref={ref}
        rows={1}
        aria-label={t.title(props.column.name)}
        aria-describedby={wrong ? errorId : undefined}
        {...field}
        onBlur={() => finish('stay', true)}
      />
      {wrong ? (
        <p className="db-input-error" id={errorId} role="alert">
          {t.bad[props.column.type]}
        </p>
      ) : null}
    </div>
  )
}

/** The same in a sheet, for touch. `closing` is set by the sheet when it goes away in any other way than these. */
export function TypedPanel(props: TypedProps & { closing: React.RefObject<(() => void) | null> }) {
  const { field, finish, wrong } = useTyped(props)
  const { column, value, closing } = props
  const id = useId()
  useEffect(() => {
    closing.current = () => finish('stay', true)
  })
  return (
    <form
      className="db-panel"
      data-editor=""
      onSubmit={(e) => {
        e.preventDefault()
        finish('stay', false)
      }}
    >
      {column.type === 'text' ? (
        <textarea id={id} className="input db-panel-text" rows={5} aria-label={t.title(column.name)} {...field} />
      ) : (
        <input id={id} className="input" aria-label={t.title(column.name)} {...field} />
      )}
      {wrong ? (
        <p className="field-error" role="alert">
          {t.bad[column.type]}
        </p>
      ) : null}
      <div className="db-panel-actions">
        {column.type === 'url' && typeof value === 'string' ? (
          <a className="button ghost" href={value} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={16} strokeWidth={1.75} aria-hidden="true" />
            {t.open}
          </a>
        ) : null}
        <button type="submit" className="button primary">
          {t.done}
        </button>
      </div>
    </form>
  )
}

/** All of what a cell holds, for someone who may read the table but not change it. */
export function FullCell({ column, value }: { column: Column; value: CellValue | null }) {
  return column.type === 'url' && typeof value === 'string' ? (
    <a className="db-full" href={value} target="_blank" rel="noopener noreferrer">
      {value}
    </a>
  ) : (
    <div className="db-full">
      <CellContent value={value ?? undefined} column={column} />
    </div>
  )
}

const today = () => {
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

type PanelProps = {
  readonly column: Column
  readonly value: CellValue | null
  /** Set while the panel is open: saves what is in it as it closes. */
  readonly closing: React.RefObject<(() => void) | null>
  readonly onCommit: Commit
}

export function DatePanel({ column, value, closing, onCommit }: PanelProps) {
  const start = typeof value === 'string' ? value : ''
  const [day, setDay] = useState(start.slice(0, 10))
  const [time, setTime] = useState(start.slice(11))
  const [timed, setTimed] = useState(start.length > 10)
  const [typed, setTyped] = useState<string | null>(null)
  const [wrong, setWrong] = useState(false)
  const id = useId()

  const whole = (d: string, on: boolean, at: string) => (d ? (on ? `${d}T${at || '09:00'}` : d) : null)
  const read = (words: string) => {
    const r = readCell(words, column)
    return r.ok && (r.value === null || typeof r.value === 'string') ? r.value : undefined
  }
  const settle = (leave: Leave, d = day) => {
    const given = typed === null ? undefined : read(typed)
    if (typed !== null && given === undefined) return setWrong(true)
    if (typeof given === 'string') return onCommit(given.length > 10 ? given : whole(given, timed, time), leave)
    onCommit(given === null ? null : whole(d, timed, time), leave)
  }
  useEffect(() => {
    closing.current = () => {
      const given = typed === null ? undefined : read(typed)
      onCommit(typeof given === 'string' && given.length > 10 ? given : whole(given ?? day, timed, time), 'stay')
    }
  })
  const onKeyDown = (e: KeyboardEvent) => {
    if (isComposing(e)) return
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
      e.preventDefault()
      settle('stay')
    }
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Enter in any of the fields saves
    <div className="db-panel db-date" data-editor="" onKeyDown={onKeyDown}>
      <div className="db-date-fields">
        <input
          className="input"
          aria-label={t.date}
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? `${id}-wrong` : undefined}
          placeholder="2026-04-01"
          inputMode="numeric"
          value={typed ?? day}
          onChange={(e) => {
            const words = e.currentTarget.value
            setTyped(words)
            setWrong(false)
            const d = read(words)
            if (typeof d === 'string') {
              setDay(d.slice(0, 10))
              if (d.length > 10) {
                setTimed(true)
                setTime(d.slice(11))
              }
            } else if (d === null) setDay('')
          }}
        />
        {timed ? (
          <input
            className="input db-time"
            type="time"
            aria-label={t.time}
            value={time || '09:00'}
            onChange={(e) => {
              setTime(e.currentTarget.value)
              if (typed !== null && read(typed)) setTyped(null)
            }}
          />
        ) : null}
      </div>
      {wrong ? (
        <p className="field-error" id={`${id}-wrong`} role="alert">
          {t.bad.date}
        </p>
      ) : null}
      <Calendar
        className="db-calendar"
        key={day.slice(0, 7)}
        value={day || null}
        locale="zh-TW"
        weekStartsOn={1}
        weekdayFormat="narrow"
        onValueChange={(v) => {
          if (typeof v !== 'string') return
          setDay(v)
          setTyped(null)
          setWrong(false)
          if (!timed) onCommit(v, 'stay')
        }}
      >
        <div className="db-calendar-head">
          <CalendarPrevious className="icon-button" aria-label={t.previousMonth}>
            <ChevronLeft size={16} aria-hidden="true" />
          </CalendarPrevious>
          <CalendarHeading className="db-calendar-title" />
          <CalendarNext className="icon-button" aria-label={t.nextMonth}>
            <ChevronRight size={16} aria-hidden="true" />
          </CalendarNext>
        </div>
        <CalendarGrid>
          <CalendarWeekdays>{(index) => <CalendarWeekday index={index} />}</CalendarWeekdays>
          <CalendarWeeks>
            {(cell) => (
              <CalendarDay className="db-day" value={cell.date}>
                {Number(cell.date.slice(8))}
              </CalendarDay>
            )}
          </CalendarWeeks>
        </CalendarGrid>
      </Calendar>
      <label className="db-check-line">
        <input
          type="checkbox"
          checked={timed}
          onChange={(e) => {
            setTimed(e.currentTarget.checked)
            if (e.currentTarget.checked && !day) setDay(today())
          }}
        />
        {t.withTime}
      </label>
      <div className="db-panel-actions">
        {day ? (
          <button type="button" className="button small ghost" onClick={() => onCommit(null, 'stay')}>
            {t.clear}
          </button>
        ) : null}
        <button
          type="button"
          className="button small"
          onClick={() => {
            setTyped(null)
            setDay(today())
            if (!timed) onCommit(today(), 'stay')
          }}
        >
          {t.today}
        </button>
        <button type="button" className="button small primary" onClick={() => settle('stay')}>
          {t.done}
        </button>
      </div>
    </div>
  )
}

/**
 * Picking options, and adding one that is not there yet by typing its name. A single choice saves and
 * closes at once; several are saved together when the list closes.
 */
export function ChoicePanel({
  column,
  value,
  closing,
  onCommit,
  onCancel,
  onCreate,
}: PanelProps & { onCancel: () => void; onCreate: (name: string) => Promise<Option | null> }) {
  const many = column.type === 'multi'
  const [picked, setPicked] = useState<readonly string[]>(value === null ? [] : idsOf(value))
  const [query, setQuery] = useState('')
  const name = query.trim()
  const chosen = picked.flatMap((id) => column.options.find((o) => o.id === id) ?? [])
  useEffect(() => {
    closing.current = many ? () => onCommit(picked.length ? picked : null, 'stay') : null
  })

  const toggle = (id: string) => {
    if (!many) return onCommit(id, 'stay')
    setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]))
    setQuery('')
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Tab goes on to the next cell, as in every other editor
    <div
      className="db-panel db-choice"
      data-editor=""
      onKeyDownCapture={(e) => {
        // The list would only clear what was typed; in a cell, Escape always means never mind.
        if (e.key !== 'Escape' || isComposing(e)) return
        e.preventDefault()
        e.stopPropagation()
        onCancel()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab' || isComposing(e)) return
        e.preventDefault()
        onCommit(many ? (picked.length ? picked : null) : value, e.shiftKey ? 'previous' : 'next')
      }}
    >
      {chosen.length ? (
        <ul className="db-picked">
          {chosen.map((o) => (
            <li key={o.id}>
              <Chip option={o} />
              <button
                type="button"
                className="db-unpick"
                aria-label={t.removeOption(o.name)}
                onClick={() => (many ? toggle(o.id) : onCommit(null, 'stay'))}
              >
                <X size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Command
        query={query}
        onQueryChange={setQuery}
        filter="contains"
        onAction={(v) => {
          if (!v.startsWith('new:')) return toggle(v)
          return onCreate(name).then((o) => {
            if (o) toggle(o.id)
          })
        }}
      >
        <CommandInput className="input" aria-label={t.search} placeholder={t.search} maxLength={100} />
        <CommandEmpty className="db-choice-empty">{column.options.length ? t.noMatch : t.noOptions}</CommandEmpty>
        <CommandList className="db-options" aria-label={column.name}>
          {column.options.map((o) => (
            <CommandItem key={o.id} value={o.id} label={o.name} className="db-option">
              <Chip option={o} />
              {picked.includes(o.id) ? (
                <>
                  <Check className="db-option-on" size={16} strokeWidth={2} aria-hidden="true" />
                  <span className="visually-hidden">{text.database.checked}</span>
                </>
              ) : null}
            </CommandItem>
          ))}
          {name && !optionNamed(column.options, name) ? (
            <CommandItem value={`new:${name}`} label={name} className="db-option db-option-new">
              <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
              {t.create(name)}
            </CommandItem>
          ) : null}
        </CommandList>
      </Command>
    </div>
  )
}
