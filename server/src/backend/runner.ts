/**
 * aina's end of the backend program: the `BackendRunner` of contract.ts, over a Unix socket. Every call of a
 * program's `env` arrives here and goes to the `Env` of the run it was made in, and to no other: the program
 * only forwards, and keeps the runs apart.
 */
import { dirname, join } from 'node:path'
import { backendWords } from '../core/text-programs'
import { type Env as Environment, envFor, type Told } from '../programs/config'
import { createLink, isGone } from '../programs/link'
import { ownSocketPath } from '../programs/serve'
import { type EventOf, maxFrame, ProgramFailure } from '../programs/wire'
import {
  type BackendAnswer,
  type BackendRequest,
  type BackendRunner,
  type Env,
  type EnvCall,
  RunFailure,
  type RunRecord,
  type Unit,
  type UnitKey,
} from './contract'
import { maxPiece } from './pipe'
import type { Events, Requests, RunFailed } from './protocol'

export type Runner = BackendRunner & {
  /** A setting of this part may have changed. */
  settingsChanged(): void
}

const passed = ['PATH', 'HOME', 'TMPDIR', 'AINA_PORT', 'AINA_TERMINAL', 'AINA_BACKEND_RUNTIME']
/** Under what a request of the link may take. */
const longestGraceMs = 45_000

/** Where nothing runs programs: every ask says why. */
export function absentRunner(why: () => string): Runner {
  const no = () => Promise.reject(new RunFailure('unavailable', why()))
  return {
    problem: async () => why(),
    tryOut: no,
    fetch: no,
    scheduled: no,
    end: async () => undefined,
    onRun: () => undefined,
    stop: async () => undefined,
    settingsChanged: () => undefined,
  }
}

/** As much of a stream's reader as is used: the two declarations of the whole thing do not agree. */
type Reader = { read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>; cancel(): Promise<unknown> }
type Call = { readonly abort: AbortController; reader: Reader | null; left: Uint8Array | null }
type Run = {
  readonly unit: Unit
  readonly env: Env
  readonly calls: Map<string, Call>
  /** The answer of a fetch, or the end of a scheduled call. */
  readonly answered: PromiseWithResolvers<BackendAnswer>
  body: ReadableStreamDefaultController<Uint8Array> | null
  /** Resolves the body's `pull`. */
  arrived: (() => void) | null
  unlisten: (() => void) | null
  readonly scheduled: boolean
}

const keyOf = ({ app, build, who, mode }: Unit): UnitKey => ({ app, build, who, mode })
const failure = (f: RunFailed) => new RunFailure(f.code, f.detail)

/**
 * With AINA_TERMINAL_SOCKET the program runs beside aina, in the terminal's container, and listens beside
 * its socket (compose). On a Mac aina starts it itself. `env` null: not offered at all.
 */
