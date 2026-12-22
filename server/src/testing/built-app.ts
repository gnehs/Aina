import { build, planOf } from '../apps/build'
import type { PackageStore } from '../apps/packages/store'

/** An app out of nothing but the text of its files, built and run without a server or a page. */
export type Files = Record<string, string>
type BuildResult = Awaited<ReturnType<typeof build>>

/** Plans and builds, as a push does. */
export async function buildApp(root: string, files: Files, store: PackageStore): Promise<BuildResult> {
  const source = {
    root,
    files: Object.entries(files).map(([path, content]) => ({ path, encoding: 'utf8' as const, content })),
  }
  const planned =
    files['pnpm-lock.yaml'] === undefined ? { ok: true as const, plan: null } : await planOf('user:a', source)
  return planned.ok ? build('user:a', source, planned.plan, store) : planned
}

export function madeOf(r: BuildResult) {
  if (!r.ok) throw new Error(JSON.stringify(r))
  const all = (ext: string) =>
    r.files.flatMap((f) => (f.path.endsWith(ext) ? [Buffer.from(f.base64, 'base64').toString('utf8')] : [])).join('')
  return { ...r, js: all('.js'), css: all('.css') }
}

/** Runs a built app that touches no page, and gives back what it put in `globalThis.out`. */
export function run(js: string): unknown {
  const scope: { out?: unknown } = {}
  const nothing = () => null
  const page = {
    addEventListener: nothing,
    document: { addEventListener: nothing, querySelector: nothing },
    history: { pushState: nothing, replaceState: nothing },
    location: { pathname: '/' },
    parent: { postMessage: nothing },
  }
  const around = { globalThis: scope, window: page, ...page }
  new Function(...Object.keys(around), js)(...Object.values(around))
  return scope.out
}
