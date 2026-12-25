/** The versions of one app share what is the same, and their maps are small (docs/decisions/73). */
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { pack } from './packing'

afterAll(cleanupTempDirs)

let root = ''
beforeEach(() => {
  root = tempDir('aina-packing')
})
/** A version as `builds.add` leaves it: every file plain, and its own. */
function version(name: string, files: Record<string, string>): string {
  const dir = join(root, name)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  return dir
}
const map = JSON.stringify({ version: 3, mappings: 'AAAA;'.repeat(2000) })
const one = { 'files/app-1.js': 'one!', 'files/assets/look.css': 'b {}', 'map.json': map, 'server.js.map': '{}' }
const two = { ...one, 'files/app-1.js': 'two!' }
const idOf = (...path: string[]) => statSync(join(...path)).ino
/** Every file by its path, with what is in it. */
const all = (dir: string) =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name))
      .map((path) => [path.slice(dir.length + 1), readFileSync(path)])
      .map(([path, bytes]) => [path, String(path).endsWith('.gz') ? gunzipSync(bytes as Buffer) : bytes])
      .map(([path, bytes]) => [path, String(bytes)])
      .sort(),
  )
const packed = (files: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(files)
      .map(([path, content]) => [path.endsWith('map') || path === 'map.json' ? `${path}.gz` : path, content])
      .sort(),
  )

test('maps are gzipped and what is the same is there once; nothing else changes, also the second time', async () => {
  const [a, b] = [version('a', one), version('b', two)]
  for (let i = 0; i < 2; i++) {
    await pack([a, b])
    expect(all(a)).toEqual(packed(one))
    expect(all(b)).toEqual(packed(two))
    expect(statSync(join(a, 'map.json.gz')).size).toBeLessThan(map.length / 10)
    for (const same of ['files/assets/look.css', 'map.json.gz', 'server.js.map.gz']) {
      expect(idOf(a, same)).toBe(idOf(b, same))
    }
    expect(idOf(a, 'files/app-1.js')).not.toBe(idOf(b, 'files/app-1.js'))
  }
})

test('what is shared the first time is the file that was there, not the one just written', async () => {
  const a = version('a', one)
  const before = idOf(a, 'files/assets/look.css')
  const b = version('b', two)
  await pack([a, b])
  expect([a, b].map((dir) => idOf(dir, 'files/assets/look.css'))).toEqual([before, before])
})

test('a version that goes takes nothing from those that shared with it', async () => {
  const dirs = ['a', 'b', 'c'].map((name) => version(name, one))
  await pack(dirs)
  rmSync(dirs[0] ?? '', { recursive: true })
  expect(all(dirs[1] ?? '')).toEqual(packed(one))
  expect(all(dirs[2] ?? '')).toEqual(packed(one))
  // The next is the only one that moves.
  const before = idOf(dirs[1] ?? '', 'files/assets/look.css')
  await pack([version('d', two), ...dirs])
  expect([idOf(root, 'b/files/assets/look.css'), idOf(root, 'd/files/assets/look.css')]).toEqual([before, before])
})

test('what a stop left halfway is finished, and never written through to a file that is shared', async () => {
  const [a, b, c] = [version('a', one), version('b', one), version('c', two)]
  await pack([a, b])
  // Stopped with a second name made and not yet moved into place,
  linkSync(join(a, 'files/assets/look.css'), join(c, '.packing'))
  // and with the small map in place and the plain one not yet away.
  writeFileSync(join(b, 'map.json'), map)
  await pack([a, b, c])
  expect(all(a)).toEqual(packed(one))
  expect(all(b)).toEqual(packed(one))
  expect(all(c)).toEqual(packed(two))
})

test('where a file cannot have two names, every version keeps its own', async () => {
  const [a, b] = [version('a', one), version('b', two)]
  const refuses = () => Promise.reject(Object.assign(new Error('not here'), { code: 'EPERM' }))
  await pack([a, b], refuses)
  expect(all(a)).toEqual(packed(one))
  expect(all(b)).toEqual(packed(two))
  expect(idOf(a, 'files/assets/look.css')).not.toBe(idOf(b, 'files/assets/look.css'))
})

test('a version cleaned up on the way stops nothing', async () => {
  const [a, b, c] = [version('a', one), version('b', one), version('c', one)]
  const going = pack([a, join(root, 'gone'), b, c])
  rmSync(b, { recursive: true, force: true })
  await going
  expect(existsSync(join(b, 'files'))).toBe(false)
  expect(all(a)).toEqual(packed(one))
  expect(all(c)).toEqual(packed(one))
})
