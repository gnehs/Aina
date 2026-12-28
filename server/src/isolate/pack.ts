/**
 * Puts the packages of a child in one file and compiles it, so that the child opens two files for them instead
 * of a thousand. `bun src/isolate/pack.ts` does it for all in packs.ts, when an image is built (Dockerfile).
 * A child without a pack does the same work, and only starts more slowly.
 *
 * It holds packages and nothing of Aina's. What locks a child in is always read from its source, and a new
 * version of Aina with the same packages has the same packs, which an update then does not download.
 */
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { BunPlugin } from 'bun'
import { packed, packName, packsFolder } from './packs'

const src = join(import.meta.dir, '..')

/** The packages that Aina's own files import when `entry` starts, as they write them. */
async function packagesOf(entry: string): Promise<string[]> {
  const found = new Set<string>()
  const look: BunPlugin = {
    name: 'packages',
    setup(build) {
      build.onResolve({ filter: /^[^./]/ }, ({ path }) => {
        if (!/^(node|bun):/.test(path)) found.add(path)
        return { path, external: true }
      })
    },
  }
  await Bun.build({ entrypoints: [join(src, entry)], target: 'bun', plugins: [look] })
  return [...found].sort()
}

/** Writes the pack of `entry` into `folder`. The same packages give the same bytes. */
export async function pack(entry: string, folder: string): Promise<void> {
  const names = await packagesOf(entry)
  const start = join(src, `${entry}.pack.ts`)
  /** Preloaded into the child: from then on, whoever imports one of these gets it from here. */
  const contents = `
    import { plugin } from 'bun'
    ${names.map((name, i) => `import * as p${i} from ${JSON.stringify(name)}`).join('\n')}
    const packages = { ${names.map((name, i) => `${JSON.stringify(name)}: p${i}`).join(', ')} }
    plugin({
      name: 'pack',
      setup(build) {
        for (const [name, exports] of Object.entries(packages)) build.module(name, () => ({ exports, loader: 'object' }))
      },
    })`
  const whole: BunPlugin = {
    name: 'whole',
    setup(build) {
      // Its other form reads its data from files beside it.
      build.onResolve({ filter: /^css-tree$/ }, ({ importer }) => ({
        path: createRequire(importer).resolve('css-tree'),
      }))
      // What would only be loaded while the child runs stays where it is: a child that is locked in never gets it.
      build.onResolve({ filter: /^\./ }, ({ path, importer, kind }) =>
        kind === 'dynamic-import' || kind === 'require-resolve'
          ? { path: Bun.resolveSync(path, dirname(importer)), external: true }
          : undefined,
      )
    },
  }
  await Bun.build({
    entrypoints: [start],
    files: { [start]: contents },
    target: 'bun',
    // The only form Bun compiles ahead without making a program of it.
    format: 'cjs',
    bytecode: true,
    minify: { whitespace: true, syntax: true },
    define: { 'process.env.NODE_ENV': '"production"' },
    outdir: folder,
    naming: packName(entry),
    plugins: [whole],
  })
  // One that does not load would take its feature with it, and is better noticed here.
  const tried = Bun.spawnSync([process.execPath, '--preload', join(folder, packName(entry)), '-e', ''])
  if (tried.exitCode !== 0) throw new Error(`the pack of ${entry} does not load: ${tried.stderr}`)
}

if (import.meta.main) for (const entry of packed) await pack(entry, packsFolder)
