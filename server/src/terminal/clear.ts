/**
 * Clears from a project's home what `pnpm install` brings back: the `node_modules` of ~/app and pnpm's store.
 * It runs as the project's own user, in no network, while nothing else of the project does. So a link in the
 * way leads nowhere the project could not go itself, and what is lost to a forged file is the project's own.
 *
 * Everything read here was written by the project. Whatever is not exactly as pnpm leaves it stays: a folder
 * kept for nothing costs some space, and one deleted for nothing may be gone for good.
 */
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join } from 'node:path'

/** `bytes`: what clearing gives back to the disk. `packages`: whether some of it has to be installed again. */
export type Clearable = { readonly bytes: number; readonly packages: boolean }

/** What a project says of itself, or null when it is not that. */
export function readClearable(line: string): Clearable | null {
  let a: unknown
  try {
    a = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof a !== 'object' || a === null) return null
  const { bytes, packages } = a as Readonly<Record<string, unknown>>
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0) return null
  return typeof packages === 'boolean' ? { bytes, packages } : null
}

type Fields = Readonly<Record<string, unknown>>
const fields = (v: unknown): Fields => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('not an object')
  return v as Fields
}
/** Below this it is not worth a word to anyone. */
const worthBytes = 1024 * 1024
/** A lockfile of thousands of packages is about this large. */
const mostText = 32 * 1024 * 1024

const at = (path: string) => lstatSync(path, { throwIfNoEntry: false })
/** The folder at `parts` below `home`, when every step of the way there is a folder and none is a link. */
function folder(home: string, ...parts: readonly string[]): string | null {
  let path = home
  for (const part of parts.flatMap((p) => p.split('/'))) {
    path = join(path, part)
    if (!at(path)?.isDirectory()) return null
  }
  return path
}
function text(path: string): string | null {
  const found = at(path)
  if (!found) return null
  if (!found.isFile() || found.size > mostText) throw new Error(`${path} is not a file to read`)
  return readFileSync(path, 'utf8')
}

/** What pnpm and the tools on top of it keep in `node_modules` beside the packages. */
const beside = /^\.(bin|pnpm|modules\.yaml|pnpm-workspace-state[\w-]*\.json|vite|vite-temp|cache)$/
/** What may be in pnpm-workspace.yaml: anything else could make an install something other than this one. */
const known = new Set([
  ...['packages', 'catalog', 'catalogs', 'overrides', 'packageExtensions', 'peerDependencyRules', 'allowBuilds'],
  ...['ignoreWorkspaceRootCheck', 'minimumReleaseAge', 'minimumReleaseAgeExclude'],
])
/** What an install would run, and one that runs no script leaves out. */
const installing = ['preinstall', 'install', 'postinstall', 'preprepare', 'prepare', 'postprepare']

/** Throws when the packages in `dir` are not only links that the lockfile knows of. */
function onlyLinks(dir: string, declared: ReadonlySet<string>) {
  for (const { name } of readdirSync(dir, { withFileTypes: true })) {
    if (beside.test(name)) continue
    const scope = name.startsWith('@') && at(join(dir, name))?.isDirectory()
    for (const n of scope ? readdirSync(join(dir, name)).map((n) => `${name}/${n}`) : [name]) {
      if (!declared.has(n) || !at(join(dir, n))?.isSymbolicLink()) throw new Error(`${n} is not pnpm's`)
    }
  }
}

