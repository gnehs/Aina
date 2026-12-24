/**
 * Whole files that are translated: what agents read is written in Traditional Chinese first, and what people
 * read before they install Aina in English first (docs/decisions/59).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Language, languages } from '../server/src/core/languages'
import { repo } from './modules'

export type Family = {
  readonly name: string
  readonly original: Language
  /** Where each document of it is, in each language. */
  readonly documents: () => readonly Readonly<Record<Language, string>>[]
  /** Not translated yet: what is missing is no problem until this is gone. What is there is still checked. */
  readonly pending?: true
}

const under = (folder: string): string[] =>
  readdirSync(join(repo, folder), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(repo.length + 1))
    .toSorted()
const inEach = (of: (l: Language) => string) =>
  Object.fromEntries(languages.map((l) => [l, of(l)])) as Record<Language, string>

/** docs/guide/install.md, and docs/guide/ja/install.md. README.md, and README.ja.md. */
export const guideIn = (l: Language, name: string): string =>
  l === 'en' ? `docs/guide/${name}` : `docs/guide/${l}/${name}`
const readmeIn = (l: Language): string => (l === 'en' ? 'README.md' : `README.${l}.md`)

export const families: readonly Family[] = [
  {
    name: 'skills',
    original: 'zh-TW',
    pending: true,
    documents: () => under('skills').map((path) => inEach((l) => (l === 'zh-TW' ? path : `languages/${l}/${path}`))),
  },
  {
    name: 'guide',
    original: 'en',
    pending: true,
    documents: () => [
      inEach(readmeIn),
      ...readdirSync(join(repo, 'docs/guide'))
        .filter((f) => f.endsWith('.md'))
        .toSorted()
        .map((f) => inEach((l) => guideIn(l, f))),
    ],
  },
]

export const readDocument = (path: string): string | null =>
  existsSync(join(repo, path)) ? readFileSync(join(repo, path), 'utf8') : null
