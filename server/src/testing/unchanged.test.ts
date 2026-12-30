import { afterAll, describe, expect, test } from 'bun:test'
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { look } from './look'
import { cleanupTempDirs, tempDir } from './tmp'
import {
  decides,
  finished,
  isTest,
  keysOf,
  listsOnly,
  looksAround,
  passedIn,
  readPasses,
  sight,
  writePasses,
} from './unchanged'

afterAll(cleanupTempDirs)

const repoRoot = join(import.meta.dir, '../../..')
const written: Readonly<Record<string, string>> = {
  'server/src/app.ts': 'export const app = 1',
  'server/src/main.ts': "serve(join(import.meta.dir, '..', '..', 'web', 'dist'))",
  'server/src/testing/live.ts': "spawn(join(import.meta.dir, '..', 'main.ts'))",
  'server/src/app.test.ts': "import { app } from './app'",
  'server/src/other.test.ts': "import { app } from './app'",
  'server/src/live.test.ts': "import { live } from './testing/live'",
  'server/src/lists.test.ts': "new Bun.Glob('**/*.ts').scanSync(import.meta.dir)",
  'server/src/borrows.test.ts': "import { helper } from './other.test'",
  'web/src/main.tsx': 'draw()',
  'web/src/main.test.tsx': "import './main'",
  'web/tsconfig.json': '{}',
  'web/dist/index.html': '<html>',
  'docs/guide.md': '# Guide',
}
const repoOf = (files: Readonly<Record<string, string>>, around = 'today') => ({
  files: new Map(Object.entries(files)),
  code: new Map(Object.entries(files).filter(([f]) => /\.tsx?$/.test(f))),
  around,
})
const tests = Object.keys(written).filter(isTest)
const short = (test: string) => test.replace(/^.*\/|\.test\.tsx?$/g, '')
/** The tests that run again after a change. */
function again(change: Readonly<Record<string, string>>, around?: string): string[] {
  const before = keysOf(repoOf(written), tests)
  const after = keysOf(repoOf({ ...written, ...change }, around), tests)
  return tests.filter((t) => before.get(t) !== after.get(t)).map(short)
}
const every = tests.map(short)

describe('what runs again', () => {
  test.each<[string, Readonly<Record<string, string>>, string[]]>([
    ['nothing changed', {}, []],
    ['a file of the server', { 'server/src/app.ts': 'export const app = 2' }, every],
    ['a new file of the server', { 'server/src/new.ts': '' }, every],
    ['a document', { 'docs/guide.md': '# Other' }, every],
    ['a test', { 'server/src/app.test.ts': "import './app'" }, ['app', 'live', 'lists']],
    ['a test that another loads', { 'server/src/other.test.ts': '' }, ['other', 'live', 'lists', 'borrows']],
    ['the web app', { 'web/src/main.tsx': 'draw(2)' }, ['live', 'lists', 'main']],
    ['what the web app is built into', { 'web/dist/index.html': '<html lang>' }, ['live', 'lists']],
    ['the settings ui/ and sdk/ are read with', { 'web/tsconfig.json': '{"a":1}' }, every],
  ])('%s', (_, change, expected) => {
    expect(again(change).sort()).toEqual([...expected].sort())
  })
  test('another day, Bun or environment', () => {
    expect(again({}, 'tomorrow')).toEqual(every)
  })
})

describe('in this repo', () => {
  const { code } = look(repoRoot)
  const sees = sight(code)

  test('the tests known to read web/ or other tests are given all of it', () => {
    const files = ['settings-env', 'testing/isolation', 'layers', 'registry', 'isolate/later'].map(
      (f) => `server/src/${f}.test.ts`,
    )
    expect(
      [...files, 'web/src/plain-http.test.ts', 'web/src/autofill.test.ts'].filter((f) => !sees(f).everything),
    ).toEqual([])
  })
  test('what is excused still lists a folder', () => {
    const plain = Object.keys(listsOnly).filter((f) => !looksAround('any.ts', code.get(f) ?? ''))
    expect(plain).toEqual([])
  })
  test('no variable the code reads is left out of the key', () => {
    const inTests = [...code].filter(
      ([f]) => /^(server|web|ui|sdk|languages)\/(?!scripts\/)/.test(f) && !/-bench\.ts$/.test(f),
    )
    const names = inTests.flatMap(([, text]) => [...text.matchAll(/process\.env\.(\w+)/g)].map((m) => m[1] ?? ''))
    expect(names).toContain('AINA_CHROMIUM')
    expect([...new Set(names)].filter((n) => !decides.test(n))).toEqual([])
  })
})

