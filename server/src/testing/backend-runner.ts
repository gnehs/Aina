/**
 * A BackendRunner (backend/contract.ts) that runs programs in this very process. It keeps nothing apart,
 * so it is only for tests and for the browser checks: the server is never started with it.
 */
import { runInThisContext } from 'node:vm'
import {
  type BackendRunner,
  type Env,
  RunFailure,
  type RunFailureCode,
  type RunRecord,
  type Unit,
  type UnitKey,
} from '../backend/contract'

type Program = {
  fetch?: (request: Request, env: Env, ctx: { waitUntil(work: Promise<unknown>): void }) => Promise<Response> | Response
  scheduled?: (
    at: { cron: string; scheduledTime: number },
    env: Env,
    ctx: { waitUntil(work: Promise<unknown>): void },
  ) => unknown
}

/**
 * The program's one export turned into what a script answers with, so it can be run under the name
 * `server.js` without loading a module. Node's own modules, which the real runner has, are not there.
 */
function load(source: Uint8Array, print: (...said: unknown[]) => void): Program {
  const code = Buffer.from(source).toString('utf8')
  const exported = /export \{\s*([\w$]+) as default\s*\};/
  if (!exported.test(code)) throw new Error('not a bundled program')
  // On the first line, so every line keeps its number.
  const script = `(console) => {${code.replace(exported, 'return $1')}\n}`
  const made = runInThisContext(script, { filename: 'server.js' }) as (console: object) => Program
  return made({ log: print, info: print, warn: print, error: print, debug: print })
}

