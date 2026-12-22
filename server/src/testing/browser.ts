import type { TrustedProxies } from '../core/client-address'
import type { World } from './world'

export const site = 'http://aina.test'

/**
 * A browser for HTTP tests: keeps its cookies (the login and the device token) and sends the site's
 * own Origin, like fetch() from the web app. Runs against the real Hono app without a network.
 * `ip` is the address the connection comes from; `headers` go on every request, for a proxy's
 * X-Forwarded-For.
 */
export function browser(
  w: World,
  opts: {
    origins?: string[]
    ip?: string
    trustedProxies?: TrustedProxies
    headers?: Record<string, string>
  } = {},
) {
  const base = opts.origins?.[0] ?? site
  const app = w.aina.http({
    origins: opts.origins ?? [site],
    ...(opts.trustedProxies ? { trustedProxies: opts.trustedProxies } : {}),
  })
  const env = opts.ip ? { requestIP: () => ({ address: opts.ip ?? '' }) } : undefined
  const jar = new Map<string, string>()
  const name = base.startsWith('https:') ? '__Host-aina_login' : 'aina_login'
  const send = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    for (const [k, v] of Object.entries(opts.headers ?? {})) if (!headers.has(k)) headers.set(k, v)
    if (jar.size && !headers.has('cookie')) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '))
    const res = await app.request(`${base}${path}`, { ...init, headers }, env)
    for (const set of res.headers.getSetCookie()) {
      const [, name = '', value = ''] = set.match(/^([^=]+)=([^;]*)/) ?? []
      if (/Max-Age=0/.test(set) || !value) jar.delete(name)
      else jar.set(name, value)
    }
    return res
  }
  const postJson = (path: string, body: unknown, headers: Record<string, string> = { origin: base }) =>
    send(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  return {
    app,
    /** The login cookie as a Cookie header value, or null when logged out. */
    get cookie() {
      const login = jar.get(name)
      return login ? `${name}=${login}` : null
    },
    set cookie(v: string | null) {
      const login = v?.match(/aina_login=([^;]*)/)?.[1]
      if (login) jar.set(name, login)
      else jar.delete(name)
    },
    /** Clears every cookie but the device token, like logging out. */
    forgetLogin() {
      jar.delete(name)
    },
    open: (path: string) => send(path),
    /** Presses the button on a one-time link's confirm page. */
    redeem: (path: string) => send(path, { method: 'POST', headers: { origin: base } }),
    /** Submits a server-rendered form. */
    submit: (path: string, fields: Record<string, string>) =>
      send(path, { method: 'POST', headers: { origin: base }, body: new URLSearchParams(fields) }),
    postJson,
    action: (name: string, input: unknown = {}, headers: Record<string, string> = { origin: base }) =>
      postJson(`/api/actions/${name}`, input, headers),
  }
}

export type Browser = ReturnType<typeof browser>
