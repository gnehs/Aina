import './base.css'
import './Field.css'
import './DateRangeInput.css'
import { type ChangeEvent, useContext, useEffect, useId, useRef, useState } from 'react'
import { useAfterReset } from './after-reset'
import { Control, InField } from './control'
import { DateInput } from './date/DateInput'
import { text } from './text'
import type { DateRangeInputProps } from './types'

const t = text.dateRange

export function DateRangeInput(props: DateRangeInputProps) {
  const {
    label,
    startLabel = t.start,
    endLabel = t.end,
    startName,
    endName,
    value,
    defaultValue,
    onChange,
    min,
    max,
    required,
    disabled,
  } = props
  const id = useId()
  const inField = useContext(InField)
  const box = useRef<HTMLDivElement>(null)
  const input = (side: 'start' | 'end') => box.current?.querySelector<HTMLInputElement>(`[data-side="${side}"] input`)
  // What the start holds, for the earliest day the end may be.
  const [typed, setTyped] = useState(defaultValue?.start ?? '')
  const start = value ? value.start : typed
  // A default that arrives later, with the data.
  const late = defaultValue?.start
  useEffect(() => {
    if (late !== undefined) setTyped(box.current?.querySelector<HTMLInputElement>('input')?.value ?? '')
  }, [late])
  useAfterReset(
    () => input('start')?.form,
    () => setTyped(input('start')?.value ?? ''),
  )

  const change = (side: 'start' | 'end') => (e: ChangeEvent<HTMLInputElement>) => {
    const range = { start: input('start')?.value ?? '', end: input('end')?.value ?? '' }
    range[side] = e.currentTarget.value
    // A start moved past the end takes the end away. Not the other way: a year being typed passes through
    // early ones, and the browser already refuses an end before the start.
    if (side === 'start' && range.end && range.end < range.start) {
      range.end = ''
      const end = input('end')
      if (end && !value) end.value = ''
    }
    setTyped(range.start)
    onChange?.(range)
  }

  const side = (which: 'start' | 'end', name: string | undefined, called: string) => (
    <div className="aina-range-side" data-side={which}>
      <label htmlFor={`${id}-${which}`}>{called}</label>
      <DateInput
        id={`${id}-${which}`}
        name={name}
        value={value?.[which]}
        defaultValue={value ? undefined : (defaultValue?.[which] ?? '')}
        min={which === 'end' && start && (!min || start > min) ? start : min}
        max={max}
        required={required}
        disabled={disabled}
        onChange={change(which)}
      />
    </div>
  )

  const group = (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot take a Field's label
    <div ref={box} className="aina-range" role="group" aria-labelledby={!inField && label ? `${id}-label` : undefined}>
      {/* The two fields have their own names; the Field around names the pair. */}
      <InField value={false}>
        {side('start', startName, startLabel)}
        {side('end', endName, endLabel)}
      </InField>
    </div>
  )
  if (inField || !label) return <Control>{group}</Control>
  return (
    <div className="aina-field">
      <span className="aina-label" id={`${id}-label`}>
        {label}
      </span>
      {group}
    </div>
  )
}
