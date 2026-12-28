import { readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join, posix } from 'node:path'
import * as esbuild from 'esbuild-wasm/esm/browser'
import { exports as exported } from 'resolve.exports'
import type { BuildIssue, UsedPackage } from '../core/apps'
import { currentLanguage } from '../core/speaking'
import { text } from '../core/text'
import { readGiven, resolveGiven } from '../isolate/files'
import { drawings, iconsIn, type WrongIcon } from './icons'
import { ownParts } from './own-parts'
import type { Plan } from './packages/lockfile'
import { type Asked, Damaged, type Found, type Modules, openModules } from './packages/modules'
import { given, packageOf } from './packages/names'
import { stoppedIn } from './packages/refused'
import { approved, esbuildWasm, noFetch, pageStart, reactRoot, serverSdk, serverStart, solar } from './platform'
import { inlineStyles } from './styles'

/**
 * Turns an app's source into static files, and `server/index.ts` into one program if it has that, inside the
 * child process (build-child.ts). Both are only parsed and joined here; the program is run elsewhere.
 *
 * Nothing in the repo runs. esbuild only parses and joins, and this build of it is WebAssembly with no
 * file system, so it cannot read the disk whatever the source says: every path it wants comes to the
 * plugin below, which answers from the files the caller read out of git, from the short list of packages
 * the platform brings, or from npm packages unpacked in memory (packages/modules.ts). No config file,
 * tsconfig, macro or install script has any meaning here. The child itself can open nothing either
 * (isolate/confine.ts): the server reads for it the platform's files (platform.ts), the tarballs of this
 * build, and nothing else.
 */
export type SourceFile = { readonly path: string; readonly encoding: 'utf8' | 'base64'; readonly content: string }
export type BundleInput = {
  /** The app's folder, 'apps/<name>'. */
  readonly root: string
  readonly files: readonly SourceFile[]
  /** For a server in development: the pages come from Vite, so only the program is made. */
  readonly only?: 'server'
  /** The npm packages it may use, and where each one's tarball is. null: the repo has no lockfile. */
  readonly packages: { readonly plan: Plan; readonly tarballs: Readonly<Record<string, string>> } | null
}
export type OutputFile = { readonly path: string; readonly base64: string }
export type BundleResult =
  | {
      readonly ok: true
      readonly files: readonly OutputFile[]
      readonly map: string
      /** The program of the app's server, one ES module (server/src/backend/contract.ts). null: it has none. */
      readonly server: { readonly source: string; readonly map: string } | null
      /** The npm packages that are in those files. */
      readonly packages: readonly UsedPackage[]
      /** What will not work when it runs, though it could be built. */
      readonly notices: readonly BuildIssue[]
      /** What the app draws or colours by itself (own-parts.ts). */
      readonly own: readonly BuildIssue[]
    }
  | {
      readonly ok: false
      readonly issues: readonly BuildIssue[]
      readonly own?: readonly BuildIssue[]
      /** A tarball that is not what the lockfile says: worth getting again. */
      readonly damaged?: string
    }

const t = text.apps.build
/** What the browser loads first: error reports, so an app that fails on its first line is still heard of. */
const first = { path: 'start', namespace: 'aina' }
/** What the runner of a server loads: the app's handlers, with `env` made for them (sdk/src/backend.ts). */
const serverFirst = { path: 'server', namespace: 'aina' }
type Target = 'browser' | 'server'
export const serverEntry = (root: string) => `${root}/server/index.ts`
/** A program is one file of code: what only a page can use has no place in it. */
const forPagesOnly: ReadonlySet<esbuild.Loader> = new Set(['file', 'css', 'local-css'])

