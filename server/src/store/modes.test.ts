/** Who on the machine can read what aina writes, with the UMASK the start script sets. */
import { afterEach, expect, test } from 'bun:test'
import { chmodSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { filesClient } from '../testing/files'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld } from '../testing/world'
import { openDb } from './sqlite'

const before = process.umask()
afterEach(() => {
  process.umask(before)
  cleanupTempDirs()
})

const modeOf = (path: string) => (statSync(path).mode & 0o777).toString(8)
const everything = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true }).map((e) => {
    const path = join(e.parentPath, e.name)
    return { path: relative(dir, path), folder: e.isDirectory(), mode: modeOf(path) }
  })
/** A database, what SQLite keeps beside one, and the key all secrets are sealed with. */
const secret = /\.db(-wal|-shm|-journal)?$|^master\.key$/

/** A project with a file in it, a restore point, and the project taken back to that point. */
async function used(umask: number) {
  process.umask(umask)
  // Opened the way a real server opens them (testing/quick-db.ts).
  const w = createWorld(tempDir('aina-world'), { openDb: undefined })
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  await filesClient(w, ann, projectId).upload('a.txt', '內容')
  const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId, name: '一' })
  const rewind = () => w.ok(ann.session, 'timemachine.rewind', { projectId, pointId: point.id })
  return { w, projectId, rewind, own: join(w.dir, 'projects', projectId) }
}

test.each([
  ['nothing is held back', 0o000, '444'],
  ['a group may write', 0o002, '444'],
  ['as it is unless told otherwise', 0o022, '444'],
  ['nobody else', 0o077, '400'],
] as const)(
  'UMASK where %s: databases and the key are the owner’s alone, other files follow it',
  async (_, umask, blob) => {
    const { w, own, rewind } = await used(umask)
    await rewind()
    const all = everything(w.dir)
    const secrets = all.filter((f) => secret.test(f.path))
    expect(secrets.map((f) => f.path)).toEqual(expect.arrayContaining(['aina.db', 'aina.db-wal', 'master.key']))
    expect(secrets.filter((f) => /data\.db$|log\.db$|points\.db$/.test(f.path))).toHaveLength(3)
    expect(secrets.filter((f) => f.mode !== '600')).toEqual([])
    // Who can write in the folder of a database can put another in its place.
    const folders = all.filter(
      (f) => f.folder && all.some((o) => secret.test(o.path) && o.path.startsWith(`${f.path}/`)),
    )
    expect(folders.length).toBeGreaterThan(1)
    for (const f of folders) expect([f.path, Number.parseInt(f.mode, 8) & 0o022]).toEqual([f.path, 0])
    const [name = ''] = readdirSync(join(own, 'blobs'))
    expect(modeOf(join(own, 'blobs', name))).toBe(blob)
    w.close()
  },
)

test('a copy of a database is its owner’s alone too, and what is written after it follows UMASK again', () => {
  process.umask(0o002)
  const dir = tempDir('aina-modes')
  const db = openDb(join(dir, 'a.db'))
  db.vacuumInto(join(dir, 'b.db'))
  db.close()
  expect([modeOf(join(dir, 'a.db')), modeOf(join(dir, 'b.db')), process.umask()]).toEqual(['600', '600', 0o002])
})

test('a database that others could read before still can, also after the project was taken back', async () => {
  const { w, own, rewind } = await used(0o022)
  chmodSync(join(own, 'data.db'), 0o644)
  await rewind()
  expect(modeOf(join(own, 'data.db'))).toBe('644')
  expect(modeOf(join(own, 'log.db'))).toBe('600')
  w.close()
})
