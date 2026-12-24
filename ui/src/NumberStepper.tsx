import './base.css'
import './Field.css'
import './NumberStepper.css'
import { useEffect, useRef, useState } from 'react'
import { useAfterReset } from './after-reset'
import { Control } from './control'
import { cx } from './cx'
import { write } from './date/write'
import { Minus, Plus } from './glyphs'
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

/** How long typing has to rest: a 10 is not saved as a 1 on the way. */
const TYPED_MS = 800

type SavingProps = NumberStepperProps & Required<Pick<NumberStepperProps, 'onSave'>>

/** Shows what was asked for until the row says so too, and has one write under way at a time. */
function Saving({ value, onSave, onChange, onBlur, ...rest }: SavingProps) {
  const given = String(value ?? '')
  const [draft, setDraft] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Someone else's change shows at once, but not over what is still being written.
  const [last, setLast] = useState(given)
  if (last !== given && !busy) {
    setLast(given)
    setDraft(null)
  }
  const now = useRef({ given, onSave })
  const work = useRef<{ want: string | null; saved: string; running: boolean; timer?: ReturnType<typeof setTimeout> }>({
    want: null,
    saved: given,
    running: false,
  })
  useEffect(() => {
    now.current = { given, onSave }
  })
  useEffect(() => {
    if (!work.current.running) work.current.saved = given
  }, [given])

  const flush = async () => {
    const w = work.current
    clearTimeout(w.timer)
    if (w.running) return
    w.running = true
    try {
      while (w.want !== null && w.want !== w.saved) {
        const next = w.want
        await now.current.onSave(Number(next))
        w.saved = next
      }
    } catch (e) {
      w.saved = now.current.given
      setDraft(null)
      setProblem(e instanceof Error ? e.message : String(e))
    }
    w.want = null
    w.running = false
    setLast(now.current.given)
    setBusy(false)
  }
  // A row that leaves the list takes nothing unsaved with it.
  const leave = useRef(flush)
  useEffect(() => () => void leave.current(), [])

  return (
    <Stepper
      {...rest}
      value={draft ?? given}
      problem={problem}
      onChange={(e) => {
        onChange?.(e)
        const input = e.currentTarget
        const w = work.current
        setDraft(input.value)
        setProblem(null)
        setBusy(true)
        clearTimeout(w.timer)
        w.want = input.value && input.validity.valid ? input.value : null
        // The buttons do not take the focus into the field, so what comes from there is a whole number already.
        if (document.activeElement === input) w.timer = setTimeout(flush, TYPED_MS)
        else void flush()
      }}
      onBlur={(e) => {
        onBlur?.(e)
        if (!e.currentTarget.value || !e.currentTarget.validity.valid) setDraft(null)
        void flush()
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
