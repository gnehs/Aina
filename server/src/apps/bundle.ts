import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import * as esbuild from 'esbuild-wasm/esm/browser'
import type { BuildIssue } from '../core/apps'
import { text } from '../core/text'

/**
 * Turns an app's source into static files, inside the child process (build-child.ts).
 *
 * Nothing in the repo runs. esbuild only parses and joins, and this build of it is WebAssembly with no
 * file system, so it cannot read the disk whatever the source says: every path it wants comes to the
 * plugin below, which answers from the files the caller read out of git, or from the short list of
 * packages the platform brings. No config file, tsconfig, macro or install script has any meaning here.
 */
export type SourceFile = { readonly path: string; readonly encoding: 'utf8' | 'base64'; readonly content: string }
export type BundleInput = {
  /** The app's folder, 'apps/<name>'. */
  readonly root: string
  readonly files: readonly SourceFile[]
}
export type OutputFile = { readonly path: string; readonly base64: string }
export type BundleResult =
  | { readonly ok: true; readonly files: readonly OutputFile[]; readonly map: string }
  | { readonly ok: false; readonly issues: readonly BuildIssue[] }

const t = text.apps.build
const src = import.meta.dir
const packages = join(src, '..', '..', 'node_modules')
/** The SDK, with the React every app gets among its packages (sdk/package.json). */
const sdkRoot = join(src, '..', '..', '..', 'sdk')
const sdk = join(sdkRoot, 'src')
const brought = join(sdkRoot, 'node_modules')
const uiRoot = join(src, '..', '..', '..', 'ui')

/**
 * How these files expect to be served. Goes up when a build from before could not run any more; those
 * are then built again from their own commit the first time they are opened (service.ts).
 * 2: under /app/<name>/, in a page with no origin, files found from where the script is.
 */
export const buildFormat = 2

/** What the browser loads first: error reports, so an app that fails on its first line is still heard of. */
const first = { path: 'start', namespace: 'aina' }

/** Everything an app may import besides its own files. The versions are the platform's, the same for every app. */
const approved: Readonly<Record<string, string>> = {
  react: join(brought, 'react/index.js'),
  'react/jsx-runtime': join(brought, 'react/jsx-runtime.js'),
  'react/jsx-dev-runtime': join(brought, 'react/jsx-dev-runtime.js'),
  'react-dom': join(brought, 'react-dom/index.js'),
  'react-dom/client': join(brought, 'react-dom/client.js'),
  '@aina/sdk': join(sdk, 'index.ts'),
  '@aina/sdk/style.css': join(sdk, 'style.css'),
  '@aina/ui': join(uiRoot, 'src/index.ts'),
  'lucide-react': join(uiRoot, 'node_modules/lucide-react/dist/esm/lucide-react.mjs'),
}
/** Files that do something by being loaded. The rest of these packages leaves the bundle when nothing uses it. */
const keepsUnused = (path: string) =>
  path.endsWith('.css') || !/\/(ui\/src|@ui-sdk\/(core|react)|lucide-react)\//.test(path)

/** Packages whose entry is only a list of what each of their files has. */
const listed: ReadonlyMap<string, string> = new Map(
  ['@aina/ui', 'lucide-react'].map((name) => [realpathSync(approved[name] ?? name), name]),
)
const nameOf = (exported: string) => exported.trim().split(/\s+/).at(-1) ?? ''
const exportsOf = (entry: string) =>
  [...entry.matchAll(/export \{([^}]*)\} from ('[^']*')/g)].map(([, names = '', from = '']) => ({
    names: names.split(',').filter((n) => n.trim()),
    from,
  }))

/**
 * That entry with only the names that appear in the app, so only their files are read: lucide has some
 * two thousand icons, and esbuild keeps the CSS of a component it drops. A name too many costs nothing.
 */
