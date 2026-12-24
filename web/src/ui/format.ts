import type { RestorePoint } from '../domain'
import { language, monthStyle } from '../language'
import { text } from '../text'

const absolute = new Intl.DateTimeFormat(language, {
  month: monthStyle,
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function relativeTime(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - new Date(iso).getTime())
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 1) return text.time.justNow
  if (minutes < 60) return text.time.minutesAgo(minutes)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return text.time.hoursAgo(hours)
  const days = Math.floor(hours / 24)
  if (days === 1) return text.time.yesterday
  return text.time.daysAgo(days)
}

export function absoluteTime(iso: string): string {
  return absolute.format(new Date(iso))
}

const calendarDay = new Intl.DateTimeFormat(language, { month: 'long', day: 'numeric', weekday: 'short' })
const clock = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const daysBefore = (at: Date, now: Date) =>
  Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000)

/** The heading a list by day puts a moment under. */
export function dayOf(iso: string, now = new Date()): string {
  const at = new Date(iso)
  const days = daysBefore(at, now)
  return days <= 0 ? text.history.today : days === 1 ? text.history.yesterday : calendarDay.format(at)
}

/** When something still to come is due: by name within two days, then by date. */
export function comingTime(iso: string, now = new Date()): string {
  const at = new Date(iso)
  const days = -daysBefore(at, now)
  if (days > 1) return absoluteTime(iso)
  return `${days === 1 ? text.time.tomorrow : text.history.today} ${clock.format(at)}`
}

/** When under that heading: how long ago within the hour, then the time on the clock. */
export function timeInDay(iso: string, now = Date.now()): string {
  return now - new Date(iso).getTime() < 3_600_000 ? relativeTime(iso, now) : clock.format(new Date(iso))
}

const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/** An address as it is said in a sentence: `http://` stays, as it tells that what goes there is not encrypted. */
export const shownAddress = (address: string): string => address.replace(/^https:\/\//, '')

export function fileSize(bytes: number): string {
  const step = Math.min(bytes < 1 ? 0 : Math.floor(Math.log2(bytes) / 10), units.length - 1)
  const n = bytes / 1024 ** step
  return `${n < 10 && step > 0 ? n.toFixed(1) : Math.round(n)} ${units[step]}`
}

export function pointTitle(p: RestorePoint): string {
  return p.name ?? text.timeMachine.cause[p.cause]
}
