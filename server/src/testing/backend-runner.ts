/**
 * A BackendRunner (backend/contract.ts) that runs programs in this very process. It keeps nothing apart,
 * so it is only for tests and for the browser checks: the server is never started with it.
 */
import { runInThisContext } from 'node:vm'
import { type BackendRunner, type Env, RunFailure, type RunFailureCode, type UnitKey } from '../backend/contract'

type Program = {
  fetch?: (request: Request, env: Env, ctx: { waitUntil(work: Promise<unknown>): void }) => Promise<Response> | Response
  scheduled?: (at: { cron: string; scheduledTime: number }, env: Env, ctx: unknown) => unknown
}

/**
 * The program's one export turned into what a script answers with, so it can be run under the name
 * `server.js` without loading a module. Node's own modules, which the real runner has, are not there.
 */
function load(source: Uint8Array): Program {
  const code = Buffer.from(source).toString('utf8')
  const exported = /export \{\s*([\w$]+) as default\s*\};/
  if (!exported.test(code)) throw new Error('not a bundled program')
  // On the first line, so every line keeps its number.
  const script = `(() => {${code.replace(exported, 'return $1')}\n})()`
  return runInThisContext(script, { filename: 'server.js' }) as Program
}

export function createInProcessRunner() {
  /** `retired`: it may finish what it has in hand, and is gone then. */
  const units = new Map<string, { key: UnitKey; program: Promise<Program>; requests: number; retired: boolean }>()

  const said = (e: unknown) => (e instanceof Error ? (e.stack ?? e.message) : String(e))

  const control = {
    /** Why nothing runs here; a test sets it. */
    off: null as string | null,
    /** What ending a process waits for; a test sets it. */
    ending: null as Promise<unknown> | null,
    /** Every run fails this way; a test sets it. */
    failing: null as RunFailureCode | null,
    /** The processes there are now. */
    units: () => [...units.values()].map((u) => u.key),
    /** Each process `end` ended, and how long it was given. */
    ended: [] as (UnitKey & { graceMs: number })[],
    /** What a program asks of aina, before it is answered; a test sets it. */
    onAsk: null as ((what: string) => void) | null,
    /** What programs asked of aina and were answered: the error's code, or null when it was done. */
    asked: [] as { what: string; code: string | null }[],
    /** Each request a program was given, as it was given. */
    seen: [] as { method: string; path: string; headers: readonly (readonly [string, string])[]; share: string }[],
    stopped: false,
  }

  const runner: BackendRunner = {
    problem: async () => control.off,
    async tryOut(_code, source) {
      if (control.failing) throw new RunFailure(control.failing)
      try {
        load(source)
        return { ok: true }
      } catch (e) {
        return { ok: false, detail: said(e) }
      }
    },
    async fetch(unit, request, env) {
      if (control.failing) throw new RunFailure(control.failing)
      control.seen.push({ method: request.method, path: request.path, headers: request.headers, share: unit.share })
      const id = `${unit.app} ${unit.code} ${unit.who} ${unit.mode}`
      const { source, share, ...key } = unit
      let running = units.get(id)
      if (!running) {
        // A scope of its own for each process: what one keeps in a variable, another does not see.
        running = { key, program: source().then(load), requests: 0, retired: false }
        units.set(id, running)
      }
      if (running.retired) throw new RunFailure('busy')
      const its = running
      its.requests++
      const finished = () => {
        its.requests--
        if (its.retired && !its.requests && units.get(id) === its) units.delete(id)
      }
      const program = await running.program
      let over = false
      const waiting: Promise<unknown>[] = []
      try {
        if (!program.fetch) throw new Error('this program has no fetch')
        const answering = program.fetch(
          new Request(`http://app.invalid${request.path}`, {
            method: request.method,
            headers: request.headers.map(([n, v]): [string, string] => [n, v]),
            body: request.body,
            signal: request.signal,
          }),
          async (call, signal) => {
            if (over) throw new Error('the run is over')
            const what = call.kind === 'action' ? call.name : `${call.method} ${call.connection}`
            const answering = env(call, signal)
            control.onAsk?.(what)
            const answer = await answering
            control.asked.push({ what, code: answer.kind === 'failed' ? answer.code : null })
            return answer
          },
          { waitUntil: (work) => void waiting.push(work) },
        )
        Promise.resolve(answering).then(finished, finished)
        const gone = Promise.withResolvers<never>()
        request.signal.addEventListener('abort', () => gone.reject(new RunFailure('timeout', 'whoever asked is gone')))
        const response = await Promise.race([answering, gone.promise])
        void Promise.allSettled(waiting).then(() => {
          over = true
        })
        return {
          status: response.status,
          headers: [...response.headers],
          body: response.body ?? new ReadableStream<Uint8Array>({ start: (c) => c.close() }),
        }
      } catch (e) {
        throw e instanceof RunFailure ? e : new RunFailure('threw', said(e))
      }
    },
    async scheduled() {
      throw new RunFailure('unavailable', control.off ?? '')
    },
    async end(which, graceMs) {
      if (graceMs === 0) await control.ending
      for (const [id, unit] of units) {
        if (!which(unit.key)) continue
        control.ended.push({ ...unit.key, graceMs })
        unit.retired = true
        if (graceMs === 0 || !unit.requests) units.delete(id)
      }
    },
    onRun: () => undefined,
    async stop() {
      units.clear()
      control.stopped = true
    },
  }
  return Object.assign(control, { runner })
}
export type InProcessRunner = ReturnType<typeof createInProcessRunner>
