import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { given } from '../apps/packages/names'

/** An npm of its own on this machine, so that nothing in the tests needs the real one. */

type Entry = {
  readonly path: string
  readonly content?: string | Uint8Array
  readonly type?: '0' | '1' | '2' | '5'
  readonly link?: string
  /** Whether it can be run. */
  readonly runs?: boolean
  /** What the header says, when that is not what follows. */
  readonly size?: number
}
type Manifest = {
  readonly name: string
  readonly version: string
  readonly dependencies?: Record<string, string>
  readonly optionalDependencies?: Record<string, string>
  readonly peerDependencies?: Record<string, string>
  readonly [field: string]: unknown
}
type Published = {
  readonly manifest: Manifest
  readonly tgz: Uint8Array<ArrayBuffer>
  readonly integrity: string
  /** Which version each dependency is, when more than one could be meant. */
  readonly settled: Readonly<Record<string, string>>
}

export function tarOf(entries: readonly Entry[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = []
  for (const e of entries) {
    const content = typeof e.content === 'string' ? Buffer.from(e.content) : (e.content ?? new Uint8Array())
    const header = Buffer.alloc(512)
    header.write(e.path, 0, 100)
    header.write(e.runs ? '0000755\0' : '0000644\0', 100)
    header.write(`${(e.size ?? content.length).toString(8).padStart(11, '0')}\0`, 124)
    header.write(`${e.type ?? '0'}${e.link ?? ''}`, 156, 101)
    header.write('ustar\x0000', 257)
    header.fill(' ', 148, 156)
    const sum = header.reduce((a, b) => a + b, 0)
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
    parts.push(header, content, Buffer.alloc((512 - (content.length % 512)) % 512))
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)])
}