/** The other parts of React: react-dom/server, react/compiler-runtime. null when it has no such part. */
function partOfReact(specifier: string): string | null {
  const name = packageOf(specifier)
  if (name !== 'react' && name !== 'react-dom') return null
  const root = join(reactRoot, name)
  const manifest: { name: string } = JSON.parse(readGiven(join(root, 'package.json')).toString('utf8'))
  try {
    const [path] = exported(manifest, `.${specifier.slice(name.length)}`, { browser: true, require: true }) ?? []
    return path ? join(root, path) : null
  } catch {
    return null
  }
}
/** Files that do something by being loaded. The rest of these packages leaves the bundle when nothing uses it. */
const keepsUnused = (path: string) =>
  path.endsWith('.css') || !/\/(ui\/src|@ui-sdk\/(core|react)|lucide-react)\//.test(path)

/** Packages whose entry is only a list of what each of their files has. */
const listed: ReadonlyMap<string, string> = new Map(
  ['@aina/ui', 'lucide-react'].map((name) => [approved[name] ?? name, name]),
)
const nameOf = (exported: string) => exported.trim().split(/\s+/).at(-1) ?? ''
const exportsOf = (entry: string) =>
  [...entry.matchAll(/export \{([^}]*)\} from ('[^']*')/g)].map(([, names = '', from = '']) => ({
    names: names.split(',').filter((n) => n.trim()),
    from,
  }))

/**
 * That entry with only the names that appear in the app and in the packages that use it, so only their files are read: lucide has some
 * two thousand icons, and esbuild keeps the CSS of a component it drops. A name too many costs nothing.
 */
function trimmed(entry: string, sources: Iterable<string>): string {
  const said = new Set<string>()
  for (const source of sources) for (const [word] of source.matchAll(/\w+/g)) said.add(word)
  const kept = exportsOf(entry)
    .map(({ names, from }) => ({ names: names.filter((n) => said.has(nameOf(n))), from }))
    .filter(({ names }) => names.length)
    .map(({ names, from }) => `export {${names.join(',')}} from ${from}`)
  // With no exports at all, esbuild would take it for a file where any name may exist.
  return [...kept, 'export {}'].join('\n')
}

/** What to say when a listed package has no such name: the names it has, or of very many the ones like it. */
function noExport(message: string): string | null {
  const [, path = '', wanted = ''] = message.match(/^No matching export in "platform:(.+)" for import "(.+)"$/) ?? []
  const name = listed.get(path)
  if (!name) return null
  const names = exportsOf(readGiven(path).toString('utf8')).flatMap((one) => one.names.map(nameOf))
  if (names.length < 100) return t.noExport(name, wanted, names)
  const words = wanted.match(/[A-Z][a-z]+|\d+/g) ?? [wanted]
  const alike = (n: string) => words.reduce((sum, w) => sum + (n.includes(w) ? w.length : 0), 0)
  const near = names
    .filter((n) => alike(n) && !/^Lucide|Icon$/.test(n))
    .sort((a, b) => alike(b) - alike(a) || a.length - b.length)
  return t.noExport(name, wanted, near.slice(0, 5))
}

/** What the approved packages import themselves. */
const inner = (path: string, importer: string) => approved[path] ?? resolveGiven(path, dirname(importer))

const loaders: Readonly<Record<string, esbuild.Loader>> = {
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.js': 'jsx',
  '.jsx': 'jsx',
  '.mjs': 'js',
  '.css': 'css',
  '.json': 'json',
  '.txt': 'text',
  '.md': 'text',
  ...Object.fromEntries(
    ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.ico', '.woff2', '.woff', '.mp3', '.mp4'].map((e) => [
      e,
      'file' as const,
    ]),
  ),
}
/** What packages are made of besides: older builds, and the fonts that go with them. */
const packageLoaders: Readonly<Record<string, esbuild.Loader>> = {
  ...loaders,
  '.js': 'js',
  '.cjs': 'js',
  '.ttf': 'file',
  '.otf': 'file',
  '.eot': 'file',
  '.cur': 'file',
  '.webm': 'file',
  '.ogg': 'file',
  '.wav': 'file',
}
const extensionOf = (path: string) => posix.extname(path).toLowerCase()
/**
 * In a program, what imports a `.wasm` gets the compiled `WebAssembly.Module`, as on Cloudflare Workers, or its
 * bytes when it says `with { type: 'bytes' }`, for what compiles it itself. The bytes go along inside the program;
 * nothing compiles or runs them before it is loaded. Pages get neither: their policy stops WebAssembly.
 */
