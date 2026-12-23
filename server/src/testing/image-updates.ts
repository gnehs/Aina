/**
 * How much a NAS downloads for an update of the images, measured: each image is built and pushed to a
 * registry of this machine's own, changed in one way, built and pushed again, and the layers it did not
 * have are added up, as compressed as `docker pull` fetches them.
 *
 *   docker run -d --name my-registry -p 127.0.0.1:5577:5000 registry:3
 *   docker buildx create --name my-builder --driver docker-container --driver-opt network=host
 *   bun server/src/testing/image-updates.ts --builder my-builder --registry localhost:5577 --before <git ref>
 *
 * `--before` also measures the Dockerfile of that commit, built as it was: no fixed times. Both get the
 * sources of this checkout. The builder is emptied for "nothing changed, no cache", so give it its own.
 */
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { repoRoot } from './compose'

const { values } = parseArgs({
  options: {
    builder: { type: 'string' },
    registry: { type: 'string', default: 'localhost:5577' },
    before: { type: 'string' },
    targets: { type: 'string', default: 'aina,browser,terminal,single' },
    only: { type: 'string' },
  },
})
if (!values.builder) throw new Error('--builder names a builder this may empty')
const builder = values.builder
const registry = values.registry
const targets = values.targets.split(',')

function run(command: string[], cwd: string, stdin?: Uint8Array): void {
  const done = Bun.spawnSync(command, {
    cwd,
    stdin: stdin ?? 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (done.exitCode !== 0) throw new Error(`${command.join(' ')}\n${done.stderr.toString().slice(-4000)}`)
}

const addDependency = (dir: string, to: string, name: string) =>
  run(['bun', 'add', '--exact', '--lockfile-only', name], join(dir, to))

/** Each is one kind of change, made so that it reaches what is built: a comment would be stripped. */
const changes: Record<string, (dir: string) => void> = {
  server: (dir) => appendFileSync(join(dir, 'server/src/main.ts'), '\nexport const measured = 1\n'),
  web: (dir) => appendFileSync(join(dir, 'web/src/main.tsx'), "\nconsole.info('measured')\n"),
  browser: (dir) => appendFileSync(join(dir, 'server/src/browser/main.ts'), "\nconsole.info('measured')\n"),
  sdk: (dir) => appendFileSync(join(dir, 'sdk/src/index.ts'), '\nexport const measured = 1\n'),
  ui: (dir) => appendFileSync(join(dir, 'ui/src/tokens.css'), '\n.aina-measured { color: red }\n'),
  'web dependency': (dir) => {
    addDependency(dir, 'web', 'tiny-invariant@1.3.3')
    appendFileSync(join(dir, 'web/src/main.tsx'), "\nimport invariant from 'tiny-invariant'\ninvariant(document)\n")
  },
  'server dependency': (dir) => {
    addDependency(dir, 'server', 'nanoid@5.1.6')
    appendFileSync(join(dir, 'server/src/main.ts'), "\nexport { nanoid } from 'nanoid'\n")
  },
}

/** This checkout's files in a folder of their own, new as a fresh clone's, so only what is in them counts. */
function sources(dockerfileOf: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), 'aina-image-updates-'))
  const list = ['git', 'ls-files', '-z', '-co', '--exclude-standard', '--deduplicate']
  for (const name of Bun.spawnSync(list, { cwd: repoRoot }).stdout.toString().split('\0')) {
    if (!name || name.startsWith('docs/') || name.startsWith('design/') || name.startsWith('experiments/')) continue
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    copyFileSync(join(repoRoot, name), join(dir, name))
  }
  if (dockerfileOf)
    for (const name of ['Dockerfile', '.dockerignore']) {
      const was = Bun.spawnSync(['git', 'show', `${dockerfileOf}:${name}`], { cwd: repoRoot })
      writeFileSync(join(dir, name), was.stdout)
    }
  return dir
}

type Layers = Map<string, number>

async function layersOf(repository: string, tag: string): Promise<Layers> {
  const answer = await fetch(`http://${registry}/v2/${repository}/manifests/${tag}`, {
    headers: { accept: 'application/vnd.oci.image.manifest.v1+json' },
  })
  if (!answer.ok) throw new Error(`${repository}:${tag} is not in the registry: ${answer.status}`)
  const manifest = (await answer.json()) as { layers: { digest: string; size: number }[] }
  return new Map(manifest.layers.map((l) => [l.digest, l.size]))
}

/** Builds and pushes every target from `dir`, and says which layers each image is made of. */
async function images(dir: string, side: string, tag: string): Promise<Record<string, Layers>> {
  const epoch = readFileSync(join(dir, 'Dockerfile'), 'utf8').match(/^ARG SOURCE_DATE_EPOCH=(\d+)$/m)?.[1]
  // On stdin, so that it also works with a buildx on another machine. A Mac's tar adds files without the variable.
  const tar = Bun.spawnSync(['tar', '-c', '--format=ustar', '-C', dir, '.'], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  }).stdout
  const result: Record<string, Layers> = {}
  for (const target of targets) {
    const repository = `aina-measure/${side}/${target}`
    const output = `type=image,name=${registry}/${repository}:${tag},push=true,registry.insecure=true`
    const began = Date.now()
    run(
      [
        ...['docker', 'buildx', 'build', '--builder', builder, '--target', target, '--provenance=false'],
        ...(epoch ? ['--build-arg', `SOURCE_DATE_EPOCH=${epoch}`] : []),
        ...['--output', epoch ? `${output},rewrite-timestamp=true` : output, '-'],
      ],
      dir,
      tar,
    )
    result[target] = await layersOf(repository, tag)
    console.error(`${side} ${tag} ${target}: ${Math.round((Date.now() - began) / 1000)}s`)
  }
  return result
}

const mb = (bytes: number) => (bytes / 1e6).toFixed(bytes < 1e6 ? 2 : 1)
const fetched = (had: Layers, has: Layers) =>
  [...has].reduce((sum, [digest, size]) => (had.has(digest) ? sum : sum + size), 0)

const sides = [...(values.before ? [{ side: 'before', ref: values.before }] : []), { side: 'after', ref: null }]
const rows: Record<string, Record<string, Record<string, number>>> = {}
for (const { side, ref } of sides) {
  const made = async (tag: string, change?: (dir: string) => void) => {
    const dir = sources(ref)
    try {
      change?.(dir)
      return await images(dir, side, tag)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const note = (row: string, had: Record<string, Layers>, has: Record<string, Layers>) => {
    for (const target of targets) {
      rows[target] ??= {}
      rows[target][row] ??= {}
      rows[target][row][side] = fetched(had[target] ?? new Map(), has[target] ?? new Map())
    }
  }
  const base = await made('base')
  note('first install', {}, base)
  for (const [name, change] of Object.entries(changes)) {
    if (values.only && !values.only.split(',').includes(name)) continue
    note(name, base, await made(name.replace(' ', '-'), change))
  }
  run(['docker', 'buildx', 'prune', '--builder', builder, '--all', '--force'], repoRoot)
  note('nothing, no cache', base, await made('cold'))
}

console.log('\nMB to download (compressed)')
for (const target of targets) {
  console.log(`\n### ${target}\n\n| change | ${sides.map((s) => s.side).join(' | ')} |`)
  console.log(`|---|${sides.map(() => '---:|').join('')}`)
  for (const [row, by] of Object.entries(rows[target] ?? {}))
    console.log(`| ${row} | ${sides.map((s) => mb(by[s.side] ?? 0)).join(' | ')} |`)
}
