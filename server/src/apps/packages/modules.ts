import { createHash } from 'node:crypto'
import { isBuiltin } from 'node:module'
import { posix } from 'node:path'
import { exports as exported, imports as imported } from 'resolve.exports'
import { text } from '../../core/text'
import { readGiven } from '../../isolate/files'
import { packageLimits } from '../limits'
import type { Plan, PlanNode } from './lockfile'
import { digestOf, given, type Locked, packageOf } from './names'
import { BadTarball, unpack } from './tarball'

/**
 * Finds what an import means among the npm packages of a build, the way Node and bundlers do: a package sees
 * what it declared and nothing else. Everything is in memory, out of files whose SHA-512 is checked here
 * against the lockfile, on the very bytes that are then unpacked.
 */
const t = text.apps.packages

export type Found =
  /** One file of a package. `path` is what errors and maps call it. */
  | { readonly in: 'npm'; readonly path: string; readonly used: boolean }
  /** The package says to leave this out in a browser. */
  | { readonly in: 'nothing' }
  /** One of the packages the platform brings. */
  | { readonly in: 'platform'; readonly specifier: string }
  | { readonly in: 'nowhere'; readonly why: string }

type Manifest = {
  readonly name?: unknown
  readonly main?: unknown
  readonly module?: unknown
  readonly browser?: unknown
  readonly style?: unknown
  readonly exports?: unknown
  readonly imports?: unknown
  readonly sideEffects?: unknown
  readonly scripts?: unknown
}
type Opened = { readonly files: ReadonlyMap<string, Uint8Array>; readonly manifest: Manifest }
type Place = { readonly key: string; readonly node: PlanNode; readonly file: string }
/** How something is asked for: it decides which of a package's several builds is taken. */
export type Asked = 'import' | 'require' | 'css'

/** Thrown while a package is opened: its file is not what the lockfile says. The store gets it again. */
export class Damaged extends Error {
  constructor(readonly id: string) {
    super(id)
  }
}

const endings = ['', '.js', '.mjs', '.cjs', '.json', '.ts', '.tsx', '.jsx', '.css']
const native = new Set([
  'bindings',
  'node-gyp-build',
  'node-pre-gyp',
  '@mapbox/node-pre-gyp',
  'node-gyp-build-optional',
])
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const jsonIn = (bytes: Uint8Array | undefined): Manifest => {
  try {
    const value: unknown = JSON.parse(Buffer.from(bytes ?? []).toString('utf8'))
    return isRecord(value) ? value : {}
  } catch {
    return {}
  }
}
const nowhere = (why: string): Found => ({ in: 'nowhere', why })

