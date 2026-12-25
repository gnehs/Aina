/**
 * Clears from a project's home what `pnpm install` brings back: the `node_modules` of ~/app and pnpm's store.
 * It runs as the project's own user, in no network, while nothing else of the project does. So a link in the
 * way leads nowhere the project could not go itself, and what is lost to a forged file is the project's own.
 *
 * Everything read here was written by the project. Whatever is not exactly what an install would make again stays:
 * a folder kept for nothing costs some space, and one deleted for nothing may be gone for good.
 */
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { npmUrl } from './door'

/** `bytes`: what clearing gives back to the disk. `packages`: whether some of it has to be installed again. */
export type Clearable = { readonly bytes: number; readonly packages: boolean }
/** `look` only says what there is. `store` leaves the packages, also when they could go: nobody noted that they do. */
export type Doing = 'look' | 'store' | 'all'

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

const storeAt = '.local/share/pnpm/store'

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
const versionsOf = (store: string) => readdirSync(store).flatMap((name) => folder(store, name) ?? [])
function text(path: string): string | null {
  const found = at(path)
  if (!found) return null
  if (!found.isFile() || found.size > mostText) throw new Error(`${path} is not a file to read`)
  return readFileSync(path, 'utf8')
}

/**
 * Not compared with another install: what pnpm notes about this one, and the caches of tools. `node_modules/.cache`
 * and `.vite` are where these put only what they make again by themselves, and deleting them is how they are reset.
 */
const passing = /^\.(modules\.yaml|pnpm-workspace-state[\w-]*\.json|vite|vite-temp|cache)$/
/** What may be in pnpm-workspace.yaml: anything else could make an install something other than this one. */
const known = new Set([
  ...['packages', 'catalog', 'catalogs', 'overrides', 'packageExtensions', 'peerDependencyRules', 'allowBuilds'],
  ...['ignoreWorkspaceRootCheck', 'minimumReleaseAge', 'minimumReleaseAgeExclude'],
])
/** What an install would run, and one that runs no script leaves out. */
const installing = ['preinstall', 'install', 'postinstall', 'preprepare', 'prepare', 'postprepare']

