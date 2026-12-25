/**
 * What was filled in and an agent may not read: passwords a person typed, and hidden fields of the password
 * manager (docs/decisions/65). In memory only, to take them out of everything an agent is given of a page.
 */

/** Shorter contents are everywhere in ordinary text: only a field that holds nothing else is hidden for them. */
export const shortestContent = 4
/** From here on a page may have put spaces or dashes between the characters: `1234 5678`. */
const loosely = 6
const between = '[\\s\\-\\u00ad\\u200b]*'

const escaped = (s: string) => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
const bare = (s: string) => s.replace(/[\s\-\u00ad\u200b]+/g, '')

/** Every way a page writes the same text: as it is, in an address, in JSON and in a form. */
export function formsOf(content: string): readonly string[] {
  const form = new URLSearchParams([['', content]]).toString().slice(1)
  return [...new Set([content, encodeURIComponent(content), JSON.stringify(content).slice(1, -1), form])]
}

/** A regular expression for any of them, whatever case a page shows them in. The longest first. null: nothing to look for. */
export function patternFor(contents: Iterable<string>): string | null {
  const all = new Set<string>()
  for (const content of contents) {
    if (content.length < shortestContent) continue
    for (const form of formsOf(content)) all.add(form)
  }
  if (!all.size) return null
  return [...all]
    .sort((a, b) => b.length - a.length)
    .map((s) => {
      const letters = [...bare(s)]
      return letters.length < loosely ? escaped(s) : letters.map(escaped).join(between)
    })
    .join('|')
}

/** Of a text that was cut short, without what is left at its end of something it may not say. */
function endCut(text: string, contents: Iterable<string>, hidden: string): string {
  const low = text.toLowerCase()
  let most = 0
  for (const content of contents) {
    const start = content.toLowerCase()
    let n = Math.min(content.length, text.length)
    while (n > most && !low.endsWith(start.slice(0, n))) n--
    most = Math.max(most, n)
  }
  return most ? text.slice(0, -most) + hidden : text
}

export function createContents(hidden: string) {
  const known = new Set<string>()
  let pattern: string | null = null
  let any: RegExp | null = null
  const redact = (text: string) => (any ? text.replace(any, hidden) : text)
  return {
    add(content: string) {
      if (!content || known.has(content)) return
      known.add(content)
      pattern = patternFor(known)
      any = pattern === null ? null : new RegExp(pattern, 'giu')
    },
    clear() {
      known.clear()
      pattern = any = null
    },
    all: known as ReadonlySet<string>,
    /** What finds them in a page. null: there is nothing to look for. */
    pattern: () => pattern,
    /** Whether a field holds one of them and nothing else, however short it is. */
    is: (value: string) => value !== '' && [...known].some((c) => bare(c).toLowerCase() === bare(value).toLowerCase()),
    redact,
    /** Of a text the page's side has cut to `most` characters. */
    redactCut: (text: string, most: number) => redact(text.length < most ? text : endCut(text, known, hidden)),
  }
}
export type Contents = ReturnType<typeof createContents>
