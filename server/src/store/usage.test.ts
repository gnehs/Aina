import { afterAll, expect, test } from 'bun:test'
import { chmodSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { idOf } from '../testing/terminal'
import { dataPaths } from './paths'
import { diskBytes, measureProject, usageParts } from './usage'

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})
function folder() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aina-usage-')))
  made.push(dir)
  return dir
}
const id = idOf(1) as Parameters<ReturnType<typeof dataPaths>['project']>[0]
const MB = 1024 * 1024
/** Random, so no disk that packs files tighter makes it smaller. */
function put(path: string, mb: number) {
  mkdirSync(join(path, '..'), { recursive: true })
  const bytes = new Uint8Array(mb * MB)
  for (let at = 0; at < bytes.length; at += 65536) crypto.getRandomValues(bytes.subarray(at, at + 65536))
  writeFileSync(path, bytes)
}
/** The folders around the files take a few blocks of their own. */
const about = (bytes: number | null, mb: number) => {
  expect(bytes).toBeGreaterThanOrEqual(mb * MB)
  expect(bytes).toBeLessThan(mb * MB + MB / 2)
}

test('each place is counted under its own part, and what nobody knows under other', async () => {
  const paths = dataPaths(folder())
  const at = paths.project(id)
  put(at.dataDb, 1)
  put(`${at.dataDb}-wal`, 1)
  put(at.logDb, 1)
  put(`${at.logDb}-shm`, 2)
  put(join(at.snapshots, 'a'), 4)
  put(join(at.blobs, 'ab', 'c'), 2)
  put(join(at.incoming, 'x'), 1)
  put(join(at.uploads, 'y'), 1)
  put(join(at.appRepo, 'objects', 'o'), 1)
  put(join(at.appBuilds, 'b', 'index.js'), 1)
  put(join(paths.workspaces, id, 'deep', 'er'), 5)
  put(join(paths.users, 'usr_a', 'browser', id, 'Cookies'), 1)
  put(join(paths.users, 'usr_b', 'browser', id, 'Cache', 'f'), 2)
  put(join(at.exports, 'z.csv'), 1)
  put(join(paths.preMigration, `2026-${id}-data`, 'data.db'), 1)
  put(join(at.dir, '@eaDir', 'thumb'), 1)
  put(join(at.dir, 'stray'), 1)
  // Another project's, which is not counted.
  put(join(paths.workspaces, idOf(2), 'big'), 3)

  const parts = await measureProject(paths, id, null)
  about(parts.content, 2)
  about(parts.history, 3)
  about(parts.points, 4)
  about(parts.files, 4)
  about(parts.apps, 2)
  about(parts.terminal, 5)
  about(parts.browser, 3)
  about(parts.other, 4)
  // Together they are what is on the disk for it, no less.
  const all = [at.dir, join(paths.workspaces, id), join(paths.users), paths.preMigration]
  let total = 0
  for (const path of all) total += (await diskBytes(path)) ?? 0
  expect(total - usageParts.reduce((n, p) => n + (parts[p] ?? 0), 0)).toBeLessThan(MB / 2)
})

test('a project with nothing anywhere takes nothing', async () => {
  const parts = await measureProject(dataPaths(folder()), id, null)
  expect(Object.values(parts)).toEqual(usageParts.map(() => 0))
})

test('a link is not followed, and a file with two names is counted once', async () => {
  const paths = dataPaths(folder())
  const outside = folder()
  put(join(outside, 'large'), 8)
  const work = join(paths.workspaces, id)
  put(join(work, 'one'), 2)
  linkSync(join(work, 'one'), join(work, 'same'))
  symlinkSync(outside, join(work, 'to-a-folder'))
  symlinkSync(join(outside, 'large'), join(work, 'to-a-file'))
  mkdirSync(paths.project(id).dir, { recursive: true })
  symlinkSync(outside, paths.project(id).blobs)

  const parts = await measureProject(paths, id, null)
  about(parts.terminal, 2)
  expect(parts.files).toBeLessThan(MB / 2)
})

// Root reads anything.
test.skipIf(process.getuid?.() === 0)('what may not be read is unknown, and the rest is measured', async () => {
  const paths = dataPaths(folder())
  const at = paths.project(id)
  put(join(at.blobs, 'closed', 'f'), 1)
  put(at.dataDb, 1)
  chmodSync(join(at.blobs, 'closed'), 0)
  try {
    const parts = await measureProject(paths, id, null)
    expect(parts.files).toBeNull()
    about(parts.content, 1)
  } finally {
    chmodSync(join(at.blobs, 'closed'), 0o700)
  }
})

test('with a terminal program the working folder is its to measure', async () => {
  const paths = dataPaths(folder())
  put(join(paths.workspaces, id, 'f'), 1)
  expect((await measureProject(paths, id, async () => 7)).terminal).toBe(7)
  expect((await measureProject(paths, id, async () => null)).terminal).toBeNull()
})
