/**
 * `bun run test`: every test that needs no browser window of its own. The server's files run side by side,
 * and web/, ui/ and sdk/ beside them. How long each file took is kept, so that the next run starts the
 * slowest first; it is only a hint, and may be deleted.
 */
import { mkdirSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dir, '../../..')
const cache = join(root, 'node_modules/.cache/aina')
mkdirSync(cache, { recursive: true })

/** Past this many, files wait for the same disk and the same browsers, and nothing gets faster. One core is for web/. */
const mostAtOnce = 12
const atOnce = Math.min(mostAtOnce, Math.max(1, availableParallelism() - 1))
const times = join(cache, 'test-times.json')
const test = [process.execPath, 'test', '--timeout', '30000']

const server = Bun.spawn([...test, `--parallel=${atOnce}`, `--timings=${times}`, '--update-timings'], {
  cwd: join(root, 'server'),
  stdio: ['ignore', 'inherit', 'inherit'],
})
// Files that share nothing here too (web/'s used to pass only after one another). What these say is held back
// until the server's is over, or the two would be mixed.
const beside = Math.min(3, Math.ceil(atOnce / 4))
const others = ['web', 'ui', 'sdk'].map((name) => {
  const run = Bun.spawn([...test, `--parallel=${beside}`], { cwd: join(root, name), stdio: ['ignore', 'pipe', 'pipe'] })
  const said = Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()])
  return { name, run, said }
})

const failed = (await server.exited) === 0 ? [] : ['server']
for (const { name, run, said } of others) {
  console.log(`\n${name}/\n${(await said).join('').trim()}`)
  if ((await run.exited) !== 0) failed.push(name)
}
if (failed.length) console.error(`\nfailed: ${failed.join(', ')}`)
process.exit(failed.length ? 1 : 0)
