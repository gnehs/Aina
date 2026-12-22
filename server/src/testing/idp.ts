import { createHash, randomUUID } from 'node:crypto'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import type { SsoConfig } from '../auth/sso'

/**
 * An identity service for tests: real HTTP on a local port, real RS256 signatures, and the wire
 * behaviour of Pocket ID v3.3.0. Read from that tag:
 *   backend/internal/oidc/discovery_handler.go           the discovery document
 *   backend/internal/oidc/claims_service.go and
 *   backend/internal/claimmappingpolicy/bootstrap.go     claim names, and that `groups` lists group names
 *   backend/internal/scimsync/service.go and dto.go      what SCIM sends, in which order
 * One difference: whoever `signIn` named is logged in and has consented, so /authorize answers at once
 * where Pocket ID shows its own pages.
 */
export type Person = {
  readonly id: string
  username: string
  firstName: string
  lastName: string
  displayName: string
  email: string | null
  disabled: boolean
  /** Group ids. */
  groups: string[]
}
/** `name` is what the groups claim carries; `friendlyName` is what SCIM sends as displayName. */
export type Group = { readonly id: string; readonly name: string; readonly friendlyName: string }

/** One thing wrong with the next ID tokens. */
export type Breakage =
  | 'wrong_issuer'
  | 'wrong_audience'
  | 'expired'
  | 'wrong_nonce'
  | 'no_nonce'
  | 'alg_none'
  | 'hmac_client_secret'
  | 'hmac_public_key'
  | 'other_key'

const b64 = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
const makeKey = async () => {
  const pair = await generateKeyPair('RS256', { extractable: true })
  const kid = randomUUID()
  return {
    kid,
    privateKey: pair.privateKey,
    jwk: { ...(await exportJWK(pair.publicKey)), kid, alg: 'RS256', use: 'sig' },
  }
}

