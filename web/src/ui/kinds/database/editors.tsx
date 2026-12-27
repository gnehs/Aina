import { AinaIcon, Button, ButtonLink } from '@aina/ui'
/**
 * Editing one cell. On a desktop, words, numbers and addresses are typed right in the cell; dates and
 * options open beside it. On touch screens every kind opens as a sheet with room to type. Whatever way
 * an editor closes, other than Escape, keeps what was entered.
 */
import { DateCalendar, TimeField } from '@aina/ui/date'
import { noAutofill } from '@aina/ui/no-autofill'
import { isComposing } from '@ui-sdk/core'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  type CellValue,
  type Column,
  cellText,
  idsOf,
  type Option,
  optionNamed,
  readCell,
  sameValue,
} from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { inYear, today } from './dates'
import { type EditorProps, useEditing } from './editing'
import { CellContent, Chip } from './values'

const t = text.database.edit

/** Types whose value is typed as one piece of text. */
export const isTyped = (c: Column) => c.type === 'text' || c.type === 'number' || c.type === 'url'

const inputModeOf = (c: Column) => (c.type === 'number' ? 'decimal' : c.type === 'url' ? 'url' : 'text')

/**
 * Shared by the in-cell and the sheet editor: Enter saves, Shift+Enter breaks a line, Escape gives up.
 *
 * The field itself holds what is typed. Given a `value`, React writes that back whenever it draws, also when rows
 * arrive between the browser putting a character in and React hearing of it, and what was typed is gone.
 */
function useTyped(props: EditorProps) {
  const { column, value } = props
  const composing = useRef(false)
  const [opened] = useState(() => cellText(value ?? undefined, column))
  const latest = useRef(opened)
  const { wrong, setWrong, cancel, finish } = useEditing(props, {
    touched: () => latest.current !== opened,
    entered() {
      const r = readCell(latest.current, column)
      return r.ok ? { value: r.value } : { unreadable: latest.current }
    },
  })
  return {
    wrong,
    finish,
    field: {
      defaultValue: opened,
      'aria-invalid': wrong || undefined,
      inputMode: inputModeOf(column) as 'text' | 'decimal' | 'url',
      enterKeyHint: 'done' as const,
      autoCapitalize: 'off',
      spellCheck: false,
      onChange: (e: { currentTarget: { value: string } }) => {
        latest.current = e.currentTarget.value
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
          cancel()
        }
      },
    },
  }
}

/** Typed in the cell itself; it grows downward over the rows below while there is more text than fits. */
export function CellInput(props: EditorProps) {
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
        {...noAutofill}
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

/** The same in a sheet, for touch. */
export function TypedPanel(props: EditorProps) {
  const { field, finish, wrong } = useTyped(props)
  const { column, value } = props
  const id = useId()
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
        <textarea
          id={id}
          className="aina-input db-panel-text"
          {...noAutofill}
          rows={5}
          aria-label={t.title(column.name)}
          {...field}
        />
      ) : (
        <input id={id} className="aina-input" {...noAutofill} aria-label={t.title(column.name)} {...field} />
      )}
      {wrong ? (
        <p className="aina-error" role="alert">
          {t.bad[column.type]}
        </p>
      ) : null}
      <div className="db-panel-actions">
        {column.type === 'url' && typeof value === 'string' ? (
          <ButtonLink variant="ghost" href={value} target="_blank" rel="noopener noreferrer">
            <AinaIcon name="square-top-down" />
            {t.open}
          </ButtonLink>
        ) : null}
        <Button type="submit" variant="primary">
          {t.done}
        </Button>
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

