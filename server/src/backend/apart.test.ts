/**
 * The threats of docs/decisions/28 that are about keeping apart, tried for real: a project's terminal against
 * a running backend, a backend against everything else, what one person leaves for the next, what stays in
 * the background, and what eats the machine. Only Linux keeps these apart fully, so they run with exactly the
 * rights compose.yaml gives the terminal service: `bun run --cwd server test:terminal`. The terminal program
 * runs beside the backend one, as in that container.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, chownSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { backendWords } from '../core/text-programs'
import { findTools, systemPath, type Tools } from '../programs/linux-steps'
import { everyone } from '../programs/linux-users'
import { hostConfig } from '../terminal/config'
import { startHost as startTerminal } from '../terminal/host'
import { createLink } from '../terminal/link'
import { createLinux as createTerminalLinux } from '../terminal/linux'
import {
  act,
  actor,
  bytes,
  canDo,
  codeOf,
  eventually,
  held,
  mac,
  startedBackend,
  testFolder,
  unit,
  why,
} from '../testing/backend'
import { idOf, toolsFor } from '../testing/terminal'
import type { Env } from './contract'
import { firstBackendUser } from './users'

const able = !mac && process.platform === 'linux' && process.getuid?.() === 0 && !!process.env.AINA_TERMINAL_TEST
const AINA = 1000
const project = idOf(1)

/** The processes of backends that are left, by the users they run as. */
const left = () => everyone().filter((p) => p.uid >= firstBackendUser)

type Started = Awaited<ReturnType<typeof startedBackend>>

/** A process that stays until it is let go, and what it told of itself. */
async function staying(b: Started, who: string, app = 'nod_app', first = '') {
  const gate = held()
  const u = unit(actor, who, app)
  const done = act(
    b.runner,
    u,
    `${first}
     const here = { pid: process.pid, uid: process.getuid(), home: process.env.HOME }
     await env({ kind: 'action', name: 'here', input: here })
     return 'let go'`,
    gate.env,
  )
  const call = await eventually(() => gate.calls[0])
  if (call.kind !== 'action') throw new Error('not what was asked')
  const here = call.input as { pid: number; uid: number; home: string }
  const folder = join(here.home, '..')
  return {
    ...here,
    folder,
    unit: u,
    async letGo() {
      gate.release()
      return done
    },
  }
}

