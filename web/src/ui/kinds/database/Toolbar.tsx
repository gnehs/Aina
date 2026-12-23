import { DateInput } from '@aina/ui/date'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { ArrowUpDown, Columns3, ListFilter, type LucideIcon, Plus, Undo2, X } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import {
  type CellValue,
  type Column,
  columnTypes,
  type Filter,
  type FilterOp,
  filterFits,
  isLink,
  opNeedsValue,
  readCell,
  typeSpecs,
  type ViewConfig,
} from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import type { ViewPatch } from './session'
import { keepComposing, TypeIcon } from './values'

const t = text.database

type PopoverController = NonNullable<Parameters<typeof Popover>[0]['controller']>

function ToolPopover({
  icon: Icon,
  label,
  count,
  badge,
  controller,
  onOpen,
  children,
}: {
  icon: LucideIcon
  label: string
  count: number
  /** What the number says, when it is not simply how many. */
  badge?: string
  controller?: PopoverController
  onOpen?: () => void
  children: ReactNode
}) {
  return (
    <Popover
      controller={controller}
      presentation="auto"
      onOpenChange={(open, details) => {
        if (open && details.reason !== 'imperative') onOpen?.()
      }}
    >
      <PopoverTrigger className="button small ghost db-tool" {...(count ? { 'data-on': '' } : {})}>
        <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
        <span className="db-tool-label">{label}</span>
        {count ? (
          <span className="db-tool-count">
            <span aria-hidden="true">{count}</span>
            {badge ? <span className="visually-hidden">{badge}</span> : null}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverContent className="popover db-popover" align="start" sideOffset={6}>
        <PopoverTitle className="popover-title">{label}</PopoverTitle>
        {children}
      </PopoverContent>
    </Popover>
  )
}

function ColumnSelect({
  columns,
  value,
  label,
  onChange,
}: {
  columns: readonly Column[]
  value: string
  label: string
  onChange: (column: Column) => void
}) {
  return (
    <select
      className="input select"
      aria-label={label}
      value={value}
      onChange={(e) => {
        const column = columns.find((c) => c.id === e.currentTarget.value)
        if (column) onChange(column)
      }}
    >
      {columns.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  )
}

/** A filter being put together: unlike a stored one it may still lack a value the column can read. */
export type Draft = { readonly column: string; readonly op: FilterOp; readonly typed: string }

const typedOf = (value: CellValue | undefined): string =>
  value === undefined ? '' : typeof value === 'object' ? (value[0] ?? '') : String(value)

const opLabel = (column: Column, op: FilterOp): string => {
  const { ops, dateOps, boolOps } = t.filter
  const own: Partial<Record<FilterOp, string>> =
    column.type === 'date' ? dateOps : column.type === 'bool' ? boolOps : {}
  return own[op] ?? ops[op]
}

const firstOp = (column: Column): FilterOp =>
  column.type === 'bool' ? 'not_empty' : (typeSpecs[column.type].ops[0] ?? 'not_empty')

export const draftFor = (column: Column): Draft => ({ column: column.id, op: firstOp(column), typed: '' })

/** The filter a draft stands for, or null while it is unfinished. */
export function filterOf(d: Draft, columns: readonly Column[]): Filter | null {
  const column = columns.find((c) => c.id === d.column)
  if (!column) return null
  if (!opNeedsValue(d.op)) return { column: d.column, op: d.op }
  if (d.typed.trim() === '') return null
  let value: CellValue | null = d.typed
  if (column.type === 'multi') value = d.typed
  else if (column.type !== 'text' && column.type !== 'url' && !isLink(column)) {
    const r = readCell(d.typed, column)
    value = r.ok ? r.value : null
  }
  if (value === null) return null
  const f = { column: d.column, op: d.op, value }
  return filterFits(f, column) ? f : null
}

function FilterValue({ column, draft, onChange }: { column: Column; draft: Draft; onChange: (typed: string) => void }) {
  const common = { 'aria-label': t.filter.value, value: draft.typed }
  if (column.type === 'select' || column.type === 'multi') {
    return (
      <select className="input select" {...common} onChange={(e) => onChange(e.currentTarget.value)}>
        <option value="" />
        {column.options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    )
  }
  if (column.type === 'date') {
    return <DateInput className="input" {...common} onChange={(e) => onChange(e.currentTarget.value)} />
  }
  return (
    <input
      className="input"
      type="text"
      inputMode={column.type === 'number' ? 'decimal' : undefined}
      {...common}
      onChange={(e) => onChange(e.currentTarget.value)}
    />
  )
}

function Filters({
  columns,
  config,
  drafts,
  setDrafts,
  onChange,
  editable,
}: {
  columns: readonly Column[]
  config: ViewConfig
  drafts: readonly Draft[]
  setDrafts: (d: readonly Draft[]) => void
  onChange: (patch: ViewPatch) => void
  editable: boolean
}) {
  const update = (next: readonly Draft[]) => {
    setDrafts(next)
    const filters = next.flatMap((d) => filterOf(d, columns) ?? [])
    if (JSON.stringify(filters) === JSON.stringify(config.filters)) return
    onChange({
      filters: filters.map(({ value, ...f }) =>
        value === undefined ? f : { ...f, value: typeof value === 'object' ? [...value] : value },
      ),
    })
  }
  const [first] = columns
  return (
    <>
      {drafts.length === 0 ? <p className="db-popover-note">{t.filter.none}</p> : null}
      <ul className="db-conditions">
        {drafts.map((d, i) => {
          const column = columns.find((c) => c.id === d.column)
          if (!column) return null
          const put = (patch: Partial<Draft>) => update(drafts.with(i, { ...d, ...patch }))
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: conditions have no identity beyond their place
            <li key={i} className="db-condition">
              <ColumnSelect
                columns={columns}
                value={d.column}
                label={t.filter.column}
                onChange={(c) => update(drafts.with(i, draftFor(c)))}
              />
              <select
                className="input select"
                aria-label={t.filter.op}
                value={d.op}
                onChange={(e) => {
                  const op = typeSpecs[column.type].ops.find((o) => o === e.currentTarget.value)
                  if (op) put({ op })
                }}
              >
                {typeSpecs[column.type].ops.map((op) => (
                  <option key={op} value={op}>
                    {opLabel(column, op)}
                  </option>
                ))}
              </select>
              {opNeedsValue(d.op) ? (
                <FilterValue column={column} draft={d} onChange={(typed) => put({ typed })} />
              ) : null}
              <button
                type="button"
                className="icon-button"
                aria-label={t.filter.remove}
                onClick={() => update(drafts.toSpliced(i, 1))}
              >
                <X size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ul>
      <div className="db-popover-foot">
        {first ? (
          <button
            type="button"
            className="button small ghost"
            onClick={() => setDrafts([...drafts, draftFor(first)])}
            disabled={drafts.length >= 20}
          >
            <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
            {t.filter.add}
          </button>
        ) : null}
        {drafts.length > 1 ? (
          <select
            className="input select db-match"
            aria-label={t.filter.match}
            value={config.match}
            onChange={(e) => onChange({ match: e.currentTarget.value === 'any' ? 'any' : 'all' })}
          >
            <option value="all">{t.filter.all}</option>
            <option value="any">{t.filter.any}</option>
          </select>
        ) : null}
      </div>
      {editable ? null : <p className="db-popover-note">{t.filter.mine}</p>}
    </>
  )
}

function Sorts({
  columns,
  config,
  onChange,
}: {
  columns: readonly Column[]
  config: ViewConfig
  onChange: (patch: ViewPatch) => void
}) {
  const { sorts } = config
  const unused = columns.filter((c) => !sorts.some((s) => s.column === c.id))
  const put = (next: typeof sorts) => onChange({ sorts: next.map((s) => ({ ...s })) })
  const [next] = unused
  return (
    <>
      {sorts.length === 0 ? <p className="db-popover-note">{t.sort.none}</p> : null}
      <ul className="db-conditions">
        {sorts.map((s, i) => (
          <li key={s.column} className="db-condition db-sorting">
            <ColumnSelect
              columns={columns.filter((c) => c.id === s.column || unused.includes(c))}
              value={s.column}
              label={t.sort.column}
              onChange={(c) => put(sorts.with(i, { ...s, column: c.id }))}
            />
            <select
              className="input select"
              aria-label={t.sort.direction}
              value={s.desc ? 'desc' : 'asc'}
              onChange={(e) => put(sorts.with(i, { ...s, desc: e.currentTarget.value === 'desc' }))}
            >
              <option value="asc">{t.sort.asc}</option>
              <option value="desc">{t.sort.desc}</option>
            </select>
            <button
              type="button"
              className="icon-button"
              aria-label={t.sort.remove}
              onClick={() => put(sorts.toSpliced(i, 1))}
            >
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {next ? (
        <div className="db-popover-foot">
          <button
            type="button"
            className="button small ghost"
            onClick={() => put([...sorts, { column: next.id, desc: false }])}
          >
            <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
            {t.sort.add}
          </button>
        </div>
      ) : null}
    </>
  )
}

export function Toolbar({
  views,
  fields,
  columns,
  config,
  editable,
  filterPopover,
  drafts,
  setDrafts,
  onView,
  onAddRow,
  canUndo,
  onUndo,
  status,
}: {
  views: ReactNode
  /** Whether hiding columns changes anything in this view. */
  fields: boolean
  columns: readonly Column[]
  config: ViewConfig
  editable: boolean
  filterPopover: PopoverController
  drafts: readonly Draft[]
  setDrafts: (d: readonly Draft[]) => void
  onView: (patch: ViewPatch) => void
  onAddRow: () => void
  canUndo: boolean
  onUndo: () => void
  status: ReactNode
}) {
  return (
    <div className="db-toolbar">
      {views}
      <ToolPopover
        icon={ListFilter}
        label={t.filter.button}
        count={config.filters.length}
        controller={filterPopover}
        onOpen={() => setDrafts(draftsOf(config))}
      >
        <Filters
          columns={columns}
          config={config}
          drafts={drafts}
          setDrafts={setDrafts}
          onChange={onView}
          editable={editable}
        />
      </ToolPopover>
      <ToolPopover icon={ArrowUpDown} label={t.sort.button} count={config.sorts.length}>
        <Sorts columns={columns} config={config} onChange={onView} />
      </ToolPopover>
      {fields ? (
        <ToolPopover
          icon={Columns3}
          label={t.fields.button}
          count={config.hidden.length}
          badge={config.hidden.length ? t.fields.hidden(config.hidden.length) : undefined}
        >
          <ul className="db-fields">
            {columns.map((c, i) => (
              <li key={c.id}>
                <label className="db-check-line">
                  <input
                    type="checkbox"
                    checked={!config.hidden.includes(c.id)}
                    disabled={i === 0}
                    onChange={(e) =>
                      onView({
                        hidden: e.currentTarget.checked
                          ? config.hidden.filter((id) => id !== c.id)
                          : [...config.hidden, c.id],
                      })
                    }
                  />
                  <TypeIcon type={c.type} />
                  <span className="db-field-name">{c.name}</span>
                </label>
              </li>
            ))}
          </ul>
        </ToolPopover>
      ) : null}
      {editable ? (
        <button
          type="button"
          className="icon-button db-undo"
          aria-label={t.undo.button}
          title={t.undo.keys}
          disabled={!canUndo}
          onClick={onUndo}
        >
          <Undo2 size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
      {status}
      {editable ? (
        <button type="button" className="button small primary db-add" onClick={onAddRow} aria-label={t.addRow}>
          <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="db-tool-label">{t.addRow}</span>
        </button>
      ) : null}
    </div>
  )
}

export type TableChoice = {
  readonly id: string
  readonly name: string
  readonly nodeId: string
  readonly database: string
}

/** `choices` of one database follow each other; with several databases each has a heading of its own. */
export function TableSelect({
  choices,
  value,
  onChange,
}: {
  choices: readonly TableChoice[]
  value: string
  onChange: (id: string) => void
}) {
  const id = useId()
  const databases = [...new Map(choices.map((c) => [c.nodeId, c.database]))]
  const options = (of: readonly TableChoice[]) =>
    of.map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ))
  return (
    <div className="db-field">
      <label className="field-label" htmlFor={id}>
        {t.newColumn.table}
      </label>
      <select id={id} className="input select" value={value} onChange={(e) => onChange(e.currentTarget.value)}>
        {databases.length > 1
          ? databases.map(([nodeId, title]) => {
              const tables = choices.filter((c) => c.nodeId === nodeId)
              // The only table of a database goes by the database's name, as its links do.
              return tables.length === 1 ? (
                <option key={nodeId} value={tables[0]?.id}>
                  {title}
                </option>
              ) : (
                <optgroup key={nodeId} label={title}>
                  {options(tables)}
                </optgroup>
              )
            })
          : options(choices)}
      </select>
    </div>
  )
}

/** Name and type of a new column. */
export function NewColumnForm({
  targets,
  taken,
  onSubmit,
}: {
  /** What a relation can point at; this table itself is the last of its database. */
  targets: readonly TableChoice[]
  taken: (name: string) => boolean
  onSubmit: (column: { name: string; type: Column['type']; table?: string }) => void
}) {
  const [name, setName] = useState('')
  const [type, setType] = useState<Column['type']>('text')
  const [chosen, setChosen] = useState<string>()
  const table = chosen ?? targets[0]?.id ?? ''
  const id = useId()
  const clash = name.trim() !== '' && taken(name.trim())
  return (
    <form
      className="db-new-column"
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim() && !clash) onSubmit({ name: name.trim(), type, ...(type === 'relation' ? { table } : {}) })
      }}
    >
      <label className="field-label" htmlFor={`${id}-name`}>
        {t.newColumn.name}
      </label>
      <input
        id={`${id}-name`}
        className="input"
        value={name}
        maxLength={100}
        aria-invalid={clash || undefined}
        aria-describedby={clash ? `${id}-taken` : undefined}
        onKeyDown={keepComposing}
        onChange={(e) => setName(e.currentTarget.value)}
      />
      {clash ? (
        <p className="field-error" id={`${id}-taken`} role="alert">
          {t.columnMenu.nameTaken(name.trim())}
        </p>
      ) : null}
      <fieldset className="db-types">
        <legend className="field-label">{t.newColumn.type}</legend>
        {columnTypes.map((x) => (
          <label key={x} className="db-type">
            <input
              className="visually-hidden"
              type="radio"
              name={`${id}-type`}
              checked={type === x}
              onChange={() => setType(x)}
            />
            <TypeIcon type={x} size={16} />
            {t.types[x]}
          </label>
        ))}
      </fieldset>
      {type === 'relation' ? <TableSelect choices={targets} value={table} onChange={setChosen} /> : null}
      <button type="submit" className="button primary" disabled={!name.trim() || clash}>
        {t.newColumn.submit}
      </button>
    </form>
  )
}

export const draftsOf = (config: ViewConfig): Draft[] =>
  config.filters.map((f) => ({ column: f.column, op: f.op, typed: typedOf(f.value) }))
