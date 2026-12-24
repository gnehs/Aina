/** The backend program for real, and asking it for things, as its tests do. */
import { chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { reader } from '../backend/config'
import {
  type BackendAnswer,
  type BackendRequest,
  type BackendRunner,
  type Env,
  type EnvCall,
  RunFailure,
  type RunRecord,
  type Unit,
} from '../backend/contract'
import { type Live, startHost } from '../backend/host'
import { createLinux } from '../backend/linux'
import { createMacos } from '../backend/macos'
import { createBackendRunner } from '../backend/runner'
import type { Sandbox } from '../backend/sandbox'
import type { NodeId } from '../core/ids'
import { askLandlock, findTools, type Tools } from '../programs/linux-steps'

export const mac = process.platform === 'darwin'
/** Linux needs root and the capabilities of compose.yaml: `bun run --cwd server test:terminal`. */
export const able =
  mac || (process.platform === 'linux' && process.getuid?.() === 0 && !!process.env.AINA_TERMINAL_TEST)
export const entry = join(import.meta.dir, '..', 'backend', 'main.ts')

type Over = Partial<Omit<Live, 'process'>> & { readonly process?: Partial<Live['process']> }

type Options = {
  readonly sandboxed?: (s: Sandbox) => Sandbox
  /** Where everything goes, when it is shared with the terminal program. */
  readonly dir?: string
  /** Linux: aina's user, whose folder the socket is in, as in compose. */
  readonly aina?: number
  /** Linux: what the program believes aina's socket to be, and the tools it finds. */
  readonly ainaSocket?: string
  readonly tools?: Tools
  /** Linux: where processes have their temporary files, instead of some of what compose.yaml gives them. */
  readonly temporary?: readonly string[]
  /** Linux: how many of those it takes. One is for trying the limits. */
  readonly folders?: number
  /** Linux without Landlock: what a process sees as `/`, and what the kernel tells of one. */
  readonly root?: string
  readonly statusOf?: (pid: number) => string
}

const asIfNone = !!process.env.AINA_TEST_NO_LANDLOCK
/** The kernel has no Landlock, or the tests are run as if: `/usr` is all a process sees (linux.ts, `root`). */
export const rooted =
  asIfNone ||
  (!mac && able && Bun.spawnSync([(findTools() as Tools).perl, '-e', askLandlock]).stdout.toString() === 'none')
/** What a process says its folder is, as others find it. */
export const outside = (home: string) => (rooted ? `/usr${home}` : home)
/** The folders of compose.yaml no program of a test has yet. Each takes a few: two may run at once. */
const places = '/usr/aina/tmp'
const spare = existsSync(places) ? readdirSync(places).map((name) => join(places, name, 'own')) : []

export function testFolder() {
  const dir = realpathSync(mkdtempSync(join(process.env.AINA_TERMINAL_TEST ?? tmpdir(), 'ab-test-')))
  // Passed through by the processes' users, as /run is.
  if (!mac) chmodSync(dir, 0o711)
  return dir
}

export async function startedBackend(over: Over = {}, options: Options = {}) {
  const { sandboxed = (s: Sandbox) => s, aina, tools } = options
  const dir = options.dir ?? testFolder()
  const socket = join(dir, 'sock', 'b.sock')
  const runtime = join('/usr/aina/run', basename(dir))
  if (able && !mac) {
    mkdirSync(runtime, { recursive: true })
    for (const passed of [dirname(runtime), runtime]) chmodSync(passed, 0o711)
  }
  const taken = spare.splice(0, options.folders ?? 8)
  if (aina !== undefined) {
    mkdirSync(join(dir, 'sock'), { recursive: true, mode: 0o700 })
    chownSync(join(dir, 'sock'), aina, aina)
  }
  const read = reader({})
  const logged: string[] = []
  const log = (m: string) => logged.push(m)
  const self = [process.execPath, rooted ? '/usr/lib/aina/backend.js' : entry] as const
  const sandbox = sandboxed(
    mac
      ? createMacos({ self, ainaSocket: socket, agreed: true })
      : createLinux({
          runtime,
          temporary: () => options.temporary ?? taken,
          root: options.root ?? '/usr',
          ...(asIfNone ? { landlock: 'none' } : {}),
          ...(options.statusOf ? { statusOf: options.statusOf } : {}),
          self,
          ainaSocket: options.ainaSocket ?? socket,
          aina: () => (aina === undefined ? [] : [aina]),
          log,
          ...(tools ? { tools } : {}),
        }),
  )
  const host = await startHost(
    {
      socket,
      read(told) {
        const live = read(told)
        const { process: limits, ...rest } = over
        return { ...live, ...rest, process: { ...live.process, ...limits } }
      },
    },
    sandbox,
    log,
  )
  const runner = createBackendRunner({ AINA_BACKEND_SOCKET: socket }, { told: () => ({ set: {}, origins: '' }) })
  const records: RunRecord[] = []
  runner.onRun((r) => records.push(r))
  return {
    dir,
    /** Where the sandbox keeps a folder for each process. */
    runtime,
    socket,
    host,
    runner,
    records,
    logged,
    async stop() {
      await runner.stop()
      await host.stop()
      spare.push(...taken)
      rmSync(dir, { recursive: true, force: true })
      if (!mac) rmSync(runtime, { recursive: true, force: true })
    },
  }
}

export const bytes = (text: string) => new TextEncoder().encode(text)
export const codeOf = (source: Uint8Array) => new Bun.CryptoHasher('sha256').update(source).digest('hex')

/** A unit whose program is `source`, an ES module, in a share of its own. */
export function unit(source: string, who = 'usr_one', app = 'nod_app', mode: Unit['mode'] = 'live'): Unit {
  const program = bytes(source)
  return { app: app as NodeId, build: codeOf(program), who, share: who, mode, source: async () => program }
}

export const asked = (path = '/', over: Partial<BackendRequest> = {}): BackendRequest => ({
  method: 'GET',
  path,
  headers: [],
  body: null,
  signal: new AbortController().signal,
  ...over,
})

export const noEnv: Env = async () => ({ kind: 'failed', code: 'not_found', message: '' })
export const textOf = (a: BackendAnswer) => new Response(a.body).text()

/** Waits until `check` says something other than undefined. */
export async function eventually<T>(check: () => T | undefined | false | Promise<T | undefined | false>, ms = 10_000) {
  const until = Date.now() + ms
  for (;;) {
    const found = await check()
    if (found !== undefined && found !== false) return found
    if (Date.now() > until) throw new Error(`never: ${check}`)
    await Bun.sleep(25)
  }
}

/**
 * A program that does what it is told: the body of a request is the body of an async function, and what it
 * returns comes back as JSON. It sees `fs`, `net`, `os`, `cp`, `env`, `context` and `request`, and `keep`,
 * which lasts as long as its process.
 */
export const actor = `
import * as fs from 'node:fs'
import * as net from 'node:net'
import * as os from 'node:os'
import * as cp from 'node:child_process'
const AsyncFunction = (async () => {}).constructor
const keep = {}
export default {
  async fetch(request, env, context) {
    const run = new AsyncFunction('fs', 'net', 'os', 'cp', 'env', 'context', 'request', 'keep', await request.text())
    return Response.json({ value: (await run(fs, net, os, cp, env, context, request, keep)) ?? null })
  },
}
`

/** What `code` returns in the process of `unit`. */
export async function act<T = unknown>(runner: BackendRunner, at: Unit, code: string, env: Env = noEnv): Promise<T> {
  const answer = await runner.fetch(at, asked('/act', { method: 'POST', body: bytes(code) }), env)
  return (JSON.parse(await textOf(answer)) as { value: T }).value
}

/** In a program made of `actor`: whether it can, and if not why. */
export const canDo = `
const can = async (f) => {
  try { await f(); return 'yes' } catch (e) { return e.code ?? e.message }
}
const reach = (to) => new Promise((done) => {
  const s = net.connect(to)
  s.once('connect', () => { s.destroy(); done('yes') })
  s.once('error', (e) => done(e.code ?? e.message))
  setTimeout(() => { s.destroy(); done('timeout') }, 3000)
})
`

/** An `Env` whose calls wait until the test lets them go. */
export function held() {
  const gate = Promise.withResolvers<void>()
  const calls: EnvCall[] = []
  const env: Env = async (call) => {
    calls.push(call)
    await gate.promise
    return { kind: 'value', value: 'let go' }
  }
  return { env, calls, release: () => gate.resolve() }
}

/** Why a promise was rejected: the code of a `RunFailure`. */
export const why = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof RunFailure ? e.code : String(e)),
  )
