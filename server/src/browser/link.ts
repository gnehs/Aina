/** aina's end of the socket: starts the browser program when it is not already running beside it. */
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import {
  type BrowserEvent,
  BrowserFailure,
  encodeFrame,
  type FromBrowser,
  frameReader,
  type RequestName,
  type Requests,
  type ToBrowser,
} from './protocol'

export type LinkOptions = {
  /** Where the browser program listens on its own, or null to start one. */
  readonly socket: string | null
  readonly ownSocket: string
  readonly users: string
  /** What Aina answers to, as in AINA_ORIGIN: the browser must not open it. */
  readonly origins: string
  readonly env: Readonly<Record<string, string | undefined>>
}
export type Answer<N extends RequestName> = { readonly value: Requests[N]['out']; readonly body: Buffer }

/** Longer than anything the program allows itself, so its own answer arrives first. */
const requestMs = 55_000

export function createLink(opts: LinkOptions, onEvent: (e: BrowserEvent, body: Buffer) => void) {
  const waiting = new Map<number, { resolve(a: { value: unknown; body: Buffer }): void; reject(e: Error): void }>()
  let nextId = 0
  let socket: Socket | null = null
  let connecting: Promise<Socket> | null = null
  let child: ChildProcess | null = null
  let stopped = false

  const path = opts.socket ?? opts.ownSocket

  function startProgram() {
    if (opts.socket || (child && child.exitCode === null && child.signalCode === null)) return
    const pass = ['PATH', 'HOME', 'TMPDIR', 'TZ', 'XDG_RUNTIME_DIR', 'FONTCONFIG_PATH', 'LIBVA_DRIVER_NAME']
    const settings = Object.keys(opts.env).filter(
      (k) => k.startsWith('AINA_BROWSER') || k === 'AINA_CHROMIUM' || k === 'AINA_APP_ORIGIN',
    )
    const env: Record<string, string> = {}
    for (const k of [...pass, ...settings]) {
      const v = opts.env[k]
      if (v) env[k] = v
    }
    env.AINA_BROWSER_SOCKET = path
    env.AINA_BROWSER_USERS = opts.users
    env.AINA_ORIGIN = opts.origins
    child = spawn(process.execPath, [join(import.meta.dir, 'main.ts'), '--child'], {
      stdio: ['pipe', 'inherit', 'inherit'],
      env,
    })
    child.on('error', () => undefined)
  }

  function attempt(): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const s = connect(path)
      s.once('connect', () => resolve(s))
      s.once('error', reject)
    })
  }

  async function open(): Promise<Socket> {
    startProgram()
    const until = Date.now() + (opts.socket ? 2_000 : 10_000)
    for (;;) {
      try {
        return ready(await attempt())
      } catch {
        if (stopped || Date.now() > until) throw new BrowserFailure('crashed', 'program')
        await new Promise((r) => setTimeout(r, 50))
      }
    }
  }

  function ready(s: Socket): Socket {
    const read = frameReader<FromBrowser>((m, body) => {
      if ('event' in m) return onEvent(m, Buffer.from(body))
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      if (m.ok) w?.resolve({ value: m.value, body: Buffer.from(body) })
      else w?.reject(new BrowserFailure(m.code, m.detail))
    })
    s.on('data', (chunk: Buffer) => read(chunk))
    s.on('error', () => s.destroy())
    s.once('close', () => {
      socket = null
      for (const w of waiting.values()) w.reject(new BrowserFailure('crashed', 'program'))
      waiting.clear()
    })
    socket = s
    return s
  }

  async function ask<N extends RequestName>(name: N, input: Requests[N]['in'], body?: Uint8Array): Promise<Answer<N>> {
    if (stopped) throw new BrowserFailure('crashed', 'program')
    if (!socket) {
      connecting ??= open().finally(() => {
        connecting = null
      })
      await connecting
    }
    const s = socket
    if (!s) throw new BrowserFailure('crashed', 'program')
    const id = ++nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id)
        reject(new BrowserFailure('timeout', name))
      }, requestMs)
      waiting.set(id, {
        resolve: (a) => {
          clearTimeout(timer)
          resolve(a as Answer<N>)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      s.write(encodeFrame({ id, name, input } as ToBrowser, body))
    })
  }

  return {
    ask,
    get connected() {
      return socket !== null
    },
    /** Returns once no browser of ours is left. */
    async stop() {
      stopped = true
      const c = child
      const exited = c && c.exitCode === null && c.signalCode === null ? new Promise((r) => c.once('exit', r)) : null
      socket?.destroy()
      c?.stdin?.end()
      if (c && exited) {
        const timer = setTimeout(() => c.kill('SIGKILL'), 9_000)
        await exited
        clearTimeout(timer)
      }
      if (!opts.socket && existsSync(dirname(path))) rmSync(dirname(path), { recursive: true, force: true })
    },
  }
}
export type Link = ReturnType<typeof createLink>
