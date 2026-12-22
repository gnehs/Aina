/**
 * Linux: each project is a user of its own, in a network of its own that holds nothing but loopback. The
 * order of the steps below was found by trying, in a container with only a few capabilities (decision 16).
 */
import { type ChildProcess, spawn } from 'node:child_process'
import {
  chmodSync,
  chownSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { parseStat } from '../programs/processes'
import { startProxy } from '../programs/proxy'
import type { Problem } from './protocol'
import { bridgePort, commonEnv, type OwnProcess, type Place, type Sandbox, signal } from './sandbox'

const firstUser = 20_000
/** Two users no project gets, for trying the locks. */
const [probeA, probeB] = [firstUser - 2, firstUser - 1]
const uidFile = '.last-uid'
const path = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'

const asUser = (uid: number) => [
  ...['setpriv', '--reuid', `${uid}`, '--regid', `${uid}`, '--clear-groups'],
  ...['--no-new-privs', '--inh-caps', '-all'],
]
const withoutRights = ['setpriv', '--inh-caps', '-all', '--ambient-caps', '-all']
const intoOwnNetwork = [
  ...['unshare', '--user', '--map-current-user', '--keep-caps', '--net', '--ipc'],
  ...['sh', '-c', `ip link set lo up && exec ${withoutRights.join(' ')} "$@"`, 'sh'],
]

type Held = OwnProcess & { readonly uid: number }
/** Everything on the machine with its user. Read from `status`: what `ls` shows for /proc a process can hide. */
function everyone(): Held[] {
  return readdirSync('/proc').flatMap((pid) => {
    if (!/^\d+$/.test(pid)) return []
    try {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8')
      const kb = (name: string) => Number(status.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))?.[1] ?? 0)
      const { parent, session } = parseStat(readFileSync(`/proc/${pid}/stat`, 'utf8'))
      return [{ pid: Number(pid), parent, session, uid: kb('Uid'), memoryKb: kb('RssAnon') + kb('RssShmem') }]
    } catch {
      return []
    }
  })
}
const ofUser = (uid: number) => everyone().filter((p) => p.uid === uid)

async function endUser(uid: number) {
  // `kill -1` as that user is one step for the kernel, so nothing can start faster than it dies.
  for (let i = 0; i < 40 && ofUser(uid).length > 0; i++) {
    Bun.spawnSync([...asUser(uid), 'sh', '-c', 'kill -9 -1'], { stdio: ['ignore', 'ignore', 'ignore'] })
    await Bun.sleep(25)
  }
  if (!existsSync('/dev/shm')) return
  for (const name of readdirSync('/dev/shm')) {
    const file = join('/dev/shm', name)
    if (lstatSync(file, { throwIfNoEntry: false })?.uid === uid) rmSync(file, { recursive: true, force: true })
  }
}