const wasmModule = (bytes: Uint8Array): esbuild.OnLoadResult => ({
  contents: `export default new WebAssembly.Module(Buffer.from('${Buffer.from(bytes).toString('base64')}', 'base64'))`,
  loader: 'js',
})
export const isTextSource = (path: string) => !['file', undefined].includes(loaders[extensionOf(path)])
/**
 * A picture or the like is its address to a script. By how it is asked for, and by whose file it is: each
 * namespace goes on to the next, and the last has the file.
 */
const addressed = {
  import: { repo: 'placed', npm: 'placedNpm' },
  require: { repo: 'required', npm: 'requiredNpm' },
} as const
const onward = new Map<string, string>([
  [addressed.import.repo, 'repo'],
  [addressed.import.npm, 'npm'],
  [addressed.require.repo, addressed.import.repo],
  [addressed.require.npm, addressed.import.npm],
])

const extensions = [
  '',
  '.tsx',
  '.ts',
  '.jsx',
  '.js',
  '.css',
  '.json',
  '/index.tsx',
  '/index.ts',
  '/index.jsx',
  '/index.js',
]
const lfsPointer = 'version https://git-lfs.github.com/'

const at = (file: string | null, message: string): BuildIssue => ({
  file,
  line: null,
  column: null,
  message,
  source: null,
})

/** Once, before the child is locked in. */
export async function startEsbuild(): Promise<void> {
  const wasmModule = await WebAssembly.compile(readFileSync(esbuildWasm))
  await esbuild.initialize({ wasmModule, worker: false })
}

/** `packages/<name>/` by the name its package.json gives it. */
function shared(files: ReadonlyMap<string, SourceFile>): Map<string, { dir: string; main: string | null }> {
  const found = new Map<string, { dir: string; main: string | null }>()
  for (const [path, f] of files) {
    if (!/^packages\/[^/]+\/package\.json$/.test(path)) continue
    try {
      const json: unknown = JSON.parse(f.content)
      const { name, main } = json as { name?: unknown; main?: unknown }
      if (typeof name === 'string')
        found.set(name, { dir: posix.dirname(path), main: typeof main === 'string' ? main : null })
    } catch {
      // Its app says which package it could not find.
    }
  }
  return found
}

