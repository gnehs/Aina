// The repo's typecheck reads this. In the project words.ts stands here, written in the maker's language.
import type { StarterWords } from '../../../../src/core/starters/words'

export declare const words: StarterWords['travel']['app'] & {
  readonly lang: string
  readonly mapLang: string
}
