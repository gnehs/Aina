/** The schedules people pick from, and the cron expression each one is. */
import { text } from '../../text'

export const presets = ['hourly', 'daily', 'weekdays', 'weekly', 'custom'] as const
export type Preset = (typeof presets)[number]
export type Picked = {
  readonly preset: Preset
  /** HH:MM */
  readonly time: string
  /** 0 is Sunday. */
  readonly weekday: number
  readonly cron: string
}

const two = (n: string) => n.padStart(2, '0')

export function readSchedule(cron: string): Picked {
  const custom: Picked = { preset: 'custom', time: '09:00', weekday: 1, cron }
  const m = cron.match(/^(\d{1,2}) (\*|\d{1,2}) \* \* (\*|1-5|[0-6])$/)
  if (!m) return custom
  const [, minute = '0', hour = '*', days = '*'] = m
  if (hour === '*') return minute === '0' && days === '*' ? { ...custom, preset: 'hourly' } : custom
  const time = `${two(hour)}:${two(minute)}`
  if (days === '*') return { ...custom, preset: 'daily', time }
  if (days === '1-5') return { ...custom, preset: 'weekdays', time }
  return { ...custom, preset: 'weekly', time, weekday: Number(days) }
}

export function cronOf(p: Picked): string {
  const [hour = 0, minute = 0] = p.time.split(':').map(Number)
  switch (p.preset) {
    case 'hourly':
      return '0 * * * *'
    case 'daily':
      return `${minute} ${hour} * * *`
    case 'weekdays':
      return `${minute} ${hour} * * 1-5`
    case 'weekly':
      return `${minute} ${hour} * * ${p.weekday}`
    case 'custom':
      return p.cron.trim()
  }
}

/** A schedule in words, with its time zone where that is not the reader's own. */
export function scheduleText(cron: string, timezone: string): string {
  const p = readSchedule(cron)
  const said = text.automation.schedule.said[p.preset](p.time, text.automation.schedule.weekdays[p.weekday] ?? '', cron)
  return timezone === Intl.DateTimeFormat().resolvedOptions().timeZone ? said : text.joins.aside(said, timezone)
}
