import { text } from '../core/text'

/** Shorter than this, a value turns up in text by chance. */
const shortest = 6
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The part of a value's base64 that is the same wherever in a longer text the value stands. */
const base64Middles = (value: string): string[] => {
  const bytes = Buffer.from(value)
  return [0, 1, 2].flatMap((before) => {
    const written = Buffer.concat([Buffer.alloc(before), bytes]).toString('base64')
    const after = (before + bytes.length) % 3
    const middle = written.slice(before === 0 ? 0 : before + 1, after === 0 ? undefined : after === 1 ? -3 : -2)
    return [middle, middle.replaceAll('+', '-').replaceAll('/', '_')]
  })
}

/** A Basic login is base64 already, and a service that echoes it may well show what it read. */
const inside = (prefix: string, value: string): string[] => {
  if (!/^basic\s*$/i.test(prefix)) return []
  const login = Buffer.from(value, 'base64').toString('utf8')
  return [login, login.slice(login.indexOf(':') + 1)]
}

/**
 * Takes a secret out of what another service answered, in the ways a service writes back what it was
 * sent. A service set on giving it away can always write it in another way: this is for accidents.
 */
export function createMask(prefix: string, value: string) {
  const forms = [value, ...inside(prefix, value)].flatMap((v) => [
    v,
    encodeURIComponent(v),
    JSON.stringify(v).slice(1, -1),
    v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    Buffer.from(v).toString('hex'),
    ...base64Middles(v),
  ])
  const long = [...new Set(forms)].filter((f) => f.length >= shortest).sort((a, b) => b.length - a.length)
  const found = new RegExp(long.map(escaped).join('|'), 'gi')
  return {
    hide: (s: string) => (long.length ? s.replace(found, text.secrets.hidden) : s),
    /** How much of the end of a cut text may be the start of the secret. */
    tail: (long[0]?.length ?? 1) - 1,
  }
}
export type Mask = ReturnType<typeof createMask>
