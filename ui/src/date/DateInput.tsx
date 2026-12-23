import '../base.css'
import '../Field.css'
import '../Overlay.css'
import './date.css'
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover'
import CalendarIcon from 'lucide-react/icons/calendar'
import { type KeyboardEvent, type MouseEvent, useRef, useState } from 'react'
import { Button } from '../Button'
import { Control } from '../control'
import { cx } from '../cx'
import { text } from '../text'
import type { DateInputProps } from '../types'
import { useCoarse } from './coarse'
import { DateCalendar } from './DateCalendar'
import { localDay, within } from './day'
import { TimeField } from './TimeField'
import { write } from './write'

const t = text.date

/**
 * The native input keeps the value, the typing, the form and the validation. With a mouse, its own calendar
 * is put away and the button opens ours, which writes back into it. With a finger it is left as it is.
 */
export function DateInput({ time, className, onClick, onKeyDown, ...rest }: DateInputProps) {
  const coarse = useCoarse()
  const box = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const input = () => box.current?.querySelector<HTMLInputElement>(':scope > input')
  const min = typeof rest.min === 'string' ? rest.min : undefined
  const max = typeof rest.max === 'string' ? rest.max : undefined
  const day = value.slice(0, 10)
  const clock = value.slice(11)
  const today = localDay()
  const todayOff = within(today, min?.slice(0, 10), max?.slice(0, 10)) !== today

  const show = (next: boolean) => {
    if (next) setValue(input()?.value ?? '')
    setOpen(next)
  }
  const set = (next: string) => {
    const el = input()
    if (!el) return
    write(el, next)
    // What it holds now: a controlled input may have refused.
    setValue(el.value)
  }
  const pick = (next: string) => {
    if (!time) {
      set(next)
      show(false)
    } else set(within(`${next}T${clock || '09:00'}`, min, max))
  }
  const click = (e: MouseEvent<HTMLInputElement>) => {
    onClick?.(e)
    // Firefox opens the system calendar from a click anywhere in the field.
    if (!coarse) e.preventDefault()
  }
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e)
    if (coarse || e.defaultPrevented) return
    if (e.key === 'F4' || e.key === ' ' || (e.altKey && e.key === 'ArrowDown')) {
      e.preventDefault()
      if (!rest.disabled && !rest.readOnly) show(true)
    }
  }

  return (
    <span ref={box} className="aina-date">
      <Control>
        <input
          {...rest}
          type={time ? 'datetime-local' : 'date'}
          className={cx('aina-input', className)}
          onClick={click}
          onKeyDown={key}
        />
      </Control>
      {coarse ? (
        <span className="aina-date-button" aria-hidden="true">
          <CalendarIcon />
        </span>
      ) : (
        <Popover open={open} onOpenChange={show}>
          <PopoverTrigger
            type="button"
            className="aina-date-button"
            aria-label={t.open}
            title={t.open}
            disabled={rest.disabled || rest.readOnly}
          >
            <CalendarIcon aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent
            className="aina-popover aina-date-popup"
            aria-label={t.calendar}
            anchor={box.current}
            align="start"
            initialFocus="td[tabindex='0']"
          >
            {/* biome-ignore lint/a11y/noStaticElementInteractions: only keeps the popup's own events in it */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: nothing here is pressed with keys */}
            <div
              // The popup's own fields are not the app's: its form hears only what reaches the date input.
              onChange={(e) => e.stopPropagation()}
              onInput={(e) => e.stopPropagation()}
              // Inside a <label>, a click on bare ground would be passed on to the date input.
              onClick={(e) => {
                if (!(e.target as Element).closest('button, select, input, [role="option"]')) e.preventDefault()
              }}
            >
              <DateCalendar value={day || null} min={min?.slice(0, 10)} max={max?.slice(0, 10)} onPick={pick} again />
              {time ? (
                <div className="aina-date-time">
                  <span aria-hidden="true">{t.time}</span>
                  <TimeField
                    aria-label={t.time}
                    form="aina-none"
                    value={clock}
                    onChange={(e) => {
                      const at = e.currentTarget.value
                      if (at) set(`${day || within(today, min?.slice(0, 10), max?.slice(0, 10))}T${at}`)
                    }}
                  />
                </div>
              ) : null}
              <div className="aina-date-foot">
                {rest.required ? (
                  <span />
                ) : (
                  <Button
                    small
                    variant="ghost"
                    onClick={() => {
                      set('')
                      show(false)
                    }}
                  >
                    {t.clear}
                  </Button>
                )}
                <Button small disabled={todayOff} onClick={() => pick(today)}>
                  {t.today}
                </Button>
                {time ? (
                  <Button small variant="primary" onClick={() => show(false)}>
                    {t.done}
                  </Button>
                ) : null}
              </div>
            </div>
          </PopoverContent>
        </Popover>
      )}
    </span>
  )
}
