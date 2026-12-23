import '../base.css'
import '../Field.css'
import '../Overlay.css'
import './date.css'
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover'
import Clock from 'lucide-react/icons/clock'
import { type ComponentProps, type KeyboardEvent, useCallback, useRef, useState } from 'react'
import { cx } from '../cx'
import { text } from '../text'
import { useCoarse } from './coarse'
import { halfHours, within } from './day'
import { write } from './write'

const t = text.date

export type TimeFieldProps = Omit<ComponentProps<'input'>, 'type'> & {
  /** For the box around the input and its button, where a layout places the field. */
  boxClassName?: string
}

/** Arrow keys walk the times that can be chosen; Page Up and Down go three hours. */
function walk(e: KeyboardEvent<HTMLDivElement>) {
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const at = all.indexOf(e.target as HTMLButtonElement)
  const to = { ArrowUp: at - 1, ArrowDown: at + 1, PageUp: at - 6, PageDown: at + 6, Home: 0, End: all.length - 1 }[
    e.key
  ]
  if (to === undefined) return
  e.preventDefault()
  e.stopPropagation()
  all[Math.max(0, Math.min(all.length - 1, to))]?.focus()
}

/** Brings the time the list opens at to the middle of its popup, without moving the page. */
function reveal(list: HTMLDivElement) {
  const popup = list.parentElement
  const item = list.querySelector<HTMLElement>('[data-autofocus]')
  if (!popup || !item) return
  popup.scrollTop = item.offsetTop - (popup.clientHeight - item.offsetHeight) / 2
}

/** A native time input, so any minute can be typed, with the half hours to pick from beside it. */
export function TimeField({ className, boxClassName, ...rest }: TimeFieldProps) {
  const coarse = useCoarse()
  const box = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState('')
  // After the popup is shown and sized; before that there is nothing to scroll.
  const opened = useCallback((list: HTMLDivElement | null) => {
    if (list) requestAnimationFrame(() => reveal(list))
  }, [])
  const input = () => box.current?.querySelector<HTMLInputElement>(':scope > input')
  const min = typeof rest.min === 'string' ? rest.min : undefined
  const max = typeof rest.max === 'string' ? rest.max : undefined
  const off = (time: string) => !(min && max && min > max) && within(time, min, max) !== time
  const near = halfHours.findLast((time) => time <= (at || '09:00') && !off(time)) ?? halfHours.find((h) => !off(h))
  const show = (next: boolean) => {
    if (next) setAt(input()?.value ?? '')
    setOpen(next)
  }
  const choose = (time: string) => {
    const el = input()
    if (el) write(el, time)
    show(false)
  }
  return (
    <span ref={box} className={cx('aina-date', boxClassName)}>
      <input {...rest} type="time" className={cx('aina-input', className)} />
      {coarse ? (
        <span className="aina-date-button" aria-hidden="true">
          <Clock />
        </span>
      ) : (
        <Popover open={open} onOpenChange={show}>
          <PopoverTrigger
            type="button"
            className="aina-date-button"
            aria-label={t.times}
            title={t.times}
            disabled={rest.disabled || rest.readOnly}
          >
            <Clock aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent
            className="aina-popover aina-time-popup"
            anchor={box.current}
            align="start"
            initialFocus="[data-autofocus]"
          >
            <div ref={opened} className="aina-times" role="listbox" tabIndex={-1} aria-label={t.time} onKeyDown={walk}>
              {halfHours.map((time) => (
                <button
                  key={time}
                  type="button"
                  role="option"
                  className="aina-time"
                  aria-selected={time === at.slice(0, 5)}
                  tabIndex={time === near ? 0 : -1}
                  data-autofocus={time === near || undefined}
                  disabled={off(time)}
                  onClick={() => choose(time)}
                >
                  {time}
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </span>
  )
}
