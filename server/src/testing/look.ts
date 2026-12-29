/** The repo as it is on this computer now, for unchanged.ts. */
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { release } from 'node:os'
import { join } from 'node:path'
import { findChromium } from '../browser/launch'
import { decides, type Repo } from './unchanged'

/** Git ignores them, and tests find them all the same: what is built, and what Bun reads for itself in a folder it starts in. */
const ignored = ['web/dist', 'server/packs', 'server/sample-packages', 'commit']
const envFile = /^\.env/
const folders = ['.', 'server', 'web', 'ui', 'sdk', 'languages']

const under = (root: string, path: string): string[] => {
  const at = join(root, path)
  if (!existsSync(at)) return []
  if (!statSync(at).isDirectory()) return [path]
  return readdirSync(at, { recursive: true, withFileTypes: true })
    .filter((f) => !f.isDirectory())
    .map((f) => join(f.parentPath, f.name).slice(root.length + 1))
}

function said(argv: string[], cwd: string): string {
  const run = Bun.spawnSync(argv, { cwd, stderr: 'inherit' })
  if (!run.success) throw new Error(`${argv.join(' ')} failed`)
  return run.stdout.toString()
}

/** Where a program is, and which one: an update leaves its path as it was. */
function program(path: string | null) {
  if (!path) return null
  const real = realpathSync(path)
  const { mtimeMs, size } = statSync(real)
  return [path, real, mtimeMs, size]
}

function around(root: string): string {
  const packages = join(root, 'node_modules/.bun')
  return JSON.stringify([
    [Bun.version, Bun.revision, process.platform, process.arch, release(), process.getuid?.()],
    said(['git', '--version'], root),
    program(findChromium(process.env.AINA_CHROMIUM ?? null)),
    ['git', 'python3', 'node'].map((name) => program(Bun.which(name))),
    existsSync(packages) && [statSync(packages).mtimeMs, readdirSync(packages).sort()],
    Object.entries(process.env)
      .filter(([name]) => decides.test(name))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
    // So that nothing is taken as passed for longer than a day, and what goes by the date runs on each.
    new Date().toDateString(),
  ])
}

/** `stamp` is another once anything was written, even if it was put back. */
export function look(root: string): Repo & { readonly stamp: string } {
  const listed = said(['git', 'ls-files', '-z', '-co', '--exclude-standard', '--deduplicate'], root).split('\0')
  const envFiles = folders.flatMap((f) =>
    existsSync(join(root, f))
      ? readdirSync(join(root, f))
          .filter((n) => envFile.test(n))
          .map((n) => join(f, n))
      : [],
  )
  const paths = new Set([...listed.filter(Boolean), ...ignored.flatMap((p) => under(root, p)), ...envFiles])
  const files = new Map<string, string>()
  const code = new Map<string, string>()
  const stamp = new Bun.CryptoHasher('sha256')
  for (const path of [...paths].sort()) {
    const at = join(root, path)
    const stat = lstatSync(at, { throwIfNoEntry: false })
    if (!stat || stat.isDirectory()) continue
    stamp.update(`\0${path}\0${stat.ino}\0${stat.size}\0${stat.mtimeMs}\0${stat.ctimeMs}`)
    const content = stat.isSymbolicLink() ? readlinkSync(at) : readFileSync(at)
    files.set(path, `${stat.mode} ${new Bun.CryptoHasher('sha256').update(content).digest('hex')}`)
    if (/\.(tsx?|m?js)$/.test(path)) code.set(path, content.toString())
  }
  const surroundings = around(root)
  return { files, code, around: surroundings, stamp: stamp.update(surroundings).digest('hex') }
}
