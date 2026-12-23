import { actionUrl } from './address'
import { patiently } from './busy'
import { heard } from './connection'
import type { ActionError, ActionName, ChangeReceipt, Input, Output } from './contract'

/** Failures the HTTP layer adds on top of the actions' own: no login, a refused Origin, no answer. */
type TransportError =
  | { readonly code: 'unauthenticated'; readonly message: string }
  | { readonly code: 'bad_origin'; readonly message: string }
  | { readonly code: 'network'; readonly message: string }

export type ApiFailure = ActionError | TransportError

export class ApiError extends Error {
  readonly failure: ApiFailure
  constructor(failure: ApiFailure) {
    super(failure.message)
    this.failure = failure
  }
  get code(): ApiFailure['code'] {
    return this.failure.code
  }
}

type Wire<T> = { ok: true; value: T; change?: ChangeReceipt } | { ok: false; error: ApiFailure }

/** Whose screens these are, once known. */
let person: string | null = null

/**
 * Another tab can log someone else in, and the login cookie is the whole browser's. Naming the person on
 * every request lets the server refuse one that would now be made in someone else's name.
 */
export const actAs = (userId: string) => {
  person = userId
}
export const personHeader = (): Record<string, string> => (person === null ? {} : { 'x-aina-user': person })

const signedOut = new Set<() => void>()

/** Runs when any call finds the login gone, so the app can show the login page. */
export function onSignedOut(listener: () => void): () => void {
  signedOut.add(listener)
  return () => signedOut.delete(listener)
}

/** What a browser lets a request that outlives its page carry is 64 KB for all of them; a character is three bytes at most. */
const OUTLIVES_MAX = 20_000
let leaving = false

/** What `send` asks for now still reaches the server when the page goes right after. */
export function lastWords(send: () => void) {
  leaving = true
  send()
  // Later than the requests, which start once the work before them has settled.
  setTimeout(() => {
    leaving = false
  })
}

type CallOptions = { readonly signal?: AbortSignal }

async function send<A extends ActionName>(
  action: A,
  input: Input<A>,
  { signal, as = personHeader() }: CallOptions & { readonly as?: Record<string, string> } = {},
): Promise<{ value: Output<A>; change?: ChangeReceipt }> {
  const sent = JSON.stringify(input)
  let res: Response
  try {
    res = await patiently(actionUrl(action), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...as },
      credentials: 'same-origin',
      body: sent,
      signal,
      keepalive: leaving && sent.length < OUTLIVES_MAX,
    })
  } catch {
    if (!signal?.aborted) heard(false)
    throw new ApiError({ code: 'network', message: 'network' })
  }
  let body: Wire<Output<A>>
  try {
    body = (await res.json()) as Wire<Output<A>>
  } catch {
    if (!signal?.aborted) heard(false)
    throw new ApiError({ code: 'network', message: `HTTP ${res.status}` })
  }
  heard(true)
  if (!body.ok) {
    if (body.error.code === 'unauthenticated') for (const l of signedOut) l()
    throw new ApiError(body.error)
  }
  return body.change ? { value: body.value, change: body.change } : { value: body.value }
}

/** The only way the screens reach the server: one POST per action, typed by the server's own schemas. */
export const api = {
  async call<A extends ActionName>(action: A, input: Input<A>, options?: CallOptions): Promise<Output<A>> {
    return (await send(action, input, options)).value
  },
  /** For content writes: the value plus the receipt that says which clock value the write took. */
  commit: <A extends ActionName>(action: A, input: Input<A>, options?: CallOptions) => send(action, input, options),
  /** Who the browser is logged in as now, whoever this page belonged to before. */
  async whoAmI(): Promise<Output<'account.me'>> {
    return (await send('account.me', {}, { as: {} })).value
  },
}
