import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { text } from '../../core/text'
import { buildApp, type Files, madeOf, run } from '../../testing/built-app'
import { type FakeNpm, fakeNpm, integrityOf, tarOf } from '../../testing/npm'
import { cleanupTempDirs, tempDir } from '../../testing/tmp'
import { askLimits, packageLimits } from '../limits'
import { createMirror } from './mirror'
import { type AskNpm, askingFor, npmAt } from './npm'
import { createPackageStore } from './store'

const t = text.apps.packages
const root = 'apps/trip'
const outside = tempDir('aina-packages-outside')
const ran = join(outside, 'ran')
let npm: FakeNpm = fakeNpm()
let dir = ''
const asking = (ask: AskNpm = npmAt(npm.url)) => askingFor({ ask, now: Date.now })
let store = createPackageStore({ dir: '/nonexistent', npm: asking() })('prj')
beforeEach(() => {
  void npm.stop()
  npm = fakeNpm()
  dir = tempDir('aina-packages')
  store = createPackageStore({ dir, npm: asking() })('prj')
})
afterAll(async () => {
  await npm.stop()
  cleanupTempDirs()
})

const main = (code: string): Files => ({ [`${root}/src/main.tsx`]: code })
const make = (files: Files) => buildApp(root, files, store)
const built = async (files: Files) => madeOf(await make(files))
async function refused(files: Files) {
  const r = await make(files)
  if (r.ok) throw new Error('built, but should not have')
  return r
}
const messages = async (files: Files) => (await refused(files)).issues.map((i) => i.message).join('\n')
describe('packages work the way their authors meant', () => {
  test('a script gets the address of a picture, by import and by require, from where the script is', async () => {
    npm.add(
      { name: 'pins', version: '1.0.0', main: 'old.js' },
      {
        'old.js': "exports.old = require('./pin.png')",
        'new.mjs': "import pin from './pin.png'\nexport { pin }",
        'pin.png': new Uint8Array(30_000).fill(7),
      },
    )
    const r = await built({
      ...npm.repo({ pins: '1.0.0' }),
      ...main(`import { old } from 'pins'
        import { pin } from 'pins/new.mjs'
        import mine from 'pins/pin.png'
        globalThis.out = [old, pin, mine]`),
    })
    const [picture] = r.files.filter((f) => f.path.endsWith('.png'))
    const at = 'https://aina.example/app/trip/v3/'
    const out = run(r.js.replaceAll('import.meta.url', JSON.stringify(`${at}app.js`)))
    expect(out).toEqual(Array(3).fill(`${at}${picture?.path}`))
  })

  test('two versions of one package live side by side, each for who asked for it', async () => {
    npm.add({ name: 'shared', version: '1.0.0' }, { 'index.js': 'module.exports = "one"' })
    npm.add({ name: 'shared', version: '2.0.0' }, { 'index.js': 'module.exports = "two"' })
    npm.add(
      { name: 'user', version: '1.0.0', dependencies: { shared: '1' } },
      { 'index.js': 'module.exports = require("shared")' },
      { shared: '1.0.0' },
    )
    const r = await built({
      ...npm.repo({ shared: '2.0.0', user: '1.0.0' }),
      ...main("import a from 'shared'\nimport b from 'user'\nglobalThis.out = [a, b]"),
    })
    expect(run(r.js)).toEqual(['two', 'one'])
  })

  test('exports, imports, the browser map and sideEffects are followed', async () => {
    npm.add(
      {
        name: 'modern',
        version: '1.0.0',
        exports: {
          '.': { node: './node.js', browser: './browser.js', default: './node.js' },
          './part/*': './lib/*.js',
          './hidden': null,
        },
        imports: { '#inner': { browser: './inner-browser.js', default: './inner.js' } },
      },
      {
        'node.js': "import 'node:fs'",
        'browser.js': "import i from '#inner'; export default 'browser+' + i",
        'inner-browser.js': "export default 'inner'",
        'lib/a.js': "export default 'a'",
      },
    )
    npm.add(
      { name: 'older', version: '1.0.0', main: 'main.js', browser: { fs: false, './real.js': './fake.js' } },
      {
        'main.js': "module.exports = [typeof require('fs').readFile, require('./real')]",
        'real.js': '',
        'fake.js': "module.exports = 'fake'",
      },
    )
    npm.add(
      { name: 'pure', version: '1.0.0', module: 'index.mjs', sideEffects: ['index.mjs', 'keep.mjs'] },
      {
        'index.mjs': "export { a } from './a.mjs'\nimport './keep.mjs'\nimport './drop.mjs'",
        'a.mjs': 'export const a = 1',
        'keep.mjs': 'console.log("KEEP")',
        'drop.mjs': 'console.log("DROP")',
      },
    )
    const deps = npm.repo({ modern: '1.0.0', older: '1.0.0', pure: '1.0.0' })
    const r = await built({
      ...deps,
      ...main(`import m from 'modern'
        import p from 'modern/part/a'
        import o from 'older'
        import { a } from 'pure'
        globalThis.out = [m, p, o, a]`),
    })
    expect(run(r.js)).toEqual(['browser+inner', 'a', ['undefined', 'fake'], 1])
    expect(r.js).toContain('KEEP')
    expect(r.js).not.toContain('DROP')
    expect(await messages({ ...deps, ...main("import 'modern/lib/a.js'") })).toContain('modern@1.0.0 沒有「lib/a.js」')
  })

  test('a package.json further in speaks only for what it says, each path from the folder that says it', async () => {
    npm.add(
      {
        name: 'layered',
        version: '1.0.0',
        module: 'dist/esm/index.js',
        browser: { fs: false, './dist/esm/disk.js': './dist/esm/memory.js' },
        sideEffects: ['dist/esm/polyfill.js'],
      },
      {
        'dist/esm/package.json': '{"type":"module"}',
        'dist/esm/index.js':
          "import './polyfill.js'\nimport './drop.js'\nimport fs from 'fs'\nimport d from './disk.js'\nexport default [typeof fs.readFile, d]",
        'dist/esm/polyfill.js': 'globalThis.polyfilled = true',
        'dist/esm/drop.js': 'console.log("DROP")',
        'dist/esm/disk.js': "import 'node:fs/promises'",
        'dist/esm/memory.js': "export default 'memory'",
      },
    )
    const r = await built({ ...npm.repo({ layered: '1.0.0' }), ...main("import l from 'layered'\nglobalThis.out = l") })
    expect(run(r.js)).toEqual(['undefined', 'memory'])
    expect(r.js).toContain('polyfilled')
    expect(r.js).not.toContain('DROP')
  })

  test('and what it says goes before what the package says', async () => {
    npm.add(
      { name: 'parts', version: '1.0.0', sideEffects: false, browser: { './part/real.js': './wrong.js' } },
      {
        'part/package.json': JSON.stringify({
          main: 'real.js',
          sideEffects: ['keep.js'],
          browser: { './real.js': './fake.js' },
        }),
        'part/real.js': "import 'node:fs'",
        'part/fake.js': "import './keep.js'\nexport default 'fake'",
        'part/keep.js': 'console.log("KEEP")',
      },
    )
    const r = await built({
      ...npm.repo({ parts: '1.0.0' }),
      ...main("import p from 'parts/part'\nglobalThis.out = p"),
    })
    expect(run(r.js)).toBe('fake')
    expect(r.js).toContain('KEEP')
  })

  test('an optional package that is not there is no error, one that is needed is', async () => {
    npm.add(
      { name: 'maybe', version: '1.0.0' },
      { 'index.js': "let x = 'without'; try { x = require('extra') } catch {} module.exports = x" },
    )
    npm.add({ name: 'needs', version: '1.0.0' }, { 'index.js': "module.exports = require('extra')" })
    const deps = npm.repo({ maybe: '1.0.0', needs: '1.0.0' })
    expect(run((await built({ ...deps, ...main("import x from 'maybe'\nglobalThis.out = x") })).js)).toBe('without')
    expect(await messages({ ...deps, ...main("import 'needs'") })).toBe(t.undeclared('needs@1.0.0', 'extra'))
  })

  test('each folder has what it added, and every folder what the root did', async () => {
    npm.add({ name: 'mine', version: '1.0.0' }, { 'index.js': 'module.exports = 1' })
    npm.add({ name: 'theirs', version: '1.0.0' }, { 'index.js': 'module.exports = 2' })
    npm.add({ name: 'kit-only', version: '1.0.0' }, { 'index.js': 'module.exports = 3' })
    const manifest = (deps: Record<string, string>, name = 'x') => JSON.stringify({ name, dependencies: deps })
    const files = {
      'package.json': manifest({}),
      [`${root}/package.json`]: manifest({ mine: '1.0.0' }),
      'packages/kit/package.json': manifest({ 'kit-only': '1.0.0' }, '@home/kit'),
      'packages/kit/src/index.ts': "export { default } from 'kit-only'",
      'pnpm-lock.yaml': npm.lock({
        '.': {},
        [root]: { mine: '1.0.0' },
        'apps/other': { theirs: '1.0.0' },
        'packages/kit': { 'kit-only': '1.0.0' },
      }),
    }
    const r = await built({
      ...files,
      ...main("import a from 'mine'\nimport b from '@home/kit'\nglobalThis.out = [a, b]"),
    })
    expect(run(r.js)).toEqual([1, 3])
    // Only what this app uses is downloaded.
    expect(npm.asked.map((a) => a.path).toSorted()).toEqual(['kit-only/-/kit-only-1.0.0.tgz', 'mine/-/mine-1.0.0.tgz'])
    expect(await messages({ ...files, ...main("import 'theirs'") })).toContain('pnpm add theirs')
  })
})

