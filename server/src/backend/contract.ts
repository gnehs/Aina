/**
 * What aina asks of whatever runs the server side of apps (docs/decisions/28). aina decides who may do
 * what before it asks, and again on every call a program makes; the runner only keeps programs apart.
 */
import type { NodeId } from '../core/ids'

/**
 * The bundled program is one ES module, to be loaded from a file named `server.js`, so that places in what
 * it says read `server.js:line:column` and aina can turn them into the source's. Its default export has
 * `fetch`, `scheduled` or both, as a Worker's: `(request, env, ctx)` and `(controller, env, ctx)`, with the
 * standard `Request` and `Response` and `ctx.waitUntil`. A program with neither throws while it is loaded.
 * What the handlers are given as `env` is the run's `Env` below as it is: the program makes `env.database()`
 * and the rest out of it itself (sdk/src/backend.ts). The global `fetch` of the source is already replaced
 * in the program by one that says to declare a connection, so the runner's own is left alone.
 */

/** SHA-256 of the bundled program, in hex: two versions with the same program are the same code. */
export type CodeId = string

/** One process belongs to one of these and is never used for another. */
export type UnitKey = {
  readonly app: NodeId
  readonly code: CodeId
  /** Whose requests it answers. The runner only compares it. */
  readonly who: string
  /** A preview and a program in development never share a process with the live version. */
  readonly mode: 'live' | 'preview' | 'dev'
}
export type Unit = UnitKey & {
  /** The bundled program. Asked for only when no process of this unit is running. */
  source(): Promise<Uint8Array>
}

export type HeaderList = readonly (readonly [name: string, value: string])[]

export type BackendRequest = {
  readonly method: string
  /** Path and query below the app's own address: `/api/albums?page=2`. */
  readonly path: string
  /** Already without cookies, logins and the app's own token. */
  readonly headers: HeaderList
  readonly body: Uint8Array | null
  /** The browser went away. What is in `waitUntil` still gets its time. */
  readonly signal: AbortSignal
}
export type BackendAnswer = {
  readonly status: number
  /** As the program wrote them. aina filters them before anyone else sees them. */
  readonly headers: HeaderList
  readonly body: ReadableStream<Uint8Array>
}

/** What a program asks of aina through its own socket, while one of its runs is open. */
export type EnvCall =
  /**
   * One of aina's own actions, as the app's page would call it. The answer's `value` is what the page is
   * answered: `{ value, change? }`. The name `me` asks who the run is for, as the page's `_aina/me` does.
   */
  | { readonly kind: 'action'; readonly name: string; readonly input: unknown }
  /** `env.<connection>.fetch(path, init)`. */
  | {
      readonly kind: 'connect'
      readonly connection: string
      readonly method: string
      readonly path: string
      readonly headers: HeaderList
      readonly body: Uint8Array | null
    }
export type EnvAnswer =
  | { readonly kind: 'value'; readonly value: unknown }
  | {
      readonly kind: 'response'
      readonly status: number
      readonly headers: HeaderList
      readonly body: ReadableStream<Uint8Array>
    }
  | { readonly kind: 'failed'; readonly code: string; readonly message: string }
/** Made anew for each run, so aina knows which request a call belongs to. Never called once the run is over. */
export type Env = (call: EnvCall, signal: AbortSignal) => Promise<EnvAnswer>

/**
 * What the bundled program is: an ES module whose default export is this. The run's `Env` is all it gets of
 * Aina: what people write against (`env.database`, `env.sql`, `env.<connection>.fetch`) is built on it
 * inside the bundle. A `value` answer arrives as JSON gave it.
 */
export type Program = {
  fetch?(request: Request, env: Env, context: RunContext): Response | Promise<Response>
  scheduled?(
    controller: { readonly cron: string; readonly scheduledTime: number },
    env: Env,
    context: RunContext,
  ): void | Promise<void>
}
export type RunContext = {
  /** What is not waited for here may end with the process as soon as the answer is out. */
  waitUntil(promise: Promise<unknown>): void
}

export type RunFailureCode =
  /** No place came free in time. */
  | 'busy'
  | 'timeout'
  /** The process ended, by itself or at a limit. */
  | 'crashed'
  /** The program threw, or has no such handler. */
  | 'threw'
  /** Nothing runs programs here, or it cannot keep them apart. */
  | 'unavailable'
export class RunFailure extends Error {
  constructor(
    readonly code: RunFailureCode,
    /** What the program said, with the source file and line. Only for those who may develop the app. */
    readonly detail: string = '',
  ) {
    super(detail ? `${code}: ${detail}` : code)
  }
}

/** One finished run, for `get_app_logs`. */
export type RunRecord = {
  readonly unit: UnitKey
  readonly what:
    | { readonly kind: 'fetch'; readonly method: string; readonly path: string }
    | { readonly kind: 'scheduled' }
  readonly startedAt: string
  readonly ms: number
  readonly status: number | null
  readonly failure: { readonly code: RunFailureCode; readonly detail: string } | null
  /** Whether everything in `waitUntil` was done in its time. */
  readonly finished: boolean
  readonly cpuMs: number | null
  readonly memoryMb: number | null
  /** What it wrote to `console`, cut at 64 KB. */
  readonly output: string
}

export interface BackendRunner {
  /** null: it runs. Otherwise why nothing runs here. Never falls back to running without isolation. */
  problem(): Promise<string | null>
  /** Loads the program once in isolation, without calling any handler. */
  tryOut(
    code: CodeId,
    source: Uint8Array,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly detail: string }>
  /** Rejects with `RunFailure`. A failure after the answer began ends its body with an error. */
  fetch(unit: Unit, request: BackendRequest, env: Env): Promise<BackendAnswer>
  /** Resolves when the handler and everything in `waitUntil` is done. */
  scheduled(unit: Unit, at: { readonly cron: string; readonly scheduledTime: number }, env: Env): Promise<void>
  /**
   * Takes no new requests for the units `which` picks. `graceMs` 0 ends them at once; otherwise what is
   * under way may finish in that time. Resolves when none of them is left.
   */
  end(which: (unit: UnitKey) => boolean, graceMs: number): Promise<void>
  /** `path` in the record has no query string. */
  onRun(listener: (run: RunRecord) => void): void
  stop(): Promise<void>
}