const refuse = (message: string): esbuild.OnResolveResult => ({ errors: [{ text: message }] })
/** One that names the package itself. */
const named = Symbol('named')
const refusePackage = (message: string) => ({ errors: [{ text: message, detail: named }] })
const askedBy: Partial<Record<esbuild.ImportKind, Asked>> = {
  'require-call': 'require',
  'require-resolve': 'require',
  'import-rule': 'css',
  'url-token': 'css',
  'composes-from': 'css',
}
/** Without what a stylesheet hangs on a font's address, `?#iefix` and the like. */
const bareName = (path: string) => path.replace(/(?!^)[?#].*$/, '')

type Findings = {
  /** The files of the repo the app is made of. */
  readonly loaded: Set<string>
  /** Why a package could not have what it asked for, by the place esbuild will name. */
  readonly why: Map<string, string>
  /** What the policy will stop, by the file it is in. */
  readonly stopped: Map<string, readonly string[]>
}

function sources(
  target: Target,
  input: BundleInput,
  modules: Modules | null,
  icons: string,
  found: Findings,
): esbuild.Plugin {
  const server = target === 'server'
  const files = new Map(input.files.map((f) => [f.path, f]))
  const own = shared(files)
  const pick = (path: string) => extensions.map((e) => path + e).find((p) => files.has(p))

  const local = (path: string, importer: string): esbuild.OnResolveResult => {
    const wanted = posix.normalize(posix.join(posix.dirname(importer), path))
    if (wanted.startsWith('..')) return refuse(t.outside(path))
    if (!wanted.startsWith(`${input.root}/`) && !wanted.startsWith('packages/')) return refuse(t.otherApp(path))
    const hit = pick(wanted)
    return hit ? { path: hit, namespace: 'repo' } : refuse(t.missing(path))
  }

  const platform = (path: string): esbuild.OnResolveResult => {
    if (server && path !== '@aina/sdk') return refuse(text.apps.backend.pageOnly(packageOf(path)))
    const file = server ? serverSdk : (approved[path] ?? partOfReact(path))
    if (!file) return refuse(t.givenPart(path, packageOf(path)))
    return { path: file, namespace: 'platform', sideEffects: keepsUnused(file) }
  }

  const packaged = (hit: Exclude<Found, { in: 'nowhere' }>, suffix: string): esbuild.OnResolveResult => {
    if (hit.in === 'platform') return platform(hit.specifier)
    if (hit.in === 'nothing') return { path: 'nothing', namespace: 'nothing', sideEffects: false }
    return { path: hit.path, namespace: 'npm', sideEffects: hit.used, ...(suffix ? { suffix } : {}) }
  }

  const bare = (path: string, importer: string, asked: Asked): esbuild.OnResolveResult => {
    const name = packageOf(path)
    if (given.has(name)) return platform(path)
    // Like Node: the folder the file is in, then the root of the repo.
    const dirs = [importer.split('/').slice(0, 2).join('/'), '']
    const hit = modules?.fromRepo(dirs, path, asked)
    if (hit) return hit.in === 'nowhere' ? refuse(hit.why) : packaged(hit, '')
    const mine = own.get(name)
    if (!mine) return refuse(modules ? t.notAdded(name) : t.noLockfile(name))
    const sub = path.slice(name.length + 1)
    const tries = sub ? [`src/${sub}`, sub] : [mine.main ?? 'src/index']
    for (const s of tries) {
      const target = posix.normalize(posix.join(mine.dir, s))
      const hit = target.startsWith(`${mine.dir}/`) ? pick(target) : undefined
      if (hit) return { path: hit, namespace: 'repo' }
    }
    return refuse(t.missing(path))
  }

  /** An import inside a package. Left to esbuild when there is no answer, which lets a `try` around it pass. */
  const within = (modules: Modules, a: esbuild.OnResolveArgs): esbuild.OnResolveResult | undefined => {
    const asked = askedBy[a.kind] ?? 'import'
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(a.path) && !a.path.startsWith('node:')) {
      // A picture from elsewhere only stays empty; a program or stylesheet from elsewhere is part of the package.
      if (a.kind === 'url-token') return { path: a.path, external: true }
      const id = modules.read(a.importer)?.id ?? a.importer
      return refusePackage(text.apps.packages.remote(id, a.path))
    }
    const path = asked === 'css' ? bareName(a.path) : a.path
    if (server && isBuiltin(path)) return { path, external: true }
    const hit = modules.fromPackage(a.importer, path, asked)
    if (hit.in !== 'nowhere') return packaged(hit, a.path.slice(path.length))
    found.why.set(`${a.importer}\0${a.path}`, hit.why)
    return undefined
  }

  /** What a script gets of a file it cannot read is its address. A style sheet finds it from where it is itself. */
  function asAddress<R extends esbuild.OnResolveResult | undefined>(asked: Asked, hit: R) {
    if (server || asked === 'css' || (hit?.namespace !== 'repo' && hit?.namespace !== 'npm')) return hit
    const by = hit.namespace === 'npm' ? packageLoaders : loaders
    if (by[extensionOf(hit.path ?? '')] !== 'file') return hit
    return { ...hit, namespace: addressed[asked][hit.namespace] }
  }

  return {
    name: 'aina',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        if (a.path === noFetch) return { path: noFetch, namespace: 'platform' }
        if (a.kind === 'entry-point') return server ? serverFirst : first
        if (a.namespace === first.namespace) {
          if (a.path === 'page') return { path: pageStart, namespace: 'platform' }
          if (a.path === 'shim') return { path: serverStart, namespace: 'platform' }
          return { path: server ? serverEntry(input.root) : `${input.root}/src/main.tsx`, namespace: 'repo' }
        }
        const next = onward.get(a.namespace)
        if (next) return { path: a.path, namespace: next }
        if (a.namespace === 'platform') {
          const path = inner(a.path, a.importer)
          return { path, namespace: 'platform', sideEffects: keepsUnused(path) }
        }
        const asked = askedBy[a.kind] ?? 'import'
        if (/^(data:|#)/.test(a.path) && a.kind === 'url-token') return { path: a.path, external: true }
        if (a.namespace === 'npm' && modules) return asAddress(asked, within(modules, a))
        if (server && isBuiltin(a.path)) return { path: a.path, external: true }
        if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(a.path)) return refuse(t.remote(a.path))
        if (a.path.startsWith('/')) return refuse(t.absolute(a.path))
        if (a.path.startsWith('.')) return asAddress(asked, local(a.path, a.importer))
        // In CSS a plain name is a file next to it, unless there is none and it is a package.
        const beside = posix.normalize(posix.join(posix.dirname(a.importer), a.path))
        const name = packageOf(a.path)
        const known = given.has(name) || own.has(name) || (modules && !pick(beside))
        const plain = asked === 'css' && !known
        return asAddress(asked, plain ? local(`./${a.path}`, a.importer) : bare(a.path, a.importer, asked))
      })
      // The bare path is from where the script is. The page would look from its own address, so it gets the whole one.
      for (const namespace of Object.values(addressed.import))
        b.onLoad({ filter: /.*/, namespace }, (a) => ({
          contents: `import path from ${JSON.stringify(a.path)}\nexport default new URL(path, import.meta.url).href`,
        }))
      for (const namespace of Object.values(addressed.require))
        b.onLoad({ filter: /.*/, namespace }, (a) => ({
          contents: `import url from ${JSON.stringify(a.path)}\nmodule.exports = url`,
        }))
      b.onLoad({ filter: /.*/, namespace: 'repo' }, (a) => {
        const file = files.get(a.path)
        const ext = posix.extname(a.path).toLowerCase()
        const wasm = server && ext === '.wasm'
        const loader = a.path.endsWith('.module.css') ? 'local-css' : wasm ? 'binary' : loaders[ext]
        if (!file) return { errors: [{ text: t.missing(a.path) }] }
        found.loaded.add(a.path)
        if (!loader) return { errors: [{ text: t.fileType(ext || a.path) }] }
        if (server && forPagesOnly.has(loader)) return { errors: [{ text: text.apps.backend.fileType(ext) }] }
        const contents = file.encoding === 'utf8' ? file.content : Buffer.from(file.content, 'base64')
        const head = typeof contents === 'string' ? contents : contents.subarray(0, 60).toString('latin1')
        if (head.startsWith(lfsPointer)) return { errors: [{ text: t.lfs }] }
        return wasm && a.with.type !== 'bytes' ? wasmModule(Buffer.from(contents)) : { contents, loader }
      })
      b.onLoad({ filter: /.*/, namespace: 'npm' }, (a) => {
        const file = modules?.read(a.path)
        if (!file) return { errors: [{ text: t.missing(a.path) }] }
        const ext = extensionOf(file.file)
        if (server && ext === '.wasm')
          return a.with.type === 'bytes' ? { contents: file.bytes, loader: 'binary' } : wasmModule(file.bytes)
        const loader = packageLoaders[ext]
        if (!loader || (server && forPagesOnly.has(loader))) {
          return refusePackage(text.apps.packages.fileType(file.id, ext || file.file))
        }
        if (loader === 'file') return { contents: file.bytes, loader }
        const contents = Buffer.from(file.bytes).toString('utf8')
        const stopped = server ? [] : stoppedIn(file.id, contents)
        if (stopped.length) found.stopped.set(a.path, stopped)
        return { contents, loader: file.file.endsWith('.module.css') ? 'local-css' : loader }
      })
      b.onLoad({ filter: /.*/, namespace: 'nothing' }, () => ({ contents: 'module.exports = {}', loader: 'js' }))
      b.onLoad({ filter: /.*/, namespace: first.namespace }, () => ({
        contents: server
          ? "import app from 'main'\nimport { serveBackend } from 'shim'\nexport default serveBackend(app)"
          : "import 'page'\nimport 'main'",
      }))
      b.onLoad({ filter: /.*/, namespace: 'platform' }, (a) => {
        if (a.path === solar) return { contents: icons, loader: 'js' }
        const contents = readGiven(a.path).toString('utf8')
        const name = listed.get(a.path)
        if (name) return { contents: trimmed(contents, wordsFor(name)), loader: 'js' }
        return { contents, loader: loaders[posix.extname(a.path)] ?? 'js' }
      })
    },
  }

  function* wordsFor(name: string) {
    for (const f of input.files) if (f.encoding === 'utf8') yield f.content
    if (modules) yield* modules.usersOf(name)
  }
}

