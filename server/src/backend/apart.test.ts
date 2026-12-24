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
import {
  act,
  actor,
  bytes,
  canDo,
  codeOf,
  eventually,
  held,
  startedBackend,
  testFolder,
  unit,
  why,
} from '../testing/backend'
import { AINA, contained, startedBeside } from '../testing/beside'
import { idOf } from '../testing/terminal'
import type { Env } from './contract'
import { firstBackendUser } from './users'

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
  // Of root, with the program in it. Its files lie elsewhere.
  const folder = join(b.dir, 'run', `${here.uid}`)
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

describe.skipIf(!contained)('a backend process and everything else', () => {
  let b: Awaited<ReturnType<typeof startedBeside>>
  let sh: typeof b.sh
  let dir: string
  const ours = () => join(dir, 'data', 'aina.db')

  beforeAll(async () => {
    dir = testFolder()
    // What compose mounts nowhere near this container, stood in for: aina's own, closed to all others.
    mkdirSync(join(dir, 'data'), { mode: 0o700 })
    writeFileSync(ours(), 'every word of everyone', { mode: 0o600 })
    for (const path of [join(dir, 'data'), ours()]) chownSync(path, AINA, AINA)
    b = await startedBeside(dir)
    ;({ sh } = b)
    expect(await b.runner.problem()).toBeNull()
  })
  afterAll(async () => {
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
    await sh(project, 'echo of the project > ~/notes.txt')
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
       const own = ${JSON.stringify(join(dir, 'run'))} + '/' + process.getuid()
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
  }, 30_000)

  test('a backend still runs programs and keeps a database of its own, without the locks it asks for', async () => {
    const got = await act<unknown[]>(
      b.runner,
      unit(actor),
      `const { Database } = await import(['bun', 'sqlite'].join(':'))
       const [one, two] = [1, 2].map(() => new Database(os.tmpdir() + '/own.db'))
       one.exec('create table t (a)')
       for (let i = 0; i < 10; i++) one.query('insert into t values (?)').run(i)
       const says = (file, ...args) => cp.execFileSync(file, args, { encoding: 'utf8', cwd: os.tmpdir() }).trim()
       says('git', 'init', '-q', '.')
       says('git', '-c', 'user.name=a', '-c', 'user.email=b', 'commit', '-qm', 'one', '--allow-empty')
       const python = 'import subprocess; print(subprocess.check_output(["echo", "hi"]).decode())'
       return [two.query('select sum(a) n from t').get().n, says('git', 'log', '--format=%s'), says('python3', '-c', python)]`,
    )
    expect(got).toEqual([45, 'one', 'hi'])
  })

  test('a backend has the shell of Bun, and is in the folder it can write to', async () => {
    const got = await act<unknown[]>(
      b.runner,
      unit(actor),
      `await Bun.$\`echo hi | tr a-z A-Z > said\`
       return [
         process.cwd() === os.tmpdir(),
         await Bun.$\`echo hi\`.text(),
         await Bun.$\`ls | grep -c said\`.text(),
         fs.readFileSync(os.tmpdir() + '/said', 'utf8'),
       ]`,
    )
    expect(got).toEqual([true, 'hi\n', '1\n', 'HI\n'])
  })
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
           pid: process.pid,
         }`,
      )
      expect(Object.values(got.reached as Record<string, string>)).not.toContain('yes')
      expect(got.web).not.toBe('yes')
      // Some kernels put a tunnel in every network, that is off and stays so. What counts is where a packet could go.
      const lines = (name: string) => readFileSync(`/proc/${got.pid}/net/${name}`, 'utf8').trim().split('\n')
      expect(lines('route').slice(1)).toEqual([])
      expect(lines('if_inet6').map((line) => line.split(/\s+/).at(-1))).toEqual(['lo'])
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
       return { home: process.env.HOME, uid: process.getuid() }`,
    )
    const look = `${canDo}
       return {
         global: globalThis.seen ?? keep.seen ?? null,
         tmp: await can(() => fs.readFileSync(${JSON.stringify(join(left1.home, 'seen'))})),
         own: fs.readdirSync(os.tmpdir()),
       }`
    // While the first is still there.
    const beside = await act<Record<string, unknown>>(b.runner, next, look)
    expect(beside).toMatchObject({ global: null, own: [] })
    expect(beside.tmp).not.toBe('yes')
    await eventually(() => !left().some((p) => p.uid === left1.uid))
    await eventually(() => !existsSync(left1.home))
    const after = await act<Record<string, unknown>>(b.runner, next, look)
    expect(after).toMatchObject({ global: null, own: [] })
    expect(after.tmp).not.toBe('yes')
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
       cp.spawn('setsid', ['sh', '-c', 'sh -c "while :; do date > $TMPDIR/still; sleep 0.1; done" &'],
         { detached: true, stdio: 'ignore' }).unref()
       await new Promise((r) => setTimeout(r, 300))
       return process.getuid()`,
      env,
    )
    expect(left().filter((p) => p.uid === uid).length).toBeGreaterThan(2)
    const asked = calls.length
    await Bun.sleep(3_000)
    expect(left()).toEqual([])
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

  test('when memory runs out the kernel takes a backend before a command, and a backend cannot change that', async () => {
    const command = Number((await sh(project, 'cat /proc/self/oom_score_adj')).out)
    const shell = 'echo 0 > /proc/self/oom_score_adj; echo 0 > /proc/$PPID/oom_score_adj; sleep 60; true'
    const still = await staying(
      b,
      'usr_one',
      'nod_score',
      `try { fs.writeFileSync('/proc/self/oom_score_adj', '0') } catch {}
       cp.spawn('sh', ['-c', ${JSON.stringify(shell)}], { stdio: 'ignore' })
       await new Promise((r) => setTimeout(r, 300))`,
    )
    const its = everyone().filter((p) => p.uid === still.uid)
    const scores = its.map((p) => Number(readFileSync(`/proc/${p.pid}/oom_score_adj`, 'utf8')))
    // The backend, the shell, and what the shell runs.
    expect(scores).toEqual([1000, 1000, 1000])
    expect(command).toBeLessThan(1000)
    await still.letGo()
  })

  test('a loop, a hoard of memory and a swarm of processes hurt no one else and leave nothing', async () => {
    // The swarm keeps all processors busy for a second, and is to be there when it is looked at.
    const tight = await startedBackend({ answerMs: 8_000, process: { memoryMb: 320, cpuSeconds: 6 } }, { aina: AINA })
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
         // More than once: the shells may still have taken all there is.
         for (let i = 0; i < 300; i++) {
           if (i % 100 === 0) await new Promise((r) => setTimeout(r, 150))
           start('sleep', ['60'])
         }
         await new Promise((r) => setTimeout(r, 150))`,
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

