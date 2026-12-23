/** Calendar days as YYYY-MM-DD, so that no clock or daylight saving time can move a trip's day. */
export const dayIn = (timeZone: string, at: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone }).format(at)

export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** `12/30（三）`, the way a day is written at the head of a column. */
export const shortDay = (day: string): string => {
  const date = new Date(`${day}T00:00:00Z`)
  const weekday = '日一二三四五六'[date.getUTCDay()]
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}（${weekday}）`
}

export const longDay = (day: string): string => `${day.slice(0, 4)} 年 ${shortDay(day)}`
