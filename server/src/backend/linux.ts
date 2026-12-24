/**
 * Linux: each process is a system user of its own, in a network of its own that holds nothing but loopback,
 * reached by the steps the terminal takes (programs/linux-steps.ts). Of the machine's files it has the
 * system's programs, to read, and one folder of its own, on a file system of its own: there is no place two
 * of them could both write to. The kernel limits its files, how many processes it is, and the memory and the
 * CPU time of each of them. What all of them take together is looked at here.
 */
import {
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import {
  askLandlock,
  type Closed,
  createSteps,
  findTools,
  knownRights,
  type Start,
  systemPath,
  type Tools,
} from '../programs/linux-steps'
import { endUser, everyone, type Held } from '../programs/linux-users'
import { refusedCalls } from './filter'
import { connected, type Ended, listenFor, NotStarted, type Sandbox } from './sandbox'
import { createSpent, type Seen, tick } from './spent'
import { createUsers, firstBackendUser, lastBackendUser, otherUser } from './users'

/**
 * How soon the kernel takes it when the memory of the container runs out: before any command of a project, which
 * is at 500 and may be long at work. A backend starts again with the next request. This program is at 0.
 */
const oom = 1000

/**
 * What the kernel tells of a process that can gain nothing and is under our own list of calls. Docker has a list
 * for the whole container, so that there is one says nothing: it has to be one more than this program has.
 * null: all of it is told and right.
 */
function notShutOff(status: string, own: string): string | null {
  const told = (of: string, name: string) => of.match(new RegExp(`^${name}:\\s+(\\S+)$`, 'm'))?.[1] ?? 'not told'
  for (const name of ['CapInh', 'CapPrm', 'CapEff', 'CapAmb']) {
    if (!/^0+$/.test(told(status, name))) return `${name} is ${told(status, name)}`
  }
  if (told(status, 'NoNewPrivs') !== '1') return `NoNewPrivs is ${told(status, 'NoNewPrivs')}`
  // Linux 5.9 and later.
  const [its, mine] = [told(status, 'Seccomp_filters'), told(own, 'Seccomp_filters')]
  return Number(its) > Number(mine) ? null : `Seccomp_filters is ${its}, and ${mine} without ours`
}

/** What programs are made of and look things up in. Not /proc, /dev, /sys, /run, /tmp or anyone's work. */
const inUsr = ['bin', 'lib', 'lib64', 'libexec', 'local', 'sbin', 'share'].map((name) => `/usr/${name}`)
const systemFolders = ['/bin', '/etc', '/lib', '/lib64', '/sbin', ...inUsr]
const devices = ['/dev/full', '/dev/null', '/dev/random', '/dev/urandom']
/** Written to, it would give shared memory that no process is seen to hold. */
const onlyRead = ['/dev/zero']

/**
 * Files, sockets and pipes one process may have open. All that 64 processes can hold in sockets then still fits
 * in the container, however late it is seen.
 */
const mostOpen = 256
/** What a pipe holds that was written and not read is nobody's memory: 64 KB, and a pipe has two ends. */
const openKb = 32
/** So is what is on its way through a socket. More than this it cannot ask for (filter.ts). */
const askSocketRoom = `use Socket; socketpair(my $a, my $b, AF_UNIX, SOCK_STREAM, 0) or die $!;
print unpack('i', getsockopt($a, SOL_SOCKET, SO_SNDBUF))`

const openBy = (pid: number) => {
  try {
    return readdirSync(`/proc/${pid}/fd`).length
  } catch {
    return 0
  }
}

/** All there are in the network of `pid`, also those on their way to another process. */
const sockets = (pid: number) => {
  try {
    return readFileSync(`/proc/${pid}/net/unix`, 'utf8').trim().split('\n').length - 1
  } catch {
    return 0
  }
}

function timesOf(pid: number): Seen | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const all = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    const at = (n: number) => Number(all[n])
    const up = Number.parseFloat(readFileSync('/proc/uptime', 'utf8')) * 1000
    const [own, waited] = [(at(11) + at(12)) * tick, (at(13) + at(14)) * tick]
    return { pid, parent: at(1), own, waited, age: up - at(19) * tick, running: all[0] === 'R' }
  } catch {
    return null
  }
}

/** How long after a user could not be cleared that is tried again. */
const againMs = 5_000

const isBackendUser = (uid: number) => uid >= firstBackendUser && uid <= lastBackendUser
const signal = (pid: number) => {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    // Already gone.
  }
}

