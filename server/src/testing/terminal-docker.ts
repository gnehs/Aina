/**
 * `bun run --cwd server test:terminal`: the tests that keep projects apart, on Linux, with exactly the
 * rights compose.yaml gives the terminal service. `bun run test` skips them anywhere else. Anything after
 * the command goes to `bun test`, e.g. `-t 'apart'`.
 *
 * Nothing is mounted, so it also works with a Docker on another machine (DOCKER_HOST).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { repoRoot, serviceOf } from './compose'

const image = process.env.AINA_TEST_IMAGE || 'aina-terminal-test:local'

/** Only the stages with the tools: the tests run the program from its source. */
function dockerfile(): string {
  const whole = readFileSync(join(repoRoot, 'Dockerfile'), 'utf8')
  const version = whole.match(/^ARG BUN_VERSION=.*$/m)?.[0]
  const stages = ['app-kit', 'terminal-tools'].map((name) => {
    const stage = whole.match(new RegExp(`^FROM \\S+ AS ${name}\\n(?:(?!^FROM ).*\\n)*`, 'm'))?.[0]
    if (!stage) throw new Error(`Dockerfile has no stage ${name}`)
    return stage
  })
  if (!version) throw new Error('Dockerfile names no version of Bun')
  return [version, ...stages, 'COPY . /aina', 'WORKDIR /aina/server', ''].join('\n')
}

async function build() {
  const packages = [
    'package.json',
    'bun.lock',
    'patches',
    ...['server', 'sdk', 'ui', 'web', 'app-kit'].map((p) => `${p}/package.json`),
  ]
  const sources = [
    ...packages,
    'server/tsconfig.json',
    'server/src',
    'sdk/src',
    'ui/src',
    'ui/examples',
    'app-kit/bin',
    'compose.yaml',
  ]
  const files = Bun.spawnSync(['git', 'ls-files', '-co', '--exclude-standard', '--deduplicate', ...sources], {
    cwd: repoRoot,
  })
  const context: Record<string, Uint8Array | string> = { Dockerfile: dockerfile() }
  for (const name of files.stdout.toString().trim().split('\n')) {
    const file = Bun.file(join(repoRoot, name))
    if (await file.exists()) context[name] = await file.bytes()
  }
  const docker = Bun.spawn(['docker', 'build', '-t', image, '-'], {
    stdin: await new Bun.Archive(context).blob(),
    stdout: 'ignore',
    stderr: 'inherit',
    env: { ...process.env },
  })
  if ((await docker.exited) !== 0) process.exit(1)
}

const service = serviceOf('terminal')
const flags = (name: string, values: readonly string[] = []) => values.flatMap((v) => [name, v])
const rights = [
  ...(service.init ? ['--init'] : []),
  ...(service.read_only ? ['--read-only'] : []),
  ...flags('--cap-drop', service.cap_drop),
  ...flags('--cap-add', service.cap_add),
  ...flags('--security-opt', service.security_opt),
  ...flags('--tmpfs', service.tmpfs),
  ...(service.mem_limit ? ['--memory', service.mem_limit] : []),
  ...(service.pids_limit ? ['--pids-limit', String(service.pids_limit)] : []),
]

await build()
const asked = process.argv.slice(2)
const tests = [
  'bun',
  'test',
  '--timeout',
  '30000',
  ...(asked.some((a) => a.startsWith('src/')) ? [] : ['src/terminal/', 'src/programs/']),
]
// The work folders are on a volume, as in compose: Docker's tmpfs refuses to run what is in it.
const place = ['-v', '/workspaces', '-e', 'AINA_TERMINAL_TEST=/workspaces']
const run = Bun.spawn(['docker', 'run', '--rm', ...rights, ...place, image, ...tests, ...asked], {
  // The seccomp list is named relative to compose.yaml.
  cwd: repoRoot,
  stdio: ['ignore', 'inherit', 'inherit'],
})
process.exit(await run.exited)
