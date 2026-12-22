/** Five-field cron expressions, read in a time zone of their own. */

/** The next time after `after`, or null when it never comes (31 February). Throws on a bad expression. */
export const nextTime = (cron: string, timezone: string, after: Date): Date | null =>
  Bun.cron.parse(cron, after, { tz: timezone })

export function nextTimes(cron: string, timezone: string, after: Date, count: number): Date[] {
  const times: Date[] = []
  let from: Date | null = after
  while (times.length < count) {
    from = nextTime(cron, timezone, from)
    if (!from) break
    times.push(from)
  }
  return times
}

/** An expression as a person or an agent wrote it, or null when it is not one or never comes true. */
export function readCron(raw: string, timezone: string): string | null {
  const fields = raw.trim().split(/\s+/)
  // Bun also takes nicknames such as @daily. One way to write a schedule is enough to show and to edit.
  if (fields.length !== 5) return null
  const cron = fields.join(' ')
  try {
    return nextTime(cron, timezone, new Date(0)) && cron
  } catch {
    return null
  }
}
