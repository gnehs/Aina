/** Text files as characters, and comma- or tab-separated ones as rows. */
import { text } from '../core/text'
import { type Encoding, Unreadable } from './shape'

const boms: readonly (readonly [Encoding, readonly number[]])[] = [
  ['utf-8', [0xef, 0xbb, 0xbf]],
  ['utf-16le', [0xff, 0xfe]],
  ['utf-16be', [0xfe, 0xff]],
]

const decode = (bytes: Uint8Array, encoding: Encoding): string | null => {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/**
 * UTF-8 has a shape other encodings almost never happen to have, so it is tried first. What is left in
 * Taiwan is Big5; text that is no valid Big5 either is most likely from the mainland.
 */
export function readText(bytes: Uint8Array, wanted?: Encoding): { text: string; encoding: Encoding } {
  const marked = boms.find(([, bom]) => bom.every((b, i) => bytes[i] === b))?.[0]
  const tries: readonly Encoding[] = wanted ? [wanted] : marked ? [marked] : ['utf-8', 'big5', 'gb18030']
  for (const encoding of tries) {
    const s = decode(bytes, encoding)
    if (s === null) continue
    if (s.includes('\0')) throw new Unreadable(text.imports.unreadable.notText)
    return { text: s, encoding }
  }
  if (!wanted) throw new Unreadable(text.imports.unreadable.encoding)
  // The person chose this one: show what it gives, so they can see that it is wrong.
  return { text: new TextDecoder(wanted).decode(bytes), encoding: wanted }
}

const separators = [',', '\t', ';'] as const

/** The separator that splits the first lines into the most columns, the same number on each. */
function separatorOf(s: string): string {
  const scores = separators.map((separator) => {
    const rows = parse(s, separator, 20).filter((r) => r.length > 1 || r[0] !== '')
    const widths = rows.map((r) => r.length)
    const usual = widths.toSorted((a, b) => a - b)[Math.floor(widths.length / 2)] ?? 1
    return { separator, score: usual > 1 ? widths.filter((w) => w === usual).length * 1000 + usual : 0 }
  })
  return scores.reduce((best, s) => (s.score > best.score ? s : best)).separator
}

/** RFC 4180, forgiving: a quote inside an unquoted field is a character, and an open quote ends with the file. */
function parse(s: string, separator: string, maxRows = Number.POSITIVE_INFINITY): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let at = 0
  while (at < s.length && rows.length < maxRows) {
    let field = ''
    if (s[at] === '"') {
      at++
      for (;;) {
        const end = s.indexOf('"', at)
        if (end === -1) {
          field += s.slice(at)
          at = s.length
          break
        }
        field += s.slice(at, end)
        at = end + 1
        if (s[at] !== '"') break
        field += '"'
        at++
      }
    }
    let end = at
    while (end < s.length && s[end] !== separator && s[end] !== '\n' && s[end] !== '\r') end++
    row.push(field + s.slice(at, end))
    at = end
    if (s[at] === separator) {
      at++
      if (at < s.length) continue
      row.push('')
    }
    if (s[at] === '\r' && s[at + 1] === '\n') at++
    at++
    rows.push(row)
    row = []
  }
  if (row.length) rows.push(row)
  return rows
}

export function readRows(s: string): string[][] {
  // Excel's own first line for naming the separator.
  const named = /^sep=(.)\r?\n/i.exec(s)
  return named?.[1] ? parse(s.slice(named[0].length), named[1]) : parse(s, separatorOf(s))
}
