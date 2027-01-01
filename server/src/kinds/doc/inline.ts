/**
 * The words and links of a block as Markdown that BlockNote's parser reads back as the same words and links
 * (decision 47). What it writes is what BlockNote's exporter would, where that reads back at all.
 */
import type { Inline } from './shape'

/** `<https://a.b/x>`: where such an address ends is plain, whatever is written after it. */
export const AUTOLINK = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/

/**
 * An address the parser reads whole where it stands bare: `http` in small letters, no sign of Markdown,
 * parentheses in pairs, no punctuation last.
 */
const READS_BARE = /^https?:\/\/(?=.*[\p{L}\p{N}/_=#%+)-]$)(?:[^\s<>\\`*~|[\]"()]|\([^\s<>\\`*~|[\]"()]+\))+$/u

/**
 * A link that says its own address: bare before a space or the end of its line, so that an agent finds the
 * sentence the way it wrote it. Anything else after it the parser would take along: a full-width comma, the
 * next run's asterisks (decision 47).
 */
function selfLink(href: string, prev: string, next: string): string {
  if (READS_BARE.test(href) && !/[A-Za-z0-9_]/.test(prev) && /^(?:\s|$)/.test(next)) return href
  const auto = `<${href}>`
  if (AUTOLINK.test(auto)) return auto
  return `[${href.replace(/[*_~[\]`]/g, '\\$&')}](${href.replace(/[()]/g, '\\$&')})`
}

/** An address in plain text, which the parser would make a link of. */
const BARE = /(?<![A-Za-z0-9_])(?:https?:\/\/|www\.)[^\s<>]+/gi

/**
 * Plain words. `next` is the character right after them, '' at the end. A backslash before spaces at the end is
 * escaped too: they go outside of the mark that closes here, and it would escape the mark. A bare address that
 * would take along what follows it gets an escaped colon or dot, and stays the text it is.
 */
const plainWords = (s: string, next: string): string =>
  s
    .replace(/[`*_~[\]]|<(?=[A-Za-z/!?])|\\(?=[!-/:-@[-`{-~\n]|\s*$)/g, '\\$&')
    .replace(/!$/, next.startsWith('[') ? '\\!' : '!')
    .replace(BARE, (address, at: number, all: string) => {
      const after = all[at + address.length] ?? next
      const runsOn = address.includes('\\') || (after !== '' && !/^[ \t>]/.test(after))
      return runsOn ? address.replace(/(https?)(?=:\/\/)|(www)(?=\.)/gi, '$&\\') : address
    })

/** A code span on each line: one that runs over a break would lose it. */
const codeSpans = (s: string) =>
  s
    .split('\n')
    .map((line) => {
      if (!line) return ''
      const marks = '`'.repeat(Math.max(1, ...[...line.matchAll(/`+/g)].map(([run]) => run.length + 1)))
      const spaced = line.startsWith(' ') && line.endsWith(' ') && line.trim() !== ''
      const pad = spaced || line.startsWith('`') || line.endsWith('`') ? ' ' : ''
      return marks + pad + line + pad + marks
    })
    .join('\n')

/** `prev` is the character before it, '' at the start. */
type Run = Extract<Inline[number], { type: 'text' }> & { readonly href?: string; readonly prev: string }
/**
 * Put between a `*` that closes and another sign that starts with one, or the two would be read as one.
 * Invisible in any Markdown, and the one comment that is not read as words (parsing.ts).
 */
export const NOTHING = '<!-- -->'

const signOf = ({ styles }: Run) => (styles.code ? '' : `${styles.bold ? '**' : ''}${styles.italic ? '*' : ''}`)

/** What comes right after a run: a character, '' at the end, or a mark that closes there. */
type Next = { readonly char: string; readonly closes: boolean }
const closing = (sign: string, next: Next): Next => (sign ? { char: sign.charAt(0), closes: true } : next)

/** Runs in groups that share what `keyOf` says of them, each written knowing what comes after it. */
function grouped(runs: readonly Run[], keyOf: (r: Run) => unknown, next: Next, write: Write): string {
  const groups: Run[][] = []
  for (const r of runs) {
    const last = groups.at(-1)
    if (last?.[0] && keyOf(last[0]) === keyOf(r)) last.push(r)
    else groups.push([r])
  }
  const parts: string[] = []
  let after = next
  for (const group of groups.toReversed()) {
    const part = group[0] ? write(group[0], group, after) : ''
    // Spaces before a mark that closes go behind it (`wrapped`).
    if (after.closes ? part.trim() : part) after = { char: part.charAt(0), closes: false }
    parts.push(part)
  }
  return parts.reverse().join('')
}
type Write = (first: Run, group: readonly Run[], next: Next) => string

/** A mark does not stand next to a space: those at the ends go outside of it. */
function wrapped(inner: string, sign: string, next: Next): string {
  const words = inner.trim()
  if (!sign || !words) return inner
  const before = inner.slice(0, inner.length - inner.trimStart().length)
  const behind = inner.slice(inner.trimEnd().length)
  const apart = sign === '*' && !behind && next.char === '*' ? NOTHING : ''
  return before + sign + words + sign + apart + behind
}

const marked = (runs: readonly Run[]): string =>
  grouped(runs, signOf, { char: '', closes: false }, (first, same, after) => {
    const sign = signOf(first)
    const strikeOf = (r: Run) => r.styles.strike === true && !r.styles.code
    const inner = grouped(same, strikeOf, closing(sign, after), (one, struck, then) => {
      const strike = strikeOf(one) ? '~~' : ''
      const words = grouped(
        struck,
        (r) => r.href,
        closing(strike, then),
        (r, link, last) => linked(link, r.href, last),
      )
      return wrapped(words, strike, then)
    })
    return wrapped(inner, sign, after)
  })

function linked(runs: readonly Run[], href: string | undefined, next: Next): string {
  const words = (r: Run, after: string) => (r.styles.code ? codeSpans(r.text) : plainWords(r.text, after))
  if (href === undefined) return runs.map((r, i) => words(r, i < runs.length - 1 ? '`' : next.char)).join('')
  // The editor puts a line break into the link before it, where it would be part of what the link says.
  const said = runs.map((r) => r.text).join('')
  // Count trailing newlines by walking back from the end. `/\n*$/` on a long run of newlines before one
  // other character backtracks once per newline at every start position, which is quadratic (a link label
  // of 48k newlines stalls the event loop for ~0.8 s). This does the same in one linear pass.
  let end = said.length
  while (end > 0 && said.charCodeAt(end - 1) === 10) end--
  const breaks = said.slice(end)
  if (said.slice(0, said.length - breaks.length) === href)
    return selfLink(href, runs[0]?.prev ?? '', next.closes ? next.char : breaks || next.char) + breaks
  const label = runs.map((r) => words(r, '')).join('')
  return `[${label.slice(0, label.length - breaks.length)}](${href.replace(/[()]/g, '\\$&')})${breaks}`
}

/** Whether a line of text would be read as the start of something else. */
const STARTS = /^[ \t]*(?:[#>=|<]|`{3}|~{3}|(?:[-*+]|\d+[.)])(?:[ \t]|$)|(?:[-*_][ \t]*){3}|:?-+:?[ \t]*\|)/
const FIRST = /^[ \t]*(?:>|#{1,6}(?:[ \t]|$)|[-+](?:[ \t]|$)|(?:-[ \t]*){3,}$|(\d+)[.)](?=[ \t]|$))/

/**
 * A block's inline content. `lines`: a paragraph or a quote, whose breaks are lines of their own where the
 * next one is still text; `line` and `cell`: all on one line.
 */
export function inlineMarkdown(content: Inline, where: 'lines' | 'line' | 'cell'): string {
  let prev = ''
  const run = (t: Extract<Inline[number], { type: 'text' }>, link: { href?: string } = {}): Run => {
    const made = { ...t, ...link, prev }
    prev = t.text.at(-1) ?? prev
    return made
  }
  const runs = content.flatMap((c): Run[] =>
    c.type === 'link' ? c.content.map((t) => run(t, { href: c.href })) : c.text ? [run(c)] : [],
  )
  const whole = marked(runs)
  if (where === 'cell') return whole.replace(/\n/g, '<br>').replace(/\|/g, '\\|')
  const lines = whole.split('\n')
  let text = ''
  for (const [i, line] of lines.entries()) {
    const next = lines[i + 1]
    text += line
    if (next === undefined) break
    const own = where === 'lines' && text !== '' && line !== '' && !line.endsWith('\\') && /^[^ \t]/.test(next)
    // A backslash would be read as part of a bare address.
    const hard = /(?<!\]\(|<)https?:\/\/[^\s<>]+$/i.test(line) ? '  \n' : '\\\n'
    text += own && !STARTS.test(next) ? hard : '<br>'
  }
  return text.replace(FIRST, (m, digits?: string) =>
    digits ? `${m.slice(0, -1)}\\${m.slice(-1)}` : m.replace(/[^ \t]/, '\\$&'),
  )
}
