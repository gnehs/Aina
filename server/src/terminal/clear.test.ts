/**
 * What is cleared from a project's home and what never is. The home here is one pnpm really installed, from an
 * npm of its own. Who is let in while it happens, and as whom it happens, is in clearing.test.ts.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { createMirror } from '../apps/packages/mirror'
import { askingFor, npmAt } from '../apps/packages/npm'
import { fakeNpm } from '../testing/npm'
import { clearHome, type Doing, readClearable } from './clear'
import { hostConfig } from './config'
import { kitPnpm } from './sandbox'

setDefaultTimeout(30_000)

const mb = 1024 * 1024
const { kit } = hostConfig(process.env, { workspaces: '', socket: '', self: [] })
const pnpm = kit ? kitPnpm(kit) : ''
const npm = fakeNpm()
/** As aina hands it on, so a package is named by its hash alone. */
const site = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: (r) => mirror('', new URL(r.url).pathname.slice(1), r.headers.get('accept') ?? ''),
})
const registry = `http://127.0.0.1:${site.port}/`
const mirror = createMirror({ npm: askingFor({ ask: npmAt(npm.url), now: Date.now }), base: registry })
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aina-clear-')))
const before = process.env.PATH

async function run(home: string, cwd: string, ...argv: string[]) {
  return runWith({}, home, cwd, ...argv)
}
async function runWith(more: Record<string, string>, home: string, cwd: string, ...argv: string[]) {
  const env = {
    PATH: `${pnpm}${delimiter}${before}`,
    HOME: home,
    pnpm_config_registry: registry,
    pnpm_config_store_dir: join(home, '.local/share/pnpm/store'),
    ...{ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    ...more,
  }
  const r = Bun.spawn(argv, { cwd: join(home, cwd), env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [out, err] = await Promise.all([new Response(r.stdout).text(), new Response(r.stderr).text()])
  if ((await r.exited) !== 0) throw new Error(`${argv.join(' ')}: ${out}${err}`)
  return out
}
const put = (home: string, path: string, content: string | Uint8Array) => {
  mkdirSync(dirname(join(home, path)), { recursive: true })
  writeFileSync(join(home, path), content)
}
const random = (bytes: number) => {
  const all = new Uint8Array(bytes)
  for (let i = 0; i < bytes; i += 65536) crypto.getRandomValues(all.subarray(i, i + 65536))
  return all
}

/** An app of two packages at the root and one in a folder of its own, in a repo. */
const model = join(dir, 'model')
beforeAll(async () => {
  if (!kit) return
  // So that clear.ts finds the same pnpm the terminal program gives it.
  process.env.PATH = `${pnpm}${delimiter}${before}`
  npm.add({ name: 'needed', version: '1.0.0' }, { 'index.js': 'module.exports = 1' })
  npm.add({ name: 'large', version: '1.0.0', dependencies: { needed: '1.0.0' } }, { 'data.bin': random(2 * mb) })
  npm.add({ name: '@some/scoped', version: '1.0.0' }, { 'index.js': 'module.exports = 2' })
  npm.add({ name: 'large', version: '2.0.0', dependencies: { needed: '1.0.0' } }, { 'data.bin': random(2 * mb) })
  npm.add(
    { name: 'native', version: '1.0.0', scripts: { postinstall: 'echo built > built.txt' } },
    { 'index.js': 'module.exports = 3' },
  )
  npm.add({ name: 'tool', version: '1.0.0', bin: { mytool: 'cli.js' } }, { 'cli.js': '#!/bin/sh\necho works\n' })
  put(model, 'app/package.json', JSON.stringify({ name: 'apps', private: true, scripts: { typecheck: 'tsc' } }))
  put(model, 'app/pnpm-workspace.yaml', "packages: ['apps/*']\nignoreWorkspaceRootCheck: true\n")
  put(model, 'app/apps/trip/package.json', JSON.stringify({ name: 'trip', private: true }))
  put(model, 'app/apps/plain/package.json', JSON.stringify({ name: 'plain', private: true }))
  put(model, 'app/.gitignore', 'node_modules\n')
  put(model, 'notes.txt', 'mine')
  mkdirSync(join(model, '.tmp'))
  await run(model, 'app', 'pnpm', 'add', 'large@1', '@some/scoped')
  await run(model, 'app/apps/trip', 'pnpm', 'add', 'needed')
  await run(model, 'app', 'git', 'init', '-q')
  await run(model, 'app', 'git', 'add', '-A')
})
afterAll(async () => {
  process.env.PATH = before
  await site.stop(true)
  await npm.stop()
  rmSync(dir, { recursive: true, force: true })
})

const clear = (home: string, doing: Doing = 'all', why: string[] = []) =>
  clearHome(home, doing, (m) => why.push(m), registry)

let homes = 0
/** A copy of it, as installed. */
function home(): string {
  const to = join(dir, `home${++homes}`)
  cpSync(model, to, { recursive: true, verbatimSymlinks: true })
  // pnpm goes on only with the store it noted.
  const notes = join(to, 'app/node_modules/.modules.yaml')
  writeFileSync(notes, readFileSync(notes, 'utf8').replaceAll(model, to))
  return to
}
const modules = ['app/node_modules', 'app/apps/trip/node_modules']
const store = '.local/share/pnpm/store'
const left = (h: string) => [...modules, store].filter((p) => existsSync(join(h, p)))

test('what is said of a project is believed only as two plain facts', () => {
  expect(readClearable('{"bytes":5,"packages":true}')).toEqual({ bytes: 5, packages: true })
  for (const no of ['', '{', 'null', '[]', '{"bytes":-1,"packages":true}', '{"bytes":1.5,"packages":true}'])
    expect(readClearable(no)).toBeNull()
  for (const no of ['{"bytes":"5","packages":true}', '{"bytes":1e300,"packages":true}', '{"bytes":5}'])
    expect(readClearable(no)).toBeNull()
})

describe.skipIf(!kit)('a home', () => {
  test('loses its packages and the store, gets them back from the lockfile, and keeps everything else', async () => {
    const h = home()
    const rest = () =>
      run(
        h,
        '.',
        'find',
        '.',
        '(',
        '-path',
        '*/node_modules',
        '-o',
        '-path',
        './.tmp',
        ')',
        '-prune',
        '-o',
        '-type',
        'f',
        '-print',
      )
    const files = await rest()
    const there = clear(h, 'look')
    expect(there).toEqual({ bytes: expect.any(Number), packages: true })
    expect(there.bytes).toBeGreaterThan(2 * mb)
    // Asking changed nothing.
    expect(left(h)).toEqual([...modules, store])
    expect(await rest()).toBe(files)

    expect(clear(h)).toEqual(there)
    expect(left(h)).toEqual([])
    const kept = files.split('\n').filter((f) => !f.startsWith(`./${store}/`))
    expect((await rest()).split('\n').sort()).toEqual(kept.sort())
    expect(readFileSync(join(h, 'notes.txt'), 'utf8')).toBe('mine')
    expect(clear(h, 'look')).toEqual({ bytes: 0, packages: false })

    await run(h, 'app', 'pnpm', 'install', '--frozen-lockfile')
    expect(left(h)).toEqual([...modules, store])
  })

  test('a file that also has a name elsewhere is not counted, and stays there', () => {
    const h = home()
    const file = join(h, 'app/node_modules/large/data.bin')
    const all = clear(h, 'look').bytes
    linkSync(realpathSync(file), join(h, 'copy.bin'))
    expect(clear(h, 'look').bytes).toBeLessThanOrEqual(all - 2 * mb)
    clear(h)
    expect(readFileSync(join(h, 'copy.bin')).length).toBe(2 * mb)
  })

  const removeLists = (h: string) => {
    for (const cache of ['.cache', 'Library/Caches']) rmSync(join(h, cache, 'pnpm'), { recursive: true, force: true })
  }

  /** What each leaves of `node_modules`. The store goes: nothing there is only in it. */
  const kept: [string, (h: string) => unknown][] = [
    ['without a lockfile', (h) => rmSync(join(h, 'app/pnpm-lock.yaml'))],
    ['with a lockfile nobody can read', (h) => writeFileSync(join(h, 'app/pnpm-lock.yaml'), '{')],
    [
      'with a package from elsewhere than npm',
      (h) => {
        const lock = join(h, 'app/pnpm-lock.yaml')
        const text = readFileSync(lock, 'utf8')
        writeFileSync(lock, text.replace(/resolution: \{integrity: \S+\}/, 'resolution: {tarball: file:gone.tgz}'))
      },
    ],
    ['made by something else', (h) => rmSync(join(h, 'app/node_modules/.modules.yaml'))],
    ['that git keeps', (h) => run(h, 'app', 'git', 'add', '-f', 'node_modules/.modules.yaml')],
    ['that git keeps in part, in a folder', (h) => run(h, 'app', 'git', 'add', '-f', 'apps/trip/node_modules')],
    ['in a repo whose list cannot be read', (h) => writeFileSync(join(h, 'app/.git/index'), 'DIRC')],
    [
      'in a repo that is elsewhere',
      (h) => {
        renameSync(join(h, 'app/.git'), join(h, 'elsewhere'))
        writeFileSync(join(h, 'app/.git'), 'gitdir: ../elsewhere\n')
      },
    ],
    ['with an .npmrc', (h) => put(h, 'app/.npmrc', 'registry=http://127.0.0.1:1/\n')],
    ['with a hook for pnpm', (h) => put(h, 'app/.pnpmfile.cjs', 'module.exports = {}')],
    [
      'with another store or layout',
      (h) => appendFileSync(join(h, 'app/pnpm-workspace.yaml'), 'nodeLinker: hoisted\n'),
    ],
    [
      'with a package that was built',
      (h) => appendFileSync(join(h, 'app/pnpm-workspace.yaml'), 'allowBuilds: {large: true}\n'),
    ],
    [
      'with something that runs when it is installed',
      (h) => {
        const file = join(h, 'app/package.json')
        writeFileSync(
          file,
          JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), scripts: { postinstall: 'true' } }),
        )
      },
    ],
    [
      'that a repo between ~/app and an app keeps',
      async (h) => {
        await run(h, 'app/apps', 'git', 'init', '-q')
        await run(h, 'app/apps', 'git', 'add', '-f', 'trip/node_modules')
      },
    ],
    [
      'that a repo of the whole home folder keeps',
      async (h) => {
        rmSync(join(h, 'app/.git'), { recursive: true })
        await run(h, '.', 'git', 'init', '-q')
        await run(h, '.', 'git', 'add', '-f', 'app/node_modules/.modules.yaml')
      },
    ],
    ['when nobody knows any more which registry it is from', (h) => removeLists(h)],
    ['with settings for pnpm in the home folder', (h) => put(h, '.config/pnpm/config.yaml', 'nodeLinker: hoisted\n')],
  ]
  test.each(kept)('keeps node_modules %s', async (_, change) => {
    const h = home()
    await change(h)
    const why: string[] = []
    expect(clear(h, 'all', why).packages).toBe(false)
    expect(left(h)).toEqual(modules)
    expect(readFileSync(join(h, 'notes.txt'), 'utf8')).toBe('mine')
  })

  test('keeps node_modules with a package from another registry, by whichever command it came', async () => {
    const other = fakeNpm()
    other.add({ name: 'private-thing', version: '1.0.0' }, { 'data.bin': random(2 * mb) })
    const site = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: (r) => theirs('', new URL(r.url).pathname.slice(1), r.headers.get('accept') ?? ''),
    })
    const base = `http://127.0.0.1:${site.port}/`
    const theirs = createMirror({ npm: askingFor({ ask: npmAt(other.url), now: Date.now }), base })
    try {
      const h = join(dir, 'private')
      put(h, 'app/package.json', '{"private":true}')
      mkdirSync(join(h, '.tmp'))
      await run(h, 'app', 'pnpm', 'add', 'private-thing', '--registry', base)
      expect(clear(h).packages).toBe(false)
      expect(left(h)).toContain('app/node_modules')
      rmSync(join(h, 'app/node_modules'), { recursive: true })
      removeLists(h)
      await run(h, 'app', 'pnpm', 'install', '--frozen-lockfile', '--registry', base)
      expect(clear(h).packages).toBe(false)
      expect(left(h)).toContain('app/node_modules')
    } finally {
      await site.stop(true)
      await other.stop()
    }
  })

  test.each(['hardlink', 'copy', 'auto'])('sees a file changed under its old date, taken by %s', async (method) => {
    const h = home()
    rmSync(join(h, 'app/node_modules'), { recursive: true })
    await runWith({ pnpm_config_package_import_method: method }, h, 'app', 'pnpm', 'install')
    const file = realpathSync(join(h, 'app/node_modules/large/data.bin'))
    const { atime, mtime } = statSync(file)
    writeFileSync(file, random(2 * mb))
    utimesSync(file, atime, mtime)
    expect(clear(h).packages).toBe(false)
    expect(left(h)).toContain('app/node_modules')
  })

  test('what another version of pnpm installed goes, though it wrote the start of a command in other words', async () => {
    for (const [by, goes] of [
      ['pnpm@12.0.0', true],
      [null, false],
    ] as const) {
      const h = home()
      await run(h, 'app', 'pnpm', 'add', 'tool')
      const start = join(h, 'app/node_modules/.bin/mytool')
      writeFileSync(start, readFileSync(start, 'utf8').replace('#!/bin/sh\n', '#!/bin/sh\n# other words\n'))
      const notes = join(h, 'app/node_modules/.modules.yaml')
      if (by) writeFileSync(notes, readFileSync(notes, 'utf8').replace(/pnpm@[\d.]+/, by))
      expect([by, clear(h).packages]).toEqual([by, goes])
    }
  })

  test('what an update left behind goes too, unless something of one’s own is in it', async () => {
    const updated = async () => {
      const h = home()
      await run(h, 'app', 'pnpm', 'add', 'large@2')
      const old = 'app/node_modules/.pnpm/large@1.0.0/node_modules/large'
      expect(existsSync(join(h, old, 'data.bin'))).toBe(true)
      return { h, old }
    }
    const one = await updated()
    expect(clear(one.h).packages).toBe(true)
    expect(left(one.h)).toEqual([])
    const two = await updated()
    put(two.h, `${two.old}/mine.txt`, 'mine')
    expect(clear(two.h).packages).toBe(false)
    expect(left(two.h)).toEqual([...modules, store])
  })

  test('the caches of tools go: they make them again', () => {
    const h = home()
    for (const cache of ['.vite/deps/a.js', '.vite-temp/a.mjs', '.cache/tool/a'])
      put(h, `app/node_modules/${cache}`, 'x')
    put(h, 'app/apps/plain/node_modules/.vite/deps/a.js', 'x')
    expect(clear(h).packages).toBe(true)
    expect(left(h)).toEqual([])
    expect(existsSync(join(h, 'app/apps/plain/node_modules'))).toBe(false)
  })

  test('the store stays while a tool installed for everything stands in it', async () => {
    const h = home()
    const own = { PNPM_HOME: join(h, '.local'), PATH: `${join(h, '.local/bin')}${delimiter}${process.env.PATH}` }
    await runWith(own, h, '.', 'pnpm', 'add', '-g', 'tool')
    expect(clear(h).packages).toBe(true)
    expect(left(h)).toEqual([store])
    // By name it would not start where temporary files may not be run.
    expect(await runWith(own, h, '.', 'sh', join(h, '.local/bin/mytool'))).toBe('works\n')
  })

  test('the store goes once pnpm has taken the last tool out of it', async () => {
    const h = home()
    const own = { PNPM_HOME: join(h, '.local'), PATH: `${join(h, '.local/bin')}${delimiter}${process.env.PATH}` }
    await runWith(own, h, '.', 'pnpm', 'add', '-g', 'tool')
    await runWith(own, h, '.', 'pnpm', 'remove', '-g', 'tool')
    await runWith(own, h, '.', 'pnpm', 'store', 'prune')
    for (const m of modules) rmSync(join(h, m), { recursive: true })
    await run(h, 'app', 'pnpm', 'store', 'add', 'large@2')
    clear(h)
    expect(left(h)).toEqual([])
  })

  test('the store stays while the packages of an app stand in it', async () => {
    const h = home()
    for (const m of modules) rmSync(join(h, m), { recursive: true })
    appendFileSync(join(h, 'app/pnpm-workspace.yaml'), 'virtualStoreType: global\n')
    await run(h, 'app', 'pnpm', 'install')
    clear(h)
    expect(readFileSync(join(h, 'app/node_modules/large/data.bin')).length).toBe(2 * mb)
  })

  test('packages nobody noted stay, whatever has become of them since', () => {
    const h = home()
    expect(clear(h, 'store')).toEqual({ bytes: 0, packages: false })
    expect(left(h)).toEqual([...modules, store])
  })

  /** They may be as installed the next time, and only the store can tell. */
  const different: typeof kept = [
    [
      'with a lockfile that lacks what package.json asks for',
      (h) =>
        writeFileSync(
          join(h, 'app/package.json'),
          JSON.stringify({ name: 'apps', dependencies: { large: '1.0.0', '@some/scoped': '^1.0.0', other: '1.0.0' } }),
        ),
    ],
    ['with a package that was changed', (h) => appendFileSync(join(h, 'app/node_modules/large/data.bin'), 'mine')],
    ['with a file taken from a package', (h) => rmSync(join(h, 'app/node_modules/large/package.json'))],
    ['with a file of one’s own in a package', (h) => put(h, 'app/node_modules/large/mine.txt', 'mine')],
    ['with a file of one’s own among pnpm’s', (h) => put(h, 'app/node_modules/.pnpm/mine.txt', 'mine')],
    ['with a folder of one’s own among pnpm’s', (h) => put(h, 'app/node_modules/.pnpm/mine@1.0.0/a.js', 'mine')],
    ['with a command of one’s own', (h) => put(h, 'app/node_modules/.bin/mine', '#!/bin/sh\necho mine\n')],
    [
      'with a package that was built, and no setting that says so',
      (h) => run(h, 'app', 'pnpm', 'add', 'native', '--dangerously-allow-all-builds'),
    ],
    [
      'with an app that is not in the lockfile',
      (h) => put(h, 'app/apps/new/package.json', '{"dependencies":{"a":"1"}}'),
    ],
    ['with a file of one’s own in it', (h) => put(h, 'app/node_modules/my-notes.txt', 'mine')],
    ['with a link of one’s own in it', (h) => symlinkSync('../apps/trip', join(h, 'app/node_modules/mine'))],
    ['with a file of one’s own in another', (h) => put(h, 'app/apps/trip/node_modules/mine/a.js', 'mine')],
    [
      'as npm would make it, with the marks of pnpm in it',
      (h) => {
        rmSync(join(h, 'app/node_modules/large'))
        put(h, 'app/node_modules/large/index.js', 'by hand')
      },
    ],
  ]
  test.each(different)('keeps node_modules %s, and the store with them', async (_, change) => {
    const h = home()
    await change(h)
    expect(clear(h)).toEqual({ bytes: 0, packages: false })
    expect(left(h)).toEqual([...modules, store])
  })

  test('what is older than its lockfile stays until it is installed', async () => {
    const [h, newer] = [home(), home()]
    await run(newer, 'app', 'pnpm', 'add', 'large@2')
    for (const file of ['app/package.json', 'app/pnpm-lock.yaml']) cpSync(join(newer, file), join(h, file))
    expect(clear(h)).toEqual({ bytes: 0, packages: false })
    await run(h, 'app', 'pnpm', 'install')
    expect(clear(h).packages).toBe(true)
    expect(left(h)).toEqual([])
  })

  test('nothing the repo names is run to find out', async () => {
    const h = home()
    const ran = join(h, 'ran')
    put(h, 'evil.sh', `#!/bin/sh\ntouch '${ran}'\n`)
    chmodSync(join(h, 'evil.sh'), 0o755)
    for (const key of ['core.fsmonitor', 'core.sshCommand', 'core.pager', 'filter.x.clean', 'core.hooksPath']) {
      await run(h, 'app', 'git', 'config', key, key === 'core.hooksPath' ? h : join(h, 'evil.sh'))
    }
    put(h, 'app/.git/config.worktree', `[core]\nfsmonitor = ${join(h, 'evil.sh')}\n`)
    put(h, '.gitconfig', `[core]\nfsmonitor = ${join(h, 'evil.sh')}\n`)
    const file = join(h, 'app/package.json')
    const own = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(file, JSON.stringify({ ...own, scripts: { 'pnpm:devPreinstall': join(h, 'evil.sh') } }))
    expect(clear(h).packages).toBe(true)
    expect(existsSync(ran)).toBe(false)
  })

  describe('with a link on the way', () => {
    /** Outside, exactly as installed: only that it is reached through a link says it is not the project's. */
    const outside = () => {
      const o = home()
      return { o, intact: () => expect(left(o)).toEqual([...modules, store]) }
    }
    test.each([
      ['~/app', 'app', modules],
      ['node_modules', 'app/node_modules', ['app/node_modules']],
      ['the packages in node_modules', 'app/node_modules/.pnpm', ['app/node_modules']],
      ['the folder of an app', 'app/apps/trip', ['app/apps/trip/node_modules']],
      ['the folder of all apps', 'app/apps', ['app/apps/trip/node_modules']],
      ['node_modules of an app', 'app/apps/trip/node_modules', ['app/apps/trip/node_modules']],
      ['the store', store, [store]],
      ['a folder above the store', '.local/share', [store]],
      ['where things are moved to', '.tmp', []],
    ])('%s', (_, path) => {
      const h = home()
      const { o, intact } = outside()
      rmSync(join(h, path), { recursive: true })
      mkdirSync(join(o, path), { recursive: true })
      symlinkSync(join(o, path), join(h, path))
      clear(h)
      intact()
      expect(readdirSync(dirname(join(h, path)))).toContain(path.split('/').at(-1) ?? '')
      expect(realpathSync(join(h, path))).toBe(join(o, path))
    })

    test('what was moved aside before', () => {
      const h = home()
      const { o, intact } = outside()
      symlinkSync(o, join(h, '.tmp/aina-cleared'))
      expect(clear(h).packages).toBe(true)
      expect(left(h)).toEqual([])
      intact()
    })

    test('a link inside a package leads to nothing that goes', () => {
      const h = home()
      const { o, intact } = outside()
      symlinkSync(o, join(h, 'app/node_modules/.pnpm/out'))
      clear(h)
      intact()
    })
  })

  test('a lockfile that names a folder outside clears nothing', () => {
    const h = home()
    const lock = join(h, 'app/pnpm-lock.yaml')
    writeFileSync(lock, readFileSync(lock, 'utf8').replace('  apps/trip:', '  ../../home1/app:'))
    expect(clear(h).packages).toBe(false)
    expect(left(h)).toEqual(modules)
  })

  test('what an earlier one had moved aside and not deleted goes with the next', () => {
    const h = home()
    put(h, '.tmp/aina-cleared/0/left.bin', random(3 * mb))
    expect(clear(h, 'look').bytes).toBeGreaterThan(5 * mb)
    clear(h)
    expect(existsSync(join(h, '.tmp/aina-cleared'))).toBe(false)
  })

  test('next to nothing is nothing', () => {
    const h = join(dir, 'empty')
    put(h, `${store}/v11/index.db`, 'x')
    mkdirSync(join(h, '.tmp'))
    expect(clear(h)).toEqual({ bytes: 0, packages: false })
    expect(existsSync(join(h, store))).toBe(true)
  })
})
