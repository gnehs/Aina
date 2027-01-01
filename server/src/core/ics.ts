/**
 * The iCalendar format (RFC 5545), as far as a subscribed calendar needs it. It takes values already read:
 * what may be in them is anything a person can type, so nothing gets into a line without being escaped.
 */

/** As a TEXT value: a line break is written out, and what would end a value is not one. */
export const icsText = (said: string): string =>
  said
    .replace(/\r\n?|[\u2028\u2029]/g, '\n')
    // Tab and line break are the only control characters a value may hold.
    .replace(/(?![\t\n])\p{Cc}/gu, '')
    .replace(/[\\;,]/g, '\\$&')
    .replaceAll('\n', '\\n')

const bytes = new TextEncoder()
const LINE_OCTETS = 75

/** No line longer than 75 octets: what is left goes on after a space, never in the middle of a character. */
function folded(line: string): string {
  let out = ''
  let used = 0
  for (const char of line) {
    const size = bytes.encode(char).length
    if (used + size > LINE_OCTETS) {
      out += '\r\n '
      used = 1
    }
    out += char
    used += size
  }
  return out
}

/** `NAME:value`, each value written as its property has it. */
export const icsLines = (lines: readonly string[]): string => lines.map((line) => `${folded(line)}\r\n`).join('')

/** `2026-04-01` → `20260401`, and with a time `20260401T093000`, which is a time of whoever reads it. */
export const icsDate = (stored: string): string =>
  stored.length === 10
    ? stored.replaceAll('-', '')
    : `${stored.slice(0, 10).replaceAll('-', '')}T${stored.slice(11, 13)}${stored.slice(14, 16)}00`

/** The moment as `20260401T013000Z`. */
export const icsInstant = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`

const clocks = new Map<string, Intl.DateTimeFormat>()
function clockOf(zone: string): Intl.DateTimeFormat {
  let clock = clocks.get(zone)
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    clocks.set(zone, clock)
  }
  return clock
}

/** How far the clocks of a zone are ahead of UTC at a moment, in ms. */
function aheadAt(zone: string, ms: number): number {
  const part = Object.fromEntries(
    clockOf(zone)
      .formatToParts(ms)
      .map((p) => [p.type, Number(p.value)]),
  )
  const shown = Date.UTC(
    part.year ?? 0,
    (part.month ?? 1) - 1,
    part.day ?? 1,
    part.hour ?? 0,
    part.minute ?? 0,
    part.second ?? 0,
  )
  return shown - Math.floor(ms / 1000) * 1000
}

/**
 * The moment that the clocks of a zone show `2026-04-01T09:30`. One they show twice is the first of the
 * two; one they skip is read by the clocks from before the skip (RFC 5545, 3.3.5).
 */
export function instantIn(zone: string, wall: string): number {
  const asUtc = Date.parse(`${wall}:00Z`)
  const day = 86_400_000
  const before = aheadAt(zone, asUtc - day)
  const after = aheadAt(zone, asUtc + day)
  const shows = [asUtc - before, asUtc - after].filter((ms) => ms + aheadAt(zone, ms) === asUtc)
  return shows.length ? Math.min(...shows) : asUtc - before
}
