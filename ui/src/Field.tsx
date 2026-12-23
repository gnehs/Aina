import './base.css'
import './Field.css'
import './check.css'
import './select.css'
import { Field as BaseField, FieldControl, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { type CSSProperties, createContext, type ReactElement, useContext, useId, useRef } from 'react'
import { cx } from './cx'
import { keepEscapeToTheList } from './select-escape'
import type {
  CheckboxProps,
  DateInputProps,
  FieldProps,
  FormProps,
  InputProps,
  RadioGroupProps,
  SelectProps,
  TextareaProps,
} from './types'

keepEscapeToTheList()

export function Form({ onSubmit, className, ...rest }: FormProps) {
  const sending = useRef(false)
  return (
    <form
      {...rest}
      className={cx('aina-form', className)}
      onSubmit={async (e) => {
        e.preventDefault()
        if (sending.current) return
        sending.current = true
        const form = e.currentTarget
        try {
          await onSubmit(new FormData(form), form)
        } finally {
          sending.current = false
        }
      }}
    />
  )
}

const InField = createContext(false)

export function Field({ label, hint, error, children }: FieldProps) {
  return (
    <InField value={true}>
      <BaseField className="aina-field" invalid={error ? true : undefined}>
        <FieldLabel className="aina-label">{label}</FieldLabel>
        {children}
        {hint ? <FieldDescription className="aina-hint">{hint}</FieldDescription> : null}
        {error ? (
          <FieldError className="aina-error" match>
            {error}
          </FieldError>
        ) : (
          <FieldError className="aina-error" />
        )}
      </BaseField>
    </InField>
  )
}

/** The native control as it is, tied to the label and messages when a Field is around it. */
function Control({ children }: { children: ReactElement }) {
  return useContext(InField) ? <FieldControl render={children} /> : children
}

export function Input({ className, ...rest }: InputProps) {
  return (
    <Control>
      <input {...rest} className={cx('aina-input', className)} />
    </Control>
  )
}

type Rows = CSSProperties & { '--aina-rows'?: number }

export function Textarea({ className, rows, style, ...rest }: TextareaProps) {
  const sized: Rows = { ...style, '--aina-rows': rows }
  return (
    <Control>
      <textarea {...rest} rows={rows} style={sized} className={cx('aina-input aina-textarea', className)} />
    </Control>
  )
}

export function Select({ className, ...rest }: SelectProps) {
  return (
    <Control>
      <select {...rest} className={cx('aina-input aina-select', className)} />
    </Control>
  )
}

export function DateInput({ time, className, ...rest }: DateInputProps) {
  return (
    <Control>
      <input {...rest} type={time ? 'datetime-local' : 'date'} className={cx('aina-input', className)} />
    </Control>
  )
}

function Check({ children, hint, className, kind, ...rest }: CheckboxProps & { kind?: 'switch' }) {
  const id = useId()
  return (
    <label className={cx('aina-check', className)}>
      <input
        aria-describedby={hint ? id : undefined}
        {...rest}
        type="checkbox"
        role={kind}
        className={kind ? 'aina-switch' : 'aina-box'}
      />
      <span>
        {children}
        {hint ? (
          <span className="aina-hint" id={id}>
            {hint}
          </span>
        ) : null}
      </span>
    </label>
  )
}

export function Checkbox(props: CheckboxProps) {
  return <Check {...props} />
}

export function Switch(props: CheckboxProps) {
  return <Check {...props} kind="switch" />
}

export function RadioGroup<Value extends string>(props: RadioGroupProps<Value>) {
  const { label, options, value, defaultValue, onChange, name } = props
  const own = useId()
  return (
    <fieldset className="aina-choices">
      <legend className="aina-label">{label}</legend>
      {options.map((o) => (
        <label key={o.value} className="aina-choice">
          <input
            type="radio"
            className="aina-box"
            name={name ?? own}
            value={o.value}
            checked={value === undefined ? undefined : value === o.value}
            defaultChecked={value === undefined ? defaultValue === o.value : undefined}
            onChange={() => onChange?.(o.value)}
          />
          <span>
            {o.label}
            {o.hint ? <span className="aina-hint">{o.hint}</span> : null}
          </span>
        </label>
      ))}
    </fieldset>
  )
}
