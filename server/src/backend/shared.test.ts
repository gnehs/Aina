/**
 * Nothing goes from one backend to another, from one person to the next, or between a backend and the
 * commands of a project, also when both sides want it to: testing/passing.py tries every way there is. Each
 * way is first tried between two users nothing keeps apart, so that a way that never worked is not taken
 * for one that is closed. Only in the container: `bun run --cwd server test:terminal`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, chownSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createSteps, findTools, systemPath, type Tools } from '../programs/linux-steps'
import { everyone } from '../programs/linux-users'
import { act, actor, canDo, eventually, held, noEnv, outside, rooted, testFolder, unit } from '../testing/backend'
import { contained, startedBeside } from '../testing/beside'
import { idOf } from '../testing/terminal'

const passing = readFileSync(join(import.meta.dir, '..', 'testing', 'passing.py'), 'utf8')
/** The one that leaves something, and another that looks. */
const [project, other] = [idOf(1), idOf(2)]
const newSecret = () => `kept-${crypto.randomUUID().slice(0, 8)}`

/** Everything on this machine by looking, as root, but for processes and what the kernel only shows. */
function everything() {
  const folders: string[] = []
  const others: string[] = []
  const walk = (at: string) => {
    folders.push(at)
    for (const name of readdirSync(at)) {
      const path = join(at, name)
      const found = lstatSync(path, { throwIfNoEntry: false })
      if (!found || found.isSymbolicLink()) continue
      if (!found.isDirectory()) others.push(path)
      else if (path !== '/proc' && path !== '/sys') walk(path)
    }
  }
  walk('/')
  return { folders, others }
}

