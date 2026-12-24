/**
 * Whole files that are translated: what agents read is written in Traditional Chinese first, and what people
 * read before they install Aina in English first (docs/decisions/59).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { type Language, languageNames, languages } from '../server/src/core/languages'
import { repo } from './modules'
import { toSimplified } from './zh-cn'

/** Where one document is, in each language. */
export type Paths = Readonly<Record<Language, string>>

export type Family = {
  readonly name: string
  readonly original: Language
  readonly documents: () => readonly Paths[]
  /** The first line of each, with links to the same document in the other languages. */
  readonly switched?: true
  /** What of a document at this path is not words, and the same in every language. null: nothing is checked. */
  readonly same?: (path: string, content: string) => string | null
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

const translated = (path: string) => inEach((l) => (l === 'zh-TW' ? path : `languages/${l}/${path}`))
/** The code of a file: no comments, and no sentences, such as the one a type answers a mistake with. */
const codeOf = (file: string) =>
  file
    .replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '')
    .replace(/'([^'\n]*)'/g, (string, inside: string) => (/[^\x21-\x7e]/.test(inside) ? "'…'" : string))
    .replace(/\s+/g, ' ')

export const families: readonly Family[] = [
  {
    name: 'skills',
    original: 'zh-TW',
    pending: true,
    documents: () => [...under('skills'), 'server/src/apps/agents-guide.md'].map(translated),
    same: (_, content) => [...content.matchAll(/\{\{\w+\}\}/g)].map(String).toSorted().join(' '),
  },
  {
    name: 'types',
    original: 'zh-TW',
    pending: true,
    documents: () => ['sdk/src/types.ts', 'ui/src/types.ts', 'ui/examples/budget.tsx'].map(translated),
    same: (path, content) => (path.endsWith('types.ts') ? codeOf(content) : null),
  },
  {
    name: 'guide',
    original: 'en',
    switched: true,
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

export function switchIn(l: Language, paths: Paths): string {
  const readme = paths[l].startsWith('README')
  const names = (['en', 'zh-TW', 'ja', 'zh-CN'] as const).map((other) => {
    const to = relative(dirname(paths[l]), paths[other])
    if (other === l) return languageNames[l]
    return readme ? `<a href="${to}">${languageNames[other]}</a>` : `[${languageNames[other]}](${to})`
  })
  return readme ? `<p align="center">${names.join(' · ')}</p>` : names.join(' · ')
}

/** Every link and picture of a document, with what stands around its address. */
export const targets = /(\]\()([^)\s]+)|((?:href|src)=")([^"]+)/g

/**
 * A document in zh-CN, made from the one in zh-TW: it links to the zh-CN ones, whose headings are simplified
 * too. What is not translated, such as docs/decisions, keeps its address.
 */
export function simplifiedDocument(chinese: string, paths: Paths, { switched }: Family): string {
  if (!switched) return toSimplified(chinese)
  const links: string[] = []
  const rest = chinese
    .slice(chinese.indexOf('\n'))
    .replaceAll('AINA_LANGUAGE=zh-TW', 'AINA_LANGUAGE=zh-CN')
    .replace(targets, (_, md = '', a = '', html = '', b = '') => `${md}${html}<${links.push(a || b) - 1}>`)
  return (
    switchIn('zh-CN', paths) +
    toSimplified(rest).replace(/(\]\(|(?:href|src)=")<(\d+)>/g, (_, before, n) => before + inSimplified(links[n] ?? ''))
  )
}

function inSimplified(link: string): string {
  if (link.includes('docs/decisions/') || link.includes('../decisions/')) return link
  const [path = '', anchor] = link.split('#')
  const to = path
    .replace('README.zh-TW.md', 'README.zh-CN.md')
    .replace('/zh-TW/', '/zh-CN/')
    .replace(/^(https:\/\/aina\.gnehs\.net\/)/, '$1zh-hans/')
  return anchor === undefined ? to : `${to}#${toSimplified(anchor)}`
}
