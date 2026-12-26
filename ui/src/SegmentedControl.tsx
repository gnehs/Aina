import './base.css'
import './Field.css'
import './trough.css'
import './SegmentedControl.css'
import { useContext, useId } from 'react'
import { Control, InField } from './control'
import type { SegmentedControlProps } from './types'

export function SegmentedControl<Value extends string>(props: SegmentedControlProps<Value>) {
  const { label, options, value, defaultValue = options[0]?.value, onChange, name } = props
  const own = useId()
  const inField = useContext(InField)
  return (
    <Control>
      <div className="aina-trough aina-segments" role="radiogroup" aria-label={inField ? undefined : label}>
        {options.map((o) => (
          <label key={o.value} className="aina-trough-item aina-segment">
            <input
              type="radio"
              className="aina-segment-input"
              name={name ?? own}
              value={o.value}
              checked={value === undefined ? undefined : value === o.value}
              defaultChecked={value === undefined ? defaultValue === o.value : undefined}
              onChange={() => onChange?.(o.value)}
            />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </Control>
  )
}
