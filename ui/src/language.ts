/**
 * What language the components' own words, numbers and dates are in: that of the page, `<html lang>`. An app's
 * page says Traditional Chinese until the app sets `document.documentElement.lang` itself, before it renders
 * (docs/decisions/59). Asked each time, because an app's own first line runs after these files have loaded.
 */
export type Language = 'zh-TW' | 'en' | 'ja' | 'zh-CN'

export function pageLanguage(): Language {
  const lang = typeof document === 'undefined' ? '' : document.documentElement.lang.toLowerCase()
  if (/^en\b/.test(lang)) return 'en'
  if (/^ja\b/.test(lang)) return 'ja'
  return /^zh-(hans|cn|sg)\b/.test(lang) ? 'zh-CN' : 'zh-TW'
}

/** The type of a translation of `T`: the same keys, arguments and lengths, any words. */
export type Words<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => Words<R>
    : { readonly [K in keyof T]: Words<T[K]> }

type Tree = object
const isTree = (v: unknown): v is Tree => typeof v === 'object' && v !== null && !Array.isArray(v)

/** One tree of words that reads as the page's language at that moment, so `const t = text.date` may be kept. */
export function spoken<T extends object>(words: Readonly<Record<Language, T>>, language = pageLanguage): T {
  return new Proxy(words['zh-TW'], {
    get(_, key) {
      const of = (l: Language): unknown => Reflect.get(words[l], key)
      const value = of(language())
      if (!isTree(value)) return value
      return spoken(
        { 'zh-TW': of('zh-TW'), en: of('en'), ja: of('ja'), 'zh-CN': of('zh-CN') } as Record<Language, Tree>,
        language,
      )
    },
  })
}
