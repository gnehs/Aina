/**
 * `bun run --cwd server test:confined`: what children of the server can and cannot do on Linux (isolate/),
 * and that what is done in one still works there. In both images people run Aina from, built here, with
 * the least rights a container can have. `bun run test` tries the same on whatever it runs on. Anything
 * after the command goes to `bun test`. A test that is skipped here counts as one that failed.
 *
 * Nothing is mounted, so it also works with a Docker on another machine (DOCKER_HOST). AINA_TEST_PLATFORM,
 * e.g. linux/amd64, is for a machine that has that processor: what emulates one has no locks to try.
 */
import { join } from 'node:path'
import { allTests } from './before-release'
import { sharedOutBy } from './ci-times'
import { guideFolder, repoRoot } from './compose'
import { asPublished } from './docker'

/** One of them with AINA_TEST_TARGET: for a machine without room for both, or to have each on its own. */
const targets = process.env.AINA_TEST_TARGET ? [process.env.AINA_TEST_TARGET] : ['aina', 'single']
/**
 * Not all that builds an app: the images have no type checker, which apps/ui-guide.test.ts runs as well, nor
 * the packages of apps/packages/real.test.ts.
 */
const withAll = [
  ...[
    'src/isolate/',
    'src/imports/',
    'src/exports/',
    'src/account/avatar/',
    'src/kinds/files/smaller/',
    'src/apps/build.test.ts',
    'src/apps/covers.test.ts',
    'src/apps/drawing/',
    'src/kinds/files/draw.test.ts',
  ],
  ...[
    'src/apps/packages/packages.test.ts',
    'src/apps/packages/mirror.test.ts',
    'src/apps/app-packages.test.ts',
    'src/apps/icons.test.ts',
  ],
  ...['src/kinds/database/sql.test.ts', 'src/kinds/sheet/', 'src/kinds/doc/', 'src/sql/'],
]
/**
 * `aina` has musl and `single` glibc, whose system calls differ. So every kind of child does its work in
 * `single` too, but not all that is tested around it, which is the same program in both.
 */
const withEachChild = [
  ...[
    'src/isolate/',
    'src/imports/',
    'src/exports/',
    'src/account/avatar/',
    'src/kinds/files/smaller/',
    'src/apps/build.test.ts',
    'src/apps/covers.test.ts',
    'src/apps/drawing/',
    'src/kinds/files/draw.test.ts',
  ],
  ...['src/kinds/database/sql.test.ts', 'src/kinds/sheet/calc.test.ts', 'src/kinds/sheet/formulas.test.ts'],
  'src/kinds/doc/markdown-worker.test.ts',
]
const platform = process.env.AINA_TEST_PLATFORM ? ['--platform', process.env.AINA_TEST_PLATFORM] : []

/** The files of this checkout that git knows or would take. */
async function context(under: readonly string[], more: Record<string, string> = {}) {
  const list = ['git', 'ls-files', '-co', '--exclude-standard', '--deduplicate', ...under]
  const files: Record<string, Uint8Array | string> = {}
  for (const name of Bun.spawnSync(list, { cwd: repoRoot }).stdout.toString().trim().split('\n')) {
    const file = Bun.file(join(repoRoot, name))
    if (await file.exists()) files[name] = await file.bytes()
  }
  return new Bun.Archive({ ...files, ...more }).blob()
}

async function build(tag: string, args: readonly string[], files: Blob) {
  const docker = Bun.spawn(['docker', 'build', '-t', tag, ...platform, ...args, '-'], {
    stdin: files,
    stdout: 'ignore',
    stderr: 'inherit',
  })
  if ((await docker.exited) !== 0) throw new Error(`docker build of ${tag} failed`)
}

const rights = [
  ...['--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--user', '1000:1000'],
  ...['--tmpfs', '/tmp:mode=1777', '-e', 'HOME=/tmp', '-e', 'NODE_ENV=test', '-e', `${allTests}=1`],
]
const asked = process.argv.slice(2)
const named = asked.some((a) => a.startsWith('src/'))
let bad = false
for (const target of targets) {
  const image = `aina-confined-test:${target}`
  const product = ['Dockerfile', '.dockerignore', 'docker-entrypoint.sh', 'package.json', 'bun.lock', 'patches']
  await build(
    image,
    ['--target', target, ...asPublished],
    await context([...product, 'deploy', 'server', 'sdk', 'ui', 'web', 'app-kit', 'skills', 'languages']),
  )
  const Dockerfile = `FROM ${image}\nCOPY . /app\nWORKDIR /app/server\n`
  await build(`${image}-tests`, [], await context(['server', 'compose.yaml', guideFolder('en')], { Dockerfile }))
  console.log(`\n${target}`)
  const run = Bun.spawn(
    [
      ...['docker', 'run', '--rm', ...platform, ...rights, '--entrypoint', 'bun', `${image}-tests`],
      ...[
        'test',
        '--timeout',
        '60000',
        sharedOutBy('confined'),
        ...(named ? [] : target === 'single' ? withEachChild : withAll),
        ...asked,
      ],
    ],
    { stdin: 'ignore', stdout: 'inherit', stderr: 'pipe' },
  )
  let said = ''
  for await (const piece of run.stderr.pipeThrough(new TextDecoderStream())) {
    process.stderr.write(piece)
    said += piece
  }
  const skipped = said.match(/^\s*(\d+) (skip|todo)$/m)
  if (skipped) console.error(`${target}: ${skipped[1]} tests were skipped, which counts as failed here`)
  if ((await run.exited) !== 0 || skipped) bad = true
}
process.exit(bad ? 1 : 0)
