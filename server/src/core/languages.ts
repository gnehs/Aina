/**
 * The languages Aina speaks (docs/decisions/59). Traditional Chinese is the original: every other one has
 * the type of its words, so a key that is missing fails the type check, and languages/ at the root checks
 * what types cannot see. No node module here, since web/ loads this too.
 */
export const languages = ['zh-TW', 'en', 'ja', 'zh-CN'] as const
export type Language = (typeof languages)[number]
export const original: Language = 'zh-TW'

/** What each one calls itself, the same whichever is shown. */
export const languageNames: Readonly<Record<Language, string>> = {
  'zh-TW': '繁體中文',
  en: 'English',
  ja: '日本語',
  'zh-CN': '简体中文',
}

export const isLanguage = (s: string | null | undefined): s is Language => languages.some((l) => l === s)

/** The type of a translation of `T`: the same keys, arguments and lengths, any words. */
export type Words<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => Words<R>
    : { readonly [K in keyof T]: Words<T[K]> }

/**
 * The one Aina has for a tag of a browser or a system: `ja-JP`, `zh-Hant-HK`, `en_US.UTF-8`. Chinese goes by
 * its script when the tag names one, then by where it is spoken.
 */
export function languageOf(tag: string): Language | null {
  const [name, ...rest] = tag.trim().toLowerCase().split('.')[0]?.split(/[-_]/) ?? []
  if (name === 'en' || name === 'ja') return name
  if (name !== 'zh') return null
  if (rest.includes('hant')) return 'zh-TW'
  if (rest.includes('hans')) return 'zh-CN'
  return rest.some((r) => r === 'tw' || r === 'hk' || r === 'mo') ? 'zh-TW' : 'zh-CN'
}

/** The first of a browser's Accept-Language that Aina has, by how much each is wanted. */
export function wantedLanguage(accept: string | null | undefined): Language | null {
  const asked = (accept ?? '').split(',').flatMap((part, at) => {
    const [tag = '', ...params] = part.split(';')
    const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find((v) => v !== undefined)
    const weight = q === undefined ? 1 : Number(q)
    const language = languageOf(tag)
    return language && weight > 0 ? [{ language, weight, at }] : []
  })
  return asked.toSorted((a, b) => b.weight - a.weight || a.at - b.at)[0]?.language ?? null
}
