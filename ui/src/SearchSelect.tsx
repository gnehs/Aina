import './base.css'
import './Field.css'
import './Overlay.css'
import './SearchSelect.css'
import {
  Combobox,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxChips,
  ComboboxClear,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from '@ui-sdk/react/combobox'
import { Field, FieldError } from '@ui-sdk/react/field'
import { useContext, useMemo, useState } from 'react'
import { Button } from './Button'
import { InField } from './control'
import { Check, Close } from './glyphs'
import { noAutofill } from './no-autofill'
import { text } from './text'
import type { SearchSelectProps } from './types'

export function SearchSelect(props: SearchSelectProps) {
  const { options, name, placeholder = text.searchSelect.placeholder, required, disabled, multiple = false } = props
  // Rows of a database hand over gaps and the same word many times; a repeated key would leave stale options.
  const list = useMemo(() => {
    const said = options.filter((o) => o != null).map((o) => (typeof o === 'string' ? { value: o, label: o } : o))
    return [...new Map(said.map((o) => [o.value, o])).values()]
  }, [options])
  const labels = useMemo(() => new Map(list.map((o) => [o.value, o.label])), [list])
  const labelOf = (value: string) => labels.get(value) ?? value
  const [open, setOpen] = useState(false)
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const inField = useContext(InField)

  /** Nothing chosen is '' to whoever uses this, and null to the combobox. */
  const inside = (value: string | readonly string[] | undefined) =>
    value === undefined
      ? undefined
      : typeof value === 'string' || value === null
        ? value || (multiple ? [] : null)
        : [...value]

  const input = (
    <ComboboxInput
      {...noAutofill}
      className="aina-search-input"
      aria-label={props['aria-label']}
      placeholder={placeholder}
    />
  )

  const combobox = (
    <Combobox<string, boolean>
      multiple={multiple}
      value={inside(props.value)}
      defaultValue={inside(props.defaultValue)}
      onValueChange={(next) => {
        if (props.multiple) props.onChange?.(Array.isArray(next) ? next : [])
        else props.onChange?.(typeof next === 'string' ? next : '')
      }}
      open={open}
      onOpenChange={(next) => setOpen(next)}
      name={name}
      required={required}
      disabled={disabled}
      itemToLabel={labelOf}
      autoHighlight
      presentation="auto"
    >
      <div className="aina-search" ref={setBox}>
        {multiple ? (
          <ComboboxChips className="aina-search-chips">
            <ComboboxValue>
              {(state) =>
                (Array.isArray(state.value) ? state.value : []).map((value) => (
                  <ComboboxChip<string> key={String(value)} value={String(value)} className="aina-search-chip">
                    <span>{labelOf(String(value))}</span>
                    <ComboboxChipRemove
                      className="aina-search-remove"
                      aria-label={text.searchSelect.remove(labelOf(String(value)))}
                    >
                      <Close />
                    </ComboboxChipRemove>
                  </ComboboxChip>
                ))
              }
            </ComboboxValue>
            {input}
          </ComboboxChips>
        ) : (
          input
        )}
        <ComboboxClear className="aina-search-button" aria-label={text.searchSelect.clear}>
          <Close />
        </ComboboxClear>
        <ComboboxTrigger className="aina-search-button aina-search-arrow" aria-label={text.searchSelect.open} />
      </div>
      <ComboboxContent className="aina-menu aina-search-popup" anchor={box}>
        <ComboboxEmpty className="aina-search-empty">{text.searchSelect.empty}</ComboboxEmpty>
        <ComboboxList className="aina-search-list">
          {list.map((o) => (
            <ComboboxItem key={o.value} value={o.value} label={o.label} className="aina-menu-item aina-search-option">
              <span>{o.label}</span>
              <ComboboxItemIndicator className="aina-search-tick">
                <Check />
              </ComboboxItemIndicator>
            </ComboboxItem>
          ))}
        </ComboboxList>
        {multiple ? (
          <div className="aina-search-done">
            <Button variant="primary" wide onClick={() => setOpen(false)}>
              {text.searchSelect.done}
            </Button>
          </div>
        ) : null}
      </ComboboxContent>
    </Combobox>
  )

  if (inField) return combobox
  // The combobox takes the browser's "please fill this in" bubble away and leaves the words to a Field.
  return (
    <Field className="aina-field aina-search-alone">
      {combobox}
      <FieldError className="aina-error" />
    </Field>
  )
}