/** `server`: for the program of an app's server, which runs in Bun: no `browser` maps, Node's own modules stay. */
export function openModules(plan: Plan, tarballs: Readonly<Record<string, string>>, target: 'browser' | 'server') {
  const nodes = new Map(plan.nodes)
  const locks = new Map<string, Locked>(plan.packages.map((p) => [p.id, p]))
  const declared = new Map(plan.declared.map(([dir, deps]) => [dir, new Map(deps)]))
  const budget = { bytes: packageLimits.unpackedBytes, files: packageLimits.files }
  const opened = new Map<string, Opened>()
  const places = new Map<string, Place>()
  /** The same version may be in the tree more than once, with other peers. Each is modules of its own. */
  const twins = new Map<string, string[]>()

  function open(id: string): Opened {
    const before = opened.get(id)
    if (before) return before
    const lock = locks.get(id)
    let bytes: Uint8Array
    try {
      bytes = readGiven(tarballs[id] ?? '')
    } catch {
      throw new Damaged(id)
    }
    if (!lock || createHash('sha512').update(bytes).digest('hex') !== digestOf(lock.integrity)) throw new Damaged(id)
    try {
      const files = unpack(bytes, budget)
      const now = { files, manifest: jsonIn(files.get('package.json')) }
      opened.set(id, now)
      return now
    } catch (e) {
      throw e instanceof BadTarball ? new Error(t.tarball[e.why](id)) : e
    }
  }

  /**
   * What the nearest package.json that says it says about a file, and the folder its paths start from: some
   * packages have others further in, with only a `type` or an entry of their own.
   */
  function nearest<T>(
    pkg: Opened,
    file: string,
    said: (manifest: Manifest) => T | undefined,
  ): { readonly dir: string; readonly value: T } | null {
    for (let dir = posix.dirname(file); dir !== '.'; dir = posix.dirname(dir)) {
      const nearer = pkg.files.get(`${dir}/package.json`)
      const value = nearer && said(jsonIn(nearer))
      if (value !== undefined) return { dir, value }
    }
    const value = said(pkg.manifest)
    return value === undefined ? null : { dir: '', value }
  }
  const from = (dir: string, file: string) => (dir ? file.slice(dir.length + 1) : file)

  const has = (pkg: Opened, path: string) => endings.map((e) => path + e).find((p) => pkg.files.has(p))

  /** The entry of a folder with a package.json of its own, or its index. */
  function inFolder(pkg: Opened, dir: string, manifest: Manifest, asked: Asked): string | undefined {
    const fields =
      asked === 'css' ? ['style'] : asked === 'require' ? ['browser', 'main', 'module'] : ['browser', 'module', 'main']
    for (const field of target === 'server' ? fields.filter((f) => f !== 'browser') : fields) {
      const entry = manifest[field as keyof Manifest]
      if (typeof entry !== 'string') continue
      const path = posix.join(dir, entry)
      const hit = has(pkg, path) ?? has(pkg, posix.join(path, 'index'))
      if (hit) return hit
    }
    return has(pkg, posix.join(dir, 'index'))
  }

  function fileAt(pkg: Opened, path: string, asked: Asked): string | undefined {
    const hit = has(pkg, path)
    if (hit) return hit
    const own = pkg.files.get(posix.join(path, 'package.json'))
    return inFolder(pkg, path, own ? jsonIn(own) : {}, asked)
  }

  /** What the `browser` map of a package puts in the place of a file or another package. */
  const browserMap = ({ browser }: Manifest) => (target === 'browser' && isRecord(browser) ? browser : undefined)
  function swapped(map: Record<string, unknown>, name: string): string | false | undefined {
    const to = Object.hasOwn(map, name) ? map[name] : undefined
    return to === false || typeof to === 'string' ? to : undefined
  }

  const used = (pkg: Opened, file: string): boolean => {
    if (file.endsWith('.css')) return true
    const { dir, value } = nearest(pkg, file, ({ sideEffects: s }) =>
      s === false || s === true ? s : Array.isArray(s) ? (s as readonly unknown[]) : undefined,
    ) ?? { dir: '', value: true }
    if (value === true || value === false) return value
    const path = from(dir, file)
    return value.some((glob) => {
      if (typeof glob !== 'string') return false
      const clean = glob.replace(/^\.\//, '')
      return new Bun.Glob(clean.includes('/') ? clean : `**/${clean}`).match(path)
    })
  }

  function at(key: string, node: PlanNode, file: string, asked: Asked): Found {
    const pkg = open(node.id)
    const { dir, value: map } = nearest(pkg, file, browserMap) ?? { dir: '', value: {} }
    const local = `./${from(dir, file)}`
    const other = [local, local.replace(/\.[^./]+$/, '')].map((n) => swapped(map, n)).find((x) => x !== undefined)
    if (other === false) return { in: 'nothing' }
    const real = other === undefined ? file : (fileAt(pkg, posix.join(dir, other), asked) ?? file)
    const others = twins.get(node.id) ?? twins.set(node.id, []).get(node.id) ?? []
    if (!others.includes(key)) others.push(key)
    const twin = others.indexOf(key)
    const path = `${node.id}${twin ? `(${twin + 1})` : ''}/${real}`
    places.set(path, { key, node, file: real })
    return { in: 'npm', path, used: used(pkg, real) }
  }

  const conditions = (asked: Asked) => ({
    browser: target === 'browser',
    require: asked === 'require',
    conditions: [
      ...(target === 'server' ? ['bun'] : []),
      'module',
      'production',
      ...(asked === 'css' ? ['style'] : []),
    ],
  })

  /** A package from outside it: by its `exports` when it has them, and by its files when not. */
  function enter(key: string, sub: string, asked: Asked): Found {
    const node = nodes.get(key)
    if (!node) return nowhere(t.incomplete(key))
    const pkg = open(node.id)
    const { manifest } = pkg
    if (manifest.exports !== undefined && manifest.exports !== null) {
      let targets: readonly string[] = []
      try {
        targets = exported({ name: '', ...manifest }, sub ? `./${sub}` : '.', conditions(asked)) ?? []
      } catch {
        // Not among them, or only for something that is no browser.
      }
      const hit = targets.map((p) => posix.normalize(p)).find((p) => pkg.files.has(p))
      return hit ? at(key, node, hit, asked) : nowhere(t.noSuchPart(node.id, sub, scripted(manifest)))
    }
    const hit = sub ? fileAt(pkg, posix.normalize(sub), asked) : inFolder(pkg, '', manifest, asked)
    return hit ? at(key, node, hit, asked) : nowhere(t.noSuchPart(node.id, sub, scripted(manifest)))
  }
  const scripted = ({ scripts }: Manifest) =>
    isRecord(scripts) && ['preinstall', 'install', 'postinstall'].some((s) => s in scripts)

  function named(deps: ReadonlyMap<string, string>, specifier: string, asked: Asked): Found | null {
    const name = packageOf(specifier)
    const key = given.has(name) ? name : deps.get(name)
    if (key === undefined) return null
    const sub = specifier.slice(name.length + 1).replace(/\/$/, '')
    return given.has(key) ? { in: 'platform', specifier: sub ? `${key}/${sub}` : key } : enter(key, sub, asked)
  }

  return {
    /** From a file of the repo. null: nobody added a package of that name. */
    fromRepo(dirs: readonly string[], specifier: string, asked: Asked): Found | null {
      for (const dir of dirs) {
        const found = named(declared.get(dir) ?? new Map(), specifier, asked)
        if (found) return found
      }
      return null
    },

    fromPackage(importer: string, specifier: string, asked: Asked): Found {
      const place = places.get(importer)
      if (!place) return nowhere(t.incomplete(importer))
      const { key, node, file } = place
      const pkg = open(node.id)
      const missing = () => nowhere(t.missing(node.id, specifier, scripted(pkg.manifest)))
      const inside = (path: string): Found => {
        const target = posix.normalize(path)
        const hit = target.startsWith('..') ? undefined : fileAt(pkg, target, asked)
        return hit ? at(key, node, hit, asked) : missing()
      }

      let wanted = specifier
      if (wanted.startsWith('#')) {
        try {
          wanted = imported({ name: '', ...pkg.manifest }, wanted as `#${string}`, conditions(asked))?.[0] ?? ''
        } catch {
          return missing()
        }
        if (wanted.startsWith('./')) return inside(wanted)
      }
      if (/\.node$/.test(wanted)) return nowhere(t.native(node.id, node.via))
      if (wanted.startsWith('.')) return inside(posix.join(posix.dirname(file), wanted))
      if (wanted.startsWith('/')) return missing()
      // In CSS a plain name is a file next to it, unless there is none.
      if (asked === 'css') {
        const beside = posix.join(posix.dirname(file), wanted)
        if (pkg.files.has(beside)) return at(key, node, beside, asked)
        wanted = wanted.replace(/^~/, '')
      }
      const { dir, value: map } = nearest(pkg, file, browserMap) ?? { dir: '', value: {} }
      const instead = swapped(map, wanted)
      if (instead === false) return { in: 'nothing' }
      if (instead?.startsWith('.')) return inside(posix.join(dir, instead))
      if (instead) wanted = instead
      if (native.has(packageOf(wanted))) return nowhere(t.native(node.id, node.via))
      const found = named(new Map(node.deps), wanted, asked)
      if (found) return found
      if (packageOf(wanted) === pkg.manifest.name) return enter(key, wanted.slice(packageOf(wanted).length + 1), asked)
      if (isBuiltin(wanted)) return nowhere(t.needsNode(node.id, node.via, wanted.replace(/^node:/, '')))
      return nowhere(t.undeclared(node.id, packageOf(wanted)))
    },

    read(path: string): { readonly bytes: Uint8Array; readonly file: string; readonly id: string } | null {
      const place = places.get(path)
      const bytes = place && open(place.node.id).files.get(place.file)
      return bytes ? { bytes, file: place.file, id: place.node.id } : null
    },
    via: (path: string) => places.get(path)?.node.via ?? null,

    /** The scripts of the packages that use one of the platform's, to see which of its names they need. */
    *usersOf(name: string): Generator<string> {
      for (const [, node] of plan.nodes) {
        if (!node.deps.some(([, key]) => key === name)) continue
        for (const [path, bytes] of open(node.id).files) {
          if (/\.[cm]?jsx?$/.test(path)) yield Buffer.from(bytes).toString('utf8')
        }
      }
    },
  }
}
export type Modules = ReturnType<typeof openModules>
