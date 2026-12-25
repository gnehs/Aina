/**
 * What the terminal program itself keeps count of: who is let in, room for files, the rules, answers it
 * does not trust. The place here is an ordinary folder that keeps nothing apart, so this runs anywhere.
 * What keeps projects apart is in host.test.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Env } from '../programs/config'
import { processes } from '../programs/processes'
import { failure, idOf, limited, none, someone, toolsFor } from '../testing/terminal'
import { hostConfig } from './config'
import { type HostConfig, startHost } from './host'
import { createLink } from './link'
import type { Limits, Rules } from './protocol'
import { type Exit, familyOf, folderKb, type Place, type Sandbox } from './sandbox'

const [A, B] = [idOf(1), idOf(2)]
const mb = 1024 * 1024

const stops: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop()
})

type Over = Partial<HostConfig> & {
  limits?: Partial<Limits>
  minFreeMb?: number
  sandbox?: Partial<Sandbox>
  env?: Env
  /** What aina says as it connects. */
  origins?: string
}
const elsewhere = 'http://192.0.2.77'
async function started({ limits, minFreeMb, env, origins = elsewhere, sandbox: other, ...over }: Over = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aina-host-')))
  const workspaces = join(dir, 'workspaces')
  mkdirSync(workspaces)
  const usual = limited(
    hostConfig({ AINA_ORIGIN: 'http://aina.test:3000', ...env }, { workspaces, socket: join(dir, 's.sock'), self: [] }),
    limits,
    minFreeMb,
  )
  const config: HostConfig = {
    ...usual,
    self: [process.execPath, join(import.meta.dir, 'main.ts')],
    runtime: join(dir, 'run'),
    ...over,
  }
  const opened: string[] = []
  const exits = new Map<string, Exit>()
  const places = new Map<string, Place>()
  const rechecked: string[] = []
  /** What `open` waits for, and what the disk says it holds. */
  const hold = { open: async (): Promise<void> => undefined, kb: null as (() => Promise<number>) | null }
  const sandbox: Sandbox = {
    kind: 'linux',
    check: async () => null,
    projects: () => readdirSync(workspaces),
    async open(project, exit) {
      opened.push(project)
      exits.set(project, exit)
      await hold.open()
      const home = join(workspaces, project)
      mkdirSync(home, { recursive: true })
      const roots = new Set<number>()
      const own = () => {
        const all = processes().map((p) => ({ ...p, memoryKb: p.residentKb }))
        return familyOf(roots, all).filter((p) => p.pid !== process.pid)
      }
      const place: Place = {
        home,
        dev: { socket: join(dir, `${project}.dev`), port: 1 },
        env: { PATH: process.env.PATH ?? '', HOME: home },
        enter: async (argv, within) => ({ argv, ...within }),
        diskKb: () => hold.kb?.() ?? folderKb('/usr/bin/du', home, { cwd: '/', env: {} }),
        started: ({ pid }) => roots.add(pid),
        script(name, text) {
          writeFileSync(join(dir, name), text)
          return join(dir, name)
        },
        dropScript: (name) => rmSync(join(dir, name), { force: true }),
        processes: own,
        keeper: () => null,
        recheck: async () => void rechecked.push(project),
        async close() {
          for (const p of own()) process.kill(p.pid, 'SIGKILL')
        },
      }
      places.set(project, place)
      return place
    },
    sizeKb: async () => 0,
    within: () => null,
    end: async () => true,
    async remove(project) {
      rmSync(join(workspaces, project), { recursive: true, force: true })
      return true
    },
    kill: () => undefined,
    ...other,
  }
  const logged: string[] = []
  const host = await startHost(config, sandbox, (m) => logged.push(m))
  const told = () => ({ set: {}, origins })
  const connected = () =>
    createLink({ socket: config.socket, ownSocket: '', workspaces: '', told, env: {} }, () => undefined)
  const link = connected()
  stops.push(async () => {
    await link.stop()
    await host.stop()
    rmSync(dir, { recursive: true, force: true })
  })
  /** What still runs in its folder's place. */
  const left = (project: string) => places.get(project)?.processes() ?? []
  const home = (project: string) => join(workspaces, project)
  return { link, ask: link.ask, connected, ...toolsFor(link), hold, opened, exits, rechecked, logged, left, home, dir }
}

