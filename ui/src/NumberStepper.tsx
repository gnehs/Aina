import './base.css'
import './Field.css'
import './NumberStepper.css'
import { useEffect, useRef, useState } from 'react'
import { useAfterReset } from './after-reset'
import { Control } from './control'
import { cx } from './cx'
import { write } from './date/write'
import { Minus, Plus } from './glyphs'
import { useSaved } from './saved'
import { text } from './text'
import type { NumberStepperProps } from './types'

const t = text.stepper

/** Where one press would take the input, by the browser's own rules for min, max and step. */
function stepped(input: HTMLInputElement, by: 1 | -1) {
  if (input.step === 'any') return input.value
  const probe = input.cloneNode() as HTMLInputElement
  probe.value = input.value
  probe.stepUp(by)
  return probe.value
}

export function NumberStepper({ onSave, ...rest }: NumberStepperProps) {
  return onSave ? <Saving {...rest} onSave={onSave} /> : <Stepper {...rest} />
}

type SavingProps = NumberStepperProps & Required<Pick<NumberStepperProps, 'onSave'>>

function Saving({ value, onSave, onChange, onBlur, ...rest }: SavingProps) {
  const { shown, problem, ask, save, forget } = useSaved(Number(value ?? 0), onSave)
  const held = (el: HTMLInputElement) => (el.value && el.validity.valid ? Number(el.value) : null)
  return (
    <Stepper
      {...rest}
      value={shown}
      problem={problem}
      onChange={(e) => {
        onChange?.(e)
        const input = e.currentTarget
        // Not from the keyboard: the buttons give a whole number, with nothing more to come.
        ask(input.value, held(input), document.activeElement === input)
      }}
      onBlur={(e) => {
        onBlur?.(e)
        if (held(e.currentTarget) === null) forget()
        void save()
      }}
    />
  )
}

function Stepper({
  className,
  onInput,
  problem,
  ...rest
}: Omit<NumberStepperProps, 'onSave'> & { problem?: string | null }) {
  const box = useRef<HTMLSpanElement>(null)
  const input = () => box.current?.querySelector('input')
  const [stuck, setStuck] = useState({ less: false, more: false })
  const look = () => {
    const el = input()
    if (!el) return
    const less = stepped(el, -1) === el.value
    const more = stepped(el, 1) === el.value
    setStuck((was) => (was.less === less && was.more === more ? was : { less, more }))
  }
  // After every render: value, min, max and step may all have come from outside.
  useEffect(look)
  useAfterReset(() => input()?.form, look)

  const press = (by: 1 | -1) => {
    const el = input()
    if (!el) return
    write(el, stepped(el, by))
    look()
  }
  const off = rest.disabled || rest.readOnly
  const whole = Number(rest.min) >= 0 && Number.isInteger(Number(rest.step ?? 1))

  return (
    <span ref={box} className="aina-stepper">
      {/* Not tab stops: in the field the arrow keys do the same. */}
      <button type="button" tabIndex={-1} aria-label={t.less} disabled={off || stuck.less} onClick={() => press(-1)}>
        <Minus />
      </button>
      <Control>
        <input
          inputMode={whole ? 'numeric' : undefined}
          {...rest}
          type="number"
          className={cx('aina-input', className)}
          onInput={(e) => {
            onInput?.(e)
            look()
          }}
        />
      </Control>
      <button type="button" tabIndex={-1} aria-label={t.more} disabled={off || stuck.more} onClick={() => press(1)}>
        <Plus />
      </button>
      {problem ? (
        <span className="aina-error" role="alert">
          {problem}
        </span>
      ) : null}
    </span>
  )
}