test.each(['', '{', 'null', '[]', '"x"', '{"a":1,"b":{"key":1,"at":2},"c":{"key":"k"},"d":null}'])(
  'a record that reads %p holds no passes',
  (text) => expect(readPasses(text).size).toBe(0),
)
test('a record comes back as it was kept', () => {
  const passes = new Map([['a.test.ts', { key: 'k', at: 1 }]])
  expect(readPasses(writePasses(passes))).toEqual(passes)
})

/** A folder like this repo, with the real runner in it, and tests that each say when they run. */
function small() {
  const root = tempDir('run-all')
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  for (const f of [
    'testing/run-all.ts',
    'testing/unchanged.ts',
    'testing/look.ts',
    'testing/before-release.ts',
    'browser/launch.ts',
    'testing/ci-times.ts',
    'testing/compose.ts',
    '../ci-times',
  ])
    cpSync(join(repoRoot, 'server/src', f), join(root, 'server/src', f), { recursive: true })
  const log = join(root, 'node_modules/ran')
  const test = (path: string, body = '') =>
    write(
      path,
      `import { test } from 'bun:test'\nimport { appendFileSync } from 'node:fs'\ntest('it', async () => { appendFileSync(${JSON.stringify(log)}, '${short(path)} '); ${body} })\n`,
    )
  write('.gitignore', 'node_modules/\n')
  write('server/src/app.ts', 'export const app = 1\n')
  for (const f of ['server/src/a', 'server/src/b', 'web/src/w', 'ui/src/u', 'sdk/src/s', 'languages/l'])
    test(`${f}.test.ts`)
  mkdirSync(join(root, 'node_modules'))
  Bun.spawnSync(['git', 'init', '-q'], { cwd: root })
  const run = (...args: string[]) => {
    writeFileSync(log, '')
    const r = Bun.spawnSync([process.execPath, 'server/src/testing/run-all.ts', ...args], {
      cwd: root,
      stdin: 'ignore',
    })
    const ran = readFileSync(log, 'utf8').trim().split(' ').filter(Boolean).sort()
    return { ran, code: r.exitCode, said: `${r.stdout}${r.stderr}` }
  }
  return { root, write, test, run, log, passes: join(root, 'node_modules/.cache/aina/test-passes.json') }
}
const six = ['a', 'b', 'l', 's', 'u', 'w']

test('only what failed or changed runs again', () => {
  const r = small()
  r.test('server/src/b.test.ts', "throw new Error('no')")
  const first = r.run('--release')
  expect(first).toMatchObject({ code: 1, ran: six })
  expect(first.said).toContain('Running all 6 test files')
  expect(r.run('--release')).toMatchObject({ code: 1, ran: ['b'] })

  r.test('server/src/b.test.ts')
  const mended = r.run('--release')
  expect(mended).toMatchObject({ code: 0, ran: ['b'] })
  expect(mended.said).toMatch(/Running 1 test files\. 5 passed today (at|between) \d\d:\d\d.*--fresh/)

  const none = r.run('--release')
  expect(none).toMatchObject({ code: 0, ran: [] })
  expect(none.said).toMatch(/Nothing to run\. 6 passed today/)

  expect(r.run('--release', '--fresh')).toMatchObject({ code: 0, ran: six })
  expect(r.run('--shard=1/1')).toMatchObject({ code: 0, ran: six })

  appendFileSync(join(r.root, 'web/src/new.ts'), '')
  expect(r.run('--release')).toMatchObject({ code: 0, ran: ['l', 's', 'u', 'w'] })
  appendFileSync(join(r.root, 'server/src/app.ts'), '//\n')
  expect(r.run('--release')).toMatchObject({ code: 0, ran: six })

  writeFileSync(r.passes, '{"broken')
  expect(r.run('--release')).toMatchObject({ code: 0, ran: six })
}, 60_000)