export function createLinux(opts: {
  readonly workspaces: string
  /** Sockets and scripts, not on the data disk. Root's, so no project can put a link there. */
  readonly runtime: string
  readonly processes: number
  /** This program, as started: it also is the bridge and the file helper. */
  readonly self: readonly string[]
  readonly log: (message: string) => void
}): Sandbox {
  const open = new Set<number>()
  const limits = [
    'choom',
    '-n',
    '500',
    '--',
    'prlimit',
    `--nproc=${opts.processes}:${opts.processes}`,
    '--core=0',
    '--',
  ]

  function prepare() {
    mkdirSync(opts.workspaces, { recursive: true })
    // Passed through by every project, listed by none.
    chmodSync(opts.workspaces, 0o711)
    rmSync(opts.runtime, { recursive: true, force: true })
    mkdirSync(opts.runtime, { recursive: true, mode: 0o711 })
    chmodSync(opts.runtime, 0o711)
  }

  /** The owner of the folder is the project's user. A number is never given twice, or what an old project left behind would be the new one's. */
  function userOf(project: string): number {
    const dir = join(opts.workspaces, project)
    const owner = lstatSync(dir, { throwIfNoEntry: false })?.uid
    if (owner !== undefined && owner >= firstUser) return owner
    const file = join(opts.workspaces, uidFile)
    const last = existsSync(file) ? Number(readFileSync(file, 'utf8')) || 0 : 0
    const used = projects().map((p) => lstatSync(join(opts.workspaces, p)).uid)
    const uid = Math.max(firstUser - 1, last, ...used) + 1
    writeFileSync(`${file}.new`, String(uid), { mode: 0o600 })
    renameSync(`${file}.new`, file)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    // Copied back from elsewhere, or /data was given to someone else: the folder may have content.
    Bun.spawnSync(['chown', '-Rh', `${uid}:${uid}`, dir])
    chmodSync(dir, 0o700)
    return uid
  }

  const projects = () =>
    existsSync(opts.workspaces)
      ? readdirSync(opts.workspaces, { withFileTypes: true }).flatMap((d) =>
          d.isDirectory() && !d.name.startsWith('.') ? [d.name] : [],
        )
      : []

  /** Keeps the project's network while nothing else runs in it, and is the bridge to the way out. */
  function startHolder(uid: number, socket: string): Promise<ChildProcess> {
    return new Promise((resolve, reject) => {
      const [command = '', ...args] = [
        ...limits,
        ...asUser(uid),
        ...intoOwnNetwork,
        ...opts.self,
        '--bridge',
        socket,
        String(bridgePort),
      ]
      const child = spawn(command, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
        cwd: '/',
        env: { PATH: path },
      })
      let said = ''
      child.stderr?.on('data', (d) => {
        said += d
      })
      child.once('error', reject)
      child.once('exit', () => reject(new Error(`no network of its own: ${said.trim()}`)))
      child.stdout?.once('data', () => resolve(child))
    })
  }

  const enter = (uid: number, holder: number, argv: readonly string[]) => [
    ...limits,
    ...asUser(uid),
    ...['nsenter', '--preserve-credentials', '--user', '--net', '--ipc', '-t', `${holder}`],
    ...withoutRights,
    ...argv,
  ]

  return {
    kind: 'linux',
    projects,

    async check() {
      const no = (problem: Problem, detail = '') => ({ problem, detail })
      for (const tool of ['setpriv', 'unshare', 'nsenter', 'prlimit', 'choom', 'ip', 'bash']) {
        if (!Bun.which(tool)) return no('missing_tools', tool)
      }
      if (process.getuid?.() !== 0) return no('no_users')
      const run = async (argv: string[]) => {
        const p = Bun.spawn(argv, { cwd: '/', env: { PATH: path }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
        const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
        return { ok: (await p.exited) === 0, out: out.trim(), err: err.trim() }
      }
      try {
        prepare()
        const who = await run([...asUser(probeA), 'id', '-u'])
        if (who.out !== String(probeA)) return no('no_users', who.err)

        const secret = join(opts.workspaces, '.probe')
        mkdirSync(secret, { recursive: true, mode: 0o700 })
        writeFileSync(join(secret, 'x'), 'secret')
        chownSync(secret, probeB, probeB)
        const read = await run([...limits, ...asUser(probeA), 'cat', join(secret, 'x')])
        const others = await run([...asUser(probeB), 'cat', join(secret, 'x')])
        rmSync(secret, { recursive: true, force: true })
        if (read.ok || others.out !== 'secret') return no('not_apart')

        const holder = Bun.spawn([...limits, ...asUser(probeA), ...intoOwnNetwork, 'sleep', '20'], {
          cwd: '/',
          env: { PATH: path },
          stdio: ['ignore', 'ignore', 'ignore'],
        })
        try {
          const state = `cut -d: -f1 -s /proc/net/dev | tr -d ' ' | tr '\\n' ,; grep -E '^(CapEff|NoNewPrivs)' /proc/self/status`
          let seen = { ok: false, out: '', err: '' }
          for (let i = 0; i < 40 && !seen.ok; i++) {
            await Bun.sleep(50)
            seen = await run(enter(probeA, holder.pid, ['bash', '-c', state]))
            // Until the holder has its own network, this still is the program's.
            if (seen.ok && !seen.out.startsWith('lo,')) seen.ok = false
          }
          if (!seen.ok) return no('no_network', seen.err || seen.out)
          if (!/CapEff:\s+0+\n/.test(`${seen.out}\n`) || !/NoNewPrivs:\s+1/.test(seen.out))
            return no('not_apart', seen.out)
        } finally {
          await endUser(probeA)
        }
        return null
      } catch (e) {
        return no('system', e instanceof Error ? e.message : String(e))
      }
    },

    async open(project, exit) {
      const uid = userOf(project)
      const home = realpathSync(join(opts.workspaces, project))
      await endUser(uid)
      const run = join(opts.runtime, `${uid}`)
      rmSync(run, { recursive: true, force: true })
      mkdirSync(run, { mode: 0o750 })
      chownSync(run, 0, uid)
      chmodSync(run, 0o750)
      const socket = join(run, 'exit.sock')
      const proxy = await startProxy({ ...exit, socket })
      chownSync(socket, uid, uid)
      chmodSync(socket, 0o600)
      open.add(uid)
      Bun.spawnSync([...asUser(uid), 'mkdir', '-p', '-m', '700', join(home, '.tmp')])

      let holder: Promise<ChildProcess> | null = null
      // A project may end its own bridge. The next command gets a new one.
      const held = async () => {
        if (!open.has(uid)) throw new Error('closed')
        const child = await holder
        if (child && child.exitCode === null && child.signalCode === null) return child
        holder = startHolder(uid, socket)
        return holder
      }
      await held()

      // For a moment a new command still is root's, not yet the project's.
      const started = new Set<number>()
      const processes = () =>
        everyone().filter((p) => p.uid === uid || (p.parent === process.pid && started.has(p.pid)))

      const place: Place = {
        home,
        env: { ...commonEnv(home, bridgePort), PATH: `${home}/.local/bin:${home}/.bun/bin:${path}` },
        async enter(argv) {
          return enter(uid, (await held()).pid ?? 0, argv)
        },
        started: (pid) => started.add(pid),
        script(name, text) {
          const file = join(run, name)
          writeFileSync(file, text, { mode: 0o640 })
          chownSync(file, 0, uid)
          return file
        },
        dropScript: (name) => rmSync(join(run, name), { force: true }),
        processes,
        recheck: () => proxy.recheck(),
        async close() {
          open.delete(uid)
          for (let i = 0; i < 20 && processes().length > 0; i++) {
            for (const p of processes()) if (p.uid !== uid) signal(p.pid, 'SIGKILL')
            await endUser(uid)
          }
          proxy.stop()
          rmSync(run, { recursive: true, force: true })
        },
      }
      return place
    },

    async remove(project) {
      const dir = join(opts.workspaces, project)
      const uid = lstatSync(dir, { throwIfNoEntry: false })?.uid
      if (uid !== undefined && uid >= firstUser) await endUser(uid)
      rmSync(dir, { recursive: true, force: true })
    },

    kill() {
      for (const p of everyone()) if (open.has(p.uid)) signal(p.pid, 'SIGKILL')
    },
  }
}
