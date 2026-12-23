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
  const units = new Map<string, { key: UnitKey; program: Promise<Program> }>()

  const said = (e: unknown) => (e instanceof Error ? (e.stack ?? e.message) : String(e))

  const control = {
    /** Why nothing runs here; a test sets it. */
    off: null as string | null,
    /** Every run fails this way; a test sets it. */
    failing: null as RunFailureCode | null,
    /** The processes there are now. */
    units: () => [...units.values()].map((u) => u.key),
    /** Each process `end` ended, and how long it was given. */
    ended: [] as (UnitKey & { graceMs: number })[],
    /** Each request a program was given, as it was given. */
    seen: [] as { method: string; path: string; headers: readonly (readonly [string, string])[] }[],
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
      control.seen.push({ method: request.method, path: request.path, headers: request.headers })
      const id = `${unit.app} ${unit.code} ${unit.who} ${unit.mode}`
      const { source, ...key } = unit
      let running = units.get(id)
      if (!running) {
        // A scope of its own for each process: what one keeps in a variable, another does not see.
        running = { key, program: source().then(load) }
        units.set(id, running)
      }
      const program = await running.program
      let over = false
      const waiting: Promise<unknown>[] = []
      try {
        if (!program.fetch) throw new Error('this program has no fetch')
        const response = await program.fetch(
          new Request(`http://app.invalid${request.path}`, {
            method: request.method,
            headers: request.headers.map(([n, v]): [string, string] => [n, v]),
            body: request.body,
            signal: request.signal,
          }),
          (call, signal) => {
            if (over) return Promise.reject(new Error('the run is over'))
            return env(call, signal)
          },
          { waitUntil: (work) => void waiting.push(work) },
        )
        void Promise.allSettled(waiting).then(() => {
          over = true
        })
        return {
          status: response.status,
          headers: [...response.headers],
          body: response.body ?? new ReadableStream<Uint8Array>({ start: (c) => c.close() }),
        }
      } catch (e) {
        throw new RunFailure('threw', said(e))
      }
    },
    async scheduled() {
      throw new RunFailure('unavailable', control.off ?? '')
    },
    async end(which, graceMs) {
      for (const [id, { key }] of units) {
        if (!which(key)) continue
        control.ended.push({ ...key, graceMs })
        units.delete(id)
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
