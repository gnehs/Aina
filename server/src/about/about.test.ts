/** What the About page is told (docs/decisions/75-about.md): which Aina this is, and for an admin the server. */
import { afterEach, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { release } from 'node:os'
import { join } from 'node:path'
import { createAbout } from '../actions/about'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

const root: { version: string } = JSON.parse(readFileSync(join(import.meta.dir, '../../../package.json'), 'utf8'))
const sha = '0123456789abcdef0123456789abcdef01234567'
const origin = 'https://family.example.test'

function commitFile(said: string): string {
  const file = join(tempDir('aina-commit'), 'commit')
  writeFileSync(file, said)
  return file
}

test('anyone signed in is told the version and commit, and only an admin the server', async () => {
  const w = createWorld(undefined, { commitFile: commitFile(sha), origins: [origin] })
  const ann = w.user('小安', { admin: true })
  const bob = w.user('小布')
  expect(await w.ok(bob.session, 'about.read', {})).toEqual({ version: root.version, commit: sha, server: null })

  const told = await w.ok(ann.session, 'about.read', {})
  expect(told).toEqual({
    version: root.version,
    commit: sha,
    server: {
      bun: Bun.version,
      os: process.platform,
      arch: process.arch,
      kernel: release(),
      browser: 'off',
      terminal: 'off',
    },
  })
  const said = (await w.http(ann.session, 'about.read', {})).body
  for (const theirs of [w.dir, origin, 'family.example', '小安', ann.id]) expect(said).not.toContain(theirs)
  w.close()
})

test.each([
  ['no file, as from source', null],
  ['an empty one, as an image built by hand', ''],
  ['one that is no commit', 'main\n/home/someone'],
])('the commit is null with %s', async (_, said) => {
  const file = said === null ? join(tempDir('aina-commit'), 'none') : commitFile(said)
  const w = createWorld(undefined, { commitFile: file })
  const told = await w.ok<{ commit: string | null }>(w.user('小布').session, 'about.read', {})
  expect(told.commit).toBeNull()
  w.close()
})

test('a program that does not answer is told of as not working, and the page does not wait for it', async () => {
  const w = createWorld()
  const ann = w.user('小安', { admin: true })
  const about = createAbout({
    aina: w.aina.aina,
    version: root.version,
    commit: null,
    browser: () => new Promise(() => undefined),
    terminal: async () => 'no_program',
    patienceMs: 20,
  })
  expect((await about.read(ann.session)).server).toMatchObject({ browser: 'not_working', terminal: 'not_working' })
  w.close()
})
