/**
 * How long arranging many files at once holds the server up, which it does from start to end. Run:
 *   bun src/testing/files-bench.ts
 */

import { putFiles } from './files'
import { cleanupTempDirs } from './tmp'
import type { TestUser } from './world'
import { createWorld } from './world'

const w = createWorld()
const ann: TestUser = w.user('小安')

async function measure(
  what: string,
  action: string,
  make: (n: number) => { file: Parameters<typeof putFiles>[3]; input: object },
) {
  for (const n of [500, 1000, 2000, 4000]) {
    const projectId = await w.createProject(ann)
    const { file, input } = make(n)
    const fileIds = putFiles(w, ann, projectId, file, n)
    const { basis } = await w.ok<{ basis: number }>(ann.session, 'files.list', { projectId, limit: 1 })
    const t = performance.now()
    const r = await w.invoke(ann.session, action, {
      projectId,
      basis,
      ...(action === 'files.move_folder' ? {} : { fileIds }),
      ...input,
    })
    console.log(`${what}, ${n} files: ${(performance.now() - t).toFixed(0)} ms (${r.ok ? 'ok' : r.error.code})`)
  }
}

const long = '長'.repeat(82)
await measure('restore, all with one name', 'files.restore', () => ({
  file: () => ({ name: 'a.txt', deleted: true }),
  input: {},
}))
await measure('restore, long names cut to the same length', 'files.restore', () => ({
  file: (i) => ({ name: `${long}${String.fromCodePoint(0x4e00 + (i >> 1))}.txt`, deleted: true }),
  input: {},
}))
await measure('restore, all different', 'files.restore', () => ({
  file: (i) => ({ name: `${i}.txt`, deleted: true }),
  input: {},
}))
await measure('move into one folder, all with one name', 'files.move', () => ({
  file: (i) => ({ name: 'a.txt', folder: `${i}` }),
  input: { folder: '一起' },
}))
await measure('move into one folder, all different', 'files.move', () => ({
  file: (i) => ({ name: `${i}.txt` }),
  input: { folder: '一起' },
}))
await measure('move a folder', 'files.move_folder', () => ({
  file: (i) => ({ name: `${i}.txt`, folder: '舊' }),
  input: { from: '舊', to: '新' },
}))
w.close()
cleanupTempDirs()
