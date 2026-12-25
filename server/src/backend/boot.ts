/**
 * What one process of an app's server side runs: it loads the bundled program and speaks for it over the
 * one socket it has (pipe.ts). It already stands where it can reach nothing else (linux.ts, macos.ts), so
 * nothing in this file is what keeps the program apart, and the program may tamper with all of it.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { format } from 'node:util'
import { backendWords } from '../core/text-programs'
import { encodeFrame, frameReader, ProgramFailure } from '../programs/wire'
import type { Env, EnvAnswer, EnvCall, Program, RunContext } from './contract'
import {
  type FromProcess,
  isTaken,
  maxDepth,
  maxDetail,
  maxFromProcess,
  maxHeaderBytes,
  maxPiece,
  type ToProcess,
} from './pipe'

/** What the program is loaded as. */
const programName = 'aina:program'
/** What one run may print before the rest is left out. */
const maxOutput = 64 * 1024

/** As much of a stream's reader as is used: the two declarations of the whole thing do not agree. */
type Reader = { read(): Promise<{ done: boolean; value?: unknown }>; cancel(): Promise<unknown> }
type Running = {
  readonly abort: AbortController
  /** Everything in `waitUntil`, also what is added while waiting. */
  readonly after: Promise<unknown>[]
  readonly bodyDone: PromiseWithResolvers<void>
  reader: Reader | null
  /** What was read and not yet sent. */
  left: Uint8Array | null
}
type Call = {
  readonly answered: PromiseWithResolvers<EnvAnswer>
  body: ReadableStreamDefaultController<Uint8Array> | null
  /** Resolves the body's `pull`. */
  arrived: (() => void) | null
}

/** Places in the program, as contract.ts says they read. */
const placed = (text: string) => text.replaceAll(`${programName}:`, 'server.js:')

