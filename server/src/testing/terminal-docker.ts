/**
 * `bun run --cwd server test:terminal`: the tests that keep projects apart, and the backends of apps, on
 * Linux, with exactly the rights compose.yaml gives the terminal service. `bun run test` skips them anywhere
 * else. Those of backends run twice, see `asIfNoLandlock`. Anything after the command goes to `bun test`,
 * e.g. `-t 'apart'`.
 */
import { allTests } from './before-release'
import { sharedOutBy } from './ci-times'
import { repoRoot } from './compose'
import { asIfNoLandlock, buildPlace, inPlace } from './places'

const images = { name: process.env.AINA_TEST_IMAGES || 'aina-terminal-test', platform: null }
await buildPlace(images, 'terminal')
const asked = process.argv.slice(2)
const named = asked.some((a) => a.startsWith('src/'))
const all = ['src/terminal/', 'src/programs/', 'src/backend/', 'src/projects/delete-terminal.test.ts']
const rounds = [
  { which: named ? [] : all, env: [] },
  ...(named && !asked.some((a) => a.startsWith('src/backend'))
    ? []
    : [{ which: named ? [] : ['src/backend/'], env: [asIfNoLandlock] }]),
]
let bad = false
for (const { which, env } of rounds) {
  console.log(env.length ? '\nas if the kernel had no Landlock' : '')
  const command = ['bun', 'test', '--timeout', '30000', sharedOutBy('terminal'), ...which, ...asked]
  const run = Bun.spawn(['docker', ...inPlace(images, 'terminal', command, [...env, `${allTests}=1`])], {
    // The seccomp list is named relative to compose.yaml.
    cwd: repoRoot,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  if ((await run.exited) !== 0) bad = true
}
process.exit(bad ? 1 : 0)
