/**
 * What only a child uses stays out of the server: it would hold tens of megabytes of it for as long as it
 * runs, and start a third of a second later. An import of a constant next to it is enough to bring it in.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const src = join(import.meta.dir, '..')
const ofChildren =
  /\/node_modules\/(jsdom|@blocknote\/core|@univerjs\/[\w-]+|exceljs|mammoth|jszip|docx|@takumi-rs\/wasm|libheif-js)\//

const loadedBy = (...files: readonly string[]) => {
  const script = `for (const f of ${JSON.stringify(files.map((f) => join(src, f)))}) await import(f)
    console.log(JSON.stringify(Object.keys(require.cache))); process.exit(0)`
  const run = Bun.spawnSync([process.execPath, '-e', script])
  const all = JSON.parse(run.stdout.toString()) as string[]
  return [...new Set(all.flatMap((f) => ofChildren.exec(f)?.[1] ?? []))]
}

test('the server loads none of the packages that open or make files and documents', () => {
  expect(loadedBy('app.ts', 'adapters/http.ts')).toEqual([])
})

test('the check above sees a package that is loaded', () => {
  expect(loadedBy('kinds/doc/markdown.ts')).toContain('jsdom')
})