export function createInProcessRunner() {
  /** `retired`: it may finish what it has in hand, and is gone then. What comes next gets another. */
  type Running = {
    id: string
    key: UnitKey
    program: Promise<Program>
    /** What it has printed since its last run ended. Runs at the same time share it. */
    printed: string[]
    requests: number
    retired: boolean
  }
  const units = new Set<Running>()

  /** Without the frames of this process's own files, which a program run apart does not have. */
  const said = (e: unknown) =>
    (e instanceof Error ? (e.stack ?? e.message) : String(e))
      .split('\n')
      .filter((line) => !line.includes('/server/src/'))
      .join('\n')

  const control = {
    /** Why nothing runs here; a test sets it. */
    off: null as string | null,
    /** What ending a process waits for; a test sets it. */
    ending: null as Promise<unknown> | null,
    /** Every run fails this way; a test sets it. */
    failing: null as RunFailureCode | null,
    /** The processes there are now. */
    units: () => [...units].map((u) => u.key),
    /** Each process `end` ended, and how long it was given. */
    ended: [] as (UnitKey & { graceMs: number })[],
    /** What a program asks of aina, before it is answered; a test sets it. */
    onAsk: null as ((what: string) => void) | null,
    /** What programs asked of aina and were answered: the error's code, or null when it was done. */
    asked: [] as { what: string; code: string | null }[],
    /** Each request a program was given, as it was given. */
    seen: [] as { method: string; path: string; headers: readonly (readonly [string, string])[]; share: string }[],
    /** Each scheduled call that began. */
    ticks: [] as { cron: string; scheduledTime: number; share: string; who: string }[],
    stopped: false,
    /** What the next runs say they printed, before what the program did print; a test sets it. */
    printing: '',
  }
  const listeners: ((run: RunRecord) => void)[] = []

  type Context = { waitUntil(work: Promise<unknown>): void }
  /** One run in the process of `unit`, which is started when there is none. `done`: its handler has ended. */
  async function within<T>(
    { source, share: _share, ...key }: Unit,
    env: Env,
    what: RunRecord['what'],
    work: (program: Program, ask: Env, ctx: Context, done: () => void) => Promise<T>,
  ): Promise<T> {
    const startedAt = new Date().toISOString()
    const ran = (status: number | null, failure: RunRecord['failure']) => {
      const output = [control.printing, ...(running?.printed.splice(0) ?? [])].filter(Boolean).join('\n')
      const measured = { ms: 1, finished: true, cpuMs: null, memoryMb: null, output }
      for (const listener of listeners) listener({ unit: key, what, startedAt, status, failure, ...measured })
    }
    let running: Running | undefined
    if (control.failing) throw new RunFailure(control.failing)
    const id = `${key.app} ${key.build} ${key.who} ${key.mode}`
    running = [...units].find((u) => u.id === id && !u.retired)
    if (!running) {
      // A scope of its own for each process: what one keeps in a variable, another does not see.
      const printed: string[] = []
      const program = source().then((bytes) => load(bytes, (...said) => void printed.push(said.map(String).join(' '))))
      running = { id, key, program, printed, requests: 0, retired: false }
      units.add(running)
    }
    const its = running
    its.requests++
    const finished = () => {
      its.requests--
      if (its.retired && !its.requests) units.delete(its)
    }
    const program = await its.program
    let over = false
    const waiting: Promise<unknown>[] = []
    const ask: Env = async (call, signal) => {
      if (over) throw new Error('the run is over')
      const what =
        call.kind === 'action' ? call.name : call.kind === 'file' ? 'file' : `${call.method} ${call.connection}`
      const answering = env(call, signal)
      control.onAsk?.(what)
      const answer = await answering
      control.asked.push({ what, code: answer.kind === 'failed' ? answer.code : null })
      return answer
    }
    try {
      const value = await work(program, ask, { waitUntil: (w) => void waiting.push(w) }, finished)
      void Promise.allSettled(waiting).then(() => {
        over = true
      })
      ran((value as { status?: number } | undefined)?.status ?? null, null)
      return value
    } catch (e) {
      const failure = e instanceof RunFailure ? e : new RunFailure('threw', said(e))
      ran(null, { code: failure.code, detail: failure.detail })
      throw failure
    }
  }

  const runner: BackendRunner = {
    problem: async () => control.off,
    async tryOut(_code, source) {
      if (control.failing) throw new RunFailure(control.failing)
      try {
        load(source, () => {})
        return { ok: true }
      } catch (e) {
        return { ok: false, detail: said(e) }
      }
    },
    fetch(unit, request, env) {
      control.seen.push({ method: request.method, path: request.path, headers: request.headers, share: unit.share })
      const what = { kind: 'fetch' as const, method: request.method, path: request.path.split('?', 1)[0] ?? '' }
      return within(unit, env, what, async (program, ask, ctx, done) => {
        if (!program.fetch) throw new Error('this program has no fetch')
        const answering = program.fetch(
          new Request(`http://app.invalid${request.path}`, {
            method: request.method,
            headers: request.headers.map(([n, v]): [string, string] => [n, v]),
            body: request.body,
            signal: request.signal,
          }),
          ask,
          ctx,
        )
        Promise.resolve(answering).then(done, done)
        const gone = Promise.withResolvers<never>()
        request.signal.addEventListener('abort', () => gone.reject(new RunFailure('timeout', 'whoever asked is gone')))
        const response = await Promise.race([answering, gone.promise])
        return {
          status: response.status,
          headers: [...response.headers],
          body: response.body ?? new ReadableStream<Uint8Array>({ start: (c) => c.close() }),
        }
      })
    },
    scheduled(unit, at, env) {
      return within(unit, env, { kind: 'scheduled' }, async (program, ask, ctx, done) => {
        control.ticks.push({ ...at, share: unit.share, who: unit.who })
        try {
          if (!program.scheduled) throw new Error('the program has no scheduled handler')
          await program.scheduled(at, ask, ctx)
        } finally {
          done()
        }
      })
    },
    async end(which, graceMs) {
      if (graceMs === 0) await control.ending
      for (const unit of units) {
        if (!which(unit.key)) continue
        control.ended.push({ ...unit.key, graceMs })
        unit.retired = true
        if (graceMs === 0 || !unit.requests) units.delete(unit)
      }
    },
    onRun: (listener) => void listeners.push(listener),
    async stop() {
      units.clear()
      control.stopped = true
    },
  }
  return Object.assign(control, { runner })
}
export type InProcessRunner = ReturnType<typeof createInProcessRunner>