export async function startIdp(opts: { port?: number } = {}) {
  const clientId = randomUUID()
  // A test value: it opens nothing but this process.
  const clientSecret = `idp-test-only/${randomUUID()}+%`
  let key = await makeKey()
  const people = new Map<string, Person>()
  const groups = new Map<string, Group>()
  const codes = new Map<
    string,
    { person: Person; scope: string; nonce: string | null; redirectUri: string; challenge: string }
  >()
  const accessTokens = new Map<string, { person: Person; scope: string }>()
  const state = {
    current: null as Person | null,
    breakage: null as Breakage | null,
    delayMs: 0,
    /** Leaves `groups` out of the ID token, as services that only name them at userinfo do. */
    groupsAtUserinfoOnly: false,
    /** Scopes the person unticked on the consent page. */
    withheld: [] as string[],
    /** Added to the next ID tokens, over what they would say. */
    claims: {} as Record<string, unknown>,
    /** What the userinfo endpoint answers instead of the person's claims. */
    userinfo: null as { status: number; body: unknown } | null,
  }
  /** Every request, as "METHOD /path", so a test can count what was asked. */
  const requests: string[] = []
  let issuer = ''

  const claimsOf = (person: Person, scope: string) => {
    const scopes = scope.split(' ')
    return {
      sub: person.id,
      ...(scopes.includes('profile')
        ? {
            given_name: person.firstName,
            family_name: person.lastName,
            name: `${person.firstName} ${person.lastName}`.trim(),
            display_name: person.displayName,
            preferred_username: person.username,
          }
        : {}),
      ...(scopes.includes('email') ? { email: person.email, email_verified: true } : {}),
      ...(scopes.includes('groups') ? { groups: person.groups.map((g) => groups.get(g)?.name) } : {}),
    }
  }

  async function idToken(person: Person, scope: string, nonce: string | null): Promise<string> {
    const { breakage } = state
    const now = Math.floor(Date.now() / 1000)
    const { groups: named, ...rest } = claimsOf(person, scope)
    const payload: Record<string, unknown> = {
      ...rest,
      ...(state.groupsAtUserinfoOnly ? {} : named ? { groups: named } : {}),
      iss: breakage === 'wrong_issuer' ? 'https://other.example' : issuer,
      aud: breakage === 'wrong_audience' ? [randomUUID()] : [clientId],
      iat: breakage === 'expired' ? now - 7200 : now,
      exp: breakage === 'expired' ? now - 3600 : now + 3600,
      ...(breakage === 'no_nonce' ? {} : { nonce: breakage === 'wrong_nonce' ? 'someone-elses-nonce' : nonce }),
      ...state.claims,
    }
    if (breakage === 'alg_none') return `${b64({ alg: 'none', typ: 'JWT' })}.${b64(payload)}.`
    if (breakage === 'hmac_client_secret' || breakage === 'hmac_public_key') {
      const secret = breakage === 'hmac_client_secret' ? clientSecret : JSON.stringify(key.jwk)
      return new SignJWT(payload)
        .setProtectedHeader({ alg: 'HS256', kid: key.kid })
        .sign(new TextEncoder().encode(secret))
    }
    // Another key under the published key's id: only the signature gives it away.
    const signer = breakage === 'other_key' ? (await makeKey()).privateKey : key.privateKey
    return new SignJWT(payload).setProtectedHeader({ alg: 'RS256', kid: key.kid, typ: 'JWT' }).sign(signer)
  }

  const oauthError = (error: string, status = 400) => Response.json({ error }, { status })
  const handlers: Record<string, (request: Request, url: URL) => Response | Promise<Response>> = {
    'GET /.well-known/openid-configuration': () =>
      Response.json({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/api/oidc/token`,
        userinfo_endpoint: `${issuer}/api/oidc/userinfo`,
        jwks_uri: `${issuer}/.well-known/jwks.json`,
        scopes_supported: ['openid', 'profile', 'email', 'groups', 'client_groups', 'offline_access'],
        response_types_supported: ['code'],
        id_token_signing_alg_values_supported: ['RS256'],
        authorization_response_iss_parameter_supported: true,
        code_challenge_methods_supported: ['plain', 'S256'],
        token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
      }),
    'GET /.well-known/jwks.json': () => Response.json({ keys: [key.jwk] }),
    'GET /authorize': (_, url) => {
      const q = url.searchParams
      const redirectUri = q.get('redirect_uri') ?? ''
      const back = new URL(redirectUri)
      if (q.get('client_id') !== clientId || back.pathname !== '/auth/sso/callback')
        return oauthError('invalid_request')
      back.searchParams.set('state', q.get('state') ?? '')
      if (!state.current || q.get('code_challenge_method') !== 'S256') {
        back.searchParams.set('error', state.current ? 'invalid_request' : 'access_denied')
      } else {
        const code = randomUUID()
        const scope = (q.get('scope') ?? '')
          .split(' ')
          .filter((s) => !state.withheld.includes(s))
          .join(' ')
        codes.set(code, {
          person: state.current,
          scope,
          nonce: q.get('nonce'),
          redirectUri,
          challenge: q.get('code_challenge') ?? '',
        })
        back.searchParams.set('code', code)
        back.searchParams.set('iss', issuer)
      }
      return new Response(null, { status: 303, headers: { location: back.href } })
    },
    'POST /api/oidc/token': async (request) => {
      const [id = '', secret = ''] = Buffer.from((request.headers.get('authorization') ?? '').slice(6), 'base64')
        .toString()
        .split(':')
      const decode = (s: string) => decodeURIComponent(s.replaceAll('+', ' '))
      if (decode(id) !== clientId || decode(secret) !== clientSecret) return oauthError('invalid_client', 401)
      const form = new URLSearchParams(await request.text())
      const grant = codes.get(form.get('code') ?? '')
      codes.delete(form.get('code') ?? '')
      const challenge = createHash('sha256')
        .update(form.get('code_verifier') ?? '')
        .digest('base64url')
      if (!grant || grant.redirectUri !== form.get('redirect_uri') || grant.challenge !== challenge)
        return oauthError('invalid_grant')
      const accessToken = randomUUID()
      accessTokens.set(accessToken, grant)
      return Response.json({
        access_token: accessToken,
        token_type: 'bearer',
        expires_in: 3600,
        scope: grant.scope,
        id_token: await idToken(grant.person, grant.scope, grant.nonce),
      })
    },
    'GET /api/oidc/userinfo': (request) => {
      if (state.userinfo) return Response.json(state.userinfo.body, { status: state.userinfo.status })
      const grant = accessTokens.get((request.headers.get('authorization') ?? '').slice(7))
      return grant ? Response.json(claimsOf(grant.person, grant.scope)) : oauthError('invalid_token', 401)
    },
  }

  const listen = (port: number) =>
    Bun.serve({
      port,
      hostname: '127.0.0.1',
      async fetch(request) {
        const url = new URL(request.url)
        requests.push(`${request.method} ${url.pathname}`)
        if (state.delayMs) await Bun.sleep(state.delayMs)
        return (
          handlers[`${request.method} ${url.pathname}`]?.(request, url) ?? new Response('not found', { status: 404 })
        )
      },
    })
  let server: ReturnType<typeof listen> | null = listen(opts.port ?? 0)
  const port = server.port ?? 0
  issuer = `http://localhost:${port}`

  return {
    issuer,
    clientSecret,
    requests,
    state,
    config: (over: Partial<SsoConfig> = {}): SsoConfig => ({
      issuer,
      clientId,
      clientSecret,
      name: 'Pocket ID',
      group: null,
      adminGroup: null,
      ...over,
    }),
    addGroup(name: string, friendlyName = `${name}（顯示名稱）`): Group {
      const g = { id: randomUUID(), name, friendlyName }
      groups.set(g.id, g)
      return g
    },
    addPerson(username: string, over: Partial<Omit<Person, 'id' | 'groups'>> & { groups?: Group[] } = {}): Person {
      const { groups: member = [], ...rest } = over
      const p: Person = {
        id: randomUUID(),
        username,
        firstName: username,
        lastName: '',
        displayName: username,
        email: `${username}@example.com`,
        disabled: false,
        ...rest,
        groups: member.map((g) => g.id),
      }
      people.set(p.id, p)
      return p
    },
    removePerson: (p: Person) => void people.delete(p.id),
    /** Who /authorize answers for from now on. null: the person presses Cancel. */
    signIn(p: Person | null) {
      state.current = p
    },
    /** The old key is gone from the key set at once. */
    async rotateKey() {
      key = await makeKey()
    },
    /** Connections are refused until start(). */
    async stop() {
      await server?.stop(true)
      server = null
    },
    start() {
      server ??= listen(port)
    },
    /**
     * One run of Pocket ID's provisioning: list, create or replace what differs, then delete what it does
     * not know, users before groups. `allowed` limits it to those groups, as the client's access tab
     * does. Returns every request and its status; like Pocket ID it carries on after a failure.
     */
    async sync(
      send: (path: string, init: RequestInit) => Response | Promise<Response>,
      token: string,
      allowed: Group[] | null = null,
    ) {
      const log: { request: string; status: number }[] = []
      const call = async (method: string, path: string, payload?: unknown): Promise<Record<string, unknown>> => {
        const res = await send(`/scim/v2${path}`, {
          method,
          headers: {
            accept: 'application/scim+json',
            authorization: `Bearer ${token}`,
            ...(payload ? { 'content-type': 'application/scim+json' } : {}),
          },
          ...(payload ? { body: JSON.stringify(payload) } : {}),
        })
        log.push({
          request: `${method} ${path.replace(/\?.*/, '').replace(/^(\/\w+\/).+/, '$1:id')}`,
          status: res.status,
        })
        const body = await res.text()
        return body ? (JSON.parse(body) as Record<string, unknown>) : {}
      }
      type Resource = Record<string, unknown> & { id: string; externalId?: string }
      const list = async (path: string) =>
        ((await call('GET', `${path}?count=1000&startIndex=1`)).Resources ?? []) as Resource[]
      const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

      const inScope = (p: Person) => !allowed || p.groups.some((g) => allowed.some((a) => a.id === g))
      const remoteUsers = await list('/Users')
      const remoteGroups = await list('/Groups')
      const wanted = [...people.values()].filter(inScope)
      for (const p of wanted) {
        const there = remoteUsers.find((r) => r.externalId === p.id)
        const name = {
          ...(p.firstName ? { givenName: p.firstName } : {}),
          ...(p.lastName ? { familyName: p.lastName } : {}),
        }
        // Someone disabled is only turned off: the profile goes back as Aina had it.
        const kept = there && p.disabled ? there : null
        const payload = {
          externalId: p.id,
          schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
          userName: kept?.userName ?? p.username,
          name: kept ? kept.name : name,
          displayName: kept ? kept.displayName : p.displayName,
          active: !p.disabled,
          emails: kept ? kept.emails : p.email ? [{ value: p.email, type: 'work', primary: true }] : undefined,
        }
        if (!there) {
          const made = await call('POST', '/Users', payload)
          if (typeof made.id === 'string') remoteUsers.push(made as Resource)
        } else if (
          (['userName', 'name', 'displayName', 'active', 'emails'] as const).some((k) => !same(there[k], payload[k]))
        ) {
          await call('PUT', `/Users/${there.id}`, payload)
        }
      }
      for (const r of remoteUsers)
        if (!wanted.some((p) => p.id === r.externalId)) await call('DELETE', `/Users/${r.id}`)

      const wantedGroups = [...groups.values()].filter((g) => !allowed || allowed.includes(g))
      for (const g of wantedGroups) {
        const members = [...people.values()].flatMap((p) => {
          const id = p.groups.includes(g.id) ? remoteUsers.find((r) => r.externalId === p.id)?.id : undefined
          return id ? [{ value: id }] : []
        })
        const payload = {
          externalId: g.id,
          schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
          displayName: g.friendlyName,
          members,
        }
        const there = remoteGroups.find((r) => r.externalId === g.id)
        const values = (m: unknown) => (Array.isArray(m) ? m.map((x: { value: string }) => x.value).sort() : null)
        if (!there) await call('POST', '/Groups', payload)
        else if (there.displayName !== g.friendlyName || !same(values(there.members), values(members)))
          await call('PUT', `/Groups/${there.id}`, payload)
      }
      for (const r of remoteGroups)
        if (!wantedGroups.some((g) => g.id === r.externalId)) await call('DELETE', `/Groups/${r.id}`)
      return log
    },
  }
}

export type Idp = Awaited<ReturnType<typeof startIdp>>
