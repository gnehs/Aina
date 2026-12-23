/**
 * `bun run --cwd server test:terminal`: the tests that keep projects apart, and the backends of apps, on
 * Linux, with exactly the rights compose.yaml gives the terminal service. `bun run test` skips them anywhere else. Anything after
 * the command goes to `bun test`, e.g. `-t 'apart'`.
 */
import { repoRoot } from './compose'
import { buildPlace, inPlace } from './places'

const images = { name: process.env.AINA_TEST_IMAGES || 'aina-terminal-test', platform: null }
await buildPlace(images, 'terminal')
const asked = process.argv.slice(2)
const which = asked.some((a) => a.startsWith('src/'))
  ? []
  : ['src/terminal/', 'src/programs/', 'src/backend/', 'src/projects/delete-terminal.test.ts']
const tests = ['bun', 'test', '--timeout', '30000', ...which]
const run = Bun.spawn(['docker', ...inPlace(images, 'terminal', [...tests, ...asked])], {
  // The seccomp list is named relative to compose.yaml.
  cwd: repoRoot,
  stdio: ['ignore', 'inherit', 'inherit'],
})
process.exit(await run.exited)
