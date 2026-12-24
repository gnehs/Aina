/**
 * What is wrong with the translations, one line each, each beginning with the file to change. Missing keys do
 * not get here: they fail the type check. languages.test.ts runs this, and so does `bun run languages`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Language, languages } from '../server/src/core/languages'
import { type Family, families, readDocument, simplifiedDocument, switchIn } from './documents'
import { brokenLinks } from './links'
import { behind, digest, type Pair, readLock, sectionsOf } from './lock'
import { type ModuleName, moduleNames, modules, repo, type Translation, translationsOf } from './modules'
import { leavesOf, strange, wrongWith } from './words'
import { simplified } from './write'

/** The languages people and agents write. zh-CN is made from zh-TW, so there it is enough to be that. */
export const written = (original: Language): Language[] =>
  (['zh-TW', 'en', 'ja'] as const).filter((l) => l !== original)

export async function pairsOf(name: ModuleName, l: Translation): Promise<Map<string, Pair>> {
  const [original, translation] = await Promise.all([leavesOf(name, 'zh-TW'), leavesOf(name, l)])
  const now = sectionsOf(translation)
  return new Map([...sectionsOf(original)].map(([s, of]) => [s, { original: of, translation: now.get(s) ?? '' }]))
}

async function problemsOfWords(name: ModuleName, l: Translation): Promise<string[]> {
  const file = modules[name].to(l)
  if (l === 'zh-CN') {
    const { content } = simplified(name)
    return readFileSync(join(repo, file), 'utf8') === content
      ? []
      : [`${file}: not what ${modules[name].original} gives now. Run bun run languages`]
  }
  const [original, translation] = await Promise.all([leavesOf(name, 'zh-TW'), leavesOf(name, l)])
  const stale = behind(readLock()[file] ?? {}, await pairsOf(name, l))
  return [
    ...wrongWith(original, translation, l).map((why) => `${file}: ${why}`),
    ...stale.map(
      (s) => `${file}: ${s || 'the top'} is older than ${modules[name].original}. Translate it, then bun run languages`,
    ),
  ]
}

/** Without what stands in every language's document alike: where links go, and anchors old links go to. */
const alike = (content: string) => content.replace(/<a (?:id|name)="[^"]*"/g, '').replace(/\]\([^)]*\)/g, '')

function problemsOfFamily(family: Family): string[] {
  const { documents, original, pending, switched, same = () => null } = family
  const lock = readLock()
  return documents().flatMap((paths) => {
    const source = readDocument(paths[original])
    const chinese = readDocument(paths['zh-TW'])
    const missing = (path: string) => (pending ? [] : [`${path}: missing. It translates ${paths[original]}`])
    if (source === null) return missing(paths[original])
    const cn = readDocument(paths['zh-CN'])
    const made = chinese === null || cn === simplifiedDocument(chinese, paths, family)
    const unswitched = languages.filter((l) => {
      const content = switched ? readDocument(paths[l]) : null
      return content !== null && !content.startsWith(`${switchIn(l, paths)}\n`)
    })
    return [
      ...unswitched.map((l) => `${paths[l]}: begins without ${switchIn(l, paths)}`),
      ...(cn === null
        ? missing(paths['zh-CN'])
        : made
          ? []
          : [`${paths['zh-CN']}: not what ${paths['zh-TW']} gives now. Run bun run languages`]),
      ...written(original).flatMap((l) => {
        const path = paths[l]
        const content = readDocument(path)
        if (content === null) return missing(path)
        const odd = l === 'zh-TW' ? null : strange(l, alike(content), undefined)
        const now = new Map([['', { original: digest(source), translation: digest(content) }]])
        return [
          ...(odd ? [`${path}: ${odd}`] : []),
          ...(same(path, content) === same(path, source)
            ? []
            : [`${path}: the code is not that of ${paths[original]}`]),
          ...(behind(lock[path] ?? {}, now).length
            ? [`${path}: older than ${paths[original]}. Translate what changed, then bun run languages`]
            : []),
        ]
      }),
    ]
  })
}

export async function allProblems(): Promise<string[]> {
  const words = moduleNames.flatMap((name) => translationsOf(name).map((l) => problemsOfWords(name, l)))
  return [...(await Promise.all(words)).flat(), ...families.flatMap(problemsOfFamily), ...brokenLinks()]
}
