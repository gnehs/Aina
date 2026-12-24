/**
 * Loads all of aina and prints each word its files keep as they load, with where: `fn <place>` for a sentence
 * that takes something and `word <place>` for a plain one. For loaded-words.test.ts, in a process of
 * its own because it has to be there before the first file is.
 */
export {}

const get = Reflect.get
const seen = new Set<string>()
Reflect.get = (target: object, key: PropertyKey, receiver?: unknown) => {
  const value = get(target, key, receiver)
  if (typeof value === 'function' || typeof value === 'string') {
    const lines = (new Error().stack ?? '').split('\n').slice(2)
    if (lines[0]?.includes('core/speaking')) {
      const at = lines.find((l) => !l.includes('core/speaking'))?.match(/server\/src\/([^:]+:\d+)/)?.[1]
      if (at) seen.add(`${typeof value === 'function' ? 'fn' : 'word'} ${at}`)
    }
  }
  return value
}
await import('../app')
await import('../adapters/http')
Reflect.get = get
console.log([...seen].sort().join('\n'))
process.exit(0)