const fileType = 0o170000
/** What a command in `.bin` starts, when it is one pnpm wrote. */
const started = (path: string, content: Buffer) =>
  path.split('/').at(-2) === '.bin' ? content.toString().match(/\n# cmd-shim-target=.*/)?.[0] : undefined

type Loosely = { readonly passes?: (name: string) => boolean; readonly olderPnpm: boolean }
/**
 * Throws unless what is at `path` is what pnpm made at `again`. Names that `passes` takes are not compared.
 * `olderPnpm`: another version installed it, which may have written the start of a command in other words.
 */
function alike(path: string, again: string, { passes, olderPnpm }: Loosely) {
  const [a, b] = [at(path), at(again)]
  const kind = fileType | 0o100
  if (!a || !b || (a.mode & kind) !== (b.mode & kind)) throw new Error(`${path} is not as pnpm makes it`)
  if (a.isDirectory()) {
    for (const name of new Set([...readdirSync(path), ...readdirSync(again)])) {
      if (!passes?.(name)) alike(join(path, name), join(again, name), { olderPnpm })
    }
  } else if (a.isSymbolicLink()) {
    if (readlinkSync(path) !== readlinkSync(again)) throw new Error(`${path} leads elsewhere`)
  } else {
    // One file with two names, or a copy with its date: what is in it, `pnpm store status` has read.
    const taken = a.ino === b.ino || (a.size === b.size && a.mtimeMs === b.mtimeMs)
    if (taken) return
    const [mine, pnpms] = [readFileSync(path), readFileSync(again)]
    const start = olderPnpm ? started(path, mine) : undefined
    if (!mine.equals(pnpms) && !(start && start === started(again, pnpms))) throw new Error(`${path} was changed`)
  }
}

/**
 * Whether all of `path` came from the store. After an update pnpm keeps the version before for a week, which no
 * lockfile names any more. Where the store has a file is pnpm's own business: elsewhere means that this stays.
 */
function leftover(path: string, store: string): boolean {
  const found = at(path)
  if (found?.isDirectory()) return readdirSync(path).every((name) => leftover(join(path, name), store))
  if (found?.isSymbolicLink()) return true
  if (!found?.isFile()) return false
  const content = readFileSync(path)
  if (started(path, content)) return true
  const hash = createHash('sha512').update(content).digest('hex')
  const names = ['', '-exec'].map((end) => join('files', hash.slice(0, 2), `${hash.slice(2)}${end}`))
  return versionsOf(store).some((version) => names.some((name) => at(join(version, name))))
}

/** Whether the repo in `dir` keeps any `node_modules`. Only its list is read, not its settings: those can name programs. */
function tracked(home: string, dir: string): boolean {
  const repo = at(join(dir, '.git'))
  if (!repo) return false
  if (!repo.isDirectory()) throw new Error('the repo is elsewhere')
  const index = join(dir, '.git', 'index')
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

/**
 * Throws unless every list of versions pnpm keeps came from `registry`. The lockfile does not name another one, and
 * from here its packages could not be had again. pnpm also asks for these lists the first time it sees a lockfile.
 */
function onlyFrom(registry: string, home: string) {
  const { protocol, host, pathname } = new URL(registry)
  const own = `${encodeURIComponent(protocol)}+${host.replace(':', '+')}${encodeURIComponent(pathname.replace(/\/$/, ''))}`
  const asked = new Set<string>()
  for (const cache of ['.cache/pnpm', 'Library/Caches/pnpm']) {
    const root = folder(home, cache)
    for (const version of root ? readdirSync(root) : []) {
      const lists = root && folder(root, version)
      for (const kind of lists ? readdirSync(lists) : []) {
        if (kind.startsWith('metadata')) for (const name of readdirSync(join(lists ?? '', kind))) asked.add(name)
      }
    }
  }
  if ([...asked].join() !== own) throw new Error('some packages may be from another registry')
}

/** By the name of its folder in ~/app, `.` for the root: what it asks for, and its `node_modules` if it has one. */
type Installed = ReadonlyMap<string, { readonly manifest: string; readonly modules: string | null }>

/** What pnpm installed in ~/app. Throws when that is not all of it, or an install would do more than bring it back. */
function installed(home: string, registry: string): Installed | null {
  const app = folder(home, 'app')
  const root = app && folder(app, 'node_modules')
  const lock = app && text(join(app, 'pnpm-lock.yaml'))
  if (!app || !root || lock === null) return null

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

  onlyFrom(registry, home)

  const found = new Map<string, { manifest: string; modules: string | null }>()
  for (const name of Object.keys(fields(importers))) {
    if (isAbsolute(name) || name.split('/').includes('..')) throw new Error(`${name} is outside`)
    const dir: string | null = name === '.' ? app : folder(app, name)
    if (!dir) continue
    for (let up: string = dir; up !== app; up = dirname(up)) {
      if (at(join(up, '.git'))) throw new Error(`${name} is in a repo of its own`)
    }
    const manifest = text(join(dir, 'package.json')) ?? 'null'
    const { scripts = {} } = fields(JSON.parse(manifest))
    if (installing.some((s) => s in fields(scripts))) throw new Error(`${name} runs something as it is installed`)
    found.set(name, { manifest, modules: folder(dir, 'node_modules') })
  }
  if (tracked(home, app) || tracked(home, home)) throw new Error('git keeps them')
  return found
}

/**
 * Throws unless installing them again gives exactly what is there now: it is done once, beside them, from the store.
 * Gives their folders, the root's first.
 */
function compared(home: string, found: Installed, store: string | null): string[] {
  const app = join(home, 'app')
  const root = join(app, 'node_modules')
  if (!pnpm(home, app, 'install', '--lockfile-only', ...fromStore))
    throw new Error('pnpm would not install this lockfile')
  // This reads every package. The install below goes by the date of a file, also of one changed in the store with it.
  if (!pnpm(home, app, 'store', 'status')) throw new Error('a package was changed')

  const trial = join(home, '.tmp', trialName)
  try {
    mkdirSync(trial, { mode: 0o700 })
    for (const name of ['pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
      const content = text(join(app, name))
      if (content !== null) writeFileSync(join(trial, name), content)
    }
    for (const [name, { manifest }] of found) {
      mkdirSync(join(trial, name), { recursive: true })
      writeFileSync(join(trial, name, 'package.json'), manifest)
    }
    if (!pnpm(home, trial, 'install', ...fromStore)) throw new Error('the store does not have all of it')
    const { packageManager } = fields(JSON.parse(text(join(trial, 'node_modules', '.modules.yaml')) ?? 'null'))
    const olderPnpm = !text(join(root, '.modules.yaml'))?.includes(JSON.stringify(packageManager))
    for (const [name, { modules }] of found) {
      if (!modules) continue
      const again = join(trial, name, 'node_modules')
      mkdirSync(again, { recursive: true })
      const passes = (n: string) => passing.test(n) || (modules === root && n === '.pnpm')
      alike(modules, again, { passes, olderPnpm })
    }
    const [packed, again] = [join(root, '.pnpm'), join(trial, 'node_modules', '.pnpm')]
    const passes = (n: string) => {
      const older = !at(join(again, n)) && folder(packed, n)
      return !!older && !!store && leftover(older, store)
    }
    alike(packed, again, { passes, olderPnpm })
  } finally {
    rmSync(trial, { recursive: true, force: true })
  }
  return [root, ...[...found.values()].flatMap(({ modules }) => (modules && modules !== root ? [modules] : []))]
}

const trialName = 'aina-trial'
/** As the install that brings them back (clearing.ts), and without a network. */
const fromStore = ['--frozen-lockfile', '--offline', '--trust-lockfile', '--ignore-scripts', '--ignore-pnpmfile']

function pnpm(home: string, cwd: string, ...args: readonly string[]): boolean {
  const env = {
    ...{ PATH: process.env.PATH ?? '', HOME: home, TMPDIR: join(home, '.tmp'), XDG_RUNTIME_DIR: join(home, '.tmp') },
    XDG_CONFIG_HOME: '/nonexistent',
    pnpm_config_store_dir: join(home, storeAt),
    // How old a version has to be was settled when it was added. Asking again takes the network.
    pnpm_config_minimum_release_age: '0',
    pnpm_config_pm_on_fail: 'ignore',
    pnpm_config_strict_dep_builds: 'false',
    pnpm_config_update_notifier: 'false',
    // What a package built is kept in the store as well, and goes with it.
    pnpm_config_side_effects_cache: 'false',
  }
  const out = { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' } as const
  return Bun.spawnSync(['pnpm', ...args], { cwd, env, ...out }).success
}

/** Whether packages stand in the store itself, with only links to them outside: tools installed with `-g` do. */
const inUse = (store: string) =>
  versionsOf(store).some((version) => at(join(version, 'links')) && readdirSync(join(version, 'links')).length > 0)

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
 * Each folder is first moved aside in one step, the root's before the others: whoever interrupts this leaves a
 * folder whole or gone, never half of one that looks complete.
 */
export function clearHome(
  home: string,
  doing: Doing,
  log: (message: string) => void = () => undefined,
  registry = npmUrl,
): Clearable {
  // A project may have closed its folder to itself.
  chmodSync(home, 0o700)
  const temp = join(home, '.tmp')
  // Every place has one. Without it nothing was ever installed here.
  if (!folder(home, '.tmp')) return { bytes: 0, packages: false }

  // Whoever was stopped in the middle left it.
  rmSync(join(temp, trialName), { recursive: true, force: true })

  const store = folder(home, storeAt)
  let found: Installed | null = null
  let packages: string[] = []
  try {
    found = installed(home, registry)
    if (found && doing !== 'store') packages = compared(home, found, store)
  } catch (e) {
    log(e instanceof Error ? e.message : String(e))
  }
  // Packages that only differ now may be as installed the next time, which the store is needed to see.
  const storeGoes = store && !inUse(store) && (!found || packages.length > 0)
  const aside = join(temp, 'aina-cleared')
  const all = [...packages, ...(storeGoes ? [store] : []), ...(folder(temp, 'aina-cleared') ? [aside] : [])]
  const bytes = freed(all)
  if (bytes < worthBytes) return { bytes: 0, packages: false }
  if (doing !== 'look') {
    rmSync(aside, { recursive: true, force: true })
    mkdirSync(aside, { mode: 0o700 })
    for (const [i, dir] of all.entries()) if (dir !== aside) renameSync(dir, join(aside, String(i)))
    rmSync(aside, { recursive: true, force: true })
    // Whatever kept them from coming back the last time (clearing.ts) says nothing of the next.
    rmSync(join(temp, 'aina-install.failed'), { force: true })
  }
  return { bytes, packages: packages.length > 0 }
}
