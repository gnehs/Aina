/**
 * Which automatic restore points to delete (spec: 還原點的保留).
 *   - manual points are kept forever
 *   - auto points younger than 2 days are all kept
 *   - from 2 to 30 days, the newest auto point of each day is kept
 *   - auto points older than 30 days are deleted
 *   - `keep` is never deleted, and takes no day's place from the point that would have had it
 * Pure: the caller passes the points, the clock, and how to name a day (the server's time zone).
 */
export type RetentionInput = { readonly id: string; readonly at: string; readonly kind: 'manual' | 'auto' }

const day = 24 * 60 * 60 * 1000
const utcDay = (d: Date) => d.toISOString().slice(0, 10)

export function retentionDrops(
  points: readonly RetentionInput[],
  now: Date,
  dayOf: (d: Date) => string = utcDay,
  keep: ReadonlySet<string> = new Set(),
): string[] {
  const drop: string[] = []
  const keptDays = new Set<string>()
  const newestFirst = [...points].sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1))
  for (const p of newestFirst) {
    if (p.kind === 'manual') continue
    const at = new Date(p.at)
    const age = now.getTime() - at.getTime()
    if (age < 2 * day) continue
    if (age > 30 * day) {
      drop.push(p.id)
      continue
    }
    const d = dayOf(at)
    if (keptDays.has(d)) drop.push(p.id)
    else keptDays.add(d)
  }
  return drop.filter((id) => !keep.has(id))
}