export const integrityOf = (bytes: Uint8Array) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`

/** The folder of a package this repo has installed for itself, whichever part of it needs it. */
function installed(name: string, version: string): string {
  const store = join(import.meta.dir, '../../../node_modules/.bun')
  const start = `${name.replace('/', '+')}@${version}`
  const found = readdirSync(store).find((d) => d === start || d.startsWith(`${start}+`))
  if (!found) throw new Error(`${name} ${version} is not installed`)
  return join(store, found, 'node_modules', name)
}
const manifestIn = (dir: string) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest

export function fakeNpm() {
  const published = new Map<string, Published>()
  const asked: { method: string; path: string; headers: Headers }[] = []
  /** `hold`: every answer waits for this. */
  const state = { down: false, hold: null as Promise<void> | null }

  const of = (name: string, version?: string) =>
    [...published.values()].find((p) => p.manifest.name === name && (!version || p.manifest.version === version))
  const must = (name: string, version?: string) => {
    const p = of(name, version)
    if (!p) throw new Error(`nobody published ${name}@${version}`)
    return p
  }

  function publish(manifest: Manifest, tgz: Uint8Array<ArrayBuffer>, settled: Record<string, string> = {}): void {
    const id = `${manifest.name}@${manifest.version}`
    published.set(id, { manifest, tgz, integrity: integrityOf(tgz), settled })
  }

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const path = decodeURIComponent(new URL(req.url).pathname.slice(1))
      asked.push({ method: req.method, path, headers: req.headers })
      await state.hold
      if (state.down) return new Response(null, { status: 503 })
      const file = [...published.values()].find(
        ({ manifest: m }) => path === `${m.name}/-/${m.name.split('/').at(-1)}-${m.version}.tgz`,
      )
      if (file) return new Response(file.tgz)
      const versions = [...published.values()].filter((p) => p.manifest.name === path)
      const latest = versions.at(-1)
      if (!latest) return new Response(null, { status: 404 })
      return Response.json({
        name: path,
        'dist-tags': { latest: latest.manifest.version },
        versions: Object.fromEntries(
          versions.map(({ manifest: m, integrity }) => [
            m.version,
            {
              ...m,
              dist: {
                integrity,
                tarball: `https://registry.npmjs.org/${path}/-/${path.split('/').at(-1)}-${m.version}.tgz`,
              },
            },
          ]),
        ),
      })
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}`,
    asked,
    state,
    publish,
    /** As if nobody had ever published it. */
    remove(name: string): void {
      for (const [id, { manifest }] of published) if (manifest.name === name) published.delete(id)
    },
    integrity: (name: string) => must(name).integrity,

    /** A package made of these files. */
    add(manifest: Manifest, files: Record<string, string | Uint8Array> = {}, settled?: Record<string, string>): void {
      const all = { 'package.json': JSON.stringify(manifest), ...files }
      const entries = Object.entries(all).map(([path, content]) => ({ path: `package/${path}`, content }))
      publish(manifest, gzipSync(tarOf(entries)), settled)
    },

    /** One that is installed here, and everything it needs, as npm would send them. */
    addInstalled(name: string, version: string): void {
      if (given.has(name) || of(name, version)) return
      const dir = realpathSync(installed(name, version))
      const manifest = manifestIn(dir)
      const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
      const entries = files.map((f) => {
        const path = join(f.parentPath, f.name)
        const runs = (statSync(path).mode & 0o100) !== 0
        return { path: `package/${path.slice(dir.length + 1)}`, content: readFileSync(path), runs }
      })
      const beside = join(dir, name.includes('/') ? '../..' : '..')
      const settled = Object.fromEntries(
        Object.keys(manifest.dependencies ?? {}).map((d) => [d, manifestIn(join(beside, d)).version]),
      )
      publish(manifest, gzipSync(tarOf(entries.filter((e) => e.path.length < 100))), settled)
      for (const [d, v] of Object.entries(settled)) this.addInstalled(d, v)
      // One for each kind of machine. This one's is installed.
      for (const [d, v] of Object.entries(manifest.optionalDependencies ?? {})) {
        if (d.endsWith(`${process.platform}-${process.arch}`)) this.addInstalled(d, v)
        else this.add({ name: d, version: v, os: ['none'] })
      }
    },

    /** The lockfile pnpm would write for these: folder → name → version. */
    lock(importers: Record<string, Record<string, string>>): string {
      const packages: Record<string, unknown> = {}
      const snapshots: Record<string, unknown> = {}
      const settle = (name: string, version?: string): string => {
        if (given.has(name)) return '19.3.1'
        const { manifest: m, integrity, settled } = must(name, version)
        const id = `${m.name}@${m.version}`
        if (packages[id]) return m.version
        packages[id] = {
          resolution: { integrity },
          ...(m.os ? { os: m.os } : {}),
        }
        const refs = (deps: Record<string, string> = {}) =>
          Object.fromEntries(Object.keys(deps).map((d) => [d, settle(d, settled[d])]))
        const peers = Object.fromEntries(
          Object.entries(m.peerDependencies ?? {}).filter(([p]) => given.has(p) || of(p)),
        )
        snapshots[id] = {
          dependencies: refs({ ...m.dependencies, ...peers }),
          optionalDependencies: refs(m.optionalDependencies),
        }
        return m.version
      }
      const settledImporters = Object.fromEntries(
        Object.entries(importers).map(([dir, deps]) => [
          dir,
          {
            dependencies: Object.fromEntries(
              Object.entries(deps).map(([name, version]) => [
                name,
                { specifier: version, version: settle(name, version) },
              ]),
            ),
          },
        ]),
      )
      return Bun.YAML.stringify({ lockfileVersion: '9.0', importers: settledImporters, packages, snapshots }, null, 2)
    },

    /** The two files a repo has after `pnpm add` of these at its root. */
    repo(deps: Record<string, string>): Record<string, string> {
      return {
        'package.json': JSON.stringify({ name: 'apps', private: true, dependencies: deps }, null, 2),
        'pnpm-lock.yaml': this.lock({ '.': deps }),
      }
    },
    stop: () => server.stop(true),
  }
}
export type FakeNpm = ReturnType<typeof fakeNpm>
