/**
 * The wire side of MCP's authorization (docs/decisions/43): what a tool may register, how that is carried
 * in its client id, where a person may be sent back to, and PKCE. Nothing is kept here.
 */
import { createHash } from 'node:crypto'
import { AgentNameSchema, z } from './schema'

export const protectedResourcePath = '/.well-known/oauth-protected-resource'
export const authorizationServerPath = '/.well-known/oauth-authorization-server'
export const registrationPath = '/oauth/register'
export const authorizationPath = '/oauth/authorize'

const loopback: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

const isLoopback = (url: URL) => url.protocol === 'http:' && loopback.has(url.hostname)

/**
 * Where a person may be sent back to: a site on HTTPS, or this very machine. Only printable ASCII after
 * `//`, so that the address a browser goes to is the one compared and shown here.
 */
const isRedirectUri = (uri: string): boolean => {
  if (!/^https?:\/\/[\x21-\x7e]+$/i.test(uri) || uri.includes('#') || !URL.canParse(uri)) return false
  const url = new URL(uri)
  return !url.username && !url.password && (url.protocol === 'https:' || isLoopback(url))
}
const RedirectUriSchema = z.string().refine(isRedirectUri)

/** The same address, but for the port of this machine's own (RFC 8252 §7.3): a desktop tool gets another each time. */
export const redirectAllowed = (registered: string, asked: string): boolean => {
  if (asked === registered) return true
  if (!isRedirectUri(asked)) return false
  const [a, b] = [new URL(registered), new URL(asked)]
  if (!isLoopback(a)) return false
  a.port = ''
  b.port = ''
  return a.href === b.href
}

/** `uri` as it was written, with `params` added to whatever query it has. It has no '#'. */
export const withQuery = (uri: string, params: Record<string, string>): string =>
  `${uri}${uri.includes('?') ? '&' : '?'}${new URLSearchParams(params)}`

/** A registered tool: all of it is in its client id, so nothing is stored for it. */
export type OAuthClient = { readonly name: string; readonly redirectUris: readonly string[] }

const clientIdLength = 2000
const ClientSchema = z.strictObject({ name: AgentNameSchema, redirectUris: z.array(RedirectUriSchema).min(1) })

export const decodeClientId = (clientId: string): OAuthClient | null => {
  if (clientId.length > clientIdLength || !/^[A-Za-z0-9_-]+$/.test(clientId)) return null
  try {
    return ClientSchema.safeParse(JSON.parse(Buffer.from(clientId, 'base64url').toString('utf8'))).data ?? null
  } catch {
    return null
  }
}

/** A tool may name more than one kind of address at once; the ones Aina takes are kept, and one is enough. */
const RegistrationSchema = z.object({
  redirect_uris: z
    .array(z.unknown())
    .transform((all) => all.flatMap((uri) => RedirectUriSchema.safeParse(uri).data ?? []))
    .pipe(z.array(z.string()).min(1)),
  client_name: z.unknown().optional(),
})

export type Registered =
  | { readonly ok: true; readonly client: OAuthClient; readonly clientId: string }
  | { readonly ok: false; readonly error: 'invalid_redirect_uri' | 'invalid_client_metadata' }

/** RFC 7591. The name is the tool's own word for itself, or else the site it returns to. */
export const registerClient = (body: unknown): Registered => {
  const parsed = RegistrationSchema.safeParse(body)
  if (!parsed.success) {
    const uris = parsed.error.issues.some((i) => i.path[0] === 'redirect_uris')
    return { ok: false, error: uris ? 'invalid_redirect_uri' : 'invalid_client_metadata' }
  }
  const { redirect_uris: redirectUris, client_name: given } = parsed.data
  const name =
    AgentNameSchema.safeParse(given).data ?? AgentNameSchema.safeParse(new URL(redirectUris[0] ?? '').host).data
  if (name === undefined) return { ok: false, error: 'invalid_client_metadata' }
  const client = { name, redirectUris }
  const clientId = Buffer.from(JSON.stringify(client)).toString('base64url')
  if (clientId.length > clientIdLength) return { ok: false, error: 'invalid_client_metadata' }
  return { ok: true, client, clientId }
}

/** S256, the only method taken (RFC 7636). */
export const isChallenge = (challenge: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(challenge)

export const verifies = (verifier: string, challenge: string): boolean =>
  /^[A-Za-z0-9._~-]{43,128}$/.test(verifier) && createHash('sha256').update(verifier).digest('base64url') === challenge
