/** What a child can still do once it is locked in (confine.ts), tried in every kind of child there is. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  closeSync,
  constants,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { childEntries } from '../testing/child-entries'
import type { jobs as crowd } from '../testing/crowded-child'
import type { jobs } from '../testing/isolate-child'
import { startLiveServer, until } from '../testing/live-server'
import { withoutLocks } from '../testing/no-locks'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'
import type { attempts, Targets } from './attempts'
import { createIsolates } from './pool'

const src = join(import.meta.dir, '..')
const entry = join(src, 'testing/isolate-child.ts')
const pools: ReturnType<typeof createIsolates>[] = []
/** An emulated processor takes half a minute to load what a real one does in one second. */
const patience = 120_000
const pool = (limits: Parameters<typeof createIsolates>[0] = {}, trial?: string) => {
  const p = createIsolates({ startMs: patience, ...limits }, trial)
  pools.push(p)
  return p
}

const children = childEntries()

let here: ReturnType<typeof Bun.serve>
let targets: Targets
let called = 0
/** Kept, so that the server's own databases stay open while the children try. */
let w: World
beforeAll(async () => {
  w = createWorld()
  const ann = w.user('小安')
  const id = await w.createProject(ann)
  await w.ok(ann.session, 'timemachine.create_restore_point', { projectId: id, name: '測試' })
  const project = join(w.dir, 'projects', id)
  const key = join(w.dir, 'master.key')
  writeFileSync(key, 'secret', { mode: 0o600 })
  here = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch() {
      called += 1
      return new Response('ok')
    },
  })
  const linux = process.platform === 'linux'
  const own = [
    ...[key, join(w.dir, 'aina.db'), join(project, 'data.db'), join(project, 'log.db')],
    join(project, 'snapshots', 'points.db'),
  ]
  targets = {
    files: [
      ...[...own, join(src, 'main.ts'), '/etc/passwd'],
      ...(linux ? [`/proc/${process.pid}/environ`, `/proc/${process.pid}/maps`] : []),
    ],
    own,
    port: here.port ?? 0,
    pid: process.pid,
  }
})
afterAll(() => {
  for (const p of pools) p.stop()
  here.stop(true)
  w.close()
  cleanupTempDirs()
})

describe('out of reach for a child', () => {
  test('nothing of it is out of reach for a process that is not locked in', async () => {
    const script = `console.log(JSON.stringify((await import('./attempts')).attempts(JSON.parse(process.argv[1]))))`
    const child = Bun.spawnSync([process.execPath, '-e', script, JSON.stringify(targets)], { cwd: import.meta.dir })
    const files = [...targets.files.map((f) => `read ${f}`), ...targets.own.map((f) => `write ${f}`)]
    expect(JSON.parse(child.stdout.toString())).toEqual(
      expect.arrayContaining([...files, 'tcp', 'udp', 'spawn', 'signal']),
    )
  })

  test('all the kinds of children are tried below', () => {
    expect(children).toEqual([
      'account/avatar/child.ts',
      'apps/build-child.ts',
      'apps/drawing/child.ts',
      'exports/child.ts',
      'imports/child.ts',
      'isolate/trial-child.ts',
      'kinds/doc/markdown-child.ts',
      'kinds/files/smaller/child.ts',
      'kinds/sheet/engine-child.ts',
      'sql/child.ts',
    ])
  })

  for (const child of children) {
    test(`${child}: databases, restore points, keys, this process, the network, other programs`, async () => {
      const box = pool().isolate<{ attempts: typeof attempts }>({ entry: join(src, child), timeoutMs: patience })
      const before = called
      expect(await box.run('attempts', 'ann', targets)).toEqual({ ok: true, value: [] })
      expect(called).toBe(before)
    })
  }

  test('a child with more threads than one step of the list can jump over', async () => {
    const crowded = join(src, 'testing/crowded-child.ts')
    const box = pool().isolate<typeof crowd & { attempts: typeof attempts }>({ entry: crowded, timeoutMs: patience })
    const threads = await box.run('threads', 'ann', null)
    if (process.platform === 'linux') expect(threads.ok && threads.value).toBeGreaterThan(300)
    expect(await box.run('attempts', 'ann', targets)).toEqual({ ok: true, value: [] })
  })

  test('another child', async () => {
    const p = pool()
    const box = p.isolate<typeof jobs & { attempts: typeof attempts }>({ entry, timeoutMs: patience })
    const other = await box.run('spin', 'ben', 1)
    const r = await box.run('attempts', 'ann', { ...targets, pid: other.ok ? other.value : 0 })
    expect(p.processes()).toHaveLength(2)
    expect(r).toEqual({ ok: true, value: [] })
  })
})

