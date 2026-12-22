/**
 * The login ceremonies that run before there is a login: plain endpoints under /auth/, not actions.
 * Each success sets the login cookie; the caller then boots the workspace.
 */

import { personHeader } from './client'

export type Methods = {
  readonly password: boolean
  readonly passkey: boolean
  /** null when this Aina has no identity service. */
  readonly sso: { readonly name: string } | null
  readonly ssoOnly: boolean
}

export type CeremonyFailure = {
  readonly code: string
  readonly message: string
  /** Seconds until another try, when the server asked to wait. */
  readonly retryAfter?: number
}

export class CeremonyError extends Error {
  readonly failure: CeremonyFailure
  constructor(failure: CeremonyFailure) {
    super(failure.message)
    this.failure = failure
  }
}

type Answer = { readonly options?: unknown; readonly url?: string }

async function post(path: string, body: unknown): Promise<Answer> {
  let res: Response
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...personHeader() },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    })
  } catch {
    throw new CeremonyError({ code: 'network', message: 'network' })
  }
  const parsed = (await res.json().catch(() => null)) as {
    ok?: boolean
    options?: unknown
    url?: string
    error?: { code: string; message: string }
  } | null
  if (!res.ok || !parsed?.ok) {
    const retry = Number(res.headers.get('retry-after'))
    throw new CeremonyError({
      code: parsed?.error?.code ?? 'network',
      message: parsed?.error?.message ?? `HTTP ${res.status}`,
      ...(retry > 0 ? { retryAfter: retry } : {}),
    })
  }
  return parsed
}

export async function loginMethods(): Promise<Methods> {
  const res = await fetch('/auth/methods', { credentials: 'same-origin' })
  if (!res.ok) throw new CeremonyError({ code: 'network', message: `HTTP ${res.status}` })
  return (await res.json()) as Methods
}

export const passwordLogin = (username: string, password: string) =>
  post('/auth/password', { username, password }).then(() => undefined)

/**
 * Leaves for the identity service. The server sends the browser back to `returnTo` after a login, and
 * to the settings page after a link; a failure comes back as ?sso=<code>, read by state/sso.ts.
 */
export async function startSso(
  trip: { purpose: 'login'; returnTo: string } | { purpose: 'link' } | { purpose: 'try'; draft: string },
): Promise<void> {
  const { url } = await post(
    '/auth/sso/start',
    trip.purpose === 'login' ? { ...trip, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } : trip,
  )
  if (!url) throw new CeremonyError({ code: 'network', message: 'no url' })
  location.assign(url)
}

/**
 * Whether this page can run passkey ceremonies at all: a secure context (HTTPS or localhost) and a
 * browser with the JSON helpers (Chrome 129, Firefox 119, Safari 18.4). Older browsers see the reason
 * instead of a button that would fail.
 */
export type PasskeySupport = 'ok' | 'insecure' | 'unsupported'

export function passkeySupport(): PasskeySupport {
  if (!window.isSecureContext) return 'insecure'
  const P = window.PublicKeyCredential
  if (!P || typeof P.parseRequestOptionsFromJSON !== 'function' || typeof P.parseCreationOptionsFromJSON !== 'function')
    return 'unsupported'
  return 'ok'
}

const isCancel = (e: unknown) => e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')

/** Passkey login. Resolves false when the person cancelled the browser's prompt. */
export async function passkeyLogin(opts: { signal?: AbortSignal; conditional?: boolean } = {}): Promise<boolean> {
  const json = (await post('/auth/passkey/options', {})).options as PublicKeyCredentialRequestOptionsJSON
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(json)
  let credential: Credential | null
  try {
    credential = await navigator.credentials.get({
      publicKey,
      ...(opts.signal ? { signal: opts.signal } : {}),
      ...(opts.conditional ? { mediation: 'conditional' as const } : {}),
    })
  } catch (e) {
    if (isCancel(e)) return false
    throw e
  }
  if (!(credential instanceof PublicKeyCredential)) return false
  const encoded: Record<string, unknown> = { ...credential.toJSON() }
  try {
    await post('/auth/passkey', encoded)
  } catch (e) {
    // The rpId comes from the server's options, never from location: the RP may be a parent domain.
    if (e instanceof CeremonyError && e.failure.code === 'unknown_credential' && json.rpId) {
      await PublicKeyCredential.signalUnknownCredential?.({ rpId: json.rpId, credentialId: credential.id }).catch(
        (err: unknown) => console.warn('signalUnknownCredential', err),
      )
    }
    throw e
  }
  return true
}

/** Whether the browser can offer passkeys in the username field's autofill. */
export async function conditionalAvailable(): Promise<boolean> {
  if (passkeySupport() !== 'ok') return false
  try {
    const caps = await PublicKeyCredential.getClientCapabilities?.()
    if (caps) return caps.conditionalGet === true
    return (await PublicKeyCredential.isConditionalMediationAvailable?.()) === true
  } catch {
    return false
  }
}

/** navigator.credentials.create() from the server's options; null when the person cancelled. */
export async function createPasskey(
  json: PublicKeyCredentialCreationOptionsJSON,
): Promise<{ readonly encoded: Record<string, unknown>; readonly id: string } | null> {
  let credential: Credential | null
  try {
    credential = await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(json),
    })
  } catch (e) {
    if (isCancel(e)) return null
    throw e
  }
  if (!(credential instanceof PublicKeyCredential)) return null
  const encoded: Record<string, unknown> = { ...credential.toJSON() }
  return { encoded, id: credential.id }
}

/** Keeps the password manager's list of passkeys for this site in step with the server's. */
export async function syncPasskeys(rpId: string, userId: string, credentialIds: readonly string[]) {
  if (!window.PublicKeyCredential?.signalAllAcceptedCredentials) return
  try {
    await PublicKeyCredential.signalAllAcceptedCredentials({
      rpId,
      userId,
      allAcceptedCredentialIds: [...credentialIds],
    })
  } catch (e) {
    console.warn('signalAllAcceptedCredentials', e)
  }
}

export async function syncUserDetails(rpId: string, userId: string, name: string, displayName: string) {
  if (!window.PublicKeyCredential?.signalCurrentUserDetails) return
  try {
    await PublicKeyCredential.signalCurrentUserDetails({ rpId, userId, name, displayName })
  } catch (e) {
    console.warn('signalCurrentUserDetails', e)
  }
}
