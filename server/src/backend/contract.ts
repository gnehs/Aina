/**
 * What aina asks of whatever runs the server side of apps (docs/decisions/28). aina decides who may do
 * what before it asks, and again on every call a program makes; the runner only keeps programs apart.
 */
import type { NodeId } from '../core/ids'
import { secretLimits } from '../core/secret-fields'

/** One process belongs to one of these and is never used for another. */
export type UnitKey = {
  readonly app: NodeId
  /**
   * The version of the app, and in development the hash of its program. Two versions with the same program are
   * still two: what each may do is in its own aina.json.
   */
  readonly build: string
  /** Whose requests it answers. The runner only compares it. */
  readonly who: string
  /** A preview and a program in development never share a process with the live version. */
  readonly mode: 'live' | 'preview' | 'dev'
}
export type Unit = UnitKey & {
  /** Whose share of the places it takes. An agent has a process of its own, in its owner's share. */
  readonly share: string
  /** The bundled program. Asked for only when no process of this unit is running. */
  source(): Promise<Uint8Array>
}

export type HeaderList = readonly (readonly [name: string, value: string])[]

export type BackendRequest = {
  readonly method: string
  /** Path and query below the app's own address: `/api/albums?page=2`. The program sees it at `http://app.invalid`. */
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

/**
 * By the name of a field, what a program writes where its content goes: letters it made up for this run
 * (sdk/src/backend.ts). aina puts the real ones there as the request leaves (docs/decisions/65).
 */
export type StandIns = Readonly<Record<string, string>>
/** The program may send any text for them, so aina takes only what cannot be mistaken for something else. */
export function readStandIns(v: unknown): StandIns | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const made = Object.entries(v as Readonly<Record<string, unknown>>)
  if (made.length > secretLimits.connectionFields) return null
  const read = made.flatMap(([name, s]): [string, string][] =>
    name.length <= secretLimits.fieldNameChars && typeof s === 'string' && /^[0-9a-f]{32}$/.test(s) ? [[name, s]] : [],
  )
  return read.length === made.length && new Set(read.map(([, s]) => s)).size === read.length
    ? Object.fromEntries(read)
    : null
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
      /** Left out: the program has not read them, or was built before there were any. */
      readonly standIns?: StandIns | null
    }
  /**
   * `env.readFile(file)`: the bytes of a file of the library, as a `response`. `version` null: the current one.
   * `id` is what the program wrote: aina reads it.
   */
  | { readonly kind: 'file'; readonly id: string; readonly version: number | null }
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
 * The bundled program: one ES module whose default export is this, loaded from a file named `server.js`, so
 * that places in what it says read `server.js:line:column` and aina can turn them into the source's. One
 * with neither handler throws while it is loaded. The run's `Env` is all it gets of Aina: what people write
 * against (`env.database()`, `env.<connection>.fetch()`) is made out of it inside the bundle
 * (sdk/src/backend.ts), where the global `fetch` is already one that says to declare a connection.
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
  /** Nothing runs programs here, or not now, or it cannot keep them apart. The program was not begun. */
  | 'unavailable'
export class RunFailure extends Error {
  constructor(
    readonly code: RunFailureCode,
    /**
     * What the program said, with its file and line: only for those who may develop the app. For
     * `unavailable`, why nothing runs here, in words for anyone.
     */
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
  /**
   * Loads the program once in isolation, without calling any handler. Rejects with `RunFailure` when it could
   * not be tried now, which says nothing about the program.
   * `code`: SHA-256 of the program, in hex.
   */
  tryOut(
    code: string,
    source: Uint8Array,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly detail: string }>
  /** Rejects with `RunFailure`. A failure after the answer began ends its body with an error. */
  fetch(unit: Unit, request: BackendRequest, env: Env): Promise<BackendAnswer>
  /** Resolves when the handler and everything in `waitUntil` is done. */
  scheduled(unit: Unit, at: { readonly cron: string; readonly scheduledTime: number }, env: Env): Promise<void>
  /**
   * `graceMs` 0 ends the processes of the units `which` picks at once, and they take nothing new until that is
   * done. Otherwise what is under way may finish in that time, and what comes meanwhile gets a new process.
   * Resolves when none of those that were there is left.
   */
  end(which: (unit: UnitKey) => boolean, graceMs: number): Promise<void>
  /** `path` in the record has no query string. */
  onRun(listener: (run: RunRecord) => void): void
  stop(): Promise<void>
}
