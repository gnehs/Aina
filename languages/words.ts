/** The words of a file as a list, and what is wrong with a translation's, as far as a program can tell. */
import { join } from 'node:path'
import { Converter } from 'opencc-js/t2cn'
import { type ModuleName, modules, repo, type Translation } from './modules'

type Leaf = string | ((...args: never[]) => unknown)
/** `path` is where it is in its file: `sidebar.openWithNew`. */
export type Leaves = ReadonlyMap<string, Leaf>

function* walk(tree: object, at: readonly string[]): Generator<readonly [string, Leaf]> {
  for (const [key, value] of Object.entries(tree)) {
    const path = [...at, key]
    if (typeof value === 'string' || typeof value === 'function') yield [path.join('.'), value]
    else if (typeof value === 'object' && value !== null) yield* walk(value, path)
  }
}

export async function leavesOf(name: ModuleName, l: Translation | 'zh-TW'): Promise<Leaves> {
  const module = modules[name]
  const [path, words] =
    l === 'zh-TW' ? [module.original, module.words.original] : [module.to(l), module.words.translation(l)]
  const all: Record<string, object | undefined> = await import(join(repo, path))
  const tree = all[words]
  if (!tree) throw new Error(`${path} has no ${words}`)
  return new Map(walk(tree, []))
}

const chinese = /\p{Script=Han}/u
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const fullWidth = /[、。「」『』（）：；，？！《》〈〉]/u

/**
 * The kanji a Japanese reader meets: the first level of JIS X 0208, which the browser's own Shift_JIS table
 * gives. What Chinese uses and Japanese does not (這, 們, 檔) is outside it.
 */
const everyday: ReadonlySet<string> = new Set(
  Array.from({ length: 0x98 - 0x88 + 1 }, (_, i) => 0x88 + i).flatMap((lead) =>
    Array.from({ length: 0xfc - 0x40 + 1 }, (_, i) => 0x40 + i)
      .filter((trail) => trail !== 0x7f && !(lead === 0x98 && trail > 0x72))
      .map((trail) => new TextDecoder('shift_jis').decode(new Uint8Array([lead, trail]))),
  ),
)
const beyond = (words: string) => [...words].filter((c) => chinese.test(c) && !everyday.has(c) && !rare.has(c))
/** Second-level kanji that everyday Japanese does write, and the mark that repeats one. */
const rare: ReadonlySet<string> = new Set(['々', '瞑'])

/** Names stay in their own script: a language in the list of languages, a place in an example. */
const names = /繁體中文|简体中文|日本語|PingFang|Noto Sans/g

/** Characters simplified Chinese writes another way, asked one at a time: words are not what is in question. */
const plain = Converter({ from: 't', to: 'cn' })

/** What a person would see of a leaf: a function's own code, whose words are between its other signs. */
const shown = (leaf: Leaf) => String(leaf).replace(names, '')

/** Why these words cannot be in `l`, or null. `original` is the same leaf in Traditional Chinese. */
export function strange(l: Translation, leaf: Leaf, original: Leaf | undefined): string | null {
  const words = shown(leaf)
  if (l === 'en') {
    const found = [...words].filter((c) => chinese.test(c) || kana.test(c) || fullWidth.test(c))
    return found.length ? `not English: ${[...new Set(found)].slice(0, 12).join('')}` : null
  }
  if (l === 'ja') {
    const found = beyond(words)
    if (found.length) return `not Japanese: ${[...new Set(found)].slice(0, 12).join('')}`
    if (original !== undefined && words === shown(original) && chinese.test(words) && [...words].length > 8)
      return 'the same as the Chinese'
  }
  if (l === 'zh-CN') {
    const found = [...words].filter((c) => plain(c) !== c)
    if (found.length) return `not simplified: ${[...new Set(found)].slice(0, 12).join('')}`
  }
  return null
}

const identifier = /^[\x21-\x7e]+$/

/**
 * Everything wrong with one tree of words. Keys say in English what the words are for (docs/decisions/59):
 * neither the words themselves nor any other script.
 */
export function wrongWith(original: Leaves, translation: Leaves, l: Translation): string[] {
  const keys = [...original.keys()].filter((path) => !identifier.test(path))
  return [
    ...keys.map((path) => `${path}: the key is not plain English`),
    ...[...translation].flatMap(([path, leaf]) => {
      const from = original.get(path)
      const said: string[] = []
      if (typeof leaf === 'function' && typeof from === 'function' && leaf.length !== from.length)
        said.push(`takes ${leaf.length} of the ${from.length} arguments`)
      const odd = strange(l, leaf, from)
      if (odd) said.push(odd)
      if (typeof leaf === 'string' && !leaf.trim() && typeof from === 'string' && from.trim()) said.push('empty')
      return said.map((why) => `${path}: ${why}`)
    }),
  ]
}
