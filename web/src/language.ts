import { type Language, pageLanguage } from '@aina/ui/language'

/** The language of this page, for as long as it is open: choosing another one loads the page again. */
export const language: Language = pageLanguage()

/** 4/1, and Apr 1 in English, where 4/1 is January in some places. */
export const monthStyle = language === 'en' ? 'short' : 'numeric'

/** Words a package brings of its own. Only this page's language is fetched, together with what shows them. */
export function packageWords<T>(load: Readonly<Record<Language, () => Promise<{ default: T }>>>) {
  let words: T | null = null
  return {
    bring: async () => {
      words ??= (await load[language]()).default
    },
    get: (): T => {
      if (words === null) throw new Error('the words of a package were used before they came')
      return words
    },
  }
}
