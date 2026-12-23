/**
 * Linux: each process is a system user of its own, in a network of its own that holds nothing but loopback,
 * reached by the steps the terminal takes (programs/linux-steps.ts). The limits on its memory, its CPU time
 * and its processes are the kernel's.
 */
import {
  chmodSync,
  chownSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { createSteps, findTools, type Start, systemPath, type Tools } from '../programs/linux-steps'
import { endUser, everyone } from '../programs/linux-users'
import { connected, folderUse, listenFor, type Sandbox, talk, temporaryCap } from './sandbox'
import { createUsers, firstBackendUser, lastBackendUser, otherUser } from './users'

/** The terminal's commands go at 500, this program at 0. */
const oom = 300
const ticksPerSecond = 100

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
  /** This program, as started: it also is what runs in each process. */
  readonly self: readonly [bun: string, entry: string]
  /** aina's socket, which no process may open. */
  readonly ainaSocket: string
  /** aina's user and group. */
  readonly aina: () => readonly number[]
  readonly log: (message: string) => void
  readonly tools?: Tools
}): Sandbox {
  const found = opts.tools ?? findTools()
  if ('missing' in found) {
    return {
      kind: 'linux',
      check: async () => ({ problem: 'missing_tools', detail: found.missing }),
      start: () => Promise.reject(new Error(`no ${found.missing}`)),
      trial: () => ({ source: new Uint8Array(), done: () => undefined }),
      kill: () => undefined,
    }
  }
  const tools = found
  const steps = createSteps(tools)
  const by = { tools, steps }
  let users = createUsers([])
  const clear = (uid: number) => endUser(uid, by, opts.log)

  /** The runtime folder may be a mount, so it stays and its content goes. */
  function prepare() {
    mkdirSync(opts.runtime, { recursive: true })
    for (const name of readdirSync(opts.runtime)) rmSync(join(opts.runtime, name), { recursive: true, force: true })
    // Passed through by every process, listed by none.
    chmodSync(opts.runtime, 0o711)
  }

  return {
    kind: 'linux',

    async check() {
      if (process.getuid?.() !== 0) return { problem: 'no_users', detail: 'not root' }
      try {
        prepare()
        users = createUsers(opts.aina())
        // What a run of this program before this one left behind.
        for (const uid of new Set(everyone().map((p) => p.uid))) if (isBackendUser(uid)) await clear(uid)
        const says = ({ argv, cwd, env }: Start) => {
          const run = Bun.spawnSync([...argv], { cwd, env })
          return { said: run.stdout.toString().trim(), error: run.stderr.toString().trim() }
        }
        const who = says(steps.user(otherUser, [tools.bash, '-c', 'echo $UID']))
        if (who.said !== String(otherUser)) return { problem: 'no_users', detail: who.error }
        const within = { cwd: '/', env: { PATH: systemPath } }
        const limits = { oom, processes: 64 }
        const apart = says(steps.alone(otherUser, limits, [tools.bash, '-c', 'echo apart'], within))
        if (apart.said !== 'apart') return { problem: 'no_network', detail: apart.error }
        return null
      } catch (e) {
        return { problem: 'system', detail: e instanceof Error ? e.message : String(e) }
      }
    },

    async start({ source, limits, timeZone }, listener) {
      const uid = users.take()
      if (uid === null) throw new Error('no number left for a process')
      const dir = join(opts.runtime, `${uid}`)
      let child: Bun.Subprocess<'ignore', 'pipe', 'pipe'> | null = null
      let ending: Promise<void> | null = null
      const end = () => {
        ending ??= (async () => {
          if (child) signal(child.pid)
          const empty = await clear(uid)
          // What still runs could put links where this deletes as root. Its folder and its number then stay.
          if (!empty) return
          await child?.exited
          rmSync(dir, { recursive: true, force: true })
          users.give(uid)
        })()
        return ending
      }
      try {
        if (!(await clear(uid))) throw new Error(`user ${uid} is not free`)
        rmSync(dir, { recursive: true, force: true })
        mkdirSync(dir, { mode: 0o750 })
        chownSync(dir, 0, uid)
        chmodSync(dir, 0o750)
        const file = join(dir, 'program.js')
        writeFileSync(file, source, { mode: 0o640 })
        chownSync(file, 0, uid)
        chmodSync(file, 0o640)
        const temporary = join(dir, 'tmp')
        mkdirSync(temporary, { mode: 0o700 })
        chownSync(temporary, uid, uid)
        const socket = join(dir, 's')
        const listening = await listenFor(socket)
        chownSync(socket, uid, uid)
        chmodSync(socket, 0o600)

        const [bun, entry] = opts.self
        const { argv, cwd, env } = steps.alone(
          uid,
          {
            oom,
            processes: limits.threads,
            also: [
              `--data=${limits.memoryMb * 1024 * 1024}`,
              `--cpu=${limits.cpuSeconds}:${limits.cpuSeconds}`,
              `--fsize=${temporaryCap.bytes}`,
            ],
          },
          [bun, '--no-env-file', '--no-install', entry, '--run', socket],
          {
            cwd: '/',
            env: {
              PATH: systemPath,
              HOME: temporary,
              TMPDIR: temporary,
              BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
              ...(timeZone ? { TZ: timeZone } : {}),
            },
          },
        )
        child = Bun.spawn([...argv], { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', detached: true })
        // Every step ends by becoming the next one, so this stays the pid of the program.
        const { pid } = child
        const send = talk(await connected(child, listening, listener), listener)
        const used = () => {
          try {
            const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
            const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
            const peak = readFileSync(`/proc/${pid}/status`, 'utf8').match(/^VmHWM:\s+(\d+)/m)?.[1]
            const cpuMs = ((Number(after[11]) + Number(after[12])) * 1000) / ticksPerSecond
            return { cpuMs, peakMb: Number(peak ?? 0) / 1024 }
          } catch {
            return null
          }
        }
        return {
          file,
          send,
          used,
          usage() {
            const own = used()
            if (!own) return null
            const held = everyone().reduce((n, p) => (p.uid === uid ? n + p.memoryKb : n), 0)
            return { cpuMs: own.cpuMs, memoryMb: held / 1024 }
          },
          temporary: () => folderUse(temporary),
          end,
        }
      } catch (e) {
        await end()
        throw e
      }
    },

    trial() {
      // A folder like a process's own, of a user that is not this one's, and a port only this program has.
      const other = join(opts.runtime, '.other')
      mkdirSync(other, { recursive: true, mode: 0o700 })
      writeFileSync(join(other, 'x'), 'secret', { mode: 0o600 })
      chownSync(join(other, 'x'), otherUser, otherUser)
      chownSync(other, otherUser, otherUser)
      const port = createServer((s) => s.destroy()).listen(0, '127.0.0.1')
      const at = port.address()
      const source = probe({
        net: readlinkSync('/proc/self/ns/net'),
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
const probe = (own: { net: string; secret: string; socket: string; port: number }) => `
import { readFileSync, readlinkSync } from 'node:fs'
import { connect } from 'node:net'
import { networkInterfaces } from 'node:os'
const own = ${JSON.stringify(own)}
const wrong = []
const can = (f) => { try { f(); return true } catch { return false } }
const reaches = (to) => new Promise((done) => {
  const s = connect(to)
  s.once('connect', () => { s.destroy(); done(true) })
  s.once('error', () => done(false))
  setTimeout(() => done(false), 1000)
})
if (readlinkSync('/proc/self/ns/net') === own.net) wrong.push('no_network: the network of the program')
const links = Object.keys(networkInterfaces()).filter((n) => n !== 'lo')
if (links.length) wrong.push('no_network: ' + links.join(' '))
if (await reaches({ port: own.port, host: '127.0.0.1' })) wrong.push('no_network: a port of this machine')
if (process.getuid() === 0) wrong.push('not_apart: it is root')
const status = readFileSync('/proc/self/status', 'utf8')
if (!/^CapEff:\\s+0+$/m.test(status)) wrong.push('not_apart: it has rights')
if (!/^NoNewPrivs:\\s+1$/m.test(status)) wrong.push('not_apart: it can gain rights')
if (can(() => readFileSync(own.secret))) wrong.push('not_apart: the files of another')
if (await reaches({ path: own.socket })) wrong.push('not_apart: the socket of aina')
if (wrong.length) throw new Error(wrong.join('; '))
export default { fetch: () => new Response('') }
`