describe.skipIf(!contained)('without the locks nothing runs', () => {
  const tools = findTools(systemPath) as Tools
  async function refuses(options: Parameters<typeof startedBackend>[1], said: string, over = {}, because = '') {
    const b = await startedBackend(over, options)
    try {
      expect(await b.runner.problem()).toBe(said)
      expect(b.logged.join('\n')).toContain(because)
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
  /** `ip` as it is, but that it first makes a device in the new network and does `more` to it. */
  async function withDevice(more: string, run: (own: Tools) => Promise<void>) {
    const dir = testFolder()
    const ip = join(dir, 'ip')
    const make = `${tools.ip} link add spare type veth peer name other`
    writeFileSync(ip, `#!/bin/sh\nset -e\n${make}\n${more}\nexec ${tools.ip} "$@"\n`)
    chmodSync(ip, 0o755)
    try {
      await run({ ...tools, ip })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  test('but a device that is off is not a way out', () =>
    withDevice('', async (own) => {
      const b = await startedBackend({}, { tools: own })
      try {
        expect(await b.runner.problem()).toBeNull()
        const devices = `return fs.readFileSync('/proc/self/net/dev', 'utf8')`
        expect(await act<string>(b.runner, unit(actor), devices)).toContain('spare:')
      } finally {
        await b.stop()
      }
    }))
  test('when its network has a route', () =>
    withDevice(
      `${tools.ip} addr add 10.9.9.1/24 dev spare; ${tools.ip} link set other up; ${tools.ip} link set spare up`,
      (own) => refuses({ tools: own }, backendWords.no_network, {}, 'a route'),
    ))
  test('when its network has an address', () =>
    withDevice(`${tools.ip} -6 addr add fd00::9/64 dev spare nodad`, (own) =>
      refuses({ tools: own }, backendWords.no_network, {}, 'an address'),
    ))
  /** `setpriv` as it is, but for what it is told with `option`: `does` is what it does when it hears that. */
  async function withSetpriv(option: string, does: string, run: (own: Tools) => Promise<void>) {
    const dir = testFolder()
    const setpriv = join(dir, 'setpriv')
    writeFileSync(
      setpriv,
      `#!/bin/bash
own=()
while [ "$1" != -- ]; do
  case "$1" in ${option}) ${does}; shift 2 ;; *) own+=("$1"); shift ;; esac
done
exec ${tools.setpriv} "\${own[@]}" "$@"
`,
    )
    chmodSync(setpriv, 0o755)
    try {
      await run({ ...tools, setpriv })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  test('when the kernel has no Landlock', () =>
    withSetpriv('--landlock-*', 'exit 1', (own) => refuses({ tools: own }, backendWords.no_landlock)))
  test('when the files of others are not closed after all', () =>
    withSetpriv('--landlock-*', ':', (own) => refuses({ tools: own }, backendWords.not_apart)))
  // One that ends each connection at once: what is asked for has been reached all the same.
  test('when a process could open the socket of aina', async () => {
    const dir = testFolder()
    const path = join(dir, 'anyone.sock')
    const server = createServer((s) => s.destroy()).listen(path)
    await new Promise((r) => server.once('listening', r))
    chmodSync(path, 0o777)
    try {
      await withSetpriv('--seccomp-filter', ':', (own) =>
        refuses({ tools: own, ainaSocket: path }, backendWords.not_apart, {}, 'the socket of aina'),
      )
    } finally {
      server.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test('when compose.yaml gives processes no file systems of their own', async () => {
    const dir = testFolder()
    try {
      await refuses({ temporary: [dir] }, backendWords.old_compose)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test(
    'when the limits that are set start no process',
    () => refuses({}, backendWords.cannot_start, { process: { memoryMb: 256 } }),
    60_000,
  )
})

/** Tools with which nothing of a user can be ended while the file `cannot` is there, and no process starts while `fails` is. */
function unending(dir: string) {
  const [sh, perl, cannot, fails] = ['sh', 'perl', 'cannot', 'fails'].map((name) => join(dir, name)) as Four
  const tools = findTools(systemPath) as Tools
  writeFileSync(sh, `#!/bin/bash\n[[ -e ${cannot} && $* == *kill* ]] || exec ${tools.sh} "$@"\n`)
  // The step that connects the socket goes wrong, and leaves something running.
  const connects = `[[ -e ${fails} && $* == *sockaddr_un* ]]`
  writeFileSync(perl, `#!/bin/bash\nif ${connects}; then sleep 1000 & exit 1; fi\nexec ${tools.perl} "$@"\n`)
  for (const file of [sh, perl]) chmodSync(file, 0o755)
  return { tools: { ...tools, sh, perl }, cannot, fails }
}
type Four = [string, string, string, string]

test.skipIf(!contained)(
  'what a process left that did not start is not said to be gone until it is',
  async () => {
    const dir = testFolder()
    const { tools, cannot, fails } = unending(dir)
    const b = await startedBackend({}, { tools })
    try {
      expect(await b.runner.problem()).toBeNull()
      for (const file of [cannot, fails]) writeFileSync(file, '')
      const u = unit(actor, 'usr_one')
      const failed = why(act(b.runner, u, 'return 1'))
      await eventually(() => left().length > 0)
      let gone = false
      const ended = b.runner
        .end((of) => of.who === u.who, 0)
        .then(() => {
          gone = true
        })
      expect(await failed).toBe('crashed')
      await eventually(() => b.logged.some((m) => m.includes('still runs')))
      // Long enough for an answer to come here that is not to come.
      await Bun.sleep(300)
      expect([gone, left().length > 0]).toEqual([false, true])
      rmSync(cannot)
      await ended
      expect(left()).toEqual([])
    } finally {
      for (const file of [cannot, fails]) rmSync(file, { force: true })
      await b.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  },
  60_000,
)

test.skipIf(!contained)(
  'what cannot be stopped keeps its place, and is not said to be gone until it is',
  async () => {
    const dir = testFolder()
    const { tools, cannot } = unending(dir)
    // One of the folders is for trying the limits, so two processes at once, and one for each person.
    const b = await startedBackend({ queueMs: 1_000 }, { tools, folders: 3 })
    const gate = held()
    const seen = `({ uid: process.getuid(), home: os.homedir() })`
    // An app of their own: one app never has all of the places.
    const seenBy = (who: string) =>
      act<{ uid: number; home: string }>(b.runner, unit(actor, who, 'nod_other'), `return ${seen}`)
    try {
      expect(await b.runner.problem()).toBeNull()
      const one = await act<{ uid: number; home: string; pid: number }>(
        b.runner,
        unit(actor, 'usr_one'),
        `const s = cp.spawn('sleep', ['1000'], { detached: true, stdio: 'ignore' })
       return { ...${seen}, pid: s.pid }`,
      )
      writeFileSync(cannot, '')
      let gone = false
      const ended = b.runner
        .end((u) => u.who === 'usr_one', 0)
        .then(() => {
          gone = true
        })
      await eventually(() => b.logged.some((m) => m.includes(`${one.uid} still runs`)))

      // The place left is another one, and there is no second.
      const two = act<{ uid: number; home: string }>(
        b.runner,
        unit(actor, 'usr_two'),
        `await env({ kind: 'action', name: 'wait', input: null }); return ${seen}`,
        gate.env,
      )
      // Should something below fail, that is what is to be read, not that this ended with it.
      two.catch(() => undefined)
      await eventually(() => gate.calls.length === 1)
      expect(await why(seenBy('usr_three'))).toBe('busy')
      expect(gone).toBe(false)
      expect(left().map((p) => p.uid)).toContain(one.uid)

      rmSync(cannot)
      await ended
      expect(left().map((p) => p.uid)).not.toContain(one.uid)
      const three = await seenBy('usr_three')
      gate.release()
      const [placeOf, second] = [(home: string) => home.replace(/\/\d+$/, ''), await two]
      expect(second.uid).not.toBe(one.uid)
      expect(placeOf(second.home)).not.toBe(placeOf(one.home))
      expect(placeOf(three.home)).not.toBe(placeOf(second.home))
    } finally {
      rmSync(cannot, { force: true })
      gate.release()
      await b.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  },
  40_000,
)
