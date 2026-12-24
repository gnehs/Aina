/**
 * A child can load nothing once it is locked in (serve.ts), so what its packages load only when it is first
 * needed has to be loaded before. Whatever is not must be on this list, with why no job gets there.
 */
import { expect, test } from 'bun:test'
import { join, resolve } from 'node:path'
import { childEntries } from '../testing/child-entries'

const src = join(import.meta.dir, '..')

const neverNeeded: readonly RegExp[] = [
  // This program's own, loaded together with serve.ts, which the preload replaces.
  /\/server\/src\/(isolate\/\w+|.*child|core\/speaking|core\/languages)\.ts$/,
  // Words are not hyphenated: nothing is drawn.
  /\/@univerjs\/engine-render\/lib\/es\/[\w-]+\.js$/,
  // Sockets in an archive, and requests that wait, which need the network anyway.
  /\/fstream\/lib\/socket-reader\.js$/,
  /\/jsdom\/lib\/jsdom\/living\/xhr\/xhr-sync-worker\.js$/,
  // The tables of old encodings: jsdom gets text, never bytes.
  /\/@exodus\/bytes\/fallback\/multi-byte\.encodings\.json$/,
  // The bundler's choice for browsers, or for engines without promises. Bun takes another file, or none.
  /\/bidi-js\/dist\/bidi\.mjs$/,
  /\/(lie\/lib\/index|immediate\/lib\/index|inherits\/inherits_browser|object-keys\/implementation)\.js$/,
  /\/string_decoder\/lib\/string_decoder\.js$/,
]

for (const entry of childEntries()) {
  test(`${entry} has loaded all it may need before it is locked in`, async () => {
    const preload = join(src, 'testing/loaded-by.ts')
    const child = Bun.spawnSync([process.execPath, '--preload', preload, join(src, entry), '1024'])
    const loaded = new Set(JSON.parse(child.stdout.toString().trim().split('\n').at(-1) ?? '[]') as string[])
    const all = await Bun.build({ entrypoints: [join(src, entry)], target: 'bun', metafile: true })
    const files = Object.keys(all.metafile?.inputs ?? {}).map((f) => resolve(f))
    expect(files.length).toBeGreaterThan(5)
    expect(files.filter((f) => !loaded.has(f) && !neverNeeded.some((r) => r.test(f)))).toEqual([])
  })
}
