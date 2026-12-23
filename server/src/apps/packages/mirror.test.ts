import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { text } from '../../core/text'
import { type FakeNpm, fakeNpm } from '../../testing/npm'
import { askLimits } from '../limits'
import { createMirror, type Mirror } from './mirror'
import { askingFor, npmAt } from './npm'

const base = 'http://aina.internal/npm/'
let npm: FakeNpm = fakeNpm()
let now = 0
let mirror: Mirror
beforeEach(() => {
  void npm.stop()
  npm = fakeNpm()
  npm.add({ name: 'left', version: '1.0.0', description: '"tarball":"https://registry.npmjs.org/evil' })
  npm.add({ name: '@a/b', version: '1.2.3-rc.1' })
  mirror = createMirror({ npm: askingFor({ ask: npmAt(npm.url), now: () => now }), base })
})
afterAll(() => npm.stop())

const status = async (path: string, project = 'p1') => (await mirror(project, path, null)).status

describe('npm for a project’s own commands', () => {
  test('a list of versions and the files in it, both by aina’s address', async () => {
    const list = (await (await mirror('p1', 'left', 'application/json')).json()) as {
      versions: Record<string, { description: string; dist: { tarball: string } }>
    }
    const { description, dist } = list.versions['1.0.0'] ?? { description: '', dist: { tarball: '' } }
    expect(dist.tarball).toBe(`${base}left/-/left-1.0.0.tgz`)
    expect(description).toBe('"tarball":"https://registry.npmjs.org/evil')
    expect(await status(dist.tarball.slice(base.length))).toBe(200)
    expect(await status('@a%2fb')).toBe(200)
    expect(await status('@a/b/-/b-1.2.3-rc.1.tgz')).toBe(200)
  })

  test('nothing else npm has, nor anywhere but npm: aina does not even ask', async () => {
    const paths = [
      ...['', '-/v1/search?text=x', '-/v1/search', '-/npm/v1/security/audits', '-/user/org.couchdb.user:x', '-/whoami'],
      ...['left?secret=1', 'left#x', 'left/1.0.0', 'left/-/other-1.0.0.tgz', 'left/-/left-latest.tgz', 'left/-rev/1'],
      ...['../left', 'left/../../x', '%2e%2e/left', 'http://evil.example/left', '//evil.example/left', 'left%2f..%2fx'],
      ...['left/-/left-1.0.0.tgz?x=1', 'left\r\nhost: x', '@a', '@a/', '-/package/left/dist-tags'],
    ]
    for (const path of paths) expect([path, await status(path)]).toEqual([path, 404])
    expect(npm.asked).toEqual([])
  })

  test('npm learns no more than which package: not who asks, nor with what', async () => {
    await mirror('p1', 'left', 'application/vnd.npm.install-v1+json; q=1.0, secret/thing')
    const [asked] = npm.asked
    expect(asked?.method).toBe('GET')
    expect(asked?.headers.get('accept')).toBe('application/vnd.npm.install-v1+json')
    expect(asked?.headers.get('user-agent')).toBe('aina')
    expect(JSON.stringify([...(asked?.headers ?? [])])).not.toMatch(/p1|secret|cookie|authorization/)
  })

  test('few names npm does not know, however many at once, each project for itself', async () => {
    const asks = Array.from({ length: 200 }, (_, i) => status(`made-up-${i}`))
    const said = await Promise.all(asks)
    expect(npm.asked).toHaveLength(askLimits.unknown)
    expect(said.filter((s) => s === 404)).toHaveLength(askLimits.unknown)
    expect(said.filter((s) => s === 403)).toHaveLength(200 - askLimits.unknown)
    const res = await mirror('p1', 'left', null)
    expect([res.status, await res.text()]).toEqual([403, text.terminal.npm.spent.unknown(60)])
    expect(npm.asked).toHaveLength(askLimits.unknown)
    expect(await status('left', 'p2')).toBe(200)
    now += 3_600_000
    expect(await status('left')).toBe(200)
  })

  test('names npm knows take nothing of that, however many at once, up to a limit on all requests', async () => {
    const quick = askingFor({ ask: () => Promise.resolve(Response.json({})), now: () => now })
    mirror = createMirror({ npm: quick, base })
    const said = await Promise.all(Array.from({ length: askLimits.requests + 5 }, () => status('left')))
    expect(said.filter((s) => s === 200)).toHaveLength(askLimits.requests)
    expect(said.filter((s) => s === 403)).toHaveLength(5)
    expect(await status('left', 'p2')).toBe(200)
  })

  test('npm being away is an error, not an empty list', async () => {
    npm.state.down = true
    // It says nothing about the names either.
    for (let i = 0; i <= askLimits.unknown; i++) expect(await status('left')).toBe(502)
    npm.state.down = false
    expect(await status('left')).toBe(200)
  })
})
