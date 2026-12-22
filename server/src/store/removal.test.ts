import { afterEach, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { removeWithin } from './removal'

afterEach(cleanupTempDirs)

/** What nobody may look into, root may. */
const root = process.getuid?.() === 0

/** A data folder, and beside it something that must survive. */
function setup() {
  const [root, outside] = [tempDir('aina-root'), tempDir('aina-outside')]
  writeFileSync(join(outside, 'mine'), 'mine')
  mkdirSync(join(root, 'projects'))
  return { root, outside, survives: () => readFileSync(join(outside, 'mine'), 'utf8') === 'mine' }
}

test('a folder goes with everything in it, also what is read-only', async () => {
  const { root } = setup()
  const dir = join(root, 'projects', 'a')
  mkdirSync(join(dir, 'deep', 'er'), { recursive: true })
  writeFileSync(join(dir, 'deep', 'er', 'file'), 'x')
  chmodSync(join(dir, 'deep', 'er', 'file'), 0o444)
  await removeWithin(root, dir)
  expect(existsSync(dir)).toBe(false)
  expect(existsSync(join(root, 'projects'))).toBe(true)
  // Again, and with nothing on the way to it either.
  await removeWithin(root, dir)
  await removeWithin(root, join(root, 'nowhere', 'a'))
})

test.skipIf(root)('one thing that cannot go keeps nothing else, and is said once everything was tried', async () => {
  const { root } = setup()
  const dir = join(root, 'projects', 'a')
  // As a NAS leaves them: a folder this user may not look into.
  for (const stuck of [join(dir, '@eaDir'), join(dir, 'deep', '@eaDir')]) {
    mkdirSync(stuck, { recursive: true })
    writeFileSync(join(stuck, 'x'), 'x')
    chmodSync(stuck, 0o000)
  }
  for (const name of ['.first', 'data.db', 'zz']) writeFileSync(join(dir, name), 'x')
  writeFileSync(join(dir, 'deep', 'file'), 'x')
  const failed = await removeWithin(root, dir).then(
    () => null,
    (e: unknown) => e,
  )
  expect(failed).toBeInstanceOf(AggregateError)
  expect((failed as AggregateError).errors.map((e: NodeJS.ErrnoException) => e.code)).toEqual(['EACCES', 'EACCES'])
  expect(readdirSync(dir).sort()).toEqual(['@eaDir', 'deep'])
  expect(readdirSync(join(dir, 'deep'))).toEqual(['@eaDir'])
  for (const stuck of [join(dir, '@eaDir'), join(dir, 'deep', '@eaDir')]) chmodSync(stuck, 0o700)
  await removeWithin(root, dir)
  expect(existsSync(dir)).toBe(false)
})

test('a link inside is deleted, not what it leads to', async () => {
  const { root, outside, survives } = setup()
  const dir = join(root, 'projects', 'a')
  mkdirSync(dir)
  symlinkSync(outside, join(dir, 'folder'))
  symlinkSync(join(outside, 'mine'), join(dir, 'file'))
  await removeWithin(root, dir)
  expect([existsSync(dir), survives()]).toEqual([false, true])
})

test('the folder itself being a link: the link goes', async () => {
  const { root, outside, survives } = setup()
  symlinkSync(outside, join(root, 'projects', 'a'))
  await removeWithin(root, join(root, 'projects', 'a'))
  expect([existsSync(join(root, 'projects', 'a')), survives()]).toEqual([false, true])
})

test('a link on the way there leads nowhere: it is refused', async () => {
  const { root, outside, survives } = setup()
  mkdirSync(join(outside, 'a'))
  symlinkSync(outside, join(root, 'workspaces'))
  expect(removeWithin(root, join(root, 'workspaces', 'a'))).rejects.toThrow('a link on the way')
  expect([existsSync(join(outside, 'a')), survives()]).toEqual([true, true])
})

test('nothing outside the data folder, and not the data folder itself', async () => {
  const { root, outside, survives } = setup()
  for (const path of [root, outside, join(root, '..'), join(root, 'projects', '..', '..', 'x')]) {
    expect(removeWithin(root, path)).rejects.toThrow('is not inside')
  }
  expect([existsSync(root), survives()]).toEqual([true, true])
})

test('whoever still has a file open reads nothing more of it, unless it has another name elsewhere', async () => {
  const { root, outside } = setup()
  const dir = join(root, 'projects', 'a')
  mkdirSync(dir)
  writeFileSync(join(dir, 'file'), 'secret')
  writeFileSync(join(dir, 'backed-up'), 'kept')
  linkSync(join(dir, 'backed-up'), join(outside, 'backup'))
  const open = openSync(join(dir, 'file'), 'r')
  await removeWithin(root, dir)
  expect(readSync(open, new Uint8Array(6))).toBe(0)
  expect(readFileSync(join(outside, 'backup'), 'utf8')).toBe('kept')
})
