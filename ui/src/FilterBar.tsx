import './base.css'
import './strip.css'
import './FilterBar.css'
import { useId } from 'react'
import { plain, table } from './chart-data'
import { text } from './text'
import type { ChartData, ColorName, FilterBarProps } from './types'

type Choice<Value> = { value: Value; label: React.ReactNode; count?: number; color?: ColorName }

/** What stands in one column, in the order it first appears, with how many rows have each. */
function fromColumn(data: ChartData, column: string) {
  if (!data) return { choices: [], total: undefined }
  const { rows } = table(data)
  const counts = new Map<string, number>()
  for (const row of rows) {
    const cell = row[column]
    for (const one of new Set(Array.isArray(cell) ? cell : [cell])) {
      if (one === null || one === undefined || one === '') continue
      counts.set(String(one), (counts.get(String(one)) ?? 0) + 1)
    }
  }
  return { choices: [...counts].map(([value, count]) => ({ value, label: plain(value), count })), total: rows.length }
}

export function FilterBar<Value extends string = string>(props: FilterBarProps<Value>) {
  const name = useId()
  // With `data`, Value is string: nothing else gives it one.
  const given: { choices: Choice<Value>[]; total?: number } = props.options
    ? { choices: props.options.map((o) => (typeof o === 'string' ? { value: o, label: o } : { label: o.value, ...o })) }
    : (fromColumn(props.data, props.column) as { choices: Choice<Value>[]; total?: number })
  const picked: readonly Value[] = props.multiple ? props.value : props.value === null ? [] : [props.value]
  // What is picked stays in view and can be let go of, even when no row has it any more.
  const gone = picked.filter((v) => !given.choices.some((c) => c.value === v))
  const choices = [
    ...given.choices,
    ...gone.map((value) => ({ value, label: plain(value), count: 0, color: undefined })),
  ]
  const type = props.multiple ? 'checkbox' : 'radio'

  const pick = (value: Value) => {
    if (!props.multiple) return props.onChange(value)
    props.onChange(picked.includes(value) ? picked.filter((v) => v !== value) : [...picked, value])
  }
  const all = () => (props.multiple ? props.onChange([]) : props.onChange(null))

  return (
    <fieldset className="aina-pills aina-filter">
      <legend className="aina-sr">{props.label}</legend>
      <div className="aina-strip">
        <label className="aina-chip">
          <input type={type} name={name} checked={!picked.length} onChange={all} />
          {text.filter.all}
          {given.total === undefined ? null : <span className="aina-chip-count">{given.total}</span>}
        </label>
        {choices.map((c) => (
          <label key={c.value} className="aina-chip">
            <input type={type} name={name} checked={picked.includes(c.value)} onChange={() => pick(c.value)} />
            {c.color ? <span className="aina-chip-dot" data-aina-color={c.color} /> : null}
            {c.label}
            {c.count === undefined ? null : <span className="aina-chip-count">{c.count}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
