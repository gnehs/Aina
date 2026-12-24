import { AsyncLocalStorage } from 'node:async_hooks'
import { type Language, languages, original } from './languages'

/**
 * Whose language words are in (docs/decisions/59). One process answers people of several languages at once,
 * so each request carries its own, through everything it waits for. What nobody asked for, such as the log and
 * a schedule, is in the server's.
 */
const asked = new AsyncLocalStorage<{ language: Language }>()
let ours: Language = original

export const serverLanguage = (): Language => ours
export const currentLanguage = (): Language => asked.getStore()?.language ?? ours

/** Runs `work` for someone who reads `language`. `speak` may still change it while it runs. */
export const inLanguage = <T>(language: Language, work: () => T): T => asked.run({ language }, work)

/** Once a request turns out to be from someone who chose a language. Does nothing outside `inLanguage`. */
export function speak(language: Language): void {
  const store = asked.getStore()
  if (store) store.language = language
}

/** `on`, with each call of its own in the language of now. For a socket, which is heard long after its request. */
export function speaking<A extends unknown[]>(on: (...args: A) => void): (...args: A) => void {
  const language = currentLanguage()
  return (...args) => inLanguage(language, () => on(...args))
}

/** The server's own language: its setting, or AINA_LANGUAGE. */
export function setServerLanguage(language: Language): void {
  ours = language
}

type Tree = { readonly [key: string]: unknown }
const isTree = (v: unknown): v is Tree => typeof v === 'object' && v !== null && !Array.isArray(v)

const each = <V>(of: (l: Language) => V) => Object.fromEntries(languages.map((l) => [l, of(l)])) as Record<Language, V>

/** A word in any language → the same in each. Filled in when it is first asked. */
const known = new Map<string, Readonly<Record<Language, unknown>>>()
const unread: Readonly<Record<Language, Tree>>[] = []
function learn(words: Readonly<Record<Language, Tree>>): void {
  for (const [key, value] of Object.entries(words[original])) {
    const same = each((l) => words[l][key])
    if (isTree(value)) learn(same as Record<Language, Tree>)
    else if (typeof value === 'string')
      for (const said of Object.values(same)) if (typeof said === 'string' && !known.has(said)) known.set(said, same)
  }
}

/**
 * One tree of words that reads as whichever language is current at that moment, so a caller writes
 * `text.errors.notFound` and keeps `const t = text.errors` for as long as it likes. Only a single word, taken
 * while its file loads, stays in the original: `translated` is for those.
 */
export function spoken<T extends object>(words: Readonly<Record<Language, T>>): T {
  unread.push(words as Readonly<Record<Language, Tree>>)
  return new Proxy(words[original], readAs(words) as ProxyHandler<T>)
}

function readAs(words: Readonly<Record<Language, object>>): ProxyHandler<object> {
  const below = new Map<PropertyKey, object>()
  return {
    get(_, key) {
      const value: unknown = Reflect.get(words[currentLanguage()], key)
      if (!isTree(value)) return value
      let inner = below.get(key)
      if (!inner) {
        const of = each((l) => Reflect.get(words[l], key) as object)
        inner = new Proxy(of[original], readAs(of))
        below.set(key, inner)
      }
      return inner
    },
  }
}

/** Puts text in the order its reader's language has. */
export function comparing(options: Intl.CollatorOptions): (a: string, b: string) => number {
  const collators = each((l) => new Intl.Collator(l, options))
  return (a, b) => collators[currentLanguage()].compare(a, b)
}

const leaves = (words: Tree): string[] =>
  Object.keys(words).flatMap((key) => {
    const word = words[key]
    return isTree(word) ? leaves(word) : typeof word === 'string' ? [word] : []
  })

/** `translated` for the words of one branch of `text` only, where other strings may stand beside them. */
export function translatedAmong(branch: object): (word: string) => string {
  let same: ReadonlyMap<string, Readonly<Record<Language, string>>> | undefined
  return (word) => {
    if (!same) {
      const of = each((l) => inLanguage(l, () => leaves(branch as Tree)))
      same = new Map(
        of[original].flatMap((_, i) => {
          const said = each((l) => of[l][i] ?? '')
          return Object.values(said).map((w) => [w, said] as const)
        }),
      )
    }
    return same.get(word)?.[currentLanguage()] ?? word
  }
}

/** Words fixed while a file loaded, such as a tool's summary or a schema's message, in the current language. */
export function translated(words: string): string {
  for (const tree of unread.splice(0)) learn(tree)
  const same = known.get(words)?.[currentLanguage()]
  return typeof same === 'string' ? same : words
}