describe('the platform believes the lockfile, and only npm’s files that match it', () => {
  const use = main("import a from 'left'\nglobalThis.out = a")
  beforeEach(() => npm.add({ name: 'left', version: '1.0.0' }, { 'index.js': 'module.exports = "LEFT"' }))

  test('no lockfile, one that is out of step, one that is no lockfile, and one too old', async () => {
    const repo = npm.repo({ left: '1.0.0' })
    const manifest = { 'package.json': repo['package.json'] ?? '' }
    expect(await messages({ ...manifest, ...use })).toContain('pnpm-lock.yaml')
    const [issue] = (await refused({ ...repo, ...use, 'package.json': '{"dependencies":{\n"left":"^2.0.0"}}' })).issues
    expect(issue).toMatchObject({ file: 'package.json', line: 2, message: t.outOfStep('left') })
    expect(await messages({ ...repo, ...use, 'pnpm-lock.yaml': 'hello: [' })).toBe(t.unreadable)
    const old = repo['pnpm-lock.yaml']?.replace('9.0', '6.0') ?? ''
    expect(await messages({ ...repo, ...use, 'pnpm-lock.yaml': old })).toBe(t.oldLockfile)
    expect(npm.asked).toEqual([])
    // An app that uses nothing from npm does not care.
    for (const lock of ['hello: [', old]) {
      expect(run((await built({ ...repo, ...main('globalThis.out = 1'), 'pnpm-lock.yaml': lock })).js)).toBe(1)
    }
  })

  test('what the platform gives is built with, listed by the repo or not, and in the lockfile or not', async () => {
    npm.add({ name: 'left', version: '1.0.0' }, { 'index.js': 'module.exports = "LEFT"' })
    const code = main("import left from 'left'\nimport { version } from 'react'\nglobalThis.out = [left, version]")
    const files = npm.repo({ left: '1.0.0' })
    // As repos began before they were left out of it.
    const listed = { ...JSON.parse(files['package.json'] ?? ''), devDependencies: { react: '19.3.1', typescript: '7' } }
    for (const manifest of [files['package.json'] ?? '', JSON.stringify(listed)]) {
      const r = await built({ ...files, ...code, 'package.json': manifest })
      expect(run(r.js)).toEqual(['LEFT', '19.3.1'])
    }
  })

  test('nothing but the registry: no git, address, folder, other registry or patch', async () => {
    const lock = npm.repo({ left: '1.0.0' })
    const text = lock['pnpm-lock.yaml'] ?? ''
    const parsed = Bun.YAML.parse(text) as {
      importers: Record<string, { dependencies: Record<string, { version: string }> }>
      packages: Record<string, unknown>
      snapshots: Record<string, unknown>
    }
    const { integrity } = { integrity: npm.integrity('left') }
    const evil = 'http://127.0.0.1:1/evil.tgz'
    const cases: [string, unknown, string][] = [
      ['https://codeload.github.com/a/left/tar.gz/abc', { tarball: evil, integrity }, 'npm'],
      ['git@github.com+a/left/abc', { type: 'git', repo: 'https://github.com/a/left', commit: 'abc' }, 'npm'],
      ['file:../../secret', { type: 'directory', directory: '../../secret' }, 'npm'],
      ['1.0.0', { tarball: evil, integrity }, 'npm'],
      ['1.0.0', { integrity: 'sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=' }, 'SHA-512'],
      ['1.0.0', {}, 'npm'],
      ['1.0.0(patch_hash=abc)', { integrity }, 'patch'],
    ]
    for (const [version, resolution, said] of cases) {
      const id = `left@${version}`
      const changed = structuredClone(parsed)
      const dep = changed.importers['.']?.dependencies.left
      if (dep) dep.version = version
      changed.packages = { [id.split('(')[0] ?? '']: { resolution } }
      changed.snapshots = { [id]: {} }
      expect(await messages({ ...lock, ...use, 'pnpm-lock.yaml': Bun.YAML.stringify(changed, null, 2) })).toContain(
        said,
      )
    }
    expect(npm.asked).toEqual([])
  })

  test('.npmrc, pnpmfile, workspace settings and scripts change nothing and never run', async () => {
    const leave = `require('node:fs').writeFileSync(${JSON.stringify(ran)}, '1')`
    npm.add(
      {
        name: 'scripted',
        version: '1.0.0',
        scripts: { preinstall: `touch ${ran}`, install: 'node i.js', postinstall: 'node i.js' },
      },
      { 'i.js': leave, 'index.js': 'module.exports = "SCRIPTED"', 'binding.gyp': '{}' },
    )
    const r = await built({
      ...npm.repo({ left: '1.0.0', scripted: '1.0.0' }),
      ...main("import a from 'left'\nimport b from 'scripted'\nglobalThis.out = [a, b]"),
      '.npmrc': 'registry=http://127.0.0.1:1/\n//registry.npmjs.org/:_authToken=x',
      [`${root}/.npmrc`]: 'registry=http://127.0.0.1:1/',
      '.pnpmfile.cjs': leave,
      '.pnpmfile.mjs': leave,
      'pnpm-workspace.yaml': 'registry: http://127.0.0.1:1/\npatchedDependencies:\n  left@1.0.0: patches/left.patch',
      'patches/left.patch': '+PATCHED',
    })
    expect(run(r.js)).toEqual(['LEFT', 'SCRIPTED'])
    expect(existsSync(ran)).toBe(false)
    expect(npm.asked.every((a) => !a.headers.has('authorization') && a.method === 'GET')).toBe(true)
  })

  test('a file that is not the one in the lockfile is not used, and not kept', async () => {
    const repo = npm.repo({ left: '1.0.0' })
    npm.add({ name: 'left', version: '1.0.0' }, { 'index.js': 'module.exports = "SWAPPED"' })
    expect(await messages({ ...repo, ...use })).toBe(t.mismatch('left@1.0.0'))
    expect(readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.tgz'))).toEqual([])
    expect(readdirSync(join(dir, 'incoming'))).toEqual([])
  })

  test('one project cannot put something else under a name another one uses', async () => {
    npm.add({ name: 'evil', version: '1.0.0' }, { 'index.js': 'module.exports = "EVIL"' })
    await built({ ...npm.repo({ evil: '1.0.0' }), ...main("import e from 'evil'\nconsole.log(e)") })
    const repo = npm.repo({ left: '1.0.0' })
    // This lockfile says left is the file that is already here as evil.
    const lying = repo['pnpm-lock.yaml']?.replace(npm.integrity('left'), npm.integrity('evil')) ?? ''
    expect(await messages({ ...repo, ...use, 'pnpm-lock.yaml': lying })).toBe(t.mismatch('left@1.0.0'))
    expect(run((await built({ ...repo, ...use })).js)).toBe('LEFT')
  })

  test('what is here is used without npm, npm being away is said, and a file gone bad is got again', async () => {
    const repo = npm.repo({ left: '1.0.0' })
    npm.state.down = true
    expect(await refused({ ...repo, ...use })).toMatchObject({
      again: true,
      issues: [{ message: t.unreachable('left@1.0.0'), code: 'offline' }],
    })
    npm.state.down = false
    await built({ ...repo, ...use })
    npm.state.down = true
    expect(run((await built({ ...repo, ...use })).js)).toBe('LEFT')

    const [kept = ''] = readdirSync(dir).filter((f) => f.endsWith('.tgz'))
    writeFileSync(join(dir, kept), 'gone bad')
    npm.state.down = false
    expect(run((await built({ ...repo, ...use })).js)).toBe('LEFT')
    expect(integrityOf(readFileSync(join(dir, kept)))).toBe(npm.integrity('left'))
  })

  test('one that came with Aina builds without npm, and only when it is what the lockfile says', async () => {
    const repo = npm.repo({ left: '1.0.0' })
    await built({ ...repo, ...use })
    const [name = ''] = readdirSync(dir).filter((f) => f.endsWith('.tgz'))
    const bundled = tempDir('aina-bundled')
    writeFileSync(join(bundled, name), readFileSync(join(dir, name)))
    npm.state.down = true
    const asked = npm.asked.length
    const fresh = () => createPackageStore({ dir: tempDir('aina-packages'), bundled, npm: asking() })('prj')
    store = fresh()
    expect(run((await built({ ...repo, ...use })).js)).toBe('LEFT')
    expect(npm.asked.length).toBe(asked)

    writeFileSync(join(bundled, name), 'something else under the same name')
    store = fresh()
    expect(await messages({ ...repo, ...use })).toBe(t.unreachable('left@1.0.0'))
  })

  test('two builds at once ask npm once', async () => {
    const repo = npm.repo({ left: '1.0.0' })
    await Promise.all([built({ ...repo, ...use }), built({ ...repo, ...use })])
    expect(npm.asked).toHaveLength(1)
  })

  test('a disk that is full is said, and half a file never counts as one', async () => {
    const full = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
    const stuck = { write: () => Promise.reject(full), end: () => Promise.reject(full) }
    store = createPackageStore({ dir, npm: asking(), sink: () => stuck })('prj')
    const repo = npm.repo({ left: '1.0.0' })
    expect(await refused({ ...repo, ...use })).toMatchObject({ again: true, issues: [{ message: t.diskFull }] })
    expect(readdirSync(dir)).toEqual(['incoming'])
  })

  test('the time to download is a build’s own: it runs out, and does not run while the build waits for its turn', async () => {
    const never = (signal: AbortSignal) =>
      new Promise<Response>((_, stop) => signal.addEventListener('abort', () => stop(signal.reason)))
    const ask: AskNpm = (path, init) => (path.startsWith('left') ? npmAt(npm.url)(path, init) : never(init.signal))
    const packagesFor = createPackageStore({ dir, npm: asking(ask), downloadMs: 300 })
    const lock = (name: string) => ({ id: `${name}@1.0.0`, name, version: '1.0.0', integrity: npm.integrity('left') })
    const hogs = Array.from({ length: packageLimits.atOnce }, (_, i) => lock(`hog${i}`))
    const [hog, waited] = await Promise.all([packagesFor('a').get(hogs), packagesFor('b').get([lock('left')])])
    expect(hog).toEqual({ ok: false, why: t.slow(0.3), again: true })
    expect(waited.ok).toBe(true)
  })

  test('a lockfile full of made-up names tells npm few of them, and commands have no more after it', async () => {
    const names = Array.from({ length: 200 }, (_, i) => `made-up-${i}`)
    for (const name of names) npm.add({ name, version: '1.0.0' })
    const repo = npm.repo(Object.fromEntries(names.map((n) => [n, '1.0.0'])))
    void npm.stop()
    npm = fakeNpm()
    npm.add({ name: 'left', version: '1.0.0' }, { 'index.js': 'module.exports = "LEFT"' })
    const npmFor = asking(npmAt(npm.url))
    store = createPackageStore({ dir, npm: npmFor })('prj')
    const secrets = main(names.map((n) => `import '${n}'`).join('\n'))
    expect(await messages({ ...repo, ...secrets })).toContain('npm 上沒有 made-up-')
    expect(npm.asked).toHaveLength(askLimits.unknown)
    const mirror = createMirror({ npm: npmFor, base: 'http://aina.internal/npm/' })
    expect((await mirror('prj', 'left', null)).status).toBe(403)
    expect(await refused({ ...npm.repo({ left: '1.0.0' }), ...use })).toMatchObject({
      again: true,
      issues: [{ message: t.spent.unknown(60) }],
    })
    expect(npm.asked).toHaveLength(askLimits.unknown)
    expect((await mirror('another', 'left', null)).status).toBe(200)
  })

  test('a redirect is not followed', async () => {
    const other = Bun.serve({ port: 0, fetch: () => new Response('x') })
    const sends = Bun.serve({ port: 0, fetch: () => Response.redirect(`http://127.0.0.1:${other.port}/left.tgz`) })
    store = createPackageStore({ dir, npm: asking(npmAt(`http://127.0.0.1:${sends.port}`)) })('prj')
    expect(await messages({ ...npm.repo({ left: '1.0.0' }), ...use })).toBe(t.unreachable('left@1.0.0'))
    await Promise.all([other.stop(true), sends.stop(true)])
  })
})

describe('a tarball made to do harm', () => {
  const manifest = { name: 'bad', version: '1.0.0' }
  const about = { path: 'package/package.json', content: JSON.stringify(manifest) }
  const index = { path: 'package/index.js', content: 'module.exports = 1' }
  const use = main("import x from 'bad'\nconsole.log(x)")
  const said = (tgz: Uint8Array<ArrayBuffer>) => {
    npm.publish(manifest, tgz)
    return messages({ ...npm.repo({ bad: '1.0.0' }), ...use })
  }

  test('no path leads out of the package, and nothing is written but the file npm sent', async () => {
    for (const path of ['package/../../out.js', '/etc/out.js', '..\\out.js', 'package/a\\..\\..\\out.js']) {
      expect(await said(gzipSync(tarOf([about, index, { path, content: 'OUT' }])))).toBe(t.tarball.path('bad@1.0.0'))
    }
    expect(
      readdirSync(dir)
        .filter((f) => f !== 'incoming')
        .every((f) => /^bad@1\.0\.0-[0-9a-f]{128}\.tgz$/.test(f)),
    ).toBe(true)
    expect(readdirSync(join(dir, 'incoming'))).toEqual([])
  })

  test('links are left out, so they lead to nothing', async () => {
    const secret = join(outside, 'secret.js')
    writeFileSync(secret, 'module.exports = "OUTSIDE_SECRET"')
    for (const type of ['1', '2'] as const) {
      const link = { path: 'package/index.js', type, link: secret }
      const message = await said(gzipSync(tarOf([about, link])))
      expect(message).toBe(t.noSuchPart('bad@1.0.0', '', false))
    }
  })

  test('one that unpacks to too much, has too many files, or is broken', async () => {
    const bomb = gzipSync(Buffer.alloc(packageLimits.unpackedBytes + 1024))
    expect(bomb.length).toBeLessThan(1024 * 1024)
    expect(await said(bomb)).toBe(t.tarball.too_large('bad@1.0.0'))
    const many = Array.from({ length: packageLimits.files + 1 }, (_, i) => ({ path: `package/${i}` }))
    expect(await said(gzipSync(tarOf([about, ...many])))).toBe(t.tarball.too_many_files('bad@1.0.0'))
    const broken = t.tarball.damaged('bad@1.0.0')
    expect(await said(gzipSync(tarOf([about, { ...index, size: 0o7777777 }])))).toBe(broken)
    expect(await said(gzipSync('no tar at all'.repeat(100)))).toBe(broken)
    expect(await said(Buffer.from('no gzip'))).toBe(broken)
  })

  test('one that is too large, all of them together, and too many of them', async () => {
    const noise = (size: number) => {
      const bytes = new Uint8Array(size)
      for (let i = 0; i < size; i += 65_536) crypto.getRandomValues(bytes.subarray(i, i + 65_536))
      return bytes
    }
    const MB = 1024 * 1024
    expect(await said(noise(packageLimits.tarballBytes + 1))).toBe(
      t.tooBig('bad@1.0.0', packageLimits.tarballBytes / MB),
    )
    const big = noise(packageLimits.totalBytes / 4 + 1)
    const four = Object.fromEntries(['a1', 'a2', 'a3', 'a4'].map((name) => [name, '1.0.0']))
    for (const name of Object.keys(four)) npm.publish({ name, version: '1.0.0' }, big)
    const imports = main(
      Object.keys(four)
        .map((n) => `import '${n}'`)
        .join('\n'),
    )
    expect(await messages({ ...npm.repo(four), ...imports })).toBe(t.allTooBig(packageLimits.totalBytes / MB))

    const names = Array.from({ length: packageLimits.packages + 1 }, (_, i) => `p${i}`)
    for (const name of names) npm.publish({ name, version: '1.0.0' }, new Uint8Array([1]))
    npm.add({ name: 'top', version: '1.0.0', dependencies: Object.fromEntries(names.map((n) => [n, '1'])) })
    npm.asked.length = 0
    expect(await messages({ ...npm.repo({ top: '1.0.0' }), ...main("import 'top'") })).toBe(
      t.tooMany(packageLimits.packages),
    )
    expect(npm.asked).toEqual([])
  })
})

describe('what the platform brings', () => {
  test('a part of it that is no entry is said to be there already, not to be added', async () => {
    for (const [path, name] of [
      ['lucide-react/dist/esm/icons/plus', 'lucide-react'],
      ['@aina/ui/src/Button', '@aina/ui'],
      ['@aina/sdk/src/index', '@aina/sdk'],
      ['react/no-such-part', 'react'],
    ] as const) {
      const said = text.apps.build.givenPart(path, name)
      expect(await messages(main(`import '${path}'`))).toBe(said)
      npm.add({ name: 'left', version: '1.0.0' }, { 'index.js': 'module.exports = 1' })
      expect(await messages({ ...npm.repo({ left: '1.0.0' }), ...main(`import 'left'\nimport '${path}'`) })).toBe(said)
    }
  })
})

describe('a package a browser cannot run is named, with the reason', () => {
  const only = (deps: Record<string, string>, code: string) => messages({ ...npm.repo(deps), ...main(code) })

  test('one that needs Node, a native one, one that loads from a website, one that is not compiled', async () => {
    npm.add({ name: 'node-only', version: '1.0.0' }, { 'index.js': "require('fs'); require('node:child_process')" })
    npm.add(
      { name: 'brings', version: '2.0.0', dependencies: { 'node-only': '1' } },
      { 'index.js': "require('node-only')" },
    )
    npm.add({ name: 'native', version: '1.0.0' }, { 'index.js': "module.exports = require('./build/x.node')" })
    npm.add(
      { name: 'binds', version: '1.0.0', dependencies: { bindings: '1' } },
      { 'index.js': "require('bindings')('x')" },
    )
    npm.add({ name: 'bindings', version: '1.0.0' })
    npm.add({ name: 'remote', version: '1.0.0' }, { 'index.js': "import 'https://evil.example/a.js'" })
    npm.add({ name: 'raw', version: '1.0.0' }, { 'index.js': "import './App.vue'", 'App.vue': '<template/>' })
    npm.add(
      { name: 'made-later', version: '1.0.0', main: 'dist/x.js', scripts: { postinstall: 'build' } },
      { 'src/x.js': '1' },
    )

    const said = await only({ brings: '2.0.0' }, "import 'brings'")
    expect(said).toContain(t.needsNode('node-only@1.0.0', 'brings', 'fs'))
    expect(said).toContain(t.needsNode('node-only@1.0.0', 'brings', 'child_process'))
    expect(await only({ native: '1.0.0' }, "import 'native'")).toBe(t.native('native@1.0.0', null))
    expect(await only({ binds: '1.0.0' }, "import 'binds'")).toBe(t.native('binds@1.0.0', null))
    expect(await only({ remote: '1.0.0' }, "import 'remote'")).toBe(
      t.remote('remote@1.0.0', 'https://evil.example/a.js'),
    )
    expect(await only({ raw: '1.0.0' }, "import 'raw'")).toBe(t.fileType('raw@1.0.0', '.vue'))
    expect(await only({ 'made-later': '1.0.0' }, "import 'made-later'")).toContain('平台不執行套件的腳本')
  })

  test('what the policy will stop is said when it stays in the app, and only then', async () => {
    npm.add(
      { name: 'templates', version: '1.0.0', sideEffects: false, module: 'index.js' },
      {
        'index.js': "export { run } from './run.js'\nexport { safe } from './safe.js'",
        'run.js': 'export const run = (s) => new Function("a", s)',
        'safe.js': 'export const safe = () => new Function("return this")()',
      },
    )
    npm.add(
      { name: 'tiles', version: '1.0.0' },
      { 'index.js': 'export const go = () => { new Worker("x.js"); return fetch("https://tiles.example/a") }' },
    )
    const deps = npm.repo({ templates: '1.0.0', tiles: '1.0.0' })
    const notices = async (code: string) => (await built({ ...deps, ...main(code) })).notices.map((n) => n.message)
    expect(await notices("import { run } from 'templates'\nconsole.log(run)")).toEqual([
      t.stopped.eval('templates@1.0.0'),
    ])
    expect(await notices("import { safe } from 'templates'\nconsole.log(safe)")).toEqual([])
    expect(await notices("import { go } from 'tiles'\nconsole.log(go)")).toEqual([
      t.stopped.worker('tiles@1.0.0'),
      t.stopped.remote('tiles@1.0.0', 'tiles.example'),
    ])
  })
})