const placeOf = (m: esbuild.Message) => m.location?.file.replace(/^\w+:/, '') ?? null

function issueOf(m: esbuild.Message, found: Findings): BuildIssue {
  const inPackage = m.location?.file.startsWith('npm:')
  const [, wanted] = m.text.match(/^Could not resolve "(.+)"$/) ?? []
  const why = m.detail === named ? m.text : inPackage && wanted ? found.why.get(`${placeOf(m)}\0${wanted}`) : undefined
  const noDefault = /^No matching export in "repo:.+\/server\/index\.ts" for import "default"$/.test(m.text)
  const message = why ?? noExport(m.text) ?? (noDefault ? text.apps.backend.noDefault : m.text)
  // Nobody can mend a line of someone else's package, so it is only named.
  if (inPackage) return at(null, why ?? text.apps.packages.broken(placeOf(m) ?? '', message))
  return {
    file: placeOf(m),
    line: m.location?.line ?? null,
    column: m.location ? m.location.column + 1 : null,
    message,
    source: m.location?.lineText.trim().slice(0, 200) ?? null,
  }
}
/** A package that needs Node fails in fifty places for one reason. */
function issuesOf(messages: readonly esbuild.Message[], found: Findings): BuildIssue[] {
  const all = messages.map((m) => issueOf(m, found))
  const seen = new Set<string>()
  return all
    .filter((i) => i.file !== null || (!seen.has(i.message) && seen.add(i.message)))
    .toSorted((a, b) => Number(a.file === null) - Number(b.file === null))
    .slice(0, maxIssues)
}

