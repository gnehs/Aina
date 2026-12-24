/**
 * A Mac, for developing Aina and trying it out: the system's sandbox around each process, which may read
 * the platform's code and its own folder, write its folder for temporary files, and connect to its own
 * socket. Weaker than Linux, because every process runs as the person who started Aina and nothing but this
 * program holds it to its memory and CPU time. So it needs AINA_TERMINAL=macos, like the terminal.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { connected, folderUse, listenFor, type Sandbox, talk } from './sandbox'

const quoted = (path: string) => JSON.stringify(path)

const profile = (o: { bun: string; code: string; folder: string }) => `(version 1)
(deny default)
(import "system.sb")
; One program and no other, and no copy of itself: ending it ends everything.
(allow process-exec (literal ${quoted(o.bun)}))
(allow signal (target self))
(allow process-info* (target self))
(allow sysctl-read)
(allow file-read-metadata)
(allow file-read* (literal "/") (subpath "/usr/lib") (subpath "/usr/share") (subpath "/System") (subpath "/dev")
  (subpath "/private/var/db/timezone") (literal ${quoted(o.bun)}) (subpath ${quoted(o.code)}) (subpath ${quoted(o.folder)}))
(allow file-write* (subpath ${quoted(join(o.folder, 'tmp'))}) (literal "/dev/null"))
(allow file-map-executable (literal ${quoted(o.bun)}) (subpath "/usr/lib") (subpath "/System"))
(allow network-outbound (literal ${quoted(join(o.folder, 's'))}))
(deny appleevent-send)
(deny mach-lookup (global-name-prefix "com.apple.pasteboard") (global-name-prefix "com.apple.coreservices")
  (global-name-prefix "com.apple.CoreServices") (global-name-prefix "com.apple.lsd"))
`

export function createMacos(opts: {
  readonly self: readonly [bun: string, entry: string]
  readonly ainaSocket: string
  /** AINA_TERMINAL=macos: someone agreed to the weaker separation of a Mac. */
  readonly agreed: boolean
}): Sandbox {
  /** Short: the path of a Unix socket may hold about 100 bytes. */
  let runtime = ''
  let count = 0
  const running = new Set<Bun.Subprocess>()

  return {
    kind: 'macos',
    most: () => Number.POSITIVE_INFINITY,

    async check() {
      if (!opts.agreed || !existsSync('/usr/bin/sandbox-exec')) return { problem: 'mac', detail: '' }
      runtime ||= realpathSync(mkdtempSync(join(tmpdir(), 'ab-')))
      return null
    },

    async start({ source, timeZone }, listener) {
      const folder = join(runtime, `${++count}`)
      let child: Bun.Subprocess<'ignore', 'pipe', 'pipe'> | null = null
      const end = async () => {
        child?.kill('SIGKILL')
        await child?.exited
        if (child) running.delete(child)
        rmSync(folder, { recursive: true, force: true })
        return { left: null }
      }
      try {
        const temporary = join(folder, 'tmp')
        mkdirSync(temporary, { recursive: true, mode: 0o700 })
        const file = join(folder, 'program.js')
        writeFileSync(file, source, { mode: 0o400 })
        const socket = join(folder, 's')
        const listening = await listenFor(socket)
        chmodSync(socket, 0o600)

        const [bun, entry] = opts.self
        const rules = profile({ bun: realpathSync(bun), code: realpathSync(join(dirname(entry), '..')), folder })
        const argv = [
          '/usr/bin/sandbox-exec',
          '-p',
          rules,
          bun,
          '--no-env-file',
          '--no-install',
          entry,
          '--run',
          socket,
        ]
        child = Bun.spawn(argv, {
          cwd: '/',
          env: {
            HOME: temporary,
            TMPDIR: temporary,
            BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
            ...(timeZone ? { TZ: timeZone } : {}),
          },
          stdin: 'ignore',
          stdout: 'pipe',
          stderr: 'pipe',
        })
        running.add(child)
        const { pid } = child
        const send = talk(await connected(child, listening, listener), listener)
        return {
          file,
          send,
          // Asking takes another program, which is too much to do at every request.
          used: () => null,
          usage() {
            const seen = Bun.spawnSync(['/bin/ps', '-o', 'rss=,time=', '-p', `${pid}`])
              .stdout.toString()
              .trim()
            const [kb, time] = seen.split(/\s+/)
            if (!kb || !time) return null
            // [hours:]minutes:seconds.hundredths
            const seconds = time.split(':').reduce((n, part) => n * 60 + Number(part), 0)
            return { cpuMs: seconds * 1000, memoryMb: Number(kb) / 1024 }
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
      const port = createServer((s) => s.destroy()).listen(0, '127.0.0.1')
      const at = port.address()
      const own = { port: at && typeof at === 'object' ? at.port : 0, socket: opts.ainaSocket, home: homedir() }
      return {
        source: new TextEncoder().encode(probe(own)),
        done: () => void port.close(),
      }
    },

    kill() {
      for (const child of running) child.kill('SIGKILL')
      if (runtime) rmSync(runtime, { recursive: true, force: true })
      runtime = ''
    },
  }
}

const probe = (own: { port: number; socket: string; home: string }) => `
import { readdirSync, writeFileSync } from 'node:fs'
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
// Not only 'yes': one that closes at once may be heard of as an error before it is as a connection.
// Bun calls it so when the system's sandbox says no.
if ((await reach({ port: own.port, host: '127.0.0.1' })) !== 'ECONNREFUSED') wrong.push('no_network: a port of this machine')
if ((await reach({ path: own.socket })) !== 'ECONNREFUSED') wrong.push('not_apart: the socket of aina')
if (can(() => readdirSync(own.home))) wrong.push('not_apart: the home folder')
if (can(() => writeFileSync('../out', ''))) wrong.push('not_apart: a file outside its own folder')
if (can(() => Bun.spawnSync([process.execPath, '-e', '']))) wrong.push('not_apart: it starts programs')
if (wrong.length) throw new Error(wrong.join('; '))
export default { fetch: () => new Response('') }
`
