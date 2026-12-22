/** aina's end of the socket: starts the program when it is not already running beside it. */
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { dirname } from 'node:path'
import {
  type Asked,
  type EventOf,
  encodeFrame,
  frameReader,
  isObject,
  ProgramFailure,
  type RequestTable,
  type Said,
} from './wire'

export type LinkOptions<R extends RequestTable> = {
  /** Where the program listens on its own, or null to start one. */
  readonly socket: string | null
  readonly ownSocket: string
  /** What to run, and all it is told, when it is started from here. */
  readonly entry: string
  readonly env: Readonly<Record<string, string>>
  /** Said first on every new connection, before anything else is asked: what the program must know. */
  readonly greeting?: () => readonly Omit<Asked<R>, 'id'>[]
}
export type Answer<R extends RequestTable, N extends keyof R> = { readonly value: R[N]['out']; readonly body: Buffer }

/** Longer than anything a program allows itself, so its own answer arrives first. */
const requestMs = 55_000

/** `crashed` with the detail `program`: there is no program to ask. */
const gone = () => new ProgramFailure('crashed', 'program')
export const isGone = (e: unknown): boolean =>
  e instanceof ProgramFailure && e.code === 'crashed' && e.detail === 'program'

const isSaid = (m: Readonly<Record<string, unknown>>) =>
  'event' in m
    ? typeof m.event === 'string' && isObject(m.value)
    : typeof m.id === 'number' && (m.ok === true || (m.ok === false && typeof m.code === 'string'))

export function createLink<R extends RequestTable, E>(
  opts: LinkOptions<R>,
  onEvent: (e: EventOf<E>, body: Buffer) => void,
  onClose: () => void = () => undefined,
) {
  const waiting = new Map<number, { resolve(a: { value: unknown; body: Buffer }): void; reject(e: Error): void }>()
  let nextId = 0
  let socket: Socket | null = null
  let connecting: Promise<Socket> | null = null
  let child: ChildProcess | null = null
  let stopped = false
  /** Not to be reached, nor started, until `wake`. */
  let resting = false

  const path = opts.socket ?? opts.ownSocket

  function startProgram() {
    if (opts.socket || (child && child.exitCode === null && child.signalCode === null)) return
    child = spawn(process.execPath, [opts.entry, '--child'], {
      stdio: ['pipe', 'inherit', 'inherit'],
      env: { ...opts.env },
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
    const until = Date.now() + (opts.socket ? 2_000 : 10_000)
    for (;;) {
      // In the loop: the one before may still be on its way out.
      startProgram()
      try {
        return ready(await attempt())
      } catch {
        if (stopped || resting || Date.now() > until) throw gone()
        await new Promise((r) => setTimeout(r, 50))
      }
    }
  }

  function ready(s: Socket): Socket {
    const read = frameReader<Said<E>>(isSaid, (m, body) => {
      if ('event' in m) return onEvent(m, Buffer.from(body))
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      if (m.ok) w?.resolve({ value: m.value, body: Buffer.from(body) })
      else w?.reject(new ProgramFailure(m.code, String(m.detail ?? '')))
    })
    s.on('data', (chunk: Buffer) => {
      // Thrown from here it would end all of aina. What cannot be understood, or acted on, ends this connection.
      try {
        read(chunk)
      } catch (e) {
        console.error(`${opts.entry}: ${e instanceof Error ? e.message : String(e)}`)
        s.destroy()
      }
    })
    s.on('error', () => s.destroy())
    s.once('close', () => {
      socket = null
      for (const w of waiting.values()) w.reject(gone())
      waiting.clear()
      onClose()
    })
    for (const { name, input } of opts.greeting?.() ?? []) s.write(encodeFrame({ id: ++nextId, name, input }))
    socket = s
    return s
  }

  async function ask<N extends keyof R & string>(name: N, input: R[N]['in'], body?: Uint8Array): Promise<Answer<R, N>> {
    if (stopped || resting) throw gone()
    if (!socket) {
      connecting ??= open().finally(() => {
        connecting = null
      })
      await connecting
    }
    const s = socket
    if (!s) throw gone()
    const id = ++nextId
    const frame = encodeFrame({ id, name, input }, body)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id)
        reject(new ProgramFailure('timeout', name))
      }, requestMs)
      waiting.set(id, {
        resolve: (a) => {
          clearTimeout(timer)
          resolve(a as Answer<R, N>)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      s.write(frame)
    })
  }

  return {
    ask,
    get connected() {
      return socket !== null
    },
    /** Says goodbye for now: the program ends all it did for aina, and nothing reaches it until `wake`. */
    rest() {
      resting = true
      socket?.destroy()
    },
    wake() {
      resting = false
    },
    /** Returns once nothing the program started is left. */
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
