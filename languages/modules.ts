/**
 * The files words are in: the original, and where each language's translation of it goes. A translation is a
 * file of the same shape, so its header and its end differ from the original's in the same few lines.
 */
import { join } from 'node:path'
import type { Language } from '../server/src/core/languages'

export const repo = join(import.meta.dir, '..')
export type Translation = Exclude<Language, 'zh-TW'>
export const translations: readonly Translation[] = ['en', 'ja', 'zh-CN']
/** What each file exports its words as. */
const exported = { en: 'en', ja: 'ja', 'zh-CN': 'zhCN' } as const satisfies Record<Translation, string>

export type WordModule = {
  readonly original: string
  /** The translations there are of it, when not all. */
  readonly into?: readonly Translation[]
  readonly to: (l: Translation) => string
  /** What a translation has in place of a line, or a passage, of the original. */
  readonly swap: (l: Translation) => readonly (readonly [string | RegExp, string])[]
  readonly words: { readonly original: string; readonly translation: (l: Translation) => string }
}

const core = 'server/src/core'
const swapped = { original: 'zhTW' }

export const modules = {
  server: {
    original: `${core}/text.ts`,
    to: (l) => `${core}/languages/${l}.ts`,
    swap: (l) => [
      [/import type \{ Words \}.*\n(import \{ (en|ja|zhCN) \}.*\n)+/, ''],
      ["from './automation'", "from '../automation'"],
      ["from './megabytes'", "from '../megabytes'"],
      ["import { linkWords } from './text-link'\n", ''],
      ["import { spoken } from './speaking'\n", ''],
      [
        /import \{ .* \} from '\.\/text-programs'\n/,
        `import type { ServerWords } from '../text'\nimport { link } from './link.${l}'\nimport { programs } from './programs.${l}'\n\nconst { browserWords, fileNameWords, settingValueWords, terminalWords } = programs\n`,
      ],
      [/\/\*\*\n \* Every user-facing string[\s\S]*?\*\/\n/, ''],
      [
        /export const zhTW = \{ (.*), \.\.\.linkWords \}[\s\S]*$/,
        `export const ${exported[l]}: ServerWords = { $1, ...link }\n`,
      ],
    ],
    words: { ...swapped, translation: (l) => exported[l] },
  },
  programs: {
    original: `${core}/text-programs.ts`,
    to: (l) => `${core}/languages/programs.${l}.ts`,
    swap: () => [
      [/^\/\*\*[\s\S]*?\*\/\n/, ''],
      [
        /import type \{ Words \}[\s\S]*?import \{ spoken \}.*\n/,
        "import { megabytes } from '../megabytes'\nimport type { ProgramWords } from '../text-programs'\n",
      ],
      [/export const zhTW = \{([\s\S]*?)\n\}[\s\S]*$/, 'export const programs: ProgramWords = {$1\n}\n'],
    ],
    words: { ...swapped, translation: () => 'programs' },
  },
  link: {
    original: `${core}/text-link.ts`,
    to: (l) => `${core}/languages/link.${l}.ts`,
    swap: (l) => [
      ['/connect.md?l=zh-TW', `/connect.md?l=${l}`],
      ["import type { Words } from './languages'", "import type { LinkWords } from '../text-link'"],
      [/const link = \{/, 'const words = {'],
      [
        /\/\*\* Said by the web app[\s\S]*$/,
        'export const link: LinkWords = { linkText: words, connectPrompt: prompt }\n',
      ],
    ],
    words: { original: 'linkWords', translation: () => 'link' },
  },
  connect: {
    original: `${core}/connect-words.ts`,
    to: (l) => `${core}/languages/connect.${l}.ts`,
    swap: () => [
      [/^\/\*\*[\s\S]*?\n\n/, "import type { ConnectWords } from '../connect-words'\n\n"],
      ['export const zhTW = {', 'export const connect: ConnectWords = {'],
      [/\} as const\n[\s\S]*$/, '}\n'],
    ],
    words: { original: 'zhTW', translation: () => 'connect' },
  },
  starters: {
    original: `${core}/starters/words.ts`,
    to: (l) => `${core}/languages/starters.${l}.ts`,
    swap: () => [
      [/^\/\*\*[\s\S]*?\n\n/, "import type { StarterWords } from '../starters/words'\n\n"],
      ['export const zhTW = {', 'export const starters: StarterWords = {'],
      [/\} as const\n[\s\S]*$/, '}\n'],
    ],
    words: { original: 'zhTW', translation: () => 'starters' },
  },
  /** Not in English, which is what the icons are named in. */
  icons: {
    original: `${core}/icon-words.ts`,
    into: ['ja', 'zh-CN'],
    to: (l) => `${core}/languages/icons.${l}.ts`,
    swap: () => [
      [/^\/\*\*[\s\S]*?\n\n/, "import type { IconWords } from '../icon-words'\n\n"],
      ['export const zhTW = {', 'export const icons: IconWords = {'],
      [/\} as const\n[\s\S]*$/, '}\n'],
    ],
    words: { original: 'zhTW', translation: () => 'icons' },
  },
  web: {
    original: 'web/src/text.ts',
    to: (l) => `web/src/languages/${l}.ts`,
    swap: (l) => [
      ["import type { Words } from '../../server/src/core/languages'\n", ''],
      [
        "import { linkWords } from '../../server/src/core/text-link'",
        `import { link } from '../../../server/src/core/languages/link.${l}'`,
      ],
      ["from './domain'\n", "from '../domain'\nimport type { WebWords } from '../text'\n"],
      [/linkWords\./g, 'link.'],
      ["toLocaleString('zh-TW')", `toLocaleString('${l}')`],
      ['export const text = {', 'export const text: WebWords = {'],
      [/\n\/\*\* What a translation[\s\S]*$/, ''],
    ],
    words: { original: 'text', translation: () => 'text' },
  },
  sdk: {
    original: 'sdk/src/text.ts',
    to: (l) => `sdk/src/languages/${l}.ts`,
    swap: () => [
      [/^import [\s\S]*?\n\n/, "import type { SdkWords } from '../text'\n\n"],
      [/\/\*\* What the SDK says[^\n]*\n/, ''],
      ['export const zhTW = {', 'export const text: SdkWords = {'],
      [/\} as const\n[\s\S]*$/, '}\n'],
    ],
    words: { original: 'zhTW', translation: () => 'text' },
  },
  /** What `aina-dev` says in the terminal. */
  dev: {
    original: 'app-kit/bin/words/text.ts',
    to: (l) => `app-kit/bin/words/${l}.ts`,
    swap: () => [
      [/^import [\s\S]*?\n\n/, "import type { DevWords } from './text'\n\n"],
      [/\/\*\* What `aina-dev`[^\n]*\n/, ''],
      ['export const zhTW = {', 'export const text: DevWords = {'],
      [/\} as const\n[\s\S]*$/, '}\n'],
    ],
    words: { original: 'zhTW', translation: () => 'text' },
  },
  ui: {
    original: 'ui/src/text.ts',
    to: (l) => `ui/src/languages/${l}.ts`,
    swap: () => [
      [/^import [\s\S]*?\n\n/, "import type { UiWords } from '../text'\n\n"],
      [/\/\*\* The few words[^\n]*\n/, ''],
      ['export const zhTW = {', 'export const text: UiWords = {'],
      [/\} as const\n[\s\S]*$/, '}\n'],
    ],
    words: { original: 'zhTW', translation: () => 'text' },
  },
} as const satisfies Record<string, WordModule>
export type ModuleName = keyof typeof modules
export const moduleNames = Object.keys(modules) as ModuleName[]
export function translationsOf(name: ModuleName): readonly Translation[] {
  const module: WordModule = modules[name]
  return module.into ?? translations
}

/** The original in the shape of `l`'s file, its words still to be translated. */
export function scaffold(name: ModuleName, l: Translation, source: string): string {
  const module: WordModule = modules[name]
  return module.swap(l).reduce((s, [from, to]) => {
    const next = typeof from === 'string' ? s.replaceAll(from, to) : s.replace(from, to)
    if (next === s) throw new Error(`${module.original}: nothing matches ${from}, see languages/modules.ts`)
    return next
  }, source)
}