test('a run during which a file was written keeps nothing', () => {
  const r = small()
  r.test('server/src/a.test.ts', `appendFileSync(${JSON.stringify(join(r.root, 'server/src/app.ts'))}, '')`)
  // Put back by the time it is over: only the time of the file says so.
  r.test(
    'server/src/b.test.ts',
    `const f = ${JSON.stringify(join(r.root, 'server/src/app.ts'))}; appendFileSync(f, '//'); await Bun.write(f, 'export const app = 1\\n')`,
  )
  expect(r.run('--release').said).toContain('Something changed while the tests ran')
  expect(readPasses(readFileSync(r.passes, 'utf8')).size).toBe(0)
  expect(r.run('--release').ran).toEqual(six)
}, 60_000)

test('a file that passed and then fails has not passed', () => {
  const r = small()
  const flag = join(r.root, 'node_modules/flag')
  r.test('server/src/a.test.ts', `if (await Bun.file(${JSON.stringify(flag)}).exists()) throw new Error('no')`)
  expect(r.run('--release').code).toBe(0)
  writeFileSync(flag, '')
  expect(r.run('--release')).toMatchObject({ code: 0, ran: [] })
  expect(r.run('--release', '--fresh').code).toBe(1)
  expect(r.run('--release')).toMatchObject({ code: 1, ran: ['a'] })
}, 60_000)

/** Every way a file can go wrong, each beside one that passes, as Bun itself reports it. */
describe('a file has passed only if Bun found nothing wrong with it', () => {
  const T = "import { afterAll, beforeAll, describe, expect, test } from 'bun:test'\n"
  const bad: Readonly<Record<string, string>> = {
    fails: "test('x', () => expect(1).toBe(2))",
    'does not load': "import './nowhere'\ntest('x', () => {})",
    'throws outside its tests': "test('x', () => {})\nthrow new Error('no')",
    'throws in a group': "test('x', () => {})\ndescribe('d', () => { throw new Error('no') })",
    'throws after its last test':
      "test('x', () => { setTimeout(() => { throw new Error('no') }, 1) })\nafterAll(() => Bun.sleep(50))",
    'fails to prepare': "describe('d', () => { beforeAll(() => { throw new Error('no') }); test('x', () => {}) })",
    'takes too long': "test('x', () => Bun.sleep(5000), 50)",
    'ends the process': "test('x', () => {})\ntest('y', () => process.exit(0))",
    crashes: "test('x', () => {})\ntest('y', () => process.kill(process.pid, 'SIGKILL'))",
  }
  const run = (files: Readonly<Record<string, string>>) => {
    const dir = tempDir('report')
    for (const [name, code] of Object.entries(files)) writeFileSync(join(dir, `${name}.test.ts`), T + code)
    const report = join(dir, 'report.xml')
    const args = ['test', '--parallel=2', '--reporter=junit', `--reporter-outfile=${report}`]
    const r = Bun.spawnSync([process.execPath, ...args, ...Object.keys(files).map((f) => `./${f}.test.ts`)], {
      cwd: dir,
    })
    const printed = `${r.stdout}${r.stderr}`
    const xml = existsSync(report) ? readFileSync(report, 'utf8') : ''
    return { passed: passedIn({ report: xml, printed, code: r.exitCode }), ok: r.exitCode === 0 && finished(printed) }
  }
  const good = { good: "test('x', () => {})", skips: "test.skip('x', () => {})" }

  test('both that pass', () => {
    const r = run(good)
    expect(r.ok).toBe(true)
    expect(r.passed.sort()).toEqual(['good.test.ts', 'skips.test.ts'])
  })
  test.each(Object.entries(bad))('one that %s', (_, code) => {
    const beside = run({ bad: code, ...good })
    expect(beside.ok).toBe(false)
    expect(beside.passed).not.toContain('bad.test.ts')
    const alone = run({ bad: code })
    expect(alone).toEqual({ ok: false, passed: [] })
  })
  test('one that fails, and those beside it have', () => {
    expect(run({ bad: bad.fails ?? '', ...good }).passed.sort()).toEqual(['good.test.ts', 'skips.test.ts'])
  })
  // Bun may print the error under the name of any of them.
  test('one that throws outside its tests, and then none beside it has', () => {
    expect(run({ bad: bad['throws in a group'] ?? '', ...good }).passed).toEqual([])
    expect(run({ bad: bad['throws in a group'] ?? '', worse: bad.fails ?? '', ...good }).passed).toEqual([])
  })
})