async function refusesAll(t: Awaited<ReturnType<typeof started>>) {
  const asked = [
    t.begin(A, 'true'),
    t.ask('shell', { project: A, ...someone, cols: 80, rows: 24, rules: none, rulesAt: 0 }),
    t.ask('checkout', { project: A, ...someone, head: null, rules: none, rulesAt: 0 }),
    t.ask('read_file', { project: A, path: 'a', offset: 0, max: 9 }),
    t.ask('write_file', { project: A, path: 'a' }, Buffer.from('x')),
    t.ask('put_start', { project: A, path: 'a', size: 1 }),
    t.ask('take_start', { project: A, path: 'a' }),
  ]
  expect(await Promise.all(asked.map(failure))).toEqual(asked.map(() => 'not_ready'))
  // Nor is a door to its repositories left open.
  expect(existsSync(join(t.dir, 'run')) ? readdirSync(join(t.dir, 'run')) : []).toEqual([])
}

test('without a passed check nothing is started, for nobody', async () => {
  for (const problem of ['no_users', 'no_network', 'not_apart', 'missing_tools', 'system'] as const) {
    const t = await started({ sandbox: { check: async () => ({ problem, detail: 'why' }) } })
    mkdirSync(t.home(B))
    expect((await t.ask('hello', {})).value).toMatchObject({ problem, detail: 'why' })
    await refusesAll(t)
    expect((await t.ask('keep', { projects: [] })).value.deleted).toBe(0)
    expect(existsSync(t.home(B))).toBe(true)
    expect(t.opened).toEqual([])
  }
})

test('without an address of Aina’s nothing is started, for nobody', async () => {
  const t = await started({ env: { AINA_ORIGIN: '' }, origins: '' })
  expect((await t.ask('hello', {})).value).toMatchObject({ problem: 'no_address' })
  await refusesAll(t)
  expect(t.opened).toEqual([])
})

test('told later where Aina is, it is offered from then on, and the log says so once', async () => {
  const t = await started({ env: { AINA_ORIGIN: '' }, origins: '' })
  const problemNow = async (origins: string) => {
    await t.ask('configure', { set: {}, origins })
    return (await t.ask('hello', {})).value.problem
  }
  const said = () => t.logged.map((l) => l.match(/ready|not offered, \w+/)?.[0])
  expect(said()).toEqual(['not offered, no_address'])
  expect(await problemNow(elsewhere)).toBeNull()
  expect(await problemNow('http://192.0.2.78')).toBeNull()
  expect(said()).toEqual(['not offered, no_address', 'ready'])
  expect(await failure(t.begin(A, 'true'))).toBe('ok')
  // One that cannot be read is not passed over, though the others can.
  await t.ask('stop_project', { project: A })
  expect(await problemNow(`${elsewhere},aina.test:3000`)).toBe('no_address')
  await refusesAll(t)
  expect(said().slice(2)).toEqual(['not offered, no_address'])
})

test('one address in its own settings that cannot be read, and what aina says does not make up for it', async () => {
  const t = await started({ env: { AINA_ORIGIN: 'https://aina.test,nas:3000' } })
  expect((await t.ask('hello', {})).value).toMatchObject({ problem: 'no_address' })
  await refusesAll(t)
})

describe('commands at once', () => {
  test('those that arrive together are counted together, and a place is free again when one ends or fails', async () => {
    const t = await started({ limits: { commands: 4 } })
    const together = () => Promise.all(Array.from({ length: 9 }, () => failure(t.begin(A, 'sleep 30'))))
    const said = await together()
    expect(said.filter((s) => s === 'ok').length).toBe(4)
    expect(said.filter((s) => s === 'busy').length).toBe(5)
    await t.ask('stop_project', { project: A })
    expect((await together()).filter((s) => s === 'ok').length).toBe(4)
  })

  test('one on its way in while everything is stopped does not start after it', async () => {
    const t = await started()
    t.hold.open = () => Bun.sleep(50)
    const early = failure(t.begin(A, 'sleep 30'))
    await t.ask('stop_project', { project: A })
    expect(await early).toBe('stopped')
    expect(t.left(A)).toEqual([])
    expect(await failure(t.begin(A, 'true'))).toBe('ok')
  })

  test('one that could not be started does not keep its place', async () => {
    const t = await started({ limits: { commands: 1 } })
    t.hold.open = () => Promise.reject(new Error('no place'))
    for (let i = 0; i < 3; i++) expect(await failure(t.begin(A, 'true'))).toBe('not_ready')
    t.hold.open = async () => undefined
    expect((await t.sh(A, 'echo fine')).out).toBe('fine')
  })

  test('no command gets longer than the most there is, whatever is asked', async () => {
    const t = await started({ limits: { maxMinutes: 0.01, defaultMinutes: 0.005 } })
    const id = await t.begin(A, 'sleep 30', none, 600)
    expect((await t.ended(A, id)).end?.why).toBe('timeout')
  })
})