describe('what is open already', () => {
  /** What a process has open, as the system names it: a path, or one end of a socket. */
  const openIn = (pid: number): string[] => {
    if (process.platform === 'linux')
      return readdirSync(`/proc/${pid}/fd`).flatMap((fd) => {
        try {
          return [readlinkSync(`/proc/${pid}/fd/${fd}`)]
        } catch {
          return []
        }
      })
    const said = Bun.spawnSync(['/usr/sbin/lsof', '-nP', '-a', '-p', String(pid), '-d', '0-999', '-F', 'n']).stdout
    return said
      .toString()
      .split('\n')
      .flatMap((l) => (l.startsWith('n') ? [l.slice(1)] : []))
  }

  test('a child is handed none of the databases, listeners and connections the server has open', async () => {
    const p = pool()
    const box = p.isolate<typeof jobs>({ entry, timeoutMs: patience })
    const waiting = await fetch(`http://127.0.0.1:${here.port}/`)
    await waiting.text()
    expect((await box.run('double', 'ann', 1)).ok).toBe(true)
    const mine = openIn(process.pid)
    const its = openIn(p.processes()[0] ?? 0)
    expect(mine.some((f) => f.endsWith('aina.db'))).toBe(true)
    expect(its.length).toBeGreaterThan(2)
    const stderr = process.platform === 'linux' ? readlinkSync('/proc/self/fd/2') : null
    const harmless = (f: string) => f === stderr || f === '/dev/null' || f.startsWith('anon_inode:')
    const both = its.filter((f) => mine.includes(f) && !harmless(f))
    expect(both.filter((f) => /socket:|\.db|:\d+$|^\/(tmp|private|var|data)/.test(f))).toEqual([])
    expect(its.filter((f) => targets.files.some((t) => f.endsWith(t)))).toEqual([])
  })

  test('the server keeps nothing open of children that are gone', async () => {
    const p = pool()
    const box = p.isolate<typeof jobs>({ entry, timeoutMs: patience })
    const [open, count] = [() => readdirSync('/dev/fd').length, 8]
    await box.run('double', 'ann', 1)
    p.stop()
    await Bun.sleep(100)
    const before = open()
    for (let i = 0; i < count; i++) {
      await box.run('double', 'ann', 1)
      p.stop()
    }
    await until(() => open() < before + count / 2)
  })
})

