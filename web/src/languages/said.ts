import type { ProgramWords } from '../../../server/src/core/text-programs'
import type { WebWords } from '../text'

/** What the page's language says, brought by its first script (web/languages.ts). */
export type Said = { readonly text: WebWords; readonly fileNameWords: ProgramWords['fileNameWords'] }

let words: Said | null = null
export const say = (brought: Said) => {
  words = brought
}
export const said = (): Said => {
  if (!words) throw new Error('the words of this page have not come')
  return words
}
