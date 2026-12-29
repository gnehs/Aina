/**
 * `bun run test --release`: every test that needs no browser window of its own. The server's files run side by
 * side, and web/, ui/, sdk/ and languages/ beside them. How long each file took is kept, so that the next run
 * starts the slowest first; it is only a hint, and may be deleted. `--shard=1/3` runs a third of the files, for as
 * many machines. Without either it runs nothing and says what to run instead: this is for before a release.
 *
 * With `--release`, a file that passed earlier today is left out while all it can see is as it was (unchanged.ts).
 * `--fresh` runs those too. `--shard` leaves out nothing.
 */
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { allTests } from './before-release'
import { sharedOutAndTimed } from './ci-times'
import { look } from './look'
import { finished, isTest, keysOf, type Passes, passedIn, readPasses, writePasses } from './unchanged'

const root = join(import.meta.dir, '../../..')
const cache = join(root, 'node_modules/.cache/aina')
mkdirSync(cache, { recursive: true })

/** Past this many, files wait for the same disk and the same browsers, and nothing gets faster. One core is for web/. */
const mostAtOnce = 12
const atOnce = Math.min(mostAtOnce, Math.max(1, availableParallelism() - 1))
const times = join(cache, 'test-times.json')
const asked = process.argv.slice(2)
const shard = asked.filter((a) => /^--shard=[1-9]\d*\/[1-9]\d*$/.test(a))
const release = asked.filter((a) => a === '--release')
const fresh = asked.filter((a) => a === '--fresh')
const known = shard.length + release.length + fresh.length === asked.length
if (!known || shard.length > 1 || shard.length + release.length === 0) {
  // Asked for with nothing after it, it was run hundreds of times a week while code was being written.
  console.error(
    [
      'This is every test there is, which takes minutes and is for before a release.',
      '',
      'While writing code, run what your change touches:',
      '  cd server && bun test ./src/<folder>/<file>.test.ts   the file beside what you changed, and what uses it',
      '  bun run --cwd web verify <name>                        the one or two browser checks that go past it',
      '  bun run typecheck && bun run lint',
      '',
      'Before a release: bun run test --release   (CI: --shard=<n>/<of>)',
      '  Files that passed today and that nothing has changed for are left out; --fresh runs them too.',
    ].join('\n'),
  )
  process.exit(2)
}

const others = ['web', 'ui', 'sdk', 'languages']
// Files that share nothing in web/ and the rest too (web/'s used to pass only after one another).
const beside = Math.min(3, Math.ceil(atOnce / 4))
const test = [process.execPath, 'test', '--timeout', '30000', ...shard]
/** Also the tests that `bun test <file>` leaves out, see before-release.ts. */
const env = { ...process.env, [allTests]: '1' }

const passesFile = join(cache, 'test-passes.json')
const before = shard.length ? null : look(root)
const tests = before ? [...before.files.keys()].filter(isTest) : []
const keys = before ? keysOf(before, tests) : new Map<string, string>()
const passes: Passes = before
  ? readPasses(
      await Bun.file(passesFile)
        .text()
        .catch(() => ''),
    )
  : new Map()
const passedBefore = (file: string) => !fresh.length && passes.get(file)?.key === keys.get(file)
const testsIn = (folder: string) => tests.filter((file) => file.startsWith(`${folder}/`))
const toRun = (folder: string) => testsIn(folder).filter((file) => !passedBefore(file))

function keep(kept: Passes) {
  const half = `${passesFile}.${process.pid}`
  writeFileSync(half, writePasses(kept))
  renameSync(half, passesFile)
}

if (before) {
  const all = ['server', ...others].flatMap(testsIn)
  const left = all.filter(passedBefore)
  const run = all.length - left.length
  if (left.length) {
    const passedAt = left.map((file) => passes.get(file)?.at ?? 0)
    const clock = (at: number) => new Date(at).toTimeString().slice(0, 5)
    const [first, last] = [clock(Math.min(...passedAt)), clock(Math.max(...passedAt))]
    const when = first === last ? `at ${first}` : `between ${first} and ${last}`
    console.log(
      `${run ? `Running ${run} test files.` : 'Nothing to run.'} ${left.length} passed today ${when} and nothing they can see has changed since. --fresh runs them too.\n`,
    )
  } else console.log(`Running all ${run} test files.\n`)
  if (run === 0) process.exit(0)
  // Before they start: one that is stopped halfway, or fails this time, has not passed.
  const again = new Set(all.filter((file) => !passedBefore(file)))
  keep(new Map([...passes].filter(([file]) => keys.has(file) && !again.has(file))))
}

