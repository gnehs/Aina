import type { ActionError, ActionName, ChangeReceipt, Input, Output } from './contract'

/** Failures the HTTP layer adds on top of the actions' own: no login, a refused Origin, no answer at all. */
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

const signedOut = new Set<() => void>()

/** Runs when any call finds the login gone, so the app can show the login page. */
export function onSignedOut(listener: () => void): () => void {
  signedOut.add(listener)
  return () => signedOut.delete(listener)
}

async function send<A extends ActionName>(
  action: A,
  input: Input<A>,
): Promise<{ value: Output<A>; change?: ChangeReceipt }> {
  let res: Response
  try {
    res = await fetch(`/api/actions/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input),
    })
  } catch {
    throw new ApiError({ code: 'network', message: 'network' })
  }
  let body: Wire<Output<A>>
  try {
    body = (await res.json()) as Wire<Output<A>>
  } catch {
    throw new ApiError({ code: 'network', message: `HTTP ${res.status}` })
  }
  if (!body.ok) {
    if (body.error.code === 'unauthenticated') for (const l of signedOut) l()
    throw new ApiError(body.error)
  }
  return body.change ? { value: body.value, change: body.change } : { value: body.value }
}

/** The only way the screens reach the server: one POST per action, typed by the server's own schemas. */
export const api = {
  async call<A extends ActionName>(action: A, input: Input<A>): Promise<Output<A>> {
    return (await send(action, input)).value
  },
  /** For content writes: the value plus the receipt that says which clock value the write took. */
  commit: send,
}