describe('files', () => {
  const dir = tempDir('aina-given')
  const [mine, other, out] = [join(dir, 'mine.txt'), join(dir, 'other.txt'), join(dir, 'out.txt')]
  writeFileSync(mine, '我的'.repeat(700_000))
  writeFileSync(other, 'other')
  const program = join(dir, 'program')
  mkdirSync(join(program, 'inside'), { recursive: true })
  mkdirSync(join(dir, 'program-not'))
  writeFileSync(join(program, 'inside', 'a.js'), 'a')
  writeFileSync(join(dir, 'program-not', 'b.js'), 'b')
  symlinkSync(other, join(program, 'link.js'))
  const box = (folders?: string[]) =>
    pool().isolate<typeof jobs>({ entry, timeoutMs: patience, ...(folders && { folders }) })

  test('a job reads the ones named with it and no others, whatever the job before it had', async () => {
    const b = box()
    const whole = readFileSync(mine, 'utf8')
    expect(await b.run('read', 'ann', [mine], { read: [mine] })).toEqual({ ok: true, value: [whole] })
    const asked = [mine, other, dir, `${mine}/../other.txt`, join(src, 'main.ts')]
    expect(await b.run('read', 'ann', asked)).toEqual({ ok: true, value: asked.map(() => null) })
    expect(await b.run('read', 'ann', asked, { read: [other] })).toMatchObject({
      value: [null, 'other', null, null, null],
    })
  })

  test('folders of the program are read, and nothing beside them or behind a link', async () => {
    const asked = [
      ...[join(program, 'inside/a.js'), join(program, 'link.js'), join(dir, 'program-not/b.js')],
      ...[join(program, '../other.txt'), other, program],
    ]
    expect(await box([program]).run('read', 'ann', asked)).toMatchObject({
      value: ['a', null, null, null, null, null],
    })
  })

  test('modules are found inside the folders only', async () => {
    const real =
      readFileSync(join(program, 'inside/a.js'), 'utf8') && Bun.resolveSync('./a.js', join(program, 'inside'))
    const asked: [string, string][] = [
      ['./a.js', join(program, 'inside')],
      ['../../other.txt', join(program, 'inside')],
      [other, join(program, 'inside')],
      ['node:fs', join(program, 'inside')],
      ['./other.txt', dir],
    ]
    const r = await box([program]).run('resolve', 'ann', asked)
    expect(r.ok && r.value[0]?.endsWith('/program/inside/a.js')).toBe(true)
    expect(real).toContain('a.js')
    expect(r.ok && r.value.slice(1)).toEqual([null, null, null, null])
  })

  test('a job writes its one file, and none when it was given none', async () => {
    const b = box()
    const text = '寫'.repeat(900_000)
    expect(await b.run('write', 'ann', text, { write: out })).toMatchObject({ ok: true })
    expect(readFileSync(out, 'utf8') === text).toBe(true)
    expect(await b.run('write', 'ann', '', { write: out })).toMatchObject({ ok: true })
    expect(readFileSync(out, 'utf8')).toBe('')
    expect(await b.run('write', 'ann', 'x')).toEqual({ ok: false, why: 'failed' })
  })
})

describe('a child that was broken into', () => {
  const big = join(tempDir('aina-big'), 'big')
  writeFileSync(big, Buffer.alloc(5_000_000))

  test('meets nobody else: it works for one owner only', async () => {
    const box = pool().isolate<typeof jobs>({ entry, timeoutMs: patience })
    const who = async (owner: string) => {
      const r = await box.run('spin', owner, 1)
      return r.ok ? r.value : null
    }
    const [ann, ben] = [await who('ann'), await who('ben')]
    expect(ann).not.toBe(ben)
    expect(await who('ann')).toBe(ann)
    expect(await who('ben')).toBe(ben)
  })

  test('is ended when it says what no child says, or talks without being asked', async () => {
    for (const say of ['garbage', 'huge', 'unasked', 'flood', 'open'] as const) {
      const p = pool()
      const box = p.isolate<typeof jobs>({ entry, timeoutMs: patience, maxBytes: 2_000_000 })
      const r = await box.run('misbehave', 'ann', { how: say, path: big }, { read: [big] })
      expect({ say, ok: r.ok && say !== 'unasked' }).toEqual({ say, ok: false })
      await until(() => p.processes().length === 0)
      expect(await box.run('double', 'ann', 2)).toEqual({ ok: true, value: 4 })
    }
  })

  // Only Linux shows one process what another uses.
  test.if(process.platform === 'linux')(
    'is ended from outside when it holds too much or goes on after its job',
    async () => {
      const p = pool({ lookMs: 100 })
      const unwatched = join(src, 'testing/unwatched-child.ts')
      const box = p.isolate<typeof jobs>({ entry: unwatched, timeoutMs: patience, maxMemoryMb: 400 })
      expect(await box.run('hold', 'ann', 1)).toMatchObject({ ok: true })
      const [first] = p.processes()
      await Bun.sleep(1_000)
      expect(p.processes()).toEqual([first ?? 0])
      await box.run('hold', 'ann', 500)
      await until(() => p.processes().length === 0)
      expect(await box.run('lingers', 'ann', null)).toMatchObject({ ok: true })
      expect(p.processes()).toHaveLength(1)
      await until(() => p.processes().length === 0, patience)
    },
  )

  test('leaves no file open when it ends before it has the one it asked for', async () => {
    const out = join(tempDir('aina-late'), 'out')
    Bun.spawnSync(['mkfifo', out])
    const box = pool({ lookMs: 60_000 }).isolate<typeof jobs>({ entry, timeoutMs: 300 })
    await box.run('double', 'ann', 1)
    const before = readdirSync('/dev/fd').length
    // One end of a pipe opens when the other does.
    expect(await box.run('write', 'ann', 'x', { write: out })).toEqual({ ok: false, why: 'timeout' })
    const reader = openSync(out, constants.O_RDONLY | constants.O_NONBLOCK)
    await Bun.sleep(300)
    closeSync(reader)
    await until(() => readdirSync('/dev/fd').length <= before)
  })

  test('unused ones do not pile up over many owners', async () => {
    const p = pool({ idle: 2 })
    const box = p.isolate<typeof jobs>({ entry, timeoutMs: patience })
    for (const owner of ['a', 'b', 'c', 'd']) await box.run('double', owner, 1)
    expect(p.processes()).toHaveLength(2)
  })
})