const failedMessages = (e: unknown): readonly esbuild.Message[] | null =>
  e instanceof Error && 'errors' in e && Array.isArray(e.errors) && e.errors.length > 0 ? e.errors : null

export const maxIssues = 20

/** How much of what was built came from each package, and which of their warnings are about a part that stayed. */
function fromPackages(metas: readonly esbuild.Metafile[], plan: Plan | undefined, stopped: Findings['stopped']) {
  const known = new Map(plan?.packages.map((p) => [p.id, p]))
  const used = new Map<string, UsedPackage>()
  const said = new Set<string>()
  for (const output of metas.flatMap((meta) => Object.values(meta.outputs))) {
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      const path = input.match(/^npm:(.*?)(?:[?#].*)?$/)?.[1]
      const p = path && known.get(path.match(/^(@[^/]+\/)?[^/(]+/)?.[0] ?? '')
      if (!path || !p || !bytesInOutput) continue
      used.set(p.id, { name: p.name, version: p.version, bytes: (used.get(p.id)?.bytes ?? 0) + bytesInOutput })
      for (const s of stopped.get(path) ?? []) said.add(s)
    }
  }
  return {
    packages: [...used.values()].toSorted((a, b) => b.bytes - a.bytes || (a.name < b.name ? -1 : 1)),
    notices: [...said].slice(0, maxIssues).map((message) => at(null, message)),
  }
}

/** Those that are drawn: not the ones in a comment, nor in a file nobody imports. */
async function drawnWrong(wrong: readonly WrongIcon[], input: BundleInput, found: Findings): Promise<BuildIssue[]> {
  const bare = new Map<string, string>()
  for (const file of new Set(wrong.map((w) => w.issue.file))) {
    const source = input.files.find((f) => f.path === file && found.loaded.has(f.path))
    if (!source) continue
    const loader = loaders[posix.extname(source.path).toLowerCase()] ?? 'tsx'
    const options = { loader, jsx: 'automatic', minifyWhitespace: true, minifySyntax: true, charset: 'utf8' } as const
    // One that cannot be read has its own error.
    const code = await esbuild.transform(source.content, options).catch(() => null)
    if (code) bare.set(source.path, code.code)
  }
  return wrong.flatMap(({ name, issue }) =>
    bare.get(issue.file ?? '')?.includes(`name:${JSON.stringify(name)}`) ? [issue] : [],
  )
}

/** What both builds of an app share. */
const common = {
  bundle: true,
  write: false,
  outdir: '/',
  format: 'esm',
  target: 'es2023',
  jsx: 'automatic',
  // What a package's author asked to stay with their work, and the credit for the icons.
  legalComments: 'eof',
  charset: 'utf8',
  sourcemap: 'external',
  sourcesContent: false,
  metafile: true,
  logLevel: 'silent',
  tsconfigRaw: '{}',
} as const satisfies esbuild.BuildOptions

type Built = esbuild.BuildResult<{ write: false; metafile: true }>
type Attempt = {
  /** The files of the repo it is made of, as far as it got. */
  readonly loaded: Findings['loaded']
} & (
  | {
      readonly ok: true
      readonly built: Built
      readonly stopped: Findings['stopped']
    }
  | { readonly ok: false; readonly issues: readonly BuildIssue[]; readonly damaged?: string }
)

async function attempt(target: Target, input: BundleInput, icons: ReturnType<typeof iconsIn>): Promise<Attempt> {
  const modules = input.packages && openModules(input.packages.plan, input.packages.tarballs, target)
  const found: Findings = { loaded: new Set(), why: new Map(), stopped: new Map() }
  let damaged: string | null = null
  const drawn = target === 'browser' ? drawings(icons.names) : ''
  const plugins = [sources(target, input, modules, drawn, found)]
  const options: esbuild.BuildOptions =
    target === 'browser'
      ? {
          entryPoints: { app: first.path },
          // Next to the script and the style sheet, wherever those are served from.
          publicPath: './',
          entryNames: '[name]-[hash]',
          assetNames: 'assets/[name]-[hash]',
          platform: 'browser',
          minify: true,
          // Packages written for more than browsers look for these; without them the first line that does stops the app.
          define: {
            'process.env.NODE_ENV': '"production"',
            ...(modules && { 'process.env': '{}', global: 'globalThis' }),
          },
        }
      : {
          entryPoints: { server: serverFirst.path },
          platform: 'node',
          // Not minified: what the program throws is read by whoever wrote it.
          define: { 'process.env.NODE_ENV': '"production"', AINA_WRITTEN_IN: JSON.stringify(currentLanguage()) },
          inject: [noFetch],
        }
  let built: Built
  try {
    built = (await esbuild.build({ ...common, ...options, plugins })) as Built
  } catch (e) {
    const messages = failedMessages(e)
    // Not about the source: running out of stack, for one. What it left behind goes with this process.
    if (!messages) throw e
    for (const m of messages) if (m.detail instanceof Damaged) damaged = m.detail.id
    if (damaged)
      return { ok: false, issues: [at(null, text.apps.packages.damaged(damaged))], damaged, loaded: found.loaded }
    const wrong = target === 'browser' ? await drawnWrong(icons.wrong, input, found) : []
    return { ok: false, issues: [...wrong, ...issuesOf(messages, found)].slice(0, maxIssues), loaded: found.loaded }
  }
  const wrong = target === 'browser' ? await drawnWrong(icons.wrong, input, found) : []
  if (wrong.length) return { ok: false, issues: wrong.slice(0, maxIssues), loaded: found.loaded }
  return { ok: true, built, stopped: found.stopped, loaded: found.loaded }
}

const outputsOf = (built: Built) =>
  (built.outputFiles ?? []).map((f) => ({ path: f.path.replace(/^\/+/, ''), contents: f.contents }))
const mapIn = (files: ReturnType<typeof outputsOf>) =>
  Buffer.from(files.find((f) => f.path.endsWith('.js.map'))?.contents ?? '').toString('utf8')

function programOf(built: Built) {
  const out = outputsOf(built)
  return {
    source: Buffer.from(out.find((f) => f.path.endsWith('.js'))?.contents ?? '').toString('utf8'),
    map: mapIn(out),
  }
}

async function serverOnly(input: BundleInput): Promise<BundleResult> {
  const server = await attempt('server', input, iconsIn(input.files))
  if (!server.ok) return server
  const packages = fromPackages([server.built.metafile], input.packages?.plan, server.stopped)
  return { ok: true, files: [], map: '', server: programOf(server.built), ...packages, own: [] }
}

export async function bundle(input: BundleInput): Promise<BundleResult> {
  const entry = `${input.root}/src/main.tsx`
  if (input.only === 'server') return serverOnly(input)
  if (!input.files.some((f) => f.path === entry)) return { ok: false, issues: [at(entry, t.noEntry)], own: [] }
  const icons = iconsIn(input.files)
  const page = await attempt('browser', input, icons)
  // Only what the page is made of: what else is in packages/ may be another app's.
  const own = ownParts(input.files.filter((f) => f.encoding === 'utf8' && page.loaded.has(f.path)))
  const has = input.files.some((f) => f.path === serverEntry(input.root))
  const server = has ? await attempt('server', input, icons) : null
  if (!page.ok || (server && !server.ok)) {
    const failed = [page, server].filter((a) => a !== null).filter((a) => !a.ok)
    const damaged = failed.find((a) => a.damaged)?.damaged
    const issues = failed.flatMap((a) => a.issues)
    // The same line of a shared file is wrong for both.
    const once = [...new Map(issues.map((i) => [JSON.stringify(i), i])).values()].slice(0, maxIssues)
    return { ok: false, issues: once, own, ...(damaged && { damaged }) }
  }
  const files = outputsOf(page.built)
  const scripts = input.files.filter((f) => page.loaded.has(f.path) && /\.[cm]?[jt]sx?$/i.test(f.path))
  const styles = inlineStyles(scripts.filter((f) => f.encoding === 'utf8'))
  const metafiles = [page.built.metafile, ...(server?.ok ? [server.built.metafile] : [])]
  const { packages, notices } = fromPackages(metafiles, input.packages?.plan, page.stopped)
  return {
    ok: true,
    files: files
      .filter((f) => !f.path.endsWith('.map'))
      .map((f) => ({ path: f.path, base64: Buffer.from(f.contents).toString('base64') })),
    map: mapIn(files),
    server: server?.ok ? programOf(server.built) : null,
    packages,
    // The app's own first: those it can mend where they stand.
    notices: [...styles, ...notices],
    own,
  }
}
