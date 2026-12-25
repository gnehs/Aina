/**
 * What aina and the backend program say to each other over their Unix socket (programs/wire.ts). The
 * program knows apps and people by name only: who may do what is decided in aina. Nothing here waits for a
 * program an app brought: every request is answered at once, and what takes its time comes as an event.
 */
import type { Told } from '../programs/config'
import type { HeaderList, RunFailureCode, RunRecord, StandIns, UnitKey } from './contract'

export type RunFailed = { readonly code: RunFailureCode; readonly detail: string }
/** A call of a program's `env`, without its bytes: those are the body of the frame. */
export type AskedOfAina =
  | { readonly kind: 'action'; readonly name: string; readonly input: unknown }
  | {
      readonly kind: 'connect'
      readonly connection: string
      readonly method: string
      readonly path: string
      readonly headers: HeaderList
      readonly hasBody: boolean
      readonly standIns: StandIns | null
    }
  | { readonly kind: 'file'; readonly id: string; readonly version: number | null }
/** `EnvAnswer` without its bytes, which follow as the program asks for them. */
export type AnswerHead =
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'response'; readonly status: number; readonly headers: HeaderList }
  | { readonly kind: 'failed'; readonly code: string; readonly message: string }

type Run = { readonly run: string }
type Start = Run & { readonly unit: UnitKey; readonly share: string }
type Empty = Record<never, never>

export type Requests = {
  hello: { in: Empty; out: { readonly problem: string | null } }
  configure: { in: Told; out: Empty }
  /** The body of the frame is the request's. */
  fetch: {
    in: Start & {
      readonly method: string
      readonly path: string
      readonly headers: HeaderList
      readonly hasBody: boolean
    }
    out: Empty
  }
  scheduled: { in: Start & { readonly cron: string; readonly scheduledTime: number }; out: Empty }
  /** The program `want`ed: the body of the frame. `failed`: it could not be read. */
  give: { in: Run & { readonly failed: boolean }; out: Empty }
  /** The next piece of an answer, which comes as `piece`. */
  take: { in: Run; out: Empty }
  /** Whoever asked is gone. */
  drop: { in: Run; out: Empty }
  env_answer: { in: { readonly call: string; readonly answer: AnswerHead }; out: Empty }
  /** The piece `env_pull` asked for. */
  env_piece: { in: { readonly call: string; readonly last: boolean; readonly failed: boolean }; out: Empty }
  try_out: { in: Empty; out: { readonly failed: RunFailed | null } }
  /** Every unit that has a process or waits for one. */
  units: { in: Empty; out: { readonly units: readonly UnitKey[] } }
  end: { in: { readonly units: readonly UnitKey[]; readonly graceMs: number }; out: Empty }
}

export type Events = {
  want: Run
  answered: Run & {
    readonly answer: { readonly status: number; readonly headers: HeaderList } | { readonly failed: RunFailed }
  }
  /** The body of the frame is the piece. */
  piece: Run & { readonly last: boolean; readonly failed: RunFailed | null }
  /** The body of the frame is that of a connect call. */
  env: Run & { readonly call: string; readonly asked: AskedOfAina }
  env_pull: { readonly call: string }
  env_cancel: { readonly call: string }
  /** The run is over, and nothing of it is asked any more. Comes once for every `fetch` and `scheduled`. */
  ran: Run & { readonly record: RunRecord }
}
