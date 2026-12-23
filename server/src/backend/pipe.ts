/**
 * What the backend program and one process of an app say to each other over that process's socket, in the
 * frames of programs/wire.ts. The process runs what an agent wrote: nothing it says is taken on trust, and
 * `readSaid` is the only way any of it gets in. Within one process everything is one person's, so which of
 * its runs it speaks for is its own business; what the program checks is that the run is one of them.
 */
import { isObject } from '../programs/wire'
import type { HeaderList } from './contract'
import type { AnswerHead, AskedOfAina } from './protocol'

export type ToProcess =
  | { readonly t: 'load'; readonly file: string }
  /** The body of the frame is the request's. */
  | {
      readonly t: 'fetch'
      readonly run: string
      readonly method: string
      readonly path: string
      readonly headers: HeaderList
      readonly hasBody: boolean
    }
  | { readonly t: 'scheduled'; readonly run: string; readonly cron: string; readonly scheduledTime: number }
  /** Send the next piece of the answer. One piece for each, never unasked. */
  | { readonly t: 'pull'; readonly run: string }
  /** Whoever asked is gone. */
  | { readonly t: 'cancel'; readonly run: string }
  | { readonly t: 'answer'; readonly call: number; readonly answer: AnswerHead }
  /** The body of the frame is the piece. */
  | { readonly t: 'piece'; readonly call: number; readonly last: boolean; readonly failed: boolean }

export type FromProcess =
  /** `error`: the program could not be loaded, or has nothing to call. */
  | { readonly t: 'loaded'; readonly error: string | null }
  | { readonly t: 'head'; readonly run: string; readonly status: number; readonly headers: HeaderList }
  | { readonly t: 'chunk'; readonly run: string; readonly last: boolean }
  /** The handler threw, or what its answer is read from did. */
  | { readonly t: 'threw'; readonly run: string; readonly detail: string }
  /** The handler, the answer and everything in `waitUntil` are done. */
  | { readonly t: 'done'; readonly run: string }
  | { readonly t: 'env'; readonly run: string; readonly call: number; readonly asked: AskedOfAina }
  | { readonly t: 'env_pull'; readonly call: number }
  | { readonly t: 'env_cancel'; readonly call: number }
  /** `run` null: from outside any request, such as a timer. */
  | { readonly t: 'log'; readonly run: string | null; readonly text: string }

/** A request's body and what goes with it, and a connect call with 4 MB in it. */
export const maxFromProcess = 5 * 1024 * 1024
export const maxPiece = 256 * 1024
export const maxDetail = 8 * 1024
export const maxHeaderBytes = 32 * 1024

const short = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const status = (v: unknown): v is number => count(v) && v >= 200 && v <= 599
const token = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/

function headers(v: unknown): HeaderList | null {
  if (!Array.isArray(v) || v.length > 200) return null
  let bytes = 0
  const all: (readonly [string, string])[] = []
  for (const pair of v) {
    if (!Array.isArray(pair) || pair.length !== 2) return null
    const [name, value] = pair as unknown[]
    if (typeof name !== 'string' || typeof value !== 'string' || !token.test(name)) return null
    bytes += name.length + value.length
    if (bytes > maxHeaderBytes || /[\r\n\0]/.test(value)) return null
    all.push([name, value])
  }
  return all
}

function asked(v: unknown): AskedOfAina | null {
  if (!isObject(v)) return null
  if (v.kind === 'action') return short(v.name, 100) ? { kind: 'action', name: v.name, input: v.input } : null
  const list = headers(v.headers)
  if (v.kind !== 'connect' || !list || typeof v.hasBody !== 'boolean') return null
  if (!short(v.connection, 100) || !short(v.method, 16) || !short(v.path, maxDetail)) return null
  const { connection, method, path, hasBody } = v
  return { kind: 'connect', connection, method, path, headers: list, hasBody }
}

/** null: nothing a process of ours says. */
export function readSaid(m: Readonly<Record<string, unknown>>): FromProcess | null {
  const { t, run, call } = m
  if (t === 'loaded') {
    return m.error === null || short(m.error, maxDetail) ? { t, error: m.error } : null
  }
  if (t === 'log') {
    return (run === null || short(run, 100)) && short(m.text, 128 * 1024) ? { t, run, text: m.text } : null
  }
  if (t === 'env_pull' || t === 'env_cancel') return count(call) ? { t, call } : null
  if (!short(run, 100)) return null
  if (t === 'done') return { t, run }
  if (t === 'chunk') return typeof m.last === 'boolean' ? { t, run, last: m.last } : null
  if (t === 'threw') return short(m.detail, maxDetail) ? { t, run, detail: m.detail } : null
  if (t === 'head') {
    const list = headers(m.headers)
    return status(m.status) && list ? { t, run, status: m.status, headers: list } : null
  }
  if (t !== 'env' || !count(call)) return null
  const what = asked(m.asked)
  return what ? { t, run, call, asked: what } : null
}
