/** aina's end of the socket: starts the program when it is not already running beside it. */

import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { currentLanguage, inLanguage, serverLanguage } from '../core/speaking'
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
  type Waiting = { resolve(a: { value: unknown; body: Buffer }): void; reject(e: Error): void }
  /** `told`: the program answered the greeting, so it goes by what holds now. Nothing else is asked before. */
  type Line = { readonly socket: Socket; readonly waiting: Map<number, Waiting>; told: boolean }
  let nextId = 0
  let line: Line | null = null
  let connecting: Promise<Line> | null = null
  let child: ChildProcess | null = null
  /** The program started from here is on its way out. The next one starts only then. */
  let leaving = Promise.resolve()
  let stopped = false
  /** Not to be reached, nor started, until `wake`. */
  let resting = false
  /** Whoever is still connecting when this goes up does so for nothing. */
  let era = 0

  const path = opts.socket ?? opts.ownSocket

  function startProgram() {
    if (opts.socket || child) return
    const c = spawn(process.execPath, [opts.entry, '--child'], {
      stdio: ['pipe', 'inherit', 'inherit'],
      env: { ...opts.env },
    })
    child = c
    const over = () => {
      if (child === c) child = null
    }
    c.once('exit', over)
    // It never ran, so it never exits.
    c.on('error', () => c.pid === undefined && over())
  }
  /** It leaves when aina lets go of it, and is made to when it takes too long. */
  function dismiss() {
    const c = child
    if (!c) return
    child = null
    leaving = new Promise((resolve) => {
      const timer = setTimeout(() => c.kill('SIGKILL'), 9_000)
      const over = () => {
        clearTimeout(timer)
        resolve()
      }
      c.once('exit', over)
      c.once('error', () => c.pid === undefined && over())
      c.stdin?.end()
    })
  }

  function attempt(): Promise<Socket | null> {
    return new Promise((resolve) => {
      const s = connect(path)
      s.once('connect', () => resolve(s))
      s.once('error', () => resolve(null))
    })
  }

  async function open(mine: number): Promise<Line> {
    await leaving
    const until = Date.now() + (opts.socket ? 2_000 : 10_000)
    for (;;) {
      if (mine !== era) throw gone()
      // In the loop: the one before may only now have gone.
      startProgram()
      const s = await attempt()
      if (mine !== era) {
        s?.destroy()
        throw gone()
      }
      const l = s && begin(s)
      if (l && (await greet(l))) return l
      if (mine !== era || Date.now() > until) throw gone()
      await new Promise((r) => setTimeout(r, 50))
    }
  }

  /** Nobody asked for what the program says itself: not whoever's request happened to open this connection. */
  const unasked = (tell: () => void) => inLanguage(serverLanguage(), tell)

  function begin(s: Socket): Line {
    const l: Line = { socket: s, waiting: new Map(), told: false }
    const read = frameReader<Said<E>>(isSaid, (m, body) => {
      if ('event' in m) return unasked(() => onEvent(m, Buffer.from(body)))
      const w = l.waiting.get(m.id)
      l.waiting.delete(m.id)
      if (m.ok) w?.resolve({ value: m.value, body: Buffer.from(body) })
      else w?.reject(new ProgramFailure(m.code, String(m.detail ?? '')))
    })
    s.on('data', (chunk: Buffer) => {
      if (line !== l) return
      // Thrown from here it would end all of aina. What cannot be understood, or acted on, ends this connection.
      try {
        read(chunk)
      } catch (e) {
        console.error(`${opts.entry}: ${e instanceof Error ? e.message : String(e)}`)
        s.destroy()
      }
    })
    s.on('error', () => s.destroy())
    s.once('close', () => end(l))
    line = l
    return l
  }
  function end(l: Line) {
    if (line !== l) return
    line = null
    l.socket.destroy()
    for (const w of l.waiting.values()) w.reject(gone())
    l.waiting.clear()
    // One started from here leaves when its connection ends, whichever side ended it.
    dismiss()
    if (l.told) unasked(onClose)
  }

  /** Whether the program was there to hear it. It may still be busy with the aina, or the connection, before. */
  async function greet(l: Line): Promise<boolean> {
    const said = (opts.greeting?.() ?? []).map(({ name, input }) => send(l, name, input))
    const heard = await Promise.all(
      said.map((a) =>
        a.then(
          () => true,
          (e) => !isGone(e),
        ),
      ),
    )
    l.told = line === l && heard.every(Boolean)
    return l.told
  }

  function send(l: Line, name: string, input: unknown, body?: Uint8Array) {
    const id = ++nextId
    const frame = encodeFrame({ id, name, input, language: currentLanguage() }, body)
    return new Promise<{ value: unknown; body: Buffer }>((resolve, reject) => {
      const timer = setTimeout(() => {
        l.waiting.delete(id)
        reject(new ProgramFailure('timeout', name))
      }, requestMs)
      l.waiting.set(id, {
        resolve: (a) => {
          clearTimeout(timer)
          resolve(a)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      l.socket.write(frame)
    })
  }

  function reach(): Promise<Line> {
    if (connecting) return connecting
    const mine = open(era).finally(() => {
      if (connecting === mine) connecting = null
    })
    connecting = mine
    return mine
  }

  async function ask<N extends keyof R & string>(name: N, input: R[N]['in'], body?: Uint8Array): Promise<Answer<R, N>> {
    if (stopped || resting) throw gone()
    const l = line?.told ? line : await reach()
    if (line !== l) throw gone()
    return (await send(l, name, input, body)) as Answer<R, N>
  }

  /** From here on nothing said before counts, whether it was connected or only on its way. */
  function letGo() {
    era++
    connecting = null
    if (line) end(line)
    else dismiss()
  }

  return {
    ask,
    /** Also while it is still being told how things are: what changes meanwhile has to be said too. */
    get connected() {
      return line !== null || connecting !== null
    },
    /** Says goodbye for now: the program ends all it did for aina, and nothing reaches it until `wake`. */
    rest() {
      resting = true
      letGo()
    },
    wake() {
      resting = false
    },
    /** Returns once nothing the program started is left. */
    async stop() {
      stopped = true
      letGo()
      await leaving
      if (!opts.socket && existsSync(dirname(path))) rmSync(dirname(path), { recursive: true, force: true })
    },
  }
}