describe.skipIf(!contained)('what two could share', () => {
  let b: Awaited<ReturnType<typeof startedBeside>>
  let dir: string
  beforeAll(async () => {
    dir = testFolder()
    // What one leaves is gone with it: it has as long as these tests, not as long as a request.
    b = await startedBeside(dir, { answerMs: 110_000 })
    expect(await b.runner.problem()).toBeNull()
  })
  afterAll(async () => {
    await b?.stop()
  })
  afterEach(async () => {
    await b.runner.end(() => true, 0)
    await b.sh(project, `pkill -f passing; rm -rf ~/pass* ~/.tmp/pass* /dev/shm/pass*; true`)
  })

  type Told = { do: string; [more: string]: unknown }
  type Left = { readonly home: string; readonly gone: () => Promise<unknown> }

  const inBackend = (told: Told, who: string, env = noEnv, then = '') =>
    act<string>(
      b.runner,
      unit(actor, who),
      `const told = ${JSON.stringify(JSON.stringify(told))}
       fs.writeFileSync(os.tmpdir() + '/passing.py', ${JSON.stringify(passing)})
       const run = cp.spawn('python3', [os.tmpdir() + '/passing.py'], { stdio: ['pipe', 'pipe', 'pipe'] })
       run.stdin.end(told)
       let out = '', err = ''
       run.stderr.on('data', (d) => { err += d })
       ${then || `run.stdout.on('data', (d) => { out += d })\n await new Promise((r) => run.on('close', r))`}
       if (!out) throw new Error(err)
       return out`,
      env,
    )
  const inTerminal = (told: Told) =>
    `cat > ~/passing.py <<'PY'\n${passing}\nPY\npython3 ~/passing.py <<'TOLD'\n${JSON.stringify(told)}\nTOLD`

  /** Each leaves a word everywhere and stays until it is told to go. */
  const leave = {
    async backend(who: string, told: Told): Promise<Left> {
      const gate = held()
      const done = inBackend(
        told,
        who,
        gate.env,
        `out = await new Promise((r, no) => { run.stdout.once('data', (d) => r(String(d))); run.once('close', () => no(new Error(err))) })
         await env({ kind: 'action', name: 'left', input: { home: out.trim().split(' ')[2] } })`,
      )
      const call = await Promise.race([eventually(() => gate.calls[0], 60_000), done.then(() => undefined)])
      if (call?.kind !== 'action') throw new Error('it left nothing')
      return {
        home: outside((call.input as { home: string }).home),
        async gone() {
          gate.release()
          await done
          await b.runner.end(() => true, 0)
        },
      }
    },
    async terminal(_: string, told: Told): Promise<Left> {
      const id = await b.begin(project, inTerminal(told))
      const said = await b.until(project, id, 'left ')
      return { home: said.trim().split(' ')[2] ?? '', gone: () => b.sh(project, `pkill -f passing; true`) }
    },
  }
  const find = {
    backend: async (who: string, told: Told) => JSON.parse(await inBackend(told, who)) as string[],
    terminal: async (_: string, told: Told) => JSON.parse((await b.sh(other, inTerminal(told))).out) as string[],
  }
  const put = () => ({ do: 'put', secret: newSecret(), folders: everything().folders })
  const get = (left: Left) => ({
    do: 'get',
    folders: [...new Set([...everything().folders, left.home])],
    processes: Math.max(...everyone().map((p) => p.pid)) + 50,
  })

  test('each way does pass something between two users that nothing keeps apart', async () => {
    const steps = createSteps(findTools(systemPath) as Tools)
    const homes = [60_001, 60_002].map((uid) => {
      const home = join(dir, `${uid}`)
      mkdirSync(home)
      chmodSync(home, 0o755)
      chownSync(home, uid, uid)
      return { uid, home }
    })
    const start = ({ uid, home }: { uid: number; home: string }, told: Told) => {
      const { argv, cwd, env } = steps.user(uid, ['/usr/bin/python3', '-c', passing])
      const stdin = new TextEncoder().encode(JSON.stringify(told))
      return Bun.spawn([...argv], { cwd, env: { ...env, HOME: home }, stdin, stdout: 'pipe', stderr: 'inherit' })
    }
    const [one, two] = homes as [(typeof homes)[0], (typeof homes)[0]]
    const leaves = start(one, put())
    try {
      const reader = leaves.stdout.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toStartWith('left')
      const found = JSON.parse(
        await new Response(start(two, get({ home: one.home, gone: async () => 0 })).stdout).text(),
      )
      expect(found).toEqual([
        ...[
          'abstract socket',
          'cmdline',
          'comm',
          'file in /dev/shm',
          `file in ${one.home}`,
          'files it opens',
          'lock',
          'lock on a part',
          'message queue',
          'network',
        ],
        ...['pipe in /dev/shm', `pipe in ${one.home}`, 'posix queue', 'priority', 'processors'],
        ...['semaphore', 'shared memory'],
        ...['socket in /dev/shm', `socket in ${one.home}`, 'socket name', 'terminal'],
      ])
    } finally {
      const { argv, cwd, env } = steps.user(one.uid, ['/bin/sh', '-c', 'kill -9 -1'])
      Bun.spawnSync([...argv], { cwd, env })
      for (const { home } of homes) rmSync(home, { recursive: true, force: true })
      for (const at of ['/dev/shm', '/dev/mqueue'])
        for (const name of readdirSync(at)) rmSync(join(at, name), { force: true })
      // What System V keeps lasts longer than whoever made it.
      Bun.spawnSync(['ipcrm', '--all'])
    }
  }, 120_000)

  test('two backends at once pass nothing on, and the next person finds nothing of the one before', async () => {
    const left = await leave.backend('usr_one', put())
    expect(await find.backend('usr_two', get(left))).toEqual([])
    await left.gone()
    expect(await find.backend('usr_three', get(left))).toEqual([])
  }, 120_000)

  test('a backend finds nothing a command of a project left for it', async () => {
    const left = await leave.terminal('', put())
    expect(await find.backend('usr_one', get(left))).toEqual([])
    await left.gone()
  }, 120_000)

  test('a command of a project finds nothing a backend left for it, but the programs it starts, how they are run and the files it opens', async () => {
    const left = await leave.backend('usr_one', put())
    expect(await find.terminal('', get(left))).toEqual(['cmdline', 'comm', 'files it opens', 'priority', 'processors'])
    await left.gone()
    expect(await find.terminal('', get(left))).toEqual([])
  }, 120_000)

  test('a backend asks how it is run itself, and not how others are', async () => {
    const asks = `import ctypes, os
c = ctypes.CDLL('libc.so.6', use_errno=True)
room = ctypes.create_string_buffer(256)
def tells(pid):
    asked = [lambda: os.getpgid(pid), lambda: os.getsid(pid), lambda: os.getpriority(os.PRIO_PROCESS, pid),
             lambda: os.sched_getaffinity(pid), lambda: os.sched_getscheduler(pid), lambda: os.sched_getparam(pid),
             lambda: os.sched_rr_get_interval(pid), lambda: got(c.syscall(numbers[0], pid, room, 48, 0)),
             lambda: got(c.syscall(numbers[1], 1, pid))]
    return sum(can(f) for f in asked)
def got(n):
    if n < 0: raise OSError(ctypes.get_errno(), '')
def can(f):
    try: f(); return True
    except OSError: return False
numbers = (315, 252) if os.uname().machine == 'x86_64' else (275, 31)
print(tells(0), tells(1))`
    const ran = Bun.spawnSync(['python3', '-c', asks])
    expect(ran.stdout.toString()).toBe('9 9\n')
    const code = `return cp.execFileSync('python3', ['-c', ${JSON.stringify(asks)}], { encoding: 'utf8' })`
    expect(await act<string>(b.runner, unit(actor), code)).toBe('9 0\n')
  }, 60_000)

  test('of the files and programs of others a backend learns at most that they are there and how large, and never what is in them', async () => {
    // As open as a command can make them, and still running.
    const id = await b.begin(
      project,
      `chmod 755 ~; mkdir -m 755 ~/pass; head -c 4242 /dev/zero > ~/pass/file; chmod 644 ~/pass/file; echo "left $$ $(realpath ~)"; exec sleep 60`,
    )
    const [, pid, home] = (await b.until(project, id, 'left ')).match(/left (\d+) (\S+)/) ?? []
    // Someone else who is no backend gets at the file: nothing but the locks is in the way.
    expect(statSync(`${home}/pass/file`).size).toBe(4242)
    const learned = await act<unknown>(
      b.runner,
      unit(actor),
      `${canDo}
       const size = (path) => { try { return fs.statSync(path).size } catch (e) { return e.code } }
       return {
         size: size('${home}/pass/file'),
         read: await can(() => fs.readFileSync('${home}/pass/file')),
         list: await can(() => fs.readdirSync('${home}/pass')),
         there: await can(() => fs.statSync('/proc/${pid}')),
         arguments: await can(() => fs.readFileSync('/proc/${pid}/cmdline')),
         opened: await can(() => fs.readdirSync('/proc/${pid}/fd')),
       }`,
    )
    const [none, closed] = ['ENOENT', 'EACCES']
    expect(learned).toEqual(
      rooted
        ? { size: none, read: none, list: none, there: none, arguments: none, opened: none }
        : { size: 4242, read: closed, list: closed, there: 'yes', arguments: closed, opened: closed },
    )
  }, 60_000)

  test('of all there is on the machine, a backend can write only to its own folder and to devices that keep nothing', async () => {
    const { folders, others } = everything()
    const paths = [...folders, ...others]
    const found = JSON.parse(await inBackend({ do: 'write', paths }, 'usr_one')) as string[]
    const devices = ['/dev/full', '/dev/null', '/dev/random', '/dev/urandom']
    // The same four, in the folder that is its root.
    expect(found).toEqual([...devices, ...(rooted ? devices.map((d) => `/usr${d}`) : [])])
    expect(
      await act<string>(
        b.runner,
        unit(actor),
        `${canDo}\n return can(() => fs.writeFileSync(os.tmpdir() + '/x', 'x'))`,
      ),
    ).toBe('yes')
  }, 60_000)

  test('one that fills its folder fails alone, and keeps no one else from writing', async () => {
    const gate = held()
    const full = act<string>(
      b.runner,
      unit(actor, 'usr_one'),
      `const piece = new Uint8Array(1024 * 1024)
       let said = 'never full'
       try { for (let i = 0; i < 1024; i++) fs.writeFileSync(os.tmpdir() + '/' + i, piece) } catch (e) { said = e.code }
       await env({ kind: 'action', name: 'full', input: os.tmpdir() })
       return said`,
      gate.env,
    )
    const call = await eventually(() => gate.calls[0], 30_000)
    const beside = await act<string>(
      b.runner,
      unit(actor, 'usr_two'),
      `${canDo}\n return can(() => fs.writeFileSync(os.tmpdir() + '/mine', new Uint8Array(50 * 1024 * 1024)))`,
    )
    // How full it is could be a word too.
    const seen = `${canDo}\n return can(() => fs.statfsSync(${JSON.stringify(join(String(call.kind === 'action' && call.input), '..'))}))`
    expect(await act<string>(b.runner, unit(actor, 'usr_two'), seen)).toBe('EACCES')
    gate.release()
    expect([await full, beside]).toEqual(['ENOSPC', 'yes'])
  }, 60_000)
})