export function createLinux(opts: {
  /** Sockets and programs, not on the data disk. Root's, and where there is one, a tmpfs of its own. */
  readonly runtime: string
  /**
   * Folders for temporary files, one for each process there may be at once and one for `trial`. Each is a
   * file system of its own with its own size, so one that is full is full for one process only, and is in a
   * folder with nothing else in it (compose.yaml).
   */
  readonly temporary: () => readonly string[]
  /**
   * Where the kernel has no Landlock, this folder is all there is for a process. The two above, `self` and what
   * programs are made of have to be in it. It holds a link to itself by its own name, so that a path is the same
   * from inside (Dockerfile).
   */
  readonly root: string
  /** This program, as started: it also is what runs in each process. */
  readonly self: readonly [bun: string, entry: string]
  /** aina's socket, which no process may open. */
  readonly ainaSocket: string
  /** aina's user and group. */
  readonly aina: () => readonly number[]
  readonly log: (message: string) => void
  readonly tools?: Tools
  /** Tests: as if the kernel had said so, and what it tells of a process. */
  readonly landlock?: 'none'
  readonly statusOf?: (pid: number) => string
}): Sandbox {
  const found = opts.tools ?? findTools()
  if ('missing' in found) {
    return {
      kind: 'linux',
      check: async () => ({ problem: 'missing_tools', detail: found.missing }),
      most: () => 0,
      start: () => Promise.reject(new Error(`no ${found.missing}`)),
      trial: () => ({ source: new Uint8Array(), done: () => undefined }),
      kill: () => undefined,
    }
  }
  const tools = found
  const steps = createSteps(tools)
  const by = { tools, steps }
  let users = createUsers([])
  /** Those of `opts.temporary` that can be used, those of them that are free, and those someone still runs in. */
  let places: string[] = []
  const free: string[] = []
  const stuck = new Set<string>()
  let rights = knownRights[0] ?? []
  const { runtime, temporary } = opts
  /** Set: the kernel has no Landlock, and `opts.root` is used instead. */
  let root: Closed['root']
  let socketKb = 0

  const [bun, entry] = opts.self
  /** Without Landlock there is no /proc either, which this makes up for before Bun loads anything else. */
  const noProc = join(dirname(entry), 'no-proc.js')
  const statusOf = opts.statusOf ?? ((pid: number) => readFileSync(`/proc/${pid}/status`, 'utf8'))
  const inRoot = (path: string) => path.startsWith(`${opts.root}/`)
  // All of /usr would include what others have in `runtime` and `temporary`.
  const its = inRoot(entry) ? [] : [`/${entry.split('/')[1]}`]
  const read = [...new Set([...systemFolders, ...its])].filter((path) => existsSync(path))
  /** `/proc/self` is the process itself: what it starts sees nothing of /proc, and nobody sees another. */
  const closed = (dir: string, own: string): Closed => ({
    files: root ? null : { rights, read: [...read, '/proc/self', dir], files: onlyRead, devices, own },
    ...(root ? { root } : {}),
    calls: join(dir, 'calls'),
  })

  const empty = (folder: string) => {
    for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true, force: true })
  }
  /** The folder may be a mount, so it stays and its content goes. */
  function prepare(running: readonly number[]) {
    mkdirSync(runtime, { recursive: true })
    empty(runtime)
    // Passed through by every process, listed by none.
    chmodSync(runtime, 0o711)
    // One that is no file system of its own would be filled for all.
    const seen = new Set([statSync('/').dev])
    places = temporary().filter((folder) => {
      const { dev } = statSync(folder)
      if (seen.has(dev) || dev === statSync(dirname(folder)).dev) return false
      seen.add(dev)
      return true
    })
    for (const folder of places) {
      const uid = running.find((uid) => existsSync(join(folder, `${uid}`)))
      if (uid !== undefined) keep(uid, folder)
      else {
        giveTo(0, folder)
        empty(folder)
        free.push(folder)
      }
    }
  }
  /** The one above goes with it: how full a file system is shows to all who can get to where it is mounted. */
  const giveTo = (uid: number, folder: string) => {
    for (const path of [dirname(folder), folder]) {
      chownSync(path, 0, uid)
      chmodSync(path, uid ? 0o710 : 0o700)
    }
  }
  const folderOf = (uid: number) => join(runtime, `${uid}`)
  /** Whether nothing of `uid` is left. Only then can the next one have its number and its folder. */
  async function freed(uid: number, place: string, log = opts.log) {
    try {
      // What still runs could put links where this deletes as root.
      if (!(await endUser(uid, by, log))) return false
      rmSync(folderOf(uid), { recursive: true, force: true })
      giveTo(0, place)
      empty(place)
    } catch (e) {
      log(`user ${uid}: ${e instanceof Error ? e.message : String(e)}`)
      return false
    }
    stuck.delete(place)
    free.push(place)
    users.give(uid)
    return true
  }
  async function keep(uid: number, place: string) {
    stuck.add(place)
    do await new Promise((done) => setTimeout(done, againMs).unref())
    while (!(await freed(uid, place, () => undefined)))
    opts.log(`user ${uid} is cleared after all`)
  }

  /** By their user, those that run: what to do with all that runs as it. */
  const looks = new Map<number, (seen: readonly Held[]) => void>()
  let looking = false
  /**
   * One look at everything for all of them, 0.4 ms. Never at the same distance: programs that start and end
   * in step with it would not be seen.
   */
  function lookSoon() {
    looking = looks.size > 0
    if (!looking) return
    setTimeout(
      () => {
        try {
          const all = Map.groupBy(everyone(), (p) => p.uid)
          for (const [uid, look] of looks) look(all.get(uid) ?? [])
        } catch (e) {
          opts.log(`backend: looking at what runs: ${e instanceof Error ? e.message : String(e)}`)
        }
        lookSoon()
      },
      40 + Math.random() * 120,
    )
  }

  return {
    kind: 'linux',

    async check() {
      if (process.getuid?.() !== 0) return { problem: 'no_users', detail: 'not root' }
      try {
        users = createUsers(opts.aina())
        // What a run of this program before this one left behind, before its folders are given to others.
        const running: number[] = []
        for (const uid of new Set(everyone().map((p) => p.uid))) {
          if (!isBackendUser(uid) || (await endUser(uid, by, opts.log))) continue
          users.keep(uid)
          running.push(uid)
        }
        const says = ({ argv, cwd, env }: Start) => {
          const run = Bun.spawnSync([...argv], { cwd, env })
          return { said: run.stdout.toString().trim(), error: run.stderr.toString().trim() }
        }
        const who = says(steps.user(otherUser, [tools.bash, '-c', 'echo $UID']))
        if (who.said !== String(otherUser)) return { problem: 'no_users', detail: who.error }
        socketKb = Number(says(steps.user(otherUser, [tools.perl, '-e', askSocketRoom])).said) / 1024
        if (!(socketKb > 0)) return { problem: 'system', detail: 'how much a socket holds cannot be told' }
        const within = { cwd: '/', env: { PATH: systemPath } }
        const limits = { oom, processes: 64 }
        const apart = says(steps.alone(otherUser, limits, [tools.bash, '-c', 'echo apart'], within))
        if (apart.said !== 'apart') return { problem: 'no_network', detail: apart.error }
        const oldCompose = {
          problem: 'old_compose',
          detail: 'no file systems of their own for temporary files',
        } as const
        // Before anything is made: with a compose.yaml of before, nothing can be.
        if (temporary().length < 2) return oldCompose
        // Only when the kernel itself says that it has none. One that has it is never shut off in the other way,
        // whatever is wrong with it.
        const landlock = opts.landlock ?? says(steps.user(otherUser, [tools.perl, '-e', askLandlock])).said
        if (landlock === 'none') {
          if (
            ![entry, noProc].every((path) => inRoot(path) && existsSync(path)) ||
            !existsSync(join(opts.root, opts.root))
          ) {
            return { problem: 'no_landlock', detail: 'the kernel has none, and the image no root for processes' }
          }
          if (![runtime, ...temporary()].every(inRoot)) return oldCompose
          const space = (name: string) => readlinkSync(`/proc/self/ns/${name}`)
          root = { path: opts.root, net: space('net'), ipc: space('ipc') }
        }
        prepare(running)
        if (places.length < 2) return oldCompose
        const holds = () => {
          // Nothing to filter yet: `calls` is in a folder of a process.
          const { calls: _, ...held } = closed(runtime, runtime)
          return says(steps.alone(otherUser, limits, [tools.bash, '-c', 'echo held'], within, held))
        }
        if (root) {
          const held = holds()
          if (held.said === 'held') return null
          return { problem: held.error.startsWith('no_network:') ? 'no_network' : 'not_apart', detail: held.error }
        }
        let refused = ''
        for (rights of knownRights) {
          const held = holds()
          if (held.said === 'held') return null
          refused = held.error
        }
        return { problem: 'no_landlock', detail: `${landlock}: ${refused}` }
      } catch (e) {
        return { problem: 'system', detail: e instanceof Error ? e.message : String(e) }
      }
    },

    most: () => places.length - stuck.size - 1,

    async start({ source, limits, timeZone }, listener) {
      const place = free.shift()
      if (place === undefined) throw new Error('no folder left for temporary files')
      const uid = users.take()
      if (uid === null) {
        free.push(place)
        throw new Error('no number left for a process')
      }
      const dir = folderOf(uid)
      let child: Bun.Subprocess<'ignore', 'pipe', 'pipe'> | null = null
      let ending: Promise<Ended> | null = null
      const end = () => {
        looks.delete(uid)
        ending ??= (async () => {
          if (child) signal(child.pid)
          if (!(await freed(uid, place))) return { left: keep(uid, place) }
          await child?.exited
          return { left: null }
        })()
        return ending
      }
      try {
        if (!(await endUser(uid, by, opts.log))) throw new Error(`user ${uid} is not free`)
        rmSync(dir, { recursive: true, force: true })
        mkdirSync(dir, { mode: 0o750 })
        chownSync(dir, 0, uid)
        chmodSync(dir, 0o750)
        const file = join(dir, 'program.js')
        writeFileSync(file, source, { mode: 0o640 })
        chownSync(file, 0, uid)
        chmodSync(file, 0o640)
        writeFileSync(join(dir, 'calls'), refusedCalls(), { mode: 0o644 })
        giveTo(uid, place)
        const temporary = join(place, `${uid}`)
        mkdirSync(temporary, { mode: 0o700 })
        chownSync(temporary, uid, uid)
        // As the kernel says it there. With the root in front it goes through a link, that Bun follows by /proc.
        const inside = root ? temporary.slice(root.path.length) : temporary
        const socket = join(dir, 's')
        const listening = await listenFor(socket)
        chownSync(socket, uid, uid)
        chmodSync(socket, 0o600)

        const { argv, cwd, env } = steps.alone(
          uid,
          {
            oom,
            processes: limits.threads,
            also: [
              `--data=${limits.memoryMb * 1024 * 1024}`,
              `--cpu=${limits.cpuSeconds}:${limits.cpuSeconds}`,
              `--nofile=${mostOpen}:${mostOpen}`,
            ],
          },
          [bun, '--no-env-file', '--no-install', ...(root ? ['--preload', noProc] : []), entry, '--run', '3'],
          {
            // Bun's own shell opens the folder it is in, and `/` is closed.
            cwd: inside,
            env: {
              PATH: systemPath,
              HOME: inside,
              TMPDIR: inside,
              BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
              ...(timeZone ? { TZ: timeZone } : {}),
            },
          },
          { ...closed(dir, temporary), socket },
        )
        child = Bun.spawn([...argv], { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', detached: true })
        // Every step ends by becoming the next one, so this stays the pid of the program.
        const { pid } = child
        const send = await connected(child, listening, listener)
        // It has none of the app's code yet, only ours, and cannot tell this itself without /proc.
        if (root) {
          let wrong: string | null
          try {
            wrong = notShutOff(statusOf(pid), readFileSync('/proc/self/status', 'utf8'))
          } catch (e) {
            wrong = `it cannot be looked at: ${e instanceof Error ? e.message : String(e)}`
          }
          if (wrong) {
            opts.log(`backend: a process is not shut off: ${wrong}`)
            throw new Error(`not_apart: from outside, ${wrong}`)
          }
        }
        const used = () => {
          const own = timesOf(pid)
          if (!own) return null
          try {
            const peak = readFileSync(`/proc/${pid}/status`, 'utf8').match(/^VmHWM:\s+(\d+)/m)?.[1]
            return { cpuMs: own.own, peakMb: Number(peak ?? 0) / 1024 }
          } catch {
            return null
          }
        }
        const spent = createSpent()
        let running: readonly Held[] = []
        let cpuMs = 0
        const held = () => running.reduce((n, p) => n + p.memoryKb, sockets(pid) * socketKb)
        const look = (seen: readonly Held[]) => {
          running = seen
          cpuMs = spent(
            seen.flatMap((p) => timesOf(p.pid) ?? []),
            performance.now(),
          )
          // The kernel limits each process, and not all of them together. They fill by gigabytes a second, so this
          // does not wait for whoever asks for the usage.
          if (held() > limits.memoryMb * 1024) listener.gone('it used more memory than it may')
        }
        looks.set(uid, look)
        if (!looking) lookSoon()
        return {
          file,
          send,
          used,
          usage() {
            if (!timesOf(pid)) return null
            const files = running.reduce((n, p) => n + openBy(p.pid), 0)
            return { cpuMs, memoryMb: (held() + files * openKb) / 1024 }
          },
          // Its file system is no larger than it may fill.
          temporary: () => null,
          end,
        }
      } catch (e) {
        throw new NotStarted(e, (await end()).left)
      }
    },

    trial() {
      // A folder like a process's own, of a user that is not this one's, and a port only this program has.
      const other = join(runtime, '.other')
      mkdirSync(other, { recursive: true, mode: 0o700 })
      writeFileSync(join(other, 'x'), 'secret', { mode: 0o600 })
      chownSync(join(other, 'x'), otherUser, otherUser)
      chownSync(other, otherUser, otherUser)
      const port = createServer((s) => s.destroy()).listen(0, '127.0.0.1')
      const at = port.address()
      const source = probe({
        net: readlinkSync('/proc/self/ns/net'),
        ipc: readlinkSync('/proc/self/ns/ipc'),
        root: root?.path ?? null,
        program: process.pid,
        secret: join(other, 'x'),
        socket: opts.ainaSocket,
        port: at && typeof at === 'object' ? at.port : 0,
      })
      return {
        source: new TextEncoder().encode(source),
        done() {
          port.close()
          rmSync(other, { recursive: true, force: true })
        },
      }
    },

    kill() {
      for (const p of everyone()) if (users.taken(p.uid)) signal(p.pid)
    },
  }
}

/** Looks around from inside and throws, while it is loaded, when something is within reach that must not be. */
const probe = (own: {
  root: string | null
  net: string
  ipc: string
  program: number
  secret: string
  socket: string
  port: number
}) => `
import { readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
const own = ${JSON.stringify(own)}
const wrong = []
const can = (f) => { try { f(); return true } catch { return false } }
const reach = (to) => new Promise((done) => {
  const s = connect(to)
  s.once('connect', () => { s.destroy(); done('yes') })
  s.once('error', (e) => done(e.code))
  setTimeout(() => done('late'), 1000)
})
if (own.root) {
  // What the four below look at was looked at from outside, before it went in and when it came out.
  for (const folder of ['/proc', '/sys', '/workspaces', '/data', '/opt', '/home', '/root', '/var'])
    if (can(() => readdirSync(folder))) wrong.push('not_apart: it can see ' + folder)
} else {
if (readlinkSync('/proc/self/ns/net') === own.net) wrong.push('no_network: the network of the program')
// Not which devices there are: a kernel with tunnels puts one in every network, that is off and stays so.
// A file of which nothing is known is no good news, but for the one a kernel without IPv6 does not have.
const net = (name) => { try { return readFileSync('/proc/self/net/' + name, 'utf8').trim().split('\\n') } catch (e) { return [name + ' ' + e.code] } }
if (net('route').length !== 1 || !net('route')[0].startsWith('Iface')) wrong.push('no_network: a route')
if (net('if_inet6').some((line) => line && !line.endsWith(' lo') && line !== 'if_inet6 ENOENT')) wrong.push('no_network: an address')
if (readlinkSync('/proc/self/ns/ipc') === own.ipc) wrong.push('not_apart: the shared memory of the program')
const status = readFileSync('/proc/self/status', 'utf8')
if (!/^CapEff:\\s+0+$/m.test(status)) wrong.push('not_apart: it has rights')
if (!/^NoNewPrivs:\\s+1$/m.test(status)) wrong.push('not_apart: it can gain rights')
}
// Not only 'yes': one that closes at once may be heard of as an error before it is as a connection.
const nobody = ['EACCES', 'ECONNREFUSED', 'ENETUNREACH']
if (!nobody.includes(await reach({ port: own.port, host: '127.0.0.1' }))) wrong.push('no_network: a port of this machine')
if (process.getuid() === 0) wrong.push('not_apart: it is root')
if (can(() => readFileSync(own.secret))) wrong.push('not_apart: the files of another')
if (!['EACCES', 'ENOENT'].includes(await reach({ path: own.socket }))) wrong.push('not_apart: the socket of aina')
// Also one nobody listens at: that it may ask at all is too much.
if ((await reach({ path: '/usr/nothing' })) !== 'EACCES') wrong.push('not_apart: sockets of others')
if (can(() => readFileSync('/proc/' + own.program + '/cmdline'))) wrong.push('not_apart: other processes')
for (const folder of ['/dev', '/dev/shm', '/dev/mqueue', '/dev/pts', '/proc', '/run', '/tmp', '/var/tmp']) {
  if (!own.root && can(() => readdirSync(folder))) wrong.push('not_apart: it can look into ' + folder)
  if (can(() => writeFileSync(folder + '/x', ''))) wrong.push('not_apart: it can write to ' + folder)
}
if (wrong.length) throw new Error(wrong.join('; '))
export default { fetch: () => new Response('') }
`