export function DatePanel(props: EditorProps) {
  const { column, value } = props
  const start = typeof value === 'string' ? value : ''
  const [day, setDay] = useState(start.slice(0, 10))
  const [time, setTime] = useState(start.slice(11))
  const [timed, setTimed] = useState(start.length > 10)
  const [typed, setTyped] = useState<string | null>(null)
  /** Holds what is typed by itself, as in `useTyped`. */
  const field = useRef<HTMLInputElement>(null)
  const id = useId()

  const whole = (d: string, on: boolean, at: string) => (d ? (on ? `${d}T${at || '09:00'}` : d) : null)
  const read = (words: string) => {
    const r = readCell(inYear(words, day.slice(0, 4) || new Date().getFullYear()), column)
    return r.ok && (r.value === null || typeof r.value === 'string') ? r.value : undefined
  }
  const { wrong, setWrong, commit, finish } = useEditing(props, {
    touched: () => typed !== null || whole(day, timed, time) !== value,
    entered() {
      if (typed === null) return { value: whole(day, timed, time) }
      const given = read(typed)
      if (given === undefined) return { unreadable: typed }
      return { value: given && given.length > 10 ? given : whole(given ?? '', timed, time) }
    },
  })
  /** The day as something other than typing it says, in place of what was typed. */
  const put = (d: string) => {
    setDay(d)
    setTyped(null)
    if (field.current) field.current.value = d
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (isComposing(e)) return
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
      e.preventDefault()
      finish('stay', false)
    }
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Enter in any of the fields saves
    <div className="db-panel db-date" data-editor="" onKeyDown={onKeyDown}>
      <div className="db-date-fields">
        <input
          ref={field}
          className="aina-input"
          {...noAutofill}
          aria-label={t.date}
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? `${id}-wrong` : undefined}
          placeholder="2026-04-01"
          inputMode="numeric"
          defaultValue={day}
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
          <TimeField
            boxClassName="db-time"
            aria-label={t.time}
            value={time || '09:00'}
            onChange={(e) => {
              setTime(e.currentTarget.value)
              if (typed !== null && read(typed)) put(day)
            }}
          />
        ) : null}
      </div>
      {wrong ? (
        <p className="aina-error" id={`${id}-wrong`} role="alert">
          {t.bad.date}
        </p>
      ) : null}
      <DateCalendar
        value={day || null}
        onPick={(v) => {
          put(v)
          setWrong(false)
          if (!timed) commit(v)
        }}
      />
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
          <Button small variant="ghost" onClick={() => commit(null)}>
            {t.clear}
          </Button>
        ) : null}
        <Button
          small
          onClick={() => {
            put(today())
            if (!timed) commit(today())
          }}
        >
          {t.today}
        </Button>
        <Button small variant="primary" onClick={() => finish('stay', false)}>
          {t.done}
        </Button>
      </div>
    </div>
  )
}

/**
 * Picking options, and adding one that is not there yet by typing its name. A single choice saves and
 * closes at once; several are saved together when the list closes.
 */
export function ChoicePanel(
  props: EditorProps & {
    onCreate: (name: string) => Promise<Option | null>
    /** The list was closed before the option it was asked for was there. It was picked all the same. */
    onCreatedLate: (id: string) => void
  },
) {
  const { column, value, onCreate, onCreatedLate } = props
  const many = column.type === 'multi'
  const [picked, setPicked] = useState<readonly string[]>(value === null ? [] : idsOf(value))
  const [query, setQuery] = useState('')
  const name = query.trim()
  const chosen = picked.flatMap((id) => column.options.find((o) => o.id === id) ?? [])
  const result = many ? (picked.length ? picked : null) : value
  const { ended, commit, cancel, finish } = useEditing(props, {
    touched: () => !sameValue(result, value),
    entered: () => ({ value: result }),
  })

  const toggle = (id: string) => {
    if (!many) return commit(id)
    setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]))
    setQuery('')
  }
  const create = async () => {
    const made = await onCreate(name)
    if (!made) return
    if (!ended.current) toggle(made.id)
    else if (ended.current === 'kept') onCreatedLate(made.id)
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
        cancel()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab' || isComposing(e)) return
        e.preventDefault()
        finish(e.shiftKey ? 'previous' : 'next', true)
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
                onClick={() => (many ? toggle(o.id) : commit(null))}
              >
                <AinaIcon name="close" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Command
        query={query}
        onQueryChange={setQuery}
        filter="contains"
        onAction={(v) => (v.startsWith('new:') ? create() : toggle(v))}
      >
        <CommandInput
          className="aina-input"
          {...noAutofill}
          aria-label={t.search}
          placeholder={t.search}
          maxLength={100}
        />
        <CommandEmpty className="db-choice-empty">{column.options.length ? t.noMatch : t.noOptions}</CommandEmpty>
        <CommandList className="db-options" aria-label={column.name}>
          {column.options.map((o) => (
            <CommandItem key={o.id} value={o.id} label={o.name} className="db-option">
              <Chip option={o} />
              {picked.includes(o.id) ? (
                <>
                  <AinaIcon name="check" className="db-option-on" />
                  <span className="visually-hidden">{text.database.checked}</span>
                </>
              ) : null}
            </CommandItem>
          ))}
          {name && !optionNamed(column.options, name) ? (
            <CommandItem value={`new:${name}`} label={name} className="db-option db-option-new">
              <AinaIcon name="add" />
              {t.create(name)}
            </CommandItem>
          ) : null}
        </CommandList>
      </Command>
    </div>
  )
}
