/**
 * `bun run languages`, after a change to words or to a document that is translated: makes every zh-CN file
 * anew, writes down what the other translations were made from, and says what is left to translate.
 *
 *   --same <file>[:<section>]   the original changed, and the translation still says it
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { allProblems, pairsOf, written } from './check'
import { families, readDocument, simplifiedDocument } from './documents'
import { caughtUp, digest, type Lock, readLock, writeLock } from './lock'
import { moduleNames, modules, repo, translationsOf } from './modules'
import { simplified } from './write'

const args = process.argv.slice(2)
const same = new Set(args.flatMap((a, i) => (args[i - 1] === '--same' ? [a] : [])))
if (args.length !== same.size * 2) {
  console.error('usage: bun run languages [--same <file>[:<section>]]…')
  process.exit(2)
}
const holds = (file: string) => (section: string) => same.has(file) || same.has(`${file}:${section}`)
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), content)
}

const old = readLock()
const lock: Lock = {}
for (const name of moduleNames) {
  for (const l of translationsOf(name)) {
    const file = modules[name].to(l)
    if (l === 'zh-CN') put(file, simplified(name).content)
    else lock[file] = caughtUp(old[file] ?? {}, await pairsOf(name, l), holds(file))
  }
}
for (const family of families) {
  const { documents, original } = family
  for (const paths of documents()) {
    const source = readDocument(paths[original])
    const chinese = readDocument(paths['zh-TW'])
    if (chinese !== null) put(paths['zh-CN'], simplifiedDocument(chinese, paths, family))
    for (const l of written(original)) {
      const path = paths[l]
      const content = readDocument(path)
      if (source === null || content === null) continue
      const now = new Map([['', { original: digest(source), translation: digest(content) }]])
      lock[path] = caughtUp(old[path] ?? {}, now, holds(path))
    }
  }
}
writeLock(lock)

const problems = await allProblems()
for (const line of problems) console.error(line)
console.log(problems.length ? `${problems.length} left` : 'every language says the same')
process.exit(problems.length ? 1 : 0)