const reports = mkdtempSync(join(cache, 'reports-'))
process.on('exit', () => rmSync(reports, { recursive: true, force: true }))
const reportOf = (folder: string) => join(reports, `${folder}.xml`)
/** The files of a folder as `bun test` takes them; for a shard it finds and divides them itself. */
const which = (folder: string) =>
  before
    ? [
        ...['--reporter=junit', `--reporter-outfile=${reportOf(folder)}`],
        ...toRun(folder).map((file) => `.${file.slice(folder.length)}`),
      ]
    : []
const runs = (folder: string) => !before || toRun(folder).length > 0

// Shards are shared out by the times in the repo, which are the same on every machine: with times of its own,
// each would leave some files out and run others twice.
const timed = shard.length ? { server: sharedOutAndTimed('server', cache), web: sharedOutAndTimed('web', cache) } : null
const hints: Readonly<Record<string, readonly string[]>> = timed
  ? { server: timed.server.args, web: timed.web.args }
  : { server: [`--timings=${times}`, '--update-timings'] }

/** What it prints, and shown as it comes when asked to. */
async function heard(stream: ReadableStream<Uint8Array>, show: boolean): Promise<string> {
  const decoder = new TextDecoder()
  let text = ''
  for await (const part of stream) {
    if (show) process.stderr.write(part)
    text += decoder.decode(part, { stream: true })
  }
  return text
}

type Ran = { readonly folder: string; readonly code: number; readonly printed: string }
async function start(folder: string, atOnce: number, show: boolean): Promise<Ran> {
  const run = Bun.spawn([...test, `--parallel=${atOnce}`, ...(hints[folder] ?? []), ...which(folder)], {
    cwd: join(root, folder),
    env: show ? env : process.env,
    stdio: ['ignore', show ? 'inherit' : 'pipe', 'pipe'],
  })
  const [out, printed] = await Promise.all([run.stdout ? heard(run.stdout, false) : '', heard(run.stderr, show)])
  return { folder, code: await run.exited, printed: out + printed }
}

const server = runs('server') ? start('server', atOnce, true) : null
// What these say is held back until the server's is over, or the two would be mixed.
const rest = others.filter(runs).map((folder) => start(folder, beside, false))

const ran: Ran[] = server ? [await server] : []
for (const one of rest) {
  const it = await one
  console.log(`\n${it.folder}/\n${it.printed.trim()}`)
  ran.push(it)
}
const failed = ran.filter((r) => r.code !== 0).map((r) => r.folder)

if (before) {
  const passed = new Set(
    ran.flatMap(({ folder, code, printed }) => {
      let report = ''
      try {
        report = readFileSync(reportOf(folder), 'utf8')
      } catch {
        // Bun ended before it wrote one, so no file is known to have passed.
      }
      return passedIn({ report, printed, code }).map((file) => join(folder, file))
    }),
  )
  for (const { folder, code, printed } of ran) {
    if (code !== 0 || finished(printed)) continue
    console.error(`\n${folder}: a test ended the process before the rest could run`)
    failed.push(folder)
  }
  if (look(root).stamp !== before.stamp) {
    console.log('\nSomething changed while the tests ran, so the next run starts over with these files.')
  } else {
    const at = Date.now()
    const now = readPasses(
      await Bun.file(passesFile)
        .text()
        .catch(() => ''),
    )
    keep(new Map([...now, ...[...passed].map((file) => [file, { key: keys.get(file) ?? '', at }] as const)]))
  }
}
if (timed) console.log(`\n${timed.server.said()}\n${timed.web.said()}`)
if (failed.length) console.error(`\nfailed: ${failed.join(', ')}`)
process.exit(failed.length ? 1 : 0)
