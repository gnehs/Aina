import { posix } from 'node:path'
import type { BuildIssue } from '../../core/apps'
import { z } from '../../core/schema'
import { text } from '../../core/text'
import type { SourceFile } from '../bundle'
import { packageLimits } from '../limits'
import { digestOf, given, isPackageName, isVersion, type Locked, packageOf } from './names'

/**
 * Which npm packages an app needs, out of the repo's pnpm-lock.yaml. pnpm has settled every version there,
 * so nothing is chosen here. Of all the files pnpm reads, this and the package.json files are the only ones
 * the platform looks at. Runs in the child process that builds: YAML from a repo is other people's input.
 */
export const lockfileName = 'pnpm-lock.yaml'
const t = text.apps.packages

/** One package as one part of the tree sees it: the same version with another peer is another node. */
export type PlanNode = {
  readonly id: string
  /** The dependency someone added that brought it, when it is not that one itself. */
  readonly via: string | null
  /** The name it imports by, and the node (or the platform's package) that means. */
  readonly deps: readonly (readonly [string, string])[]
}
export type Plan = {
  readonly packages: readonly Locked[]
  readonly nodes: readonly (readonly [string, PlanNode])[]
  /** What each folder of the repo may import: '' is the root, which every folder may. */
  readonly declared: readonly (readonly [string, PlanNode['deps']])[]
}
export const nothing: Plan = { packages: [], nodes: [], declared: [] }
export type PlanResult =
  { readonly ok: true; readonly plan: Plan } | { readonly ok: false; readonly issues: readonly BuildIssue[] }

const refs = z.record(z.string(), z.string()).nullish()
const declaration = z.record(z.string(), z.object({ specifier: z.string(), version: z.string() })).nullish()
const LockSchema = z.object({
  lockfileVersion: z.union([z.string(), z.number()]),
  overrides: z.record(z.string(), z.unknown()).nullish(),
  importers: z.record(
    z.string(),
    z.object({ dependencies: declaration, devDependencies: declaration, optionalDependencies: declaration }).nullable(),
  ),
  packages: z
    .record(
      z.string(),
      z.object({
        resolution: z.record(z.string(), z.unknown()),
        os: z.array(z.string()).nullish(),
        cpu: z.array(z.string()).nullish(),
        libc: z.array(z.string()).nullish(),
      }),
    )
    .nullish(),
  snapshots: z.record(z.string(), z.object({ dependencies: refs, optionalDependencies: refs })).nullish(),
})
type Lock = z.infer<typeof LockSchema>

const sections = ['dependencies', 'devDependencies', 'optionalDependencies'] as const
const ManifestSchema = z.object({ dependencies: refs, devDependencies: refs, optionalDependencies: refs })

const of = <T>(record: Readonly<Record<string, T>> | null | undefined, key: string): T | undefined =>
  record && Object.hasOwn(record, key) ? record[key] : undefined

/** A package still to be looked at, and the dependency someone added that leads to it. */
type Waiting = { readonly key: string; readonly via: string | null; readonly added: string }

class Refused extends Error {
  constructor(
    message: string,
    readonly file: string = lockfileName,
    readonly line: number | null = null,
  ) {
    super(message)
  }
}

function read(source: string): Lock {
  let documents: unknown
  try {
    documents = Bun.YAML.parse(source)
  } catch {
    throw new Refused(t.unreadable)
  }
  // Newer pnpm puts what it needs itself in a document before the one about the repo.
  const parsed = LockSchema.safeParse(Array.isArray(documents) ? documents.at(-1) : documents)
  if (!parsed.success) throw new Refused(t.unreadable)
  if (!/^9(\.|$)/.test(String(parsed.data.lockfileVersion))) throw new Refused(t.oldLockfile)
  return parsed.data
}

/** What `alias: ref` points at, the way pnpm writes it: a version, or a whole key when the package has another name. */
function keyOf(alias: string, ref: string): string {
  if (ref.startsWith('@')) return ref
  const at = ref.indexOf('@')
  const before = (c: string) => ref.indexOf(c) === -1 || at < ref.indexOf(c)
  return at !== -1 && before('(') && before(':') ? ref : `${alias}@${ref}`
}
const isLocal = (ref: string) => ref.startsWith('link:')