/** `at` is where the socket is, or the number of the descriptor that already is connected to it. */
export async function runProcess(at: string): Promise<void> {
  const handed = /^\d+$/.test(at)
  const socket = handed ? connect({ path: '', fd: Number(at) }) : connect(at)
  if (!handed) {
    await new Promise<void>((done, reject) => {
      socket.once('connect', done)
      socket.once('error', reject)
    })
  }
  const send = (m: FromProcess, body?: Uint8Array) => socket.write(encodeFrame(m, body))

  const runs = new Map<string, Running>()
  const calls = new Map<number, Call>()
  const current = new AsyncLocalStorage<string>()
  const printed = new Map<string | null, number>()
  let nextCall = 0
  let program: Program = {}

  const describe = (e: unknown): string => {
    let text: string
    try {
      text = e instanceof Error ? (e.stack ?? `${e.name}: ${e.message}`) : format('%o', e)
      // A stack does not always begin with what was thrown.
      if (e instanceof Error && !text.includes(e.message)) text = `${e.name}: ${e.message}\n${text}`
    } catch {
      text = 'something that cannot be shown'
    }
    return placed(text).slice(0, maxDetail)
  }

  function print(text: string) {
    const run = current.getStore() ?? null
    const before = printed.get(run) ?? 0
    if (before >= maxOutput) return
    printed.set(run, before + text.length)
    send({ t: 'log', run, text: text.slice(0, maxOutput - before) })
  }
  for (const name of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    console[name] = (...args: unknown[]) => print(`${placed(format(...args))}\n`)
  }
  // One request's mistake must not take the others with it.
  process.on('unhandledRejection', (e) => print(`Unhandled rejection: ${describe(e)}\n`))
  process.on('uncaughtException', (e) => print(`Uncaught: ${describe(e)}\n`))

  const refused = (code: string, message: string): EnvAnswer => ({ kind: 'failed', code, message })
  function framed(run: string, id: number, call: EnvCall): [FromProcess, Uint8Array | undefined] {
    const env = { t: 'env', run, call: id } as const
    if (call.kind === 'action')
      return [{ ...env, asked: { kind: 'action', name: call.name, input: call.input } }, undefined]
    if (call.kind === 'file')
      return [{ ...env, asked: { kind: 'file', id: call.id, version: call.version } }, undefined]
    const { connection, method, path, headers, body, standIns = null } = call
    return [
      { ...env, asked: { kind: 'connect', connection, method, path, headers, hasBody: body !== null, standIns } },
      body ?? undefined,
    ]
  }

  function envOf(run: string): Env {
    return async (call: EnvCall, signal?: AbortSignal) => {
      signal?.throwIfAborted()
      const id = ++nextCall
      const [m, body] = framed(run, id, call)
      // Sent all the same, it would end the process, and with it every other request in it.
      if (!isTaken(m)) return refused('invalid', backendWords.badCall(maxDetail, maxHeaderBytes / 1024, maxDepth))
      let frame: Buffer
      try {
        frame = encodeFrame(m, body, maxFromProcess)
      } catch (e) {
        if (!(e instanceof ProgramFailure)) throw e
        return refused(e.code, backendWords.callTooLarge(maxFromProcess / 1024 / 1024))
      }
      const answered = Promise.withResolvers<EnvAnswer>()
      calls.set(id, { answered, body: null, arrived: null })
      const gone = () => {
        send({ t: 'env_cancel', call: id })
        drop(id, signal?.reason ?? new Error('aborted'))
      }
      signal?.addEventListener('abort', gone, { once: true })
      socket.write(frame)
      return answered.promise
    }
  }

  /** The call is over without an end of its own. */
  function drop(id: number, why: unknown) {
    const call = calls.get(id)
    if (!call) return
    calls.delete(id)
    call.answered.reject(why)
    call.body?.error(why)
    call.arrived?.()
  }

  function answered(m: Extract<ToProcess, { t: 'answer' }>) {
    const call = calls.get(m.call)
    if (!call) return
    const { answer } = m
    if (answer.kind !== 'response') {
      calls.delete(m.call)
      return call.answered.resolve(answer)
    }
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        call.body = c
      },
      pull: () =>
        new Promise<void>((done) => {
          call.arrived = done
          send({ t: 'env_pull', call: m.call })
        }),
      cancel: () => {
        calls.delete(m.call)
        send({ t: 'env_cancel', call: m.call })
      },
    })
    call.answered.resolve({ kind: 'response', status: answer.status, headers: answer.headers, body })
  }

  function piece(m: Extract<ToProcess, { t: 'piece' }>, data: Buffer) {
    const call = calls.get(m.call)
    if (!call?.body) return
    const arrived = call.arrived
    call.arrived = null
    if (m.failed) return drop(m.call, new Error('the answer broke off'))
    if (data.length) call.body.enqueue(new Uint8Array(data))
    if (m.last) {
      calls.delete(m.call)
      call.body.close()
    }
    arrived?.()
  }

  const contextOf = (r: Running, run: string): RunContext => ({
    waitUntil(promise) {
      r.after.push(
        Promise.resolve(promise).catch((e) => current.run(run, () => print(`waitUntil failed: ${describe(e)}\n`))),
      )
    },
  })

  async function handle(run: string, work: (r: Running) => Promise<void>) {
    const r: Running = {
      abort: new AbortController(),
      after: [],
      bodyDone: Promise.withResolvers<void>(),
      reader: null,
      left: null,
    }
    runs.set(run, r)
    await current.run(run, async () => {
      try {
        await work(r)
      } catch (e) {
        send({ t: 'threw', run, detail: describe(e) })
      }
      for (let i = 0; i < r.after.length; i++) await r.after[i]
    })
    runs.delete(run)
    printed.delete(run)
    send({ t: 'done', run })
  }

  function fetched(m: Extract<ToProcess, { t: 'fetch' }>, body: Buffer) {
    return handle(m.run, async (r) => {
      if (typeof program.fetch !== 'function') throw new Error('the program has no fetch handler')
      const bodiless = !m.hasBody || m.method === 'GET' || m.method === 'HEAD'
      const request = new Request(`http://app.invalid${m.path}`, {
        method: m.method,
        headers: m.headers.map(([k, v]): [string, string] => [k, v]),
        body: bodiless ? null : new Uint8Array(body),
        signal: r.abort.signal,
      })
      const response = await program.fetch(request, envOf(m.run), contextOf(r, m.run))
      if (!(response instanceof Response)) throw new Error('fetch did not return a Response')
      if (r.abort.signal.aborted) return void response.body?.cancel().catch(() => undefined)
      const head = { t: 'head', run: m.run, status: response.status, headers: [...response.headers] } as const
      if (!isTaken(head)) {
        response.body?.cancel().catch(() => undefined)
        throw new Error(backendWords.badResponse(maxHeaderBytes / 1024))
      }
      r.reader = response.body?.getReader() ?? null
      send(head)
      await r.bodyDone.promise
    })
  }

  /** The next piece of an answer. */
  async function pulled(run: string) {
    const r = runs.get(run)
    if (!r) return
    await current.run(run, async () => {
      try {
        while (!r.left?.length) {
          const next = r.reader ? await r.reader.read() : null
          if (r.abort.signal.aborted) return
          if (!next || next.done) {
            send({ t: 'chunk', run, last: true })
            return r.bodyDone.resolve()
          }
          if (!(next.value instanceof Uint8Array)) throw new Error('the body of a Response has to be bytes')
          r.left = next.value
        }
        send({ t: 'chunk', run, last: false }, r.left.subarray(0, maxPiece))
        r.left = r.left.subarray(maxPiece)
      } catch (e) {
        send({ t: 'threw', run, detail: describe(e) })
        r.bodyDone.resolve()
      }
    })
  }

  async function load(file: string) {
    try {
      const source = readFileSync(file, 'utf8')
      // A name that does not change for a file that does: the platform's own code loads nothing by a path it
      // is handed (layers.ts).
      Bun.plugin({
        name: programName,
        setup: (build) => void build.module(programName, () => ({ contents: source, loader: 'js' })),
      })
      const loaded: { default?: unknown } = await import('aina:program')
      const found = loaded.default as Program | undefined
      if (!found || (typeof found.fetch !== 'function' && typeof found.scheduled !== 'function')) {
        throw new Error('the default export has neither fetch nor scheduled')
      }
      program = found
      send({ t: 'loaded', error: null })
    } catch (e) {
      send({ t: 'loaded', error: describe(e) })
    }
  }

  const read = frameReader<ToProcess>(
    (m) => typeof m.t === 'string',
    (m, body) => {
      if (m.t === 'load') void load(m.file)
      else if (m.t === 'fetch') void fetched(m, Buffer.from(body))
      else if (m.t === 'scheduled') {
        void handle(m.run, async (r) => {
          if (typeof program.scheduled !== 'function') throw new Error('the program has no scheduled handler')
          const controller = { cron: m.cron, scheduledTime: m.scheduledTime }
          await program.scheduled(controller, envOf(m.run), contextOf(r, m.run))
        })
      } else if (m.t === 'pull') void pulled(m.run)
      else if (m.t === 'cancel') {
        const r = runs.get(m.run)
        r?.abort.abort()
        r?.reader?.cancel().catch(() => undefined)
        r?.bodyDone.resolve()
      } else if (m.t === 'answer') answered(m)
      else piece(m, Buffer.from(body))
    },
  )
  socket.on('data', read)
  socket.on('error', () => process.exit(0))
  socket.on('close', () => process.exit(0))
  send({ t: 'ready' })
}
