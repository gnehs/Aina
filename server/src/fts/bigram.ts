/**
 * Tokenization for Chinese search, pure. CJK runs (Han, kana, Hangul) become overlapping bigrams,
 * a one-character run stays as that character, and other runs become NFKC-lowercased words.
 * Index text and query text go through the same function, so "飯店" matches "東京飯店".
 * The result is space-separated, and SQLite's unicode61 tokenizer only has to split on spaces.
 */
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const word = /[\p{L}\p{N}]/u

const kinds = { unknown: 0, between: 1, cjk: 2, word: 3 } as const
type Kind = (typeof kinds)[keyof typeof kinds]
const kindOf = (ch: string): Kind => (cjk.test(ch) ? kinds.cjk : word.test(ch) ? kinds.word : kinds.between)

/** `kindOf` for each character of one UTF-16 unit that has come by so far. */
const seen = new Uint8Array(0x10000)
function kindOfUnit(unit: number): Kind {
  const known = seen[unit] as Kind
  if (known !== kinds.unknown) return known
  const kind = kindOf(String.fromCharCode(unit))
  seen[unit] = kind
  return kind
}

/** Every text that is written goes through here, a whole table at a time: it looks at each character once. */
export function tokens(input: string): string[] {
  const s = input.normalize('NFKC').toLowerCase()
  const out: string[] = []
  let kind: Kind = kinds.between
  /** Where the run began that `kind` is of, and the character before this one in it. */
  let start = 0
  let before = -1
  const endRun = (end: number) => {
    if (kind === kinds.word || (kind === kinds.cjk && before === start)) out.push(s.slice(start, end))
  }
  let at = 0
  while (at < s.length) {
    const code = s.codePointAt(at) ?? 0
    const next = at + (code > 0xffff ? 2 : 1)
    const now = code > 0xffff ? kindOf(s.slice(at, next)) : kindOfUnit(code)
    if (now !== kind) {
      endRun(at)
      kind = now
      start = at
    } else if (kind === kinds.cjk) out.push(s.slice(before, next))
    before = at
    at = next
  }
  endRun(at)
  return out
}

export function indexText(input: string): string {
  return tokens(input).join(' ')
}

/**
 * An FTS5 MATCH expression: each whitespace-separated term of the query must appear, and a term's
 * bigrams must appear next to each other. Returns null when the query has nothing searchable.
 */
export function matchQuery(query: string): string | null {
  const terms = query
    .split(/\s+/)
    .map((t) => tokens(t))
    .filter((t) => t.length > 0)
  if (terms.length === 0) return null
  return terms.map((t) => `"${t.join(' ').replace(/"/g, '""')}"`).join(' AND ')
}