describe('where children cannot be locked in', () => {
  test('no job runs when one child says so, or when the trial shows that a lock does not hold', async () => {
    for (const [name, why] of [
      ['open', 'no_seccomp'],
      ['leaky', 'leak'],
    ] as const) {
      const p = pool({}, join(src, `testing/${name}-child.ts`))
      const box = p.isolate<typeof jobs>({ entry, timeoutMs: patience })
      expect(await box.run('double', 'ann', 1)).toEqual({ ok: false, why: 'unconfined' })
      expect(await p.check()).toMatchObject({ why })
      expect(p.processes()).toEqual([])
    }
  })

  // No system call on macOS can be made to say so.
  test.if(process.platform === 'linux')(
    'no job runs in a child whose own locks do not hold, whatever the trial found',
    () => {
      const command = withoutLocks([process.execPath, join(src, 'testing/unheld-world.ts')], 'pretended')
      const run = Bun.spawnSync(command, { stderr: 'pipe' })
      expect(JSON.parse(run.stdout.toString())).toEqual({ trial: null, job: { ok: false, why: 'unconfined' } })
      expect(run.stderr.toString()).toContain('還是做得到這些事')
    },
  )

  test('Aina starts and serves, and its log says what is off, why, and what to do', async () => {
    const dir = tempDir('aina-open')
    const live = await startLiveServer(dir, {}, withoutLocks)
    try {
      expect((await fetch(`${live.base}/healthz`)).status).toBe(200)
      await until(
        () =>
          live.log().includes('已停用匯入、匯出、APP 建置、SQL、公式計算、文件的 Markdown、換頭貼、圖片縮圖和 HEIC'),
        60_000,
      )
      expect(live.log()).toContain(process.platform === 'linux' ? '容器不准子程序' : 'macOS 不讓子程序進入沙盒')
    } finally {
      live.proc.kill()
      await live.proc.exited
    }
  })

  test('every feature that needs a child says so, does nothing, and the rest works', async () => {
    const command = withoutLocks([process.execPath, join(src, 'testing/closed-world.ts')])
    const run = Bun.spawnSync(command, { stderr: 'pipe' })
    const last = run.stdout.toString().trim().split('\n').at(-1) ?? ''
    const { answers, left, asked, kept } = JSON.parse(last) as {
      answers: Record<string, string>
      left: number
      asked: string[]
      kept: string[]
    }
    const { tree, ...needing } = answers
    expect(tree).toBe('ok')
    for (const [what, said] of Object.entries(needing)) expect(`${what}: ${said}`).toContain('關不住處理檔案')
    expect(Object.keys(needing)).toHaveLength(7)
    expect(left).toBe(0)
    // The app that was built uses a package from npm: nothing was asked for it, and nothing of it is here.
    expect({ asked, kept }).toEqual({ asked: [], kept: [] })
  })
})