function trimmed(entry: string, files: readonly SourceFile[]): string {
  const said = new Set(files.flatMap((f) => (f.encoding === 'utf8' ? (f.content.match(/\w+/g) ?? []) : [])))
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
  const names = exportsOf(readFileSync(path, 'utf8')).flatMap((one) => one.names.map(nameOf))
  if (names.length < 100) return t.noExport(name, wanted, names)
  const words = wanted.match(/[A-Z][a-z]+|\d+/g) ?? [wanted]
  const alike = (n: string) => words.reduce((sum, w) => sum + (n.includes(w) ? w.length : 0), 0)
  const near = names
    .filter((n) => alike(n) && !/^Lucide|Icon$/.test(n))
    .sort((a, b) => alike(b) - alike(a) || a.length - b.length)
  return t.noExport(name, wanted, near.slice(0, 5))
}

/** What the approved packages import themselves. By real path, so there is one copy of React whoever asks for it. */
const inner = (path: string, importer: string) =>
  realpathSync(approved[path] ?? Bun.resolveSync(path, dirname(realpathSync(importer))))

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
const loaderOf = (path: string) => loaders[posix.extname(path).toLowerCase()]
export const isTextSource = (path: string) => !['file', undefined].includes(loaderOf(path))
/** A picture or the like as a script imports it: the address of the file. */
const placed = 'placed'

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

let ready: Promise<void> | null = null
const start = () => {
  ready ??= WebAssembly.compile(readFileSync(join(packages, 'esbuild-wasm/esbuild.wasm'))).then((wasmModule) =>
    esbuild.initialize({ wasmModule, worker: false }),
  )
  return ready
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

function sources(input: BundleInput): esbuild.Plugin {
  const files = new Map(input.files.map((f) => [f.path, f]))
  const own = shared(files)
  const pick = (path: string) => extensions.map((e) => path + e).find((p) => files.has(p))

  const local = (path: string, importer: string): esbuild.OnResolveResult => {
    const target = posix.normalize(posix.join(posix.dirname(importer), path))
    if (target.startsWith('..')) return refuse(t.outside(path))
    if (!target.startsWith(`${input.root}/`) && !target.startsWith('packages/')) return refuse(t.otherApp(path))
    const hit = pick(target)
    return hit ? { path: hit, namespace: 'repo' } : refuse(t.missing(path))
  }

  const bare = (path: string): esbuild.OnResolveResult => {
    const platform = approved[path]
    if (platform) {
      const real = realpathSync(platform)
      return { path: real, namespace: 'platform', sideEffects: keepsUnused(real) }
    }
    const name = path.startsWith('@') ? path.split('/').slice(0, 2).join('/') : (path.split('/')[0] ?? path)
    const mine = own.get(name)
    if (!mine)
      return refuse(
        t.notApproved(
          path,
          Object.keys(approved).filter((p) => !p.includes('jsx')),
        ),
      )
    const sub = path.slice(name.length + 1)
    const tries = sub ? [`src/${sub}`, sub] : [mine.main ?? 'src/index']
    for (const s of tries) {
      const target = posix.normalize(posix.join(mine.dir, s))
      const hit = target.startsWith(`${mine.dir}/`) ? pick(target) : undefined
      if (hit) return { path: hit, namespace: 'repo' }
    }
    return refuse(t.missing(path))
  }

  return {
    name: 'aina',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        if (a.kind === 'entry-point') return first
        if (a.namespace === first.namespace) {
          if (a.path === 'page') return { path: join(sdk, 'page.ts'), namespace: 'platform' }
          return { path: `${input.root}/src/main.tsx`, namespace: 'repo' }
        }
        if (a.namespace === placed) return { path: a.path, namespace: 'repo' }
        if (a.namespace === 'platform') {
          const path = inner(a.path, a.importer)
          return { path, namespace: 'platform', sideEffects: keepsUnused(path) }
        }
        if (a.path.startsWith('data:') && a.kind === 'url-token') return { path: a.path, external: true }
        if (a.path.startsWith('#') && a.kind === 'url-token') return { path: a.path, external: true }
        if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(a.path)) return refuse(t.remote(a.path))
        if (a.path.startsWith('/')) return refuse(t.absolute(a.path))
        // In CSS a plain name is a file next to it.
        const css = a.kind === 'url-token' || a.kind === 'import-rule'
        const found = a.path.startsWith('.')
          ? local(a.path, a.importer)
          : css && !approved[a.path] && !own.has(a.path)
            ? local(`./${a.path}`, a.importer)
            : bare(a.path)
        return !css && found.namespace === 'repo' && loaderOf(found.path ?? '') === 'file'
          ? { ...found, namespace: placed }
          : found
      })
      // CSS finds a file from where the style sheet is. A script would look from the page, so it is told.
      b.onLoad({ filter: /.*/, namespace: placed }, (a) => ({
        contents: `import path from ${JSON.stringify(a.path)}\nexport default new URL(path, import.meta.url).href`,
      }))
      b.onLoad({ filter: /.*/, namespace: 'repo' }, (a) => {
        const file = files.get(a.path)
        const ext = posix.extname(a.path).toLowerCase()
        const loader = a.path.endsWith('.module.css') ? 'local-css' : loaders[ext]
        if (!file) return { errors: [{ text: t.missing(a.path) }] }
        if (!loader) return { errors: [{ text: t.fileType(ext || a.path) }] }
        const contents = file.encoding === 'utf8' ? file.content : Buffer.from(file.content, 'base64')
        const head = typeof contents === 'string' ? contents : contents.subarray(0, 60).toString('latin1')
        if (head.startsWith(lfsPointer)) return { errors: [{ text: t.lfs }] }
        return { contents, loader }
      })
      b.onLoad({ filter: /.*/, namespace: first.namespace }, () => ({ contents: "import 'page'\nimport 'main'" }))
      b.onLoad({ filter: /.*/, namespace: 'platform' }, (a) => {
        const contents = readFileSync(a.path, 'utf8')
        if (listed.has(a.path)) return { contents: trimmed(contents, input.files), loader: 'js' }
        return { contents, loader: loaders[posix.extname(a.path)] ?? 'js' }
      })
    },
  }
}