export function createBackendRunner(env: Environment | null, opts: { told: () => Told }): Runner {
  const terminal = env?.AINA_TERMINAL_SOCKET?.trim()
  const socket = env?.AINA_BACKEND_SOCKET?.trim() || (terminal ? join(dirname(terminal), 'b.sock') : null)
  if (!env || (!socket && process.platform !== 'darwin')) return absentRunner(() => backendWords.absent)
  if (!socket && env.AINA_TERMINAL !== 'macos') return absentRunner(() => backendWords.mac)

  const runs = new Map<string, Run>()
  const listeners = new Set<(run: RunRecord) => void>()
  /** What `end` is ending at once. */
  const ending = new Set<(unit: UnitKey) => boolean>()
  const ownSocket = ownSocketPath('backend')
  /** The program answered on this connection. Whatever fails from then on may have reached it. */
  let here = false
  /** How often `end` was asked for. */
  let ends = 0
  const link = createLink<Requests, Events>(
    {
      socket,
      ownSocket,
      entry: join(import.meta.dir, 'main.ts'),
      env: { ...envFor('terminal', env, passed), AINA_BACKEND_SOCKET: ownSocket },
      greeting: () => [{ name: 'configure', input: opts.told() }],
    },
    heard,
    lost,
  )
  /** For what nobody waits for: a program that is gone has ended everything anyway. */
  const tell = <N extends keyof Requests & string>(name: N, input: Requests[N]['in'], body?: Uint8Array) =>
    void link.ask(name, input, body).catch((e) => {
      if (!isGone(e)) console.error(`backend: ${name}: ${e instanceof Error ? e.message : String(e)}`)
    })

  // ——— The calls of `env` ———

  const failed = (id: string, code: string, message: string) =>
    tell('env_answer', { call: id, answer: { kind: 'failed', code, message } })

  function dropCall(run: Run, id: string) {
    const call = run.calls.get(id)
    if (!call) return
    run.calls.delete(id)
    call.abort.abort()
    call.reader?.cancel().catch(() => undefined)
  }

  async function asked(e: Events['env'], body: Buffer) {
    const run = runs.get(e.run)
    if (!run) return failed(e.call, 'over', '')
    const call: Call = { abort: new AbortController(), reader: null, left: null }
    run.calls.set(e.call, call)
    const what: EnvCall =
      e.asked.kind !== 'connect'
        ? e.asked
        : {
            kind: 'connect',
            connection: e.asked.connection,
            method: e.asked.method,
            path: e.asked.path,
            headers: e.asked.headers,
            body: e.asked.hasBody ? new Uint8Array(body) : null,
            standIns: e.asked.standIns,
          }
    try {
      const answer = await run.env(what, call.abort.signal)
      // Given up on while aina was at it.
      if (run.calls.get(e.call) !== call) {
        if (answer.kind === 'response') answer.body.cancel().catch(() => undefined)
        return
      }
      if (answer.kind !== 'response') {
        await link.ask('env_answer', { call: e.call, answer })
        run.calls.delete(e.call)
        return
      }
      call.reader = answer.body.getReader()
      const { status, headers } = answer
      await link.ask('env_answer', { call: e.call, answer: { kind: 'response', status, headers } })
    } catch (why) {
      if (run.calls.get(e.call) !== call || isGone(why)) return
      dropCall(run, e.call)
      if (why instanceof ProgramFailure && why.code === 'too_large') {
        return failed(e.call, why.code, backendWords.answerTooLarge(maxFrame / 1024 / 1024))
      }
      console.error(`backend: env: ${why instanceof Error ? why.message : String(why)}`)
      failed(e.call, 'internal', '')
    }
  }

  async function pulled(id: string) {
    const run = [...runs.values()].find((r) => r.calls.has(id))
    const call = run?.calls.get(id)
    if (!run || !call?.reader) return
    try {
      while (!call.left?.length) {
        const next = await call.reader.read()
        if (run.calls.get(id) !== call) return
        if (next.done) {
          run.calls.delete(id)
          return tell('env_piece', { call: id, last: true, failed: false })
        }
        call.left = next.value ?? null
      }
      tell('env_piece', { call: id, last: false, failed: false }, call.left.subarray(0, maxPiece))
      call.left = call.left.subarray(maxPiece)
    } catch {
      if (run.calls.get(id) !== call) return
      dropCall(run, id)
      tell('env_piece', { call: id, last: true, failed: true })
    }
  }

  // ——— Runs ———

  function over(id: string, run: Run) {
    runs.delete(id)
    run.unlisten?.()
    for (const call of [...run.calls.keys()]) dropCall(run, call)
  }

  function broke(run: Run, why: RunFailure) {
    run.answered.reject(why)
    run.body?.error(why)
    run.body = null
    run.arrived?.()
  }

  function answered(e: Events['answered']) {
    const run = runs.get(e.run)
    if (!run) return
    if ('failed' in e.answer) return run.answered.reject(failure(e.answer.failed))
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        run.body = c
      },
      pull: () =>
        new Promise<void>((done) => {
          run.arrived = done
          tell('take', { run: e.run })
        }),
      cancel: () => {
        run.body = null
        tell('drop', { run: e.run })
      },
    })
    run.answered.resolve({ status: e.answer.status, headers: e.answer.headers, body })
  }

  function piece(e: Events['piece'], data: Buffer) {
    const run = runs.get(e.run)
    if (!run?.body) return
    const arrived = run.arrived
    run.arrived = null
    if (e.failed) return broke(run, failure(e.failed))
    if (data.length) run.body.enqueue(new Uint8Array(data))
    if (e.last) {
      run.body.close()
      run.body = null
    }
    arrived?.()
  }

  async function wanted(id: string) {
    const run = runs.get(id)
    let source: Uint8Array | null = null
    try {
      source = (await run?.unit.source()) ?? null
    } catch (e) {
      console.error(`backend: a program could not be read: ${e instanceof Error ? e.message : String(e)}`)
    }
    tell('give', { run: id, failed: source === null }, source ?? undefined)
  }

  function ran(e: Events['ran']) {
    for (const listener of listeners) {
      try {
        listener(e.record)
      } catch (why) {
        console.error(`backend: a record was not kept: ${why instanceof Error ? why.message : String(why)}`)
      }
    }
    const run = runs.get(e.run)
    if (!run) return
    over(e.run, run)
    const { failure: f } = e.record
    if (f) return broke(run, new RunFailure(f.code, f.detail))
    if (run.scheduled) run.answered.resolve({ status: 200, headers: [], body: new ReadableStream() })
  }

  function heard(e: EventOf<Events>, body: Buffer) {
    if (e.event === 'env') void asked(e.value, body)
    else if (e.event === 'env_pull') void pulled(e.value.call)
    else if (e.event === 'env_cancel') {
      for (const run of runs.values()) dropCall(run, e.value.call)
    } else if (e.event === 'want') void wanted(e.value.run)
    else if (e.event === 'answered') answered(e.value)
    else if (e.event === 'piece') piece(e.value, body)
    else ran(e.value)
  }

  function lost() {
    here = false
    for (const [id, run] of runs) {
      over(id, run)
      broke(run, new RunFailure('crashed', 'the backend program is gone'))
    }
  }

  /** Before a run is handed over: a program that is not there, as while everything restarts, began nothing. */
  async function reach() {
    if (here) return
    const before = ends
    try {
      await link.ask('hello', {})
    } catch (e) {
      console.error(`backend: ${e instanceof Error ? e.message : String(e)}`)
      throw new RunFailure('unavailable', backendWords.no_program)
    }
    here = true
    // It may have been this run's process that was to end, and nobody knew of the run yet.
    if (ends !== before) throw new RunFailure('busy', '')
  }

  function start(unit: Unit, env: Env, scheduled: boolean) {
    const key = keyOf(unit)
    if ([...ending].some((which) => which(key))) throw new RunFailure('busy', '')
    const id = crypto.randomUUID()
    const run: Run = {
      unit,
      env,
      calls: new Map(),
      answered: Promise.withResolvers<BackendAnswer>(),
      body: null,
      arrived: null,
      unlisten: null,
      scheduled,
    }
    // Rejected before it is waited for when the request could not even be sent.
    run.answered.promise.catch(() => undefined)
    runs.set(id, run)
    return { id, run, key }
  }

  async function send<N extends 'fetch' | 'scheduled'>(
    id: string,
    run: Run,
    name: N,
    input: Requests[N]['in'],
    body?: Uint8Array,
  ) {
    try {
      await link.ask(name, input, body)
    } catch (e) {
      over(id, run)
      console.error(`backend: ${e instanceof Error ? e.message : String(e)}`)
      throw new RunFailure('crashed', 'the backend program is gone')
    }
  }

  return {
    async problem() {
      try {
        return (await link.ask('hello', {})).value.problem
      } catch (e) {
        if (!isGone(e)) console.error(`backend: ${e instanceof Error ? e.message : String(e)}`)
        return backendWords.no_program
      }
    },

    async tryOut(_code, source) {
      let failed: RunFailed | null
      try {
        failed = (await link.ask('try_out', {}, source)).value.failed
      } catch {
        throw new RunFailure('unavailable', backendWords.no_program)
      }
      if (!failed) return { ok: true }
      if (failed.code === 'busy' || failed.code === 'unavailable') throw failure(failed)
      return { ok: false, detail: failed.detail }
    },

    async fetch(unit: Unit, request: BackendRequest, env: Env) {
      await reach()
      if (request.signal.aborted) throw new RunFailure('timeout', 'whoever asked is gone')
      const { id, run, key } = start(unit, env, false)
      const gone = () => {
        const why = new RunFailure('timeout', 'whoever asked is gone')
        tell('drop', { run: id })
        broke(run, why)
      }
      request.signal.addEventListener('abort', gone, { once: true })
      run.unlisten = () => request.signal.removeEventListener('abort', gone)
      const { method, path, headers, body } = request
      await send(
        id,
        run,
        'fetch',
        { run: id, unit: key, share: unit.share, method, path, headers, hasBody: body !== null },
        body ?? undefined,
      )
      return run.answered.promise
    },

    async scheduled(unit, at, env) {
      await reach()
      const { id, run, key } = start(unit, env, true)
      await send(id, run, 'scheduled', {
        run: id,
        unit: key,
        share: unit.share,
        cron: at.cron,
        scheduledTime: at.scheduledTime,
      })
      await run.answered.promise
    },

    async end(which, graceMs) {
      ends++
      // Nothing was ever asked of it, so nothing of it runs.
      if (!link.connected) return
      if (graceMs <= 0) ending.add(which)
      try {
        const units = (await link.ask('units', {})).value.units.filter(which)
        const ms = Math.min(Math.max(0, graceMs), longestGraceMs)
        if (units.length) await link.ask('end', { units, graceMs: ms })
      } catch (e) {
        // Gone, and with it all it was running.
        if (!isGone(e)) throw e
      } finally {
        ending.delete(which)
      }
    },

    onRun: (listener) => void listeners.add(listener),

    async stop() {
      lost()
      await link.stop()
    },

    settingsChanged() {
      if (link.connected) tell('configure', opts.told())
    },
  }
}
