import { createRemoteJWKSet, customFetch, errors, jwtVerify } from 'jose'
import { z } from '../core/schema'

/**
 * The OpenID Connect protocol, and nothing about Aina accounts (auth/sso.ts): Authorization Code with
 * PKCE against whatever the issuer's discovery document names. Nothing here runs until someone logs in,
 * so an identity service that is down never keeps the server from starting, and every request to it
 * has a deadline.
 */
export type OidcConfig = {
  /** Without a trailing slash. */
  readonly issuer: string
  readonly clientId: string
  /** null for a public client, which PKCE alone protects. */
  readonly clientSecret: string | null
}

export const oidcPolicy = {
  requestMs: 8_000,
  /**
   * The discovery document is read again after this long. Short, because reading it is also how the
   * login page learns that the service is down, before it sends anyone there.
   */
  discoveryMs: 30_000,
  /** After a failed read, everyone gets that failure for this long instead of each starting another request. */
  retryMs: 3_000,
  /** The key set is read again for a key it does not have, at most this often. */
  keyCooldownMs: 30_000,
  maxBodyBytes: 1024 * 1024,
  clockToleranceSeconds: 60,
} as const

/**
 * Public-key signatures only. `none` is not a signature, and with an HMAC the client secret (or a
 * public key taken for one) would be enough to write a token.
 */
const algorithms = [
  ...['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512'],
  ...['ES256', 'ES384', 'ES512', 'EdDSA', 'Ed25519'],
]

const url = z.url({ protocol: /^https?$/ })
const DiscoverySchema = z.object({
  issuer: z.string().min(1),
  authorization_endpoint: url,
  token_endpoint: url,
  jwks_uri: url,
  userinfo_endpoint: url.optional(),
  scopes_supported: z.array(z.string()).optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
})
type Discovery = z.infer<typeof DiscoverySchema>
const TokenSchema = z.object({ id_token: z.string(), access_token: z.string().optional() })

const maybeText = z.string().optional().catch(undefined)
/** A lone group may come as a string. Anything that is not a list of names is no groups at all. */
const GroupsSchema = z
  .union([z.array(z.string()), z.string().transform((g) => [g])])
  .optional()
  .catch(undefined)
const ProfileSchema = z.object({
  sub: z.string().min(1).max(255),
  name: maybeText,
  display_name: maybeText,
  preferred_username: maybeText,
  groups: GroupsSchema,
})

/** What a verified login says about the person. `subject` with the issuer is who they are; the rest is for show. */
export type OidcIdentity = {
  readonly subject: string
  readonly name: string | undefined
  readonly username: string | undefined
  /** undefined when the service said nothing about groups. */
  readonly groups: readonly string[] | undefined
}

/**
 * unavailable: the identity service could not be reached or answered with an error.
 * rejected: it answered, but the login does not verify.
 */
export class OidcError extends Error {
  constructor(
    readonly reason: 'unavailable' | 'rejected',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

export type Probe = {
  readonly issuer: 'ok' | 'unreachable' | 'other_issuer' | 'no_keys'
  /** unknown: the service answered in a way that does not tell. A login does. */
  readonly client: 'accepted' | 'rejected' | 'unknown'
}

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')
const s256 = async (verifier: string) =>
  base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
/** RFC 6749 §2.3.1: the id and secret are form-encoded before Basic joins them. */
const formEncode = (s: string) => new URLSearchParams({ s }).toString().slice(2)
const sameIssuer = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '')
const why = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e))