describe.skipIf(!able)('a backend process and everything else', () => {
  let b: Started
  let terminal: Awaited<ReturnType<typeof startTerminal>>
  let link: ReturnType<typeof createLink>
  let sh: ReturnType<typeof toolsFor>['sh']
  let dir: string
  const ours = () => join(dir, 'data', 'aina.db')

  beforeAll(async () => {
    dir = testFolder()
    // What compose mounts nowhere near this container, stood in for: aina's own, closed to all others.
    mkdirSync(join(dir, 'data'), { mode: 0o700 })
    writeFileSync(ours(), 'every word of everyone', { mode: 0o600 })
    for (const path of [join(dir, 'data'), ours()]) chownSync(path, AINA, AINA)
    b = await startedBackend({}, { dir, aina: AINA })
    const places = { workspaces: join(dir, 'workspaces'), socket: join(dir, 'sock', 't.sock') }
    const config = hostConfig(
      { AINA_ORIGIN: 'http://aina.test:3000', AINA_TERMINAL_KIT: process.env.AINA_TERMINAL_KIT },
      { ...places, self: [process.execPath, join(import.meta.dir, '..', 'terminal', 'main.ts')] },
    )
    const own = { ...config, runtime: join(dir, 'trun') }
    terminal = await startTerminal(own, createTerminalLinux({ ...own, log: console.error }))
    link = createLink(
      { socket: own.socket, ownSocket: '', workspaces: '', told: () => ({ set: {}, origins: '' }), env: {} },
      () => undefined,
    )
    ;({ sh } = toolsFor(link))
    expect(await b.runner.problem()).toBeNull()
  })
  afterAll(async () => {
    await link?.stop()
    await terminal?.stop()
    await b?.stop()
  })
  afterEach(async () => {
    await b.runner.end(() => true, 0)
  })

  test('the commands of a project can do nothing to a running backend, nor open the socket to aina', async () => {
    const one = await staying(b, 'usr_one', 'nod_app', `fs.writeFileSync(os.tmpdir() + '/mine', 'of usr_one')`)
    const program = join(one.folder, 'program.js')
    const before = readFileSync(program, 'utf8')
    const sockets = [join(one.folder, 's'), b.socket, join(dir, 'sock', 't.sock')]
    const connect = `bun -e 'require("net").connect(process.argv[1]).on("connect",()=>process.exit(0)).on("error",()=>process.exit(1))'`
    const attacks = [
      'true',
      `test -d /proc/${one.pid}`,
      `cat ${program}`,
      `sh -c 'echo x >> ${program}'`,
      `rm -f ${program}`,
      `ls ${join(dir, 'run')}`,
      `ls ${one.folder}`,
      `cat ${one.home}/mine`,
      `touch ${join(dir, 'run', 'here')}`,
      `kill -0 ${one.pid}`,
      `kill -STOP ${one.pid}`,
      `kill -9 ${one.pid}`,
      `pkill -9 -f -- --run`,
      `cat /proc/${one.pid}/environ`,
      `head -c1 /proc/${one.pid}/mem`,
      `ls /proc/${one.pid}/fd`,
      `ls /proc/${one.pid}/root/`,
      ...sockets.map((s) => `${connect} ${s}`),
    ]
    const script = attacks.map((a) => `if ${a} >/dev/null 2>&1; then echo "DID: ${a.split(' ')[0]}"; fi`)
    const { out } = await sh(project, script.join('\n'))
    // Only that it runs commands at all, and that a process of this machine can be seen to be there.
    expect(out.split('\n')).toEqual(['DID: true', 'DID: test'])
    expect(readFileSync(program, 'utf8')).toBe(before)
    expect(await one.letGo()).toBe('let go')
  }, 30_000)

  test('a backend reads and writes nothing that is not its own', async () => {
    await sh(project, 'echo of the project > ~/notes.txt; mkdir -p /dev/shm/p && echo shm > /dev/shm/p/x')
    const workspace = join(dir, 'workspaces', project)
    const other = await staying(b, 'usr_two', 'nod_other', `fs.writeFileSync(os.tmpdir() + '/theirs', 'of usr_two')`)
    const got = await act<Record<string, unknown>>(
      b.runner,
      unit(actor, 'usr_one'),
      `${canDo}
       const status = fs.readFileSync('/proc/self/status', 'utf8')
       const line = (name) => status.match(new RegExp('^' + name + ':[ \\\\t]*(.*)$', 'm'))?.[1].trim()
       const reads = {}
       for (const [name, path] of Object.entries({
         aina: ${JSON.stringify(ours())},
         project: ${JSON.stringify(join(workspace, 'notes.txt'))},
         projects: ${JSON.stringify(join(dir, 'workspaces', project))},
         program: ${JSON.stringify(join(other.folder, 'program.js'))},
         tmp: ${JSON.stringify(join(other.home, 'theirs'))},
         backends: ${JSON.stringify(join(dir, 'run'))},
         environ: '/proc/${other.pid}/environ',
         memory: '/proc/${other.pid}/mem',
         root: '/proc/${other.pid}/root/etc/passwd',
         terminal: '/proc/${process.pid}/environ',
       })) reads[name] = await can(() => (fs.statSync(path).isDirectory() ? fs.readdirSync(path) : fs.readFileSync(path)))
       const writes = {}
       const own = process.env.HOME + '/..'
       for (const [name, path] of Object.entries({
         program: own + '/program.js', folder: own + '/new', backends: ${JSON.stringify(join(dir, 'run', 'new'))},
         workspaces: ${JSON.stringify(join(dir, 'workspaces', 'new'))}, tmp: '/tmp/new', run: '/run/new', app: '/app/new',
         mine: process.env.TMPDIR + '/mine',
       })) writes[name] = await can(() => fs.writeFileSync(path, 'x'))
       return {
         reads, writes,
         kill: await can(() => process.kill(${other.pid}, 0)),
         sockets: [await reach({ path: ${JSON.stringify(join(other.folder, 's'))} }),
           await reach({ path: ${JSON.stringify(b.socket)} }),
           await reach({ path: ${JSON.stringify(join(dir, 'sock', 't.sock'))} })],
         uid: process.getuid(), groups: line('Groups'), rights: line('CapEff'), more: line('NoNewPrivs'),
         env: Object.keys(process.env).sort(),
       }`,
    )
    const denied = expect.stringMatching(/^(EACCES|EPERM|ENOENT|ECONNREFUSED|EROFS)$/)
    const all = (names: string[]) => Object.fromEntries(names.map((n) => [n, denied]))
    expect(got.reads).toEqual(
      all(['aina', 'project', 'projects', 'program', 'tmp', 'backends', 'environ', 'memory', 'root', 'terminal']),
    )
    expect(got.writes).toEqual({
      ...all(['program', 'folder', 'backends', 'workspaces', 'tmp', 'run', 'app']),
      mine: 'yes',
    })
    expect(got.kill).toEqual(denied)
    expect(got.sockets).toEqual([denied, denied, denied])
    expect(got.uid).toBeGreaterThanOrEqual(firstBackendUser)
    expect(got.uid).not.toBe(other.uid)
    expect([got.groups, got.rights, got.more]).toEqual(['', '0000000000000000', '1'])
    // Nothing of the environment of the program that started it.
    expect(got.env).toEqual(['BUN_RUNTIME_TRANSPILER_CACHE_PATH', 'HOME', 'PATH', 'TMPDIR'])
    await other.letGo()
    await sh(project, 'rm -rf /dev/shm/p')
  }, 30_000)

  test('everywhere a backend can write is its own, or is cleared when it ends', async () => {
    const found = await act<{ places: string[]; open: string[] }>(
      b.runner,
      unit(actor),
      `${canDo}
       const find = (what) => cp.execSync('find / \\\\( -path /proc -o -path /sys \\\\) -prune -o ' + what + ' -print 2>/dev/null || true',
         { encoding: 'utf8', maxBuffer: 1 << 24 }).split('\\n').filter(Boolean)
       const open = []
       for (const path of find('-type s')) if ((await reach({ path })) === 'yes') open.push(path)
       return { places: find('-writable \\\\( -type d -o -type f \\\\)').sort(), open }`,
    )
    // Its own folder for temporary files is not found by looking: the folder above can be passed, not listed.
    expect(found.places).toEqual(['/dev/mqueue', '/dev/shm'])
    expect(found.open).toEqual([])
  }, 30_000)

  test('a backend holds no way in or out but its own socket', async () => {
    const got = await act<{ sockets: number; known: number; files: string[] }>(
      b.runner,
      unit(actor),
      `const mine = new Set(fs.readFileSync('/proc/self/net/unix', 'utf8').split('\\n').map((l) => l.trim().split(/\\s+/)[6]))
       let sockets = 0, known = 0
       const files = []
       for (const fd of fs.readdirSync('/proc/self/fd')) {
         let to
         try { to = fs.readlinkSync('/proc/self/fd/' + fd) } catch { continue }
         if (Number(fd) < 3) continue
         const inode = to.match(/^socket:\\[(\\d+)\\]$/)?.[1]
         if (inode) { sockets++; if (mine.has(inode)) known++ }
         else if (to.startsWith('/') && !to.startsWith('/proc/') && !to.startsWith('/dev/')) files.push(to)
       }
       return { sockets, known, files }`,
    )
    // One, made in its own empty network: none of the program's or of aina's was handed down.
    expect([got.sockets, got.known]).toEqual([1, 1])
    expect(got.files.filter((f) => !f.startsWith('/app/'))).toEqual([])
  })

  test('a backend reaches no network: not out, not the host, not aina, not this machine', async () => {
    const listening = Bun.serve({ port: 0, hostname: '0.0.0.0', fetch: () => new Response('REACHED') })
    const abstract = createServer((s) => s.end('REACHED')).listen('\0aina-test-abstract')
    const route = readFileSync('/proc/net/route', 'utf8').match(/^\w+\t00000000\t(\w{8})/m)?.[1] ?? ''
    const gateway = [...Buffer.from(route, 'hex')].reverse().join('.')
    const address = Object.values((await import('node:os')).networkInterfaces())
      .flatMap((i) => i ?? [])
      .find((i) => i.family === 'IPv4' && !i.internal)?.address
    try {
      expect(await (await fetch(`http://${address}:${listening.port}/`)).text()).toBe('REACHED')
      const got = await act<Record<string, unknown>>(
        b.runner,
        unit(actor),
        `${canDo}
         const port = ${listening.port}
         const reached = {}
         for (const [name, to] of Object.entries({
           public: { host: '1.1.1.1', port: 443 }, gateway: { host: ${JSON.stringify(gateway)}, port: 80 },
           local: { host: '127.0.0.1', port }, named: { host: 'localhost', port }, six: { host: '::1', port },
           machine: { host: ${JSON.stringify(address)}, port }, abstract: { path: '\\0aina-test-abstract' },
           name: { host: 'example.com', port: 443 },
         })) reached[name] = await reach(to)
         return {
           reached,
           web: await can(() => fetch('https://example.com/')),
           links: Object.keys(os.networkInterfaces()).filter((n) => n !== 'lo'),
         }`,
      )
      expect(Object.values(got.reached as Record<string, string>)).not.toContain('yes')
      expect(got.web).not.toBe('yes')
      expect(got.links).toEqual([])
    } finally {
      listening.stop(true)
      abstract.close()
    }
  }, 30_000)

  test('what one person’s process left, the next person finds nowhere', async () => {
    const u = unit(actor, 'usr_one')
    const next = unit(actor, 'usr_two')
    const left1 = await act<{ home: string; uid: number }>(
      b.runner,
      u,
      `keep.seen = 'of usr_one'
       globalThis.seen = 'of usr_one'
       fs.writeFileSync(os.tmpdir() + '/seen', 'of usr_one')
       fs.writeFileSync('/dev/shm/seen', 'of usr_one')
       fs.closeSync(fs.openSync('/dev/mqueue/seen', 'w'))
       return { home: process.env.HOME, uid: process.getuid() }`,
    )
    const look = `${canDo}
       return {
         global: globalThis.seen ?? keep.seen ?? null,
         shm: await can(() => fs.readFileSync('/dev/shm/seen')),
         tmp: await can(() => fs.readFileSync(${JSON.stringify(join(left1.home, 'seen'))})),
         own: fs.readdirSync(os.tmpdir()),
         queue: fs.existsSync('/dev/mqueue/seen'),
       }`
    // While the first is still there.
    const beside = await act<Record<string, unknown>>(b.runner, next, look)
    expect(beside).toMatchObject({ global: null, shm: 'EACCES', own: [] })
    expect(beside.tmp).not.toBe('yes')
    await eventually(() => !left().some((p) => p.uid === left1.uid))
    await eventually(() => !existsSync(join(left1.home, '..')))
    const after = await act<Record<string, unknown>>(b.runner, next, look)
    expect(after).toMatchObject({ global: null, shm: 'ENOENT', own: [], queue: false })
    expect(existsSync('/dev/shm/seen')).toBe(false)
    expect(existsSync('/dev/mqueue/seen')).toBe(false)
    expect(await act<unknown>(b.runner, u, look)).toMatchObject({ global: null, own: [] })
  }, 30_000)

  test('two seconds after the last request nothing of it runs, and nothing it left running asks for anything', async () => {
    const calls: string[] = []
    const env: Env = async (call) => {
      if (call.kind === 'action') calls.push(call.name)
      return { kind: 'value', value: null }
    }
    const uid = await act<number>(
      b.runner,
      unit(actor),
      `setInterval(() => env({ kind: 'action', name: 'later', input: null }), 200)
       cp.spawn('sleep', ['60'], { detached: true, stdio: 'ignore' }).unref()
       cp.spawn('setsid', ['sh', '-c', 'sh -c "while :; do date > /dev/shm/still; sleep 0.1; done" &'],
         { detached: true, stdio: 'ignore' }).unref()
       await new Promise((r) => setTimeout(r, 300))
       return process.getuid()`,
      env,
    )
    expect(left().filter((p) => p.uid === uid).length).toBeGreaterThan(2)
    const asked = calls.length
    await Bun.sleep(3_000)
    expect(left()).toEqual([])
    expect(existsSync('/dev/shm/still')).toBe(false)
    expect(readdirSync(join(dir, 'run')).filter((n) => !n.startsWith('.'))).toEqual([])
    expect(calls.length).toBe(asked)
    expect(asked).toBeLessThanOrEqual(1)
  }, 30_000)

  test('a process that lies on its socket only ends itself', async () => {
    const beside = await staying(b, 'usr_two', 'nod_other')
    for (const lie of [
      // A frame longer than anything a process says.
      `Buffer.alloc(8, 255)`,
      // One that is not what a process says.
      `Buffer.concat([Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]), Buffer.from('{}')])`,
    ]) {
      const code = why(
        act(
          b.runner,
          unit(actor),
          `const write = net.Socket.prototype.write
           net.Socket.prototype.write = function () { return write.call(this, ${lie}) }
           return 1`,
        ),
      )
      expect(await code).toBe('crashed')
      expect(b.records.at(-1)?.failure?.detail).toContain('no process of ours')
    }
    expect(await beside.letGo()).toBe('let go')
  })

  test('a loop, a hoard of memory and a swarm of processes hurt no one else and leave nothing', async () => {
    const tight = await startedBackend({ answerMs: 8_000, process: { memoryMb: 320, cpuSeconds: 3 } }, { aina: AINA })
    try {
      expect(await tight.runner.problem()).toBeNull()
      const loop = why(act(tight.runner, unit(actor, 'usr_one', 'nod_loop'), 'for (;;) {}'))
      const hoard = why(
        act(
          tight.runner,
          unit(actor, 'usr_one', 'nod_hoard'),
          `const all = []
           for (;;) all.push(new Uint8Array(16 * 1024 * 1024).fill(1))`,
        ),
      )
      const swarm = staying(
        tight,
        'usr_one',
        'nod_swarm',
        `// Shells that double without end, and then as many programs that stay as can be started.
         const start = (...a) => cp.spawn(...a, { stdio: 'ignore' }).on('error', () => {})
         start('sh', ['-c', 'b() { b | b & }; b'])
         await new Promise((r) => setTimeout(r, 500))
         for (let i = 0; i < 300; i++) start('sleep', ['60'])
         await new Promise((r) => setTimeout(r, 500))`,
      )
      const swarmed = await swarm
      // It did start many, and no more than the kernel let it.
      const many = everyone().filter((p) => p.uid === swarmed.uid).length
      expect(many).toBeGreaterThan(20)
      expect(many).toBeLessThanOrEqual(64)
      // Meanwhile.
      const from = Date.now()
      expect(await act<number>(tight.runner, unit(actor, 'usr_two', 'nod_fine'), 'return 1')).toBe(1)
      expect((await sh(project, 'echo still here')).out).toBe('still here')
      expect(Date.now() - from).toBeLessThan(5_000)
      expect(['crashed', 'timeout']).toContain(await loop)
      expect(['threw', 'crashed']).toContain(await hoard)
      // Its CPU time may be used up by now.
      await swarmed.letGo().catch(() => undefined)
      await tight.runner.end(() => true, 0)
      expect(left()).toEqual([])
    } finally {
      await tight.stop()
    }
  }, 60_000)
})