/** Everything in quotes or brackets that could be the name of a package: more than is imported, never less. */
function named(files: readonly SourceFile[]): ReadonlySet<string> {
  const found = new Set<string>()
  for (const f of files) {
    if (f.encoding !== 'utf8' || posix.basename(f.path) === 'package.json' || f.path === lockfileName) continue
    for (const [, name = ''] of f.content.matchAll(/["'`(]\s*((?:@[\w.~-]+\/)?[\w.~-]+)/g)) found.add(name)
  }
  return found
}

function locked(lock: Lock, key: string, via: string | null): Locked {
  const id = key.split('(', 1)[0] ?? key
  const split = id.indexOf('@', 1)
  const [name, version] = [id.slice(0, split), id.slice(split + 1)]
  if (key.includes('(patch_hash=')) throw new Refused(t.patched(id))
  const resolution = of(lock.packages, id)?.resolution
  if (split < 1 || !isPackageName(name) || !isVersion(version)) throw new Refused(t.notFromNpm(id, via))
  if (!resolution) throw new Refused(t.incomplete(id))
  const { integrity, ...elsewhere } = resolution
  if (Object.keys(elsewhere).length || typeof integrity !== 'string') throw new Refused(t.notFromNpm(id, via))
  if (!digestOf(integrity)) throw new Refused(t.weakIntegrity(id))
  return { id, name, version, integrity }
}

export function planPackages(input: { readonly root: string; readonly files: readonly SourceFile[] }): PlanResult {
  try {
    return { ok: true, plan: plan(input) }
  } catch (e) {
    if (!(e instanceof Refused)) throw e
    return { ok: false, issues: [{ file: e.file, line: e.line, column: null, message: e.message, source: null }] }
  }
}

function plan({ root, files }: { readonly root: string; readonly files: readonly SourceFile[] }): Plan {
  const texts = new Map(files.map((f) => [f.path, f.content]))
  const said = named(files)

  /** What a folder's package.json asks for from npm and the source mentions. */
  function wantedIn(dir: string) {
    const file = posix.join(dir, 'package.json')
    const source = texts.get(file)
    if (source === undefined) return []
    let json: unknown
    try {
      json = JSON.parse(source)
    } catch {
      throw new Refused(t.manifestJson, file)
    }
    const manifest = ManifestSchema.safeParse(json)
    if (!manifest.success) throw new Refused(t.manifestJson, file)
    return sections
      .flatMap((section) => Object.entries(manifest.data[section] ?? {}))
      .filter(([name, wanted]) => !given.has(name) && said.has(name) && !wanted.startsWith('workspace:'))
      .map(([name, wanted]) => {
        const line = source.split('\n').findIndex((l) => l.includes(`"${name}"`)) + 1
        return { name, wanted, file, line: line || null }
      })
  }

  const dirs = ['', root, ...files.flatMap((f) => f.path.match(/^(packages\/[^/]+)\/package\.json$/)?.[1] ?? [])]
  const wants = dirs.map((dir) => [dir, wantedIn(dir)] as const)
  // Whatever is wrong with the lockfile, it is no matter of an app that needs nothing from npm.
  if (wants.every(([, list]) => list.length === 0)) return nothing

  const lock = read(texts.get(lockfileName) ?? '')
  const overridden = Object.keys(lock.overrides ?? {}).map((k) => packageOf(k.split('>').at(-1) ?? k))
  /** As the lockfile settled it. */
  const declared = wants.map(([dir, list]) => {
    const settled = of(lock.importers, dir || '.')
    const deps = list.flatMap(({ name, wanted, file, line }) => {
      const found = sections.map((s) => of(settled?.[s], name)).find((x) => x)
      const inStep = found?.specifier === wanted || overridden.some((o) => o === name || o.startsWith(`${name}@`))
      if (!found || !inStep) throw new Refused(t.outOfStep(name), file, line)
      return isLocal(found.version) ? [] : [[name, keyOf(name, found.version)] as const]
    })
    return [dir, deps] as const
  })

  const packages = new Map<string, Locked>()
  const nodes = new Map<string, PlanNode>()
  /** The platform's own under whatever name it is asked for by, so nobody brings a second React. */
  const target = (key: string) => {
    const name = key.slice(0, key.indexOf('@', 1))
    return given.has(name) ? name : key
  }
  const queue: Waiting[] = declared.flatMap(([, deps]) =>
    deps.map(([name, key]) => ({ key: target(key), via: null, added: name })),
  )
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { key, via, added } = next
    if (given.has(key) || nodes.has(key)) continue
    const one = locked(lock, key, via)
    const snapshot = of(lock.snapshots, key)
    if (!snapshot) throw new Refused(t.incomplete(one.id))
    const optional = Object.entries(snapshot.optionalDependencies ?? {}).filter(([name, ref]) => {
      const about = of(lock.packages, keyOf(name, ref).split('(', 1)[0] ?? '')
      // Made for one kind of machine, so never for a browser.
      return about && !about.os?.length && !about.cpu?.length && !about.libc?.length
    })
    const deps = [...Object.entries(snapshot.dependencies ?? {}), ...optional]
      .filter(([, ref]) => !isLocal(ref))
      .map(([name, ref]) => [name, given.has(name) ? name : target(keyOf(name, ref))] as const)
    packages.set(one.id, one)
    nodes.set(key, { id: one.id, via, deps })
    if (packages.size > packageLimits.packages) throw new Refused(t.tooMany(packageLimits.packages))
    queue.push(...deps.map(([, dep]) => ({ key: dep, via: added, added })))
  }
  return {
    packages: [...packages.values()],
    nodes: [...nodes],
    declared: declared.map(([dir, deps]) => [dir, deps.map(([name, key]) => [name, target(key)] as const)] as const),
  }
}