export function createOidcClient(config: OidcConfig, timing: Partial<typeof oidcPolicy> = {}) {
  const policy = { ...oidcPolicy, ...timing }

  /** JSON from the identity service. Never follows a redirect, which could carry the secret elsewhere. */
  async function request(at: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
    try {
      const res = await fetch(at, {
        ...init,
        headers: { accept: 'application/json', ...init.headers },
        redirect: 'manual',
        signal: AbortSignal.timeout(policy.requestMs),
      })
      const chunks: Uint8Array[] = []
      let size = 0
      for await (const chunk of res.body ?? []) {
        size += chunk.byteLength
        if (size > policy.maxBodyBytes) throw new Error('the answer is too large')
        chunks.push(chunk)
      }
      let body: unknown = null
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        // An error page. The status says enough.
      }
      return { status: res.status, body }
    } catch (e) {
      throw new OidcError('unavailable', `${new URL(at).origin}: ${why(e)}`, { cause: e })
    }
  }

  type Provider = Discovery & { readonly keys: ReturnType<typeof createRemoteJWKSet> }

  async function discover(previous: Provider | null): Promise<Provider> {
    const at = `${config.issuer}/.well-known/openid-configuration`
    const { status, body } = await request(at)
    const parsed = DiscoverySchema.safeParse(body)
    if (status !== 200 || !parsed.success)
      throw new OidcError('unavailable', `${at}: not a discovery document (${status})`)
    const found = parsed.data
    if (!sameIssuer(found.issuer, config.issuer)) {
      throw new OidcError('rejected', `${at} names another issuer: ${found.issuer}`)
    }
    // Keeping the key set keeps its cooldown: re-reading discovery is no way around it.
    const keys =
      previous?.jwks_uri === found.jwks_uri
        ? previous.keys
        : createRemoteJWKSet(new URL(found.jwks_uri), {
            timeoutDuration: policy.requestMs,
            cooldownDuration: policy.keyCooldownMs,
            [customFetch]: async (at, init) => {
              const { status, body } = await request(at, { headers: init.headers })
              return Response.json(body, { status })
            },
          })
    return { ...found, keys }
  }

  let known: Provider | null = null
  let read: { readonly provider: Promise<Provider>; until: number } | null = null
  /** One read at a time, shared by everyone waiting, its result kept for a while whichever way it went. */
  function provider(): Promise<Provider> {
    if (read && Date.now() < read.until) return read.provider
    const current = { provider: discover(known), until: Number.POSITIVE_INFINITY }
    read = current
    current.provider.then(
      (p) => {
        known = p
        current.until = Date.now() + policy.discoveryMs
      },
      () => {
        current.until = Date.now() + policy.retryMs
      },
    )
    return current.provider
  }

  async function askForTokens(p: Provider, input: { code: string; verifier: string; redirectUri: string }) {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.verifier,
    })
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' }
    const methods = p.token_endpoint_auth_methods_supported ?? ['client_secret_basic']
    if (
      config.clientSecret !== null &&
      (methods.includes('client_secret_basic') || !methods.includes('client_secret_post'))
    ) {
      const pair = `${formEncode(config.clientId)}:${formEncode(config.clientSecret)}`
      headers.authorization = `Basic ${Buffer.from(pair).toString('base64')}`
    } else {
      form.set('client_id', config.clientId)
      if (config.clientSecret !== null) form.set('client_secret', config.clientSecret)
    }
    return request(p.token_endpoint, { method: 'POST', headers, body: form })
  }

  async function exchange(p: Provider, input: { code: string; verifier: string; redirectUri: string }) {
    const { status, body } = await askForTokens(p, input)
    if (status >= 500) throw new OidcError('unavailable', `token endpoint answered ${status}`)
    const parsed = TokenSchema.safeParse(body)
    if (status !== 200 || !parsed.success) {
      const error = z.object({ error: z.string().max(200) }).safeParse(body)
      throw new OidcError('rejected', `token endpoint answered ${status} ${error.success ? error.data.error : ''}`)
    }
    return parsed.data
  }

  async function verify(p: Provider, idToken: string, nonce: string) {
    try {
      const { payload } = await jwtVerify(idToken, p.keys, {
        algorithms,
        issuer: p.issuer,
        audience: config.clientId,
        requiredClaims: ['sub', 'exp', 'iat'],
        clockTolerance: policy.clockToleranceSeconds,
      })
      if (payload.nonce !== nonce) throw new OidcError('rejected', 'the ID token answers another login (nonce)')
      // A token meant for several clients has to name the one it was issued to.
      const shared = Array.isArray(payload.aud) && payload.aud.length > 1
      if ((shared || payload.azp !== undefined) && payload.azp !== config.clientId) {
        throw new OidcError('rejected', 'the ID token was issued to another client (azp)')
      }
      return payload
    } catch (e) {
      // A key set that cannot be read is an outage; anything else jose refuses is a bad token.
      if (e instanceof OidcError) throw e
      const outage = e instanceof errors.JWKSTimeout || (e instanceof errors.JOSEError && e.code === 'ERR_JOSE_GENERIC')
      throw new OidcError(outage ? 'unavailable' : 'rejected', `ID token: ${why(e)}`, { cause: e })
    }
  }

  return {
    /**
     * How far these settings get without a person: the discovery document, the keys, and the client. For
     * the client a made-up code is redeemed. A service checks who asks before it looks at the code, so
     * what it complains about tells whether it knows this client and its secret.
     */
    async probe(redirectUri: string): Promise<Probe> {
      try {
        const p = await provider()
        const { status, body } = await request(p.jwks_uri)
        if (status !== 200 || !z.object({ keys: z.array(z.unknown()).min(1) }).safeParse(body).success) {
          return { issuer: 'no_keys', client: 'unknown' }
        }
        const code = base64url(crypto.getRandomValues(new Uint8Array(24)))
        const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
        const answer = await askForTokens(p, { code, verifier, redirectUri })
        const said = z.object({ error: z.string() }).safeParse(answer.body)
        const error = said.success ? said.data.error : ''
        const refused = answer.status === 401 || error === 'invalid_client' || error === 'unauthorized_client'
        return { issuer: 'ok', client: refused ? 'rejected' : error === 'invalid_grant' ? 'accepted' : 'unknown' }
      } catch (e) {
        if (!(e instanceof OidcError)) throw e
        return { issuer: e.reason === 'unavailable' ? 'unreachable' : 'other_issuer', client: 'unknown' }
      }
    },

    /** The address that asks the person to log in there. `groups` adds the scope that names their groups. */
    async authorizationUrl(input: {
      state: string
      nonce: string
      verifier: string
      redirectUri: string
      groups: boolean
    }): Promise<string> {
      const p = await provider()
      const scopes = ['openid', 'profile']
      if (input.groups && (p.scopes_supported?.includes('groups') ?? true)) scopes.push('groups')
      const to = new URL(p.authorization_endpoint)
      const query = {
        response_type: 'code',
        client_id: config.clientId,
        redirect_uri: input.redirectUri,
        scope: scopes.join(' '),
        state: input.state,
        nonce: input.nonce,
        code_challenge: await s256(input.verifier),
        code_challenge_method: 'S256',
      }
      for (const [k, v] of Object.entries(query)) to.searchParams.set(k, v)
      return to.href
    },

    /**
     * The code the browser came back with → who logged in. Some services name groups only at the
     * userinfo endpoint, so that is asked when `groups` is wanted and the ID token has none. An answer
     * there that cannot be used fails the login: it does not mean the person is in no group.
     */
    async identify(input: {
      code: string
      /** The `iss` answer parameter (RFC 9207), when the service sends one. */
      issuer: string | null
      nonce: string
      verifier: string
      redirectUri: string
      groups: boolean
    }): Promise<OidcIdentity> {
      const p = await provider()
      if (input.issuer !== null && input.issuer !== p.issuer) {
        throw new OidcError('rejected', `the answer came from another issuer: ${input.issuer.slice(0, 200)}`)
      }
      const tokens = await exchange(p, input)
      const parsed = ProfileSchema.safeParse(await verify(p, tokens.id_token, input.nonce))
      if (!parsed.success) throw new OidcError('rejected', 'the ID token has no usable sub')
      let profile = parsed.data
      if (input.groups && profile.groups === undefined && p.userinfo_endpoint && tokens.access_token) {
        const { status, body } = await request(p.userinfo_endpoint, {
          headers: { authorization: `Bearer ${tokens.access_token}` },
        })
        if (status !== 200) throw new OidcError('unavailable', `userinfo endpoint answered ${status}`)
        const info = ProfileSchema.safeParse(body)
        if (!info.success || info.data.sub !== profile.sub) {
          throw new OidcError('rejected', 'the userinfo endpoint did not answer about the person who logged in')
        }
        profile = { ...info.data, ...defined(profile) }
      }
      return {
        subject: profile.sub,
        name: [profile.name, profile.display_name, profile.preferred_username].find((n) => n?.trim()),
        username: profile.preferred_username,
        groups: profile.groups,
      }
    },
  }
}

/** Without the keys whose value is undefined, so spreading it over another object keeps that one's. */
const defined = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>

export type OidcClient = ReturnType<typeof createOidcClient>