/** Whether git keeps any `node_modules`. Only its list is read, not the repo's settings: those can name programs. */
function tracked(home: string, app: string): boolean {
  const repo = at(join(app, '.git'))
  if (!repo) return false
  if (!repo.isDirectory()) throw new Error('the repo is elsewhere')
  const index = join(app, '.git', 'index')
  if (!at(index)) return false
  const empty = mkdtempSync(join(home, '.tmp', 'aina-git-'))
  try {
    for (const d of ['objects', 'refs']) mkdirSync(join(empty, d))
    writeFileSync(join(empty, 'HEAD'), 'ref: refs/heads/main\n')
    const env = {
      ...{ PATH: process.env.PATH ?? '', HOME: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      ...{ GIT_DIR: empty, GIT_INDEX_FILE: index },
    }
    const said = Bun.spawnSync(['git', 'ls-files', '-z'], { cwd: empty, env, stdin: 'ignore', stderr: 'ignore' })
    if (!said.success) throw new Error('the list of the repo cannot be read')
    return said.stdout
      .toString()
      .split('\0')
      .some((path) => path.split('/').includes('node_modules'))
  } finally {
    rmSync(empty, { recursive: true, force: true })
  }
}

/** The `node_modules` of ~/app, the one at the root first. Throws, or gives none, when any of them has to stay. */
function installed(home: string): string[] {
  const app = folder(home, 'app')
  const root = app && folder(app, 'node_modules')
  const lock = app && text(join(app, 'pnpm-lock.yaml'))
  if (!app || !root || lock === null) return []

  const { importers, packages = {} } = fields(Bun.YAML.parse(lock))
  // From npm, by its hash. A folder, a file or a repo may no longer be there.
  for (const [name, p] of Object.entries(fields(packages))) {
    const from = Object.keys(fields(fields(p).resolution))
    if (from.join() !== 'integrity') throw new Error(`${name} is not from npm`)
  }
  const made = fields(JSON.parse(text(join(root, '.modules.yaml')) ?? 'null'))
  if (!String(made.packageManager).startsWith('pnpm@') || made.nodeLinker !== 'isolated') throw new Error('not of pnpm')
  if (made.virtualStoreDir !== '.pnpm' || !folder(root, '.pnpm')) throw new Error('its packages are elsewhere')

  for (const name of readdirSync(app)) if (/^\.(npmrc|pnpmfile\.)/.test(name)) throw new Error(`there is a ${name}`)
  for (const own of ['.config/pnpm', 'Library/Preferences/pnpm']) {
    if (existsSync(join(home, own))) throw new Error('pnpm has settings of its own here')
  }
  const workspace = fields(Bun.YAML.parse(text(join(app, 'pnpm-workspace.yaml')) ?? '{}') ?? {})
  for (const key of Object.keys(workspace)) if (!known.has(key)) throw new Error(`${key} is set`)
  if (Object.values(fields(workspace.allowBuilds ?? {})).includes(true)) throw new Error('a package was built')

  const found: string[] = []
  for (const [name, importer] of Object.entries(fields(importers))) {
    if (isAbsolute(name) || name.split('/').includes('..')) throw new Error(`${name} is outside`)
    const dir: string | null = name === '.' ? app : folder(app, name)
    if (!dir) continue
    if (dir !== app && at(join(dir, '.git'))) throw new Error(`${name} is a repo of its own`)
    const { scripts = {} } = fields(JSON.parse(text(join(dir, 'package.json')) ?? 'null'))
    if (installing.some((s) => s in fields(scripts))) throw new Error(`${name} runs something as it is installed`)
    const modules = folder(dir, 'node_modules')
    if (!modules) continue
    const lists = ['dependencies', 'devDependencies', 'optionalDependencies']
    onlyLinks(modules, new Set(lists.flatMap((l) => Object.keys(fields(fields(importer)[l] ?? {})))))
    found.push(modules)
  }
  if (!found.includes(root)) onlyLinks(root, new Set())
  if (tracked(home, app)) throw new Error('git keeps them')
  if (!accepted(home, app)) throw new Error('pnpm would not install this lockfile')
  return [root, ...found.filter((d) => d !== root)]
}

/** Whether pnpm itself takes the lockfile for these packages, asked without a network, and with nothing written. */
function accepted(home: string, app: string): boolean {
  const env = {
    ...{ PATH: process.env.PATH ?? '', HOME: home, TMPDIR: join(home, '.tmp'), XDG_RUNTIME_DIR: join(home, '.tmp') },
    // How old a version has to be was settled when it was added. Asking again takes the network.
    pnpm_config_minimum_release_age: '0',
    pnpm_config_pm_on_fail: 'ignore',
    pnpm_config_update_notifier: 'false',
  }
  const only = ['--lockfile-only', '--offline', '--ignore-scripts', '--ignore-pnpmfile']
  const out = { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' } as const
  return Bun.spawnSync(['pnpm', 'install', '--frozen-lockfile', ...only], { cwd: app, env, ...out }).success
}

/** What the disk gets back. A file that also has a name elsewhere stays, however many of its names go. */
function freed(folders: readonly string[]): number {
  const linked = new Map<number, { left: number; readonly bytes: number }>()
  let bytes = 0
  const walk = (path: string) => {
    const found = at(path)
    if (!found) return
    const size = found.blocks * 512
    if (found.isDirectory()) {
      for (const name of readdirSync(path)) walk(join(path, name))
    } else if (found.nlink > 1) {
      const file = linked.get(found.ino) ?? { left: found.nlink, bytes: size }
      file.left -= 1
      linked.set(found.ino, file)
      return
    }
    bytes += size
  }
  for (const f of folders) walk(f)
  for (const f of linked.values()) if (f.left <= 0) bytes += f.bytes
  return bytes
}

/**
 * `clear`: false only says what there is. Each folder is first moved aside in one step, the root's before the
 * others: whoever interrupts this leaves a folder whole or gone, never half of one that looks complete.
 */
export function clearHome(home: string, clear: boolean, log: (message: string) => void = () => undefined): Clearable {
  // A project may have closed its folder to itself.
  chmodSync(home, 0o700)
  const temp = join(home, '.tmp')
  // Every place has one. Without it nothing was ever installed here.
  if (!folder(home, '.tmp')) return { bytes: 0, packages: false }

  let packages: string[] = []
  try {
    packages = installed(home)
  } catch (e) {
    log(e instanceof Error ? e.message : String(e))
  }
  const aside = join(temp, 'aina-cleared')
  const store = folder(home, '.local/share/pnpm/store')
  const all = [...packages, ...(store ? [store] : []), ...(folder(temp, 'aina-cleared') ? [aside] : [])]
  const bytes = freed(all)
  if (bytes < worthBytes) return { bytes: 0, packages: false }
  if (clear) {
    rmSync(aside, { recursive: true, force: true })
    mkdirSync(aside, { mode: 0o700 })
    for (const [i, dir] of all.entries()) if (dir !== aside) renameSync(dir, join(aside, String(i)))
    rmSync(aside, { recursive: true, force: true })
    // Whatever kept them from coming back the last time (clearing.ts) says nothing of the next.
    rmSync(join(temp, 'aina-install.failed'), { force: true })
  }
  return { bytes, packages: packages.length > 0 }
}
