import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'

// A plain VACUUM renumbers every page of data.db, so the next restore point shares almost no chunk with
// the previous ones (decision 15-8). VACUUM INTO only reads its source and stays allowed.
test('no source file runs a plain VACUUM', () => {
  const src = join(import.meta.dir, '..')
  const hits: string[] = []
  for (const file of new Glob('**/*.{ts,sql}').scanSync(src)) {
    if (file.endsWith('no-vacuum.test.ts')) continue
    const body = readFileSync(join(src, file), 'utf8')
    for (const m of body.matchAll(/\bVACUUM\b(?!\s+INTO)/gi)) hits.push(`${file}: ${m[0]}`)
  }
  expect(hits).toEqual([])
})
