import type { ActionContract, ChangeReceipt } from '../../server/src/registry'
import { request } from './host'
import type { AinaError, ErrorCode } from './types'

type Name = keyof ActionContract
/** The server fills in the project: an app belongs to exactly one. */
type InputOf<A extends Name> = Omit<ActionContract[A]['input'], 'projectId'>
type Failure = { code: ErrorCode; message: string; issues?: { path: string; message: string }[] }
type Done<T> = { ok: true; value: T; change?: ChangeReceipt }
type Wire<T> = Done<T> | { ok: false; error: Failure }

export class ApiError extends Error implements AinaError {
  readonly code: ErrorCode
  readonly issues: { path: string; message: string }[]
  constructor(failure: Failure) {
    super(failure.message)
    this.name = 'AinaError'
    this.code = failure.code
    this.issues = failure.issues ?? []
  }
}
export const toAinaError = (e: unknown): AinaError =>
  e instanceof ApiError ? e : new ApiError({ code: 'internal', message: e instanceof Error ? e.message : String(e) })

const offline = { code: 'offline', message: '連不上 Aina，請檢查網路後再試' }

/** `onSent`: how much of the body has left. */
async function send(path: string, init: RequestInit = {}, onSent?: (bytes: number) => void): Promise<unknown> {
  try {
    return await (await request(path, init, onSent)).json()
  } catch {
    init.signal?.throwIfAborted()
    // No answer, or one from something in front of a server that is restarting.
    throw new ApiError(offline)
  }
}

function unwrap<T>(wire: Wire<T>): Done<T> {
  if (!wire.ok) throw new ApiError(wire.error)
  return wire
}

export async function call<A extends Name>(
  action: A,
  input: InputOf<A>,
): Promise<{ value: ActionContract[A]['output']; change?: ChangeReceipt }> {
  const body = await send(`api/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  return unwrap(body as Wire<ActionContract[A]['output']>)
}

export const get = async <T>(path: string): Promise<T> => unwrap((await send(path)) as Wire<T>).value

/** Where an upload stands after a piece: how much is there, or the file once it is all listed. */
type Arrived = { readonly received: number } | Done<ActionContract['files.upload']['output']>

export async function sendPiece(
  uploadId: string,
  offset: number,
  /** Not a Blob: the browser an agent tries apps out in is not told what is in one. */
  bytes: ArrayBuffer,
  options: { readonly onSent?: (bytes: number) => void; readonly signal?: AbortSignal | undefined },
): Promise<Arrived> {
  const init = {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream' },
    body: bytes,
    signal: options.signal ?? null,
  }
  const body = (await send(`uploads/${uploadId}?offset=${offset}`, init, options.onSent)) as Wire<never> | Arrived
  // A piece for another place than the server is at is an answer too: it says where to go on.
  if ('received' in body) return body
  return unwrap(body)
}
