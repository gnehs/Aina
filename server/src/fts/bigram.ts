/**
 * Tokenization for Chinese search, pure. CJK runs (Han, kana, Hangul) become overlapping bigrams,
 * a one-character run stays as that character, and other runs become NFKC-lowercased words.
 * Index text and query text go through the same function, so "飯店" matches "東京飯店".
 * The result is space-separated, and SQLite's unicode61 tokenizer only has to split on spaces.
 */
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const word = /[\p{L}\p{N}]/u

export function tokens(input: string): string[] {
  const s = input.normalize('NFKC').toLowerCase()
  const out: string[] = []
  let run = ''
  let latin = ''
  const flushRun = () => {
    const chars = [...run]
    if (chars.length === 1) out.push(chars[0] ?? '')
    for (let i = 0; i + 1 < chars.length; i++) out.push(`${chars[i]}${chars[i + 1]}`)
    run = ''
  }
  const flushLatin = () => {
    if (latin) out.push(latin)
    latin = ''
  }
  for (const ch of s) {
    if (cjk.test(ch)) {
      flushLatin()
      run += ch
    } else if (word.test(ch)) {
      flushRun()
      latin += ch
    } else {
      flushRun()
      flushLatin()
    }
  }
  flushRun()
  flushLatin()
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
