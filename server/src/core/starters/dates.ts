import type { StarterWords } from './words'

/** Calendar days as YYYY-MM-DD, so that no clock or daylight saving time can move a trip's day. */
export const dayIn = (timeZone: string, at: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone }).format(at)

export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** A day as people write it, without the year and with it. */
export function written(day: string, words: StarterWords['days']): { readonly short: string; readonly long: string } {
  const date = new Date(`${day}T00:00:00Z`)
  const [month, of, weekday] = [date.getUTCMonth() + 1, date.getUTCDate(), words.weekdays[date.getUTCDay()] ?? '']
  return { short: words.short(month, of, weekday), long: words.long(date.getUTCFullYear(), month, of, weekday) }
}