const issueOf = (m: esbuild.Message): BuildIssue => ({
  file: m.location?.file.replace(/^repo:/, '') ?? null,
  line: m.location?.line ?? null,
  column: m.location ? m.location.column + 1 : null,
  message: noExport(m.text) ?? m.text,
  source: m.location?.lineText.trim().slice(0, 200) ?? null,
})

const failedMessages = (e: unknown): readonly esbuild.Message[] | null =>
  e instanceof Error && 'errors' in e && Array.isArray(e.errors) && e.errors.length > 0 ? e.errors : null

export const maxIssues = 20

export async function bundle(input: BundleInput): Promise<BundleResult> {
  const entry = `${input.root}/src/main.tsx`
  if (!input.files.some((f) => f.path === entry)) return { ok: false, issues: [at(entry, t.noEntry)] }
  await start()
  let built: esbuild.BuildResult<{ write: false }>
  try {
    built = await esbuild.build({
      entryPoints: { app: first.path },
      bundle: true,
      write: false,
      outdir: '/',
      // Next to the script and the style sheet, wherever those are served from.
      publicPath: './',
      entryNames: '[name]-[hash]',
      assetNames: 'assets/[name]-[hash]',
      format: 'esm',
      platform: 'browser',
      target: 'es2023',
      jsx: 'automatic',
      minify: true,
      legalComments: 'none',
      charset: 'utf8',
      sourcemap: 'external',
      sourcesContent: false,
      logLevel: 'silent',
      tsconfigRaw: '{}',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [sources(input)],
    })
  } catch (e) {
    const messages = failedMessages(e)
    // Not about the source: running out of stack, for one. What it left behind goes with this process.
    if (!messages) throw e
    return { ok: false, issues: messages.slice(0, maxIssues).map(issueOf) }
  }
  const files = built.outputFiles.map((f) => ({ path: f.path.replace(/^\/+/, ''), contents: f.contents }))
  return {
    ok: true,
    files: files
      .filter((f) => !f.path.endsWith('.map'))
      .map((f) => ({ path: f.path, base64: Buffer.from(f.contents).toString('base64') })),
    map: Buffer.from(files.find((f) => f.path.endsWith('.js.map'))?.contents ?? '').toString('utf8'),
  }
}
