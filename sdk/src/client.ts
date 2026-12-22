import type { ActionContract, ChangeReceipt } from '../../server/src/registry'
import { request } from './host'
import type { AinaError, ErrorCode } from './types'

type Name = keyof ActionContract
/** The server fills in the project: an app belongs to exactly one. */
type InputOf<A extends Name> = Omit<ActionContract[A]['input'], 'projectId'>
type Failure = { code: ErrorCode; message: string; issues?: { path: string; message: string }[] }
type Wire<T> = { ok: true; value: T; change?: ChangeReceipt } | { ok: false; error: Failure }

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

async function send(path: string, init: RequestInit = {}): Promise<unknown> {
  try {
    return await (await request(path, init)).json()
  } catch {
    throw new ApiError(offline)
  }
}

function unwrap<T>(wire: Wire<T>): { value: T; change?: ChangeReceipt } {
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