describe('room for files', () => {
  const put = async (t: Awaited<ReturnType<typeof started>>, path: string, bytes: number) => {
    const { value } = await t.ask('put_start', { project: A, path, size: bytes })
    await t.ask('put_piece', value, Buffer.alloc(bytes, 1))
    await t.ask('put_end', value)
  }

  test('a file from a tool or from the library does not pass the limit, and fits again after cleaning up', async () => {
    const t = await started({ limits: { diskMb: 10 } })
    const write = (path: string, bytes: number) =>
      failure(t.ask('write_file', { project: A, path }, Buffer.alloc(bytes, 1)))
    expect(await write('a', 4 * mb)).toBe('ok')
    expect(await failure(put(t, 'b', 4 * mb))).toBe('ok')
    // Each fits by itself. Nothing had time to be measured in between.
    expect(await write('c', 4 * mb)).toBe('disk_full')
    expect(await failure(put(t, 'd', 4 * mb))).toBe('disk_full')
    expect(
      readdirSync(t.home(A))
        .filter((n) => !n.startsWith('.'))
        .sort(),
    ).toEqual(['a', 'b'])
    expect((await t.sh(A, 'rm a')).code).toBe(0)
    expect(await write('c', 4 * mb)).toBe('ok')
  })

  test('two that come at once are not both let in to the same room', async () => {
    const t = await started({ limits: { diskMb: 10 } })
    const starts = ['a', 'b', 'c'].map((path) => failure(t.ask('put_start', { project: A, path, size: 6 * mb })))
    expect((await Promise.all(starts)).sort()).toEqual(['disk_full', 'disk_full', 'ok'])
  })

  test('nothing comes in when the disk itself has too little left', async () => {
    const t = await started({ minFreeMb: 1e12 })
    expect(await failure(t.ask('write_file', { project: A, path: 'a' }, Buffer.from('x')))).toBe('disk_full')
    expect(await failure(t.ask('put_start', { project: A, path: 'a', size: 1 }))).toBe('disk_full')
  })

  test('no more comes in than was announced', async () => {
    const t = await started()
    const { value } = await t.ask('put_start', { project: A, path: 'a', size: 10 })
    expect(await failure(t.ask('put_piece', value, Buffer.alloc(11)))).toBe('internal')
    await t.ask('drop_transfer', value)
    expect(existsSync(join(t.home(A), 'a'))).toBe(false)
  })

  test('a measurement that failed is made again', async () => {
    const t = await started({ limits: { diskMb: 10 } })
    t.hold.kb = () => Promise.reject(new Error('no du'))
    const write = () => failure(t.ask('write_file', { project: A, path: 'a' }, Buffer.from('x')))
    // Not knowing what the folder holds, nothing is let in.
    expect(await write()).toBe('internal')
    t.hold.kb = async () => 5
    expect(await write()).toBe('ok')
    t.hold.kb = async () => 11 * 1024
    expect(await failure(t.ask('put_start', { project: A, path: 'b', size: 6 * mb }))).toBe('ok')
    expect(await failure(t.ask('put_start', { project: A, path: 'c', size: 6 * mb }))).toBe('disk_full')
  })

  test('a lower limit counts for a project only once its place is opened again, for what comes in too', async () => {
    const t = await started()
    t.hold.kb = async () => 150 * 1024
    const put = () => failure(t.ask('put_start', { project: A, path: 'a', size: 1 }))
    const id = await t.begin(A, 'sleep 60')
    await t.ask('configure', { set: { 'terminal.disk_mb': '100' }, origins: 'http://192.0.2.77' })
    expect(await put()).toBe('ok')
    await t.ask('stop_project', { project: A })
    expect((await t.ended(A, id)).end?.why).toBe('stopped')
    expect(await put()).toBe('disk_full')
  })

  test('growing on past the limit ends what runs, and says why', async () => {
    const t = await started({ limits: { diskMb: 10 } })
    let kb = 1024
    t.hold.kb = async () => {
      kb += 6 * 1024
      return kb
    }
    const id = await t.begin(A, 'sleep 60')
    // The first measurement finds 7 MB. This asks for more than fits, so it measures again: 13 MB.
    await failure(t.ask('put_start', { project: A, path: 'a', size: 1 }))
    await failure(t.ask('put_start', { project: A, path: 'a', size: 9 * mb }))
    expect((await t.ended(A, id)).end?.why).toBe('disk')
  })
})

