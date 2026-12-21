import type { World } from './world'

export const site = 'http://aina.test'

/**
 * A browser for HTTP tests: keeps the login cookie and sends the site's own Origin, like fetch() from
 * the web app. Runs against the real Hono app without a network.
 */
export function browser(w: World, opts: { origins?: string[]; ip?: string } = {}) {
  const app = w.aina.http(opts.origins ? { origins: opts.origins } : {})
  const env = opts.ip ? { requestIP: () => ({ address: opts.ip ?? '' }) } : undefined
  let cookie: string | null = null
  const send = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (cookie && !headers.has('cookie')) headers.set('cookie', cookie)
    const res = await app.request(`${site}${path}`, { ...init, headers }, env)
    const set = res.headers.get('set-cookie')?.match(/aina_login=([^;]*)/)?.[1]
    if (set !== undefined) cookie = set ? `aina_login=${set}` : null
    return res
  }
  const postJson = (path: string, body: unknown, headers: Record<string, string> = { origin: site }) =>
    send(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  return {
    app,
    get cookie() {
      return cookie
    },
    set cookie(v: string | null) {
      cookie = v
    },
    open: (path: string) => send(path),
    /** Presses the button on a one-time link's confirm page. */
    redeem: (path: string) => send(path, { method: 'POST', headers: { origin: site } }),
    /** Submits a server-rendered form. */
    submit: (path: string, fields: Record<string, string>) =>
      send(path, { method: 'POST', headers: { origin: site }, body: new URLSearchParams(fields) }),
    postJson,
    action: (name: string, input: unknown = {}, headers: Record<string, string> = { origin: site }) =>
      postJson(`/api/actions/${name}`, input, headers),
  }
}

export type Browser = ReturnType<typeof browser>
