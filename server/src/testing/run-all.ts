/**
 * `bun run test --release`: every test that needs no browser window of its own. The server's files run side by
 * side, and web/, ui/, sdk/ and languages/ beside them. How long each file took is kept, so that the next run
 * starts the slowest first; it is only a hint, and may be deleted. `--shard=1/3` runs a third of the files, for as
 * many machines. Without either it runs nothing and says what to run instead: this is for before a release.
 */
import { mkdirSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { allTests } from './before-release'
import { sharedOutAndTimed } from './ci-times'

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
if (shard.length + release.length !== asked.length || shard.length > 1 || asked.length === 0) {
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
    ].join('\n'),
  )
  process.exit(2)
}
const test = [process.execPath, 'test', '--timeout', '30000', ...shard]
/** Also the tests that `bun test <file>` leaves out, see before-release.ts. */
const env = { ...process.env, [allTests]: '1' }

// Shards are shared out by the times in the repo, which are the same on every machine: with times of its own,
// each would leave some files out and run others twice.
const timed = shard.length ? { server: sharedOutAndTimed('server', cache), web: sharedOutAndTimed('web', cache) } : null
const hint = timed?.server.args ?? [`--timings=${times}`, '--update-timings']
const server = Bun.spawn([...test, `--parallel=${atOnce}`, ...hint], {
  cwd: join(root, 'server'),
  env,
  stdio: ['ignore', 'inherit', 'inherit'],
})
// Files that share nothing here too (web/'s used to pass only after one another). What these say is held back
// until the server's is over, or the two would be mixed.
const beside = Math.min(3, Math.ceil(atOnce / 4))
const others = ['web', 'ui', 'sdk', 'languages'].map((name) => {
  const by = name === 'web' ? (timed?.web.args ?? []) : []
  const run = Bun.spawn([...test, `--parallel=${beside}`, ...by], {
    cwd: join(root, name),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const said = Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()])
  return { name, run, said }
})

const failed = (await server.exited) === 0 ? [] : ['server']
for (const { name, run, said } of others) {
  console.log(`\n${name}/\n${(await said).join('').trim()}`)
  if ((await run.exited) !== 0) failed.push(name)
}
if (timed) console.log(`\n${timed.server.said()}\n${timed.web.said()}`)
if (failed.length) console.error(`\nfailed: ${failed.join(', ')}`)
process.exit(failed.length ? 1 : 0)