describe('the rules', () => {
  const site = (host: string): Rules => ({ sites: [host], opened: [] })
  const may = (exit: Exit | undefined, host: string) => exit?.policy.byName({ host, port: 443 }) === null

  test('taken away while the project’s place is only being opened, they stay taken away', async () => {
    const t = await started()
    const opening = Promise.withResolvers<void>()
    t.hold.open = () => opening.promise
    const run = t.ask('run', {
      project: A,
      text: 'sleep 9',
      ...someone,
      minutes: null,
      rules: site('a.test'),
      rulesAt: 1,
    })
    while (!t.opened.length) await Bun.sleep(5)
    expect(may(t.exits.get(A), 'a.test')).toBe(true)
    const taken = t.ask('rules', { project: A, rules: none, rulesAt: 2 })
    while (may(t.exits.get(A), 'a.test')) await Bun.sleep(5)
    opening.resolve()
    await Promise.all([run, taken])
    expect(may(t.exits.get(A), 'a.test')).toBe(false)
    expect(t.rechecked).toContain(A)
  })

  test('an older reading that arrives later changes nothing, and the next aina counts from the beginning', async () => {
    const t = await started()
    const run = (link: typeof t.link, rules: Rules, rulesAt: number) =>
      link.ask('run', { project: A, text: 'true', ...someone, minutes: null, rules, rulesAt })
    await run(t.link, site('new.test'), 7)
    await run(t.link, site('old.test'), 6)
    expect(['new.test', 'old.test'].map((h) => may(t.exits.get(A), h))).toEqual([true, false])
    await t.link.stop()
    const next = t.connected()
    stops.push(() => next.stop())
    while ((await failure(next.ask('hello', {}))) !== 'ok') await Bun.sleep(5)
    await run(next, site('other.test'), 1)
    expect(['new.test', 'other.test'].map((h) => may(t.exits.get(A), h))).toEqual([false, true])
  })

  test('they hold also for a request that is refused', async () => {
    const t = await started({ limits: { commands: 1 } })
    await t.begin(A, 'sleep 30', site('a.test'))
    expect(await failure(t.begin(A, 'true', none))).toBe('busy')
    expect(may(t.exits.get(A), 'a.test')).toBe(false)
    expect(t.rechecked).toContain(A)
  })
})

describe('the file helper is not trusted', () => {
  /** In place of the helper: `script` gets what it was asked on stdin. */
  const helper = (script: string, over: Over = {}) => started({ self: ['/bin/sh', '-c', script], ...over })
  const ask = (t: Awaited<ReturnType<typeof started>>) =>
    Promise.all([
      failure(t.ask('read_file', { project: A, path: 'a', offset: 0, max: 9 })),
      failure(t.ask('take_start', { project: A, path: 'a' })),
      failure(t.ask('write_file', { project: A, path: 'a' }, Buffer.from('x'))),
    ])

  test.each([
    ['a line without end', 'yes aaaaaaaa | tr -d "\\n"'],
    ['a line that is too long', 'head -c 100000 /dev/zero | tr "\\0" a; echo; sleep 9'],
    ['no JSON', 'echo hello; sleep 9'],
    ['no size', `echo '{"ok":true,"path":"~/a"}'; sleep 9`],
    ['a size that is none', `echo '{"ok":true,"path":"~/a","size":-1}'; sleep 9`],
    ['a path outside', `echo '{"ok":true,"path":"/etc/passwd","size":1}'; sleep 9`],
    ['a refusal nobody knows', `echo '{"ok":false,"code":"constructor","detail":""}'; sleep 9`],
  ])('%s is refused', async (_, script) => {
    const t = await helper(script)
    expect(await ask(t)).toEqual(['internal', 'internal', 'internal'])
    while (t.left(A).length) await Bun.sleep(10)
    expect((await t.ask('hello', {})).value.problem).toBeNull()
  })

  test('saying nothing ends in time, also when something else holds the pipe open', async () => {
    const t = await helper('sleep 5 & sleep 5', { fileJobMs: 200 })
    expect(await ask(t)).toEqual(['timeout', 'timeout', 'timeout'])
  })

  test('the project’s own settings for Bun do not reach it', async () => {
    const t = await started()
    const mark = join(t.dir, 'mark')
    mkdirSync(t.home(A))
    writeFileSync(join(t.home(A), 'bunfig.toml'), 'preload = ["./first.ts"]\n')
    writeFileSync(join(t.home(A), 'first.ts'), `require('node:fs').writeFileSync(${JSON.stringify(mark)}, 'ran')\n`)
    expect((await t.ask('write_file', { project: A, path: 'a' }, Buffer.from('x'))).value.path).toBe('~/a')
    expect(existsSync(mark)).toBe(false)
  })
})
