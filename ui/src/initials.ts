const graphemes = new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' })
const han = /^\p{Script=Han}/u

/**
 * The words in a person's circle. A Chinese name gives its last two characters, since the first is a family
 * name that many share; any other gives its first letter. Brackets, spaces and pictures before it are passed.
 */
export function initials(name: string): string {
  const all = [...graphemes.segment(name.normalize('NFKC'))].map((s) => s.segment)
  const from = all.findIndex((g) => /[\p{L}\p{N}]/u.test(g))
  const first = all[from]
  if (!first) return '?'
  if (!han.test(first)) return first.toUpperCase()
  const rest = all.slice(from)
  const end = rest.findIndex((g) => !han.test(g))
  return rest
    .slice(0, end < 0 ? rest.length : end)
    .slice(-2)
    .join('')
}