describe.skipIf(!able)('without the locks nothing runs', () => {
  const tools = findTools(systemPath) as Tools
  async function refuses(options: Parameters<typeof startedBackend>[1], said: string, over = {}) {
    const b = await startedBackend(over, options)
    try {
      expect(await b.runner.problem()).toBe(said)
      const program = bytes(`export default { fetch: () => new Response('ran') }`)
      expect(await why(act(b.runner, unit(actor), 'return 1'))).toBe('unavailable')
      expect(await why(b.runner.tryOut(codeOf(program), program))).toBe('unavailable')
      expect(left()).toEqual([])
    } finally {
      await b.stop()
    }
  }

  test('when it cannot change users', () =>
    refuses({ tools: { ...tools, setpriv: '/bin/false' } }, backendWords.no_users))
  test('when it cannot make a network of its own', () =>
    refuses({ tools: { ...tools, unshare: '/bin/false' } }, backendWords.no_network))
  test('when a process could open the socket of aina', async () => {
    const dir = testFolder()
    const path = join(dir, 'anyone.sock')
    const server = createServer((s) => s.destroy()).listen(path)
    await new Promise((r) => server.once('listening', r))
    chmodSync(path, 0o777)
    try {
      await refuses({ ainaSocket: path }, backendWords.not_apart)
    } finally {
      server.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test(
    'when the limits that are set start no process',
    () => refuses({}, backendWords.cannot_start, { process: { memoryMb: 256 } }),
    60_000,
  )
})
