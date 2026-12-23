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
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { parseStat } from '../programs/processes'
import { startProxy } from '../programs/proxy'
import { answerAt, takeSpares } from './dev'
import { apartProblem, createSteps, findTools, lookAround, system, systemPath, type Tools } from './linux-steps'
import type { Problem } from './protocol'
import {
  bridgePort,
  commonEnv,
  devPort,
  folderKb,
  kitPnpm,
  kitTools,
  linkKit,
  type OwnProcess,
  type Place,
  type Sandbox,
  type Start,
  signal,
} from './sandbox'
import { isProjectUser, probeA, probeB, userFor } from './users'

const uidFile = '.last-uid'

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

const withoutTools = (detail: string): Sandbox => ({
  kind: 'linux',
  check: async () => ({ problem: 'missing_tools', detail }),
  projects: () => [],
  open: () => Promise.reject(new Error(`no ${detail}`)),
  remove: async () => false,
  kill: () => undefined,
})

const probeProcesses = 50

export function createLinux(opts: {
  readonly workspaces: string
  /** Sockets and scripts, not on the data disk. Root's, so no project can put a link there. */
  readonly runtime: string
  /** The packages every project finds (sandbox.ts), or null for none. */
  readonly kit: string | null
  /** This program, as started: it also is the bridge and the file helper. */
  readonly self: readonly string[]
  readonly log: (message: string) => void
  /** Others than the system's, to try what happens when one does not do its part. */
  readonly tools?: Tools
}): Sandbox {
  const found = opts.tools ?? findTools()
  if ('missing' in found) return withoutTools(found.missing)
  const tools = found
  const steps = createSteps(tools)
  const open = new Set<number>()

  const runNow = ({ argv, cwd, env }: Start) =>
    Bun.spawnSync([...argv], { cwd, env, stdio: ['ignore', 'ignore', 'ignore'] })

  /** Whether nothing of that user is left. */
  async function endUser(uid: number): Promise<boolean> {
    // `kill -1` as that user is one step for the kernel, so nothing can start faster than it dies.
    for (let i = 0; i < 40 && ofUser(uid).length > 0; i++) {
      runNow(steps.user(uid, [tools.sh, '-c', 'kill -9 -1']))
      await Bun.sleep(25)
    }
    const left = ofUser(uid)
    if (left.length) {
      opts.log(`terminal: user ${uid} still runs ${left.map((p) => p.pid).join(', ')}`)
      return false
    }
    if (!existsSync('/dev/shm')) return true
    for (const name of readdirSync('/dev/shm')) {
      const file = join('/dev/shm', name)
      if (lstatSync(file, { throwIfNoEntry: false })?.uid === uid) rmSync(file, { recursive: true, force: true })
    }
    return true
  }

  function prepare() {
    mkdirSync(opts.workspaces, { recursive: true })
    // Passed through by every project, listed by none.
    chmodSync(opts.workspaces, 0o711)
    linkKit(opts.workspaces, opts.kit)
    rmSync(opts.runtime, { recursive: true, force: true })
    mkdirSync(opts.runtime, { recursive: true, mode: 0o711 })
    chmodSync(opts.runtime, 0o711)
  }

  /** The owner of the folder is the project's user (users.ts). A number is never given twice, or what an old project left behind would be the new one's. */
  function userOf(project: string): number {
    const dir = join(opts.workspaces, project)
    const found = lstatSync(dir, { throwIfNoEntry: false })
    const file = join(opts.workspaces, uidFile)
    const all = lstatSync(opts.workspaces)
    const uid = userFor({
      own: found?.uid,
      others: projects().flatMap((p) => (p === project ? [] : [lstatSync(join(opts.workspaces, p)).uid])),
      aina: [all.uid, all.gid],
      last: existsSync(file) ? Number(readFileSync(file, 'utf8')) || 0 : 0,
    })
    if (uid === null) throw new Error('no number left for a project')
    if (uid === found?.uid) return uid
    writeFileSync(`${file}.new`, String(uid), { mode: 0o600 })
    renameSync(`${file}.new`, file)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    // Copied back from elsewhere, or shared with another project: the folder may have content.
    if (!runNow({ argv: [tools.chown, '-Rh', `${uid}:${uid}`, dir], ...system }).success) {
      // So that the next time starts over, instead of taking the folder for done.
      if (found) chownSync(dir, found.uid, found.gid)
      throw new Error(`the files of ${project} could not be given to its user`)
    }
    chmodSync(dir, 0o700)
    return uid
  }

  /** Before anything runs: a command of one project must not find the folder of another under its own number. */
  function separate() {
    for (const project of projects()) {
      try {
        userOf(project)
      } catch (e) {
        opts.log(`terminal: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }

  const projects = () =>
    existsSync(opts.workspaces)
      ? readdirSync(opts.workspaces, { withFileTypes: true }).flatMap((d) =>
          d.isDirectory() && !d.name.startsWith('.') ? [d.name] : [],
        )
      : []

  /** Keeps the project's network while nothing else runs in it, and is the bridge to the way out. */
  function startHolder(uid: number, processes: number, socket: string, wayIn: string): Promise<ChildProcess> {
    return new Promise((resolve, reject) => {
      const { argv, cwd, env } = steps.apart(uid, processes, [
        ...[...opts.self, '--bridge'],
        ...[socket, String(bridgePort)],
        ...[wayIn, String(devPort)],
      ])
      const [command = '', ...args] = argv
      const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true, cwd, env })
      let said = ''
      child.stderr?.on('data', (d) => {
        said += d
      })
      child.once('error', reject)
      child.once('exit', () => reject(new Error(`no network of its own: ${said.trim()}`)))
      child.stdout?.once('data', () => resolve(child))
    })
  }

  return {
    kind: 'linux',
    projects,

    async check() {
      const no = (problem: Problem, detail = '') => ({ problem, detail })
      if (process.getuid?.() !== 0) return no('no_users')
      const run = async ({ argv, cwd, env }: Start) => {
        const p = Bun.spawn([...argv], { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
        const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
        return { ok: (await p.exited) === 0, out: out.trim(), err: err.trim() }
      }
      const as = (uid: number, script: string) => run(steps.user(uid, [tools.bash, '-c', script]))
      try {
        prepare()
        separate()
        const who = await as(probeA, 'id -u')
        if (who.out !== String(probeA)) return no('no_users', who.err)

        const secret = join(opts.workspaces, '.probe')
        mkdirSync(secret, { recursive: true, mode: 0o700 })
        writeFileSync(join(secret, 'x'), 'secret')
        chownSync(secret, probeB, probeB)
        const read = await as(probeA, `cat '${join(secret, 'x')}'`)
        const others = await as(probeB, `cat '${join(secret, 'x')}'`)
        rmSync(secret, { recursive: true, force: true })
        if (read.ok) return no('not_apart', "another project's files")
        if (others.out !== 'secret') return no('not_apart', `a project's own files: ${others.err}`)

        const own = readlinkSync('/proc/self/ns/net')
        const { argv, cwd, env } = steps.apart(probeA, probeProcesses, [tools.bash, '-c', 'sleep 20'])
        const holder = Bun.spawn([...argv], { cwd, env, stdio: ['ignore', 'ignore', 'ignore'] })
        try {
          let problem: Problem | null = 'no_network'
          let seen = { ok: false, out: '', err: '' }
          for (let i = 0; i < 40 && problem === 'no_network'; i++) {
            await Bun.sleep(50)
            seen = await run(steps.enter(probeA, holder.pid, probeProcesses, [tools.bash, '-c', lookAround], system))
            // Until the holder has its own network, this still is the program's.
            problem = seen.ok ? apartProblem(seen.out, own) : 'no_network'
          }
          if (problem) return no(problem, seen.err || seen.out)
        } finally {
          await endUser(probeA)
        }
        return null
      } catch (e) {
        return no('system', e instanceof Error ? e.message : String(e))
      }
    },

    async open(project, exit, given) {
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
      const wayIn = join(run, 'dev.sock')
      const spares = takeSpares(wayIn)
      await spares.listen()
      chownSync(wayIn, uid, uid)
      const dev = { socket: join(opts.runtime, `${uid}.dev`), port: devPort }
      const shutDev = await answerAt(dev.socket, spares.dial)
      const shut = () => {
        shutDev()
        spares.close()
        proxy.stop()
      }
      open.add(uid)
      runNow(steps.user(uid, [tools.mkdir, '-p', '-m', '700', join(home, '.tmp')]))

      let holder: Promise<ChildProcess> | null = null
      let keeper: number | null = null
      // A project may end its own bridge. The next command gets a new one.
      const held = async (): Promise<ChildProcess> => {
        if (!open.has(uid)) throw new Error('closed')
        const found = holder
        const child = await found
        if (child && child.exitCode === null && child.signalCode === null) return child
        // Of the commands that found it gone together, the first starts the new one for all.
        if (holder !== found) return held()
        const next = startHolder(uid, given.processes(), socket, wayIn)
        holder = next
        try {
          const started = await next
          keeper = started.pid ?? null
          return started
        } catch (e) {
          // Kept, its failure would be the answer to every later command too.
          holder = null
          throw e
        }
      }
      try {
        await held()
      } catch (e) {
        open.delete(uid)
        shut()
        throw e
      }

      // For a moment a new command still is root's, not yet the project's. Once it was collected its number may
      // be another project's command.
      const started = new Set<number>()
      const processes = () =>
        everyone().filter((p) => p.uid === uid || (p.parent === process.pid && started.has(p.pid)))

      const place: Place = {
        home,
        dev,
        env: {
          ...commonEnv(home, bridgePort, devPort, { kit: opts.kit, timeZone: given.timeZone }),
          PATH: [
            `${home}/.local/bin`,
            `${home}/.bun/bin`,
            systemPath,
            ...(opts.kit ? [join(opts.kit, '.bin'), kitTools(opts.kit), kitPnpm(opts.kit)] : []),
          ].join(':'),
        },
        async enter(argv, within) {
          const holder = (await held()).pid ?? 0
          // A project that closed its folder to itself could never open it again: the way in ends there.
          chmodSync(home, 0o700)
          return steps.enter(uid, holder, given.processes(), argv, within)
        },
        diskKb: () => folderKb(tools.du, home, system),
        started({ pid, exited }) {
          started.add(pid)
          void exited.finally(() => started.delete(pid))
        },
        script(name, text) {
          const file = join(run, name)
          writeFileSync(file, text, { mode: 0o640 })
          chownSync(file, 0, uid)
          return file
        },
        dropScript: (name) => rmSync(join(run, name), { force: true }),
        processes,
        keeper: () => keeper,
        recheck: () => proxy.recheck(),
        async close() {
          open.delete(uid)
          for (let i = 0; i < 20 && processes().length > 0; i++) {
            for (const p of processes()) if (p.uid !== uid) signal(p.pid, 'SIGKILL')
            await endUser(uid)
          }
          shut()
          rmSync(run, { recursive: true, force: true })
        },
      }
      return place
    },

    async remove(project) {
      const dir = join(opts.workspaces, project)
      const uid = lstatSync(dir, { throwIfNoEntry: false })?.uid
      // What still runs could put links where this deletes as root.
      if (uid !== undefined && isProjectUser(uid) && !(await endUser(uid))) return false
      rmSync(dir, { recursive: true, force: true })
      return true
    },

    kill() {
      for (const p of everyone()) if (open.has(p.uid)) signal(p.pid, 'SIGKILL')
    },
  }
}
