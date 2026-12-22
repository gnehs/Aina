/** What Aina put in the page for the app to work with, and how a request is made with it (server/src/auth/apps.ts). */
import { hmac } from './sign'

type Keys = { page: string; token: string; expiresIn: number; fileKey: string }
export type AppMeta = Keys & {
  /** Where the app is on Aina, with a slash at the end. */
  base: string
  now: number
}

const meta = document.querySelector<HTMLMetaElement>('meta[name="aina-app"]')
const given = JSON.parse(meta?.content ?? 'null') as AppMeta | null
export const base = given?.base ?? '/'
/** This computer's clock may be wrong; Aina's decides. */
const ahead = (given?.now ?? Date.now()) - Date.now()

let keys: Keys = given ?? { page: '', token: '', expiresIn: 0, fileKey: '' }
let expiresAt = performance.now() + keys.expiresIn
let changing: Promise<void> | null = null

/** Loading the page again finds out what changed: logged out, no longer allowed, or another version. */
export const again = () => location.reload()

async function change(): Promise<void> {
  const res = await fetch(`${base}_aina/renew`, { method: 'POST', headers: { authorization: `Bearer ${keys.token}` } })
  if (res.status === 401) return again()
  const body = (await res.json()) as { ok: true; value: Keys } | { ok: false }
  if (!body.ok) throw new Error('renew')
  keys = body.value
  expiresAt = performance.now() + keys.expiresIn
}
const renew = () => {
  changing ??= change().finally(() => {
    changing = null
  })
  return changing
}

const send = (path: string, init: RequestInit) =>
  fetch(`${base}_aina/${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${keys.token}` },
  })

/**
 * A request to Aina as this page. The token is changed first when it is about to run out, and once more
 * when Aina says it has: performance.now() may stand still while a computer sleeps.
 */
export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  if (changing || performance.now() > expiresAt - 60_000) await renew()
  const used = keys.token
  const res = await send(path, init)
  if (res.status !== 401) return res
  if (used === keys.token) await renew()
  const second = await send(path, init)
  if (second.status === 401) again()
  return second
}

/** Without waiting: for what is sent while the page may be going away. */
export const report = (path: string, init: RequestInit) => send(path, { ...init, keepalive: true })

const hour = 60 * 60_000
const addresses = new Map<string, { url: string; until: number }>()
/** The address of one version of a file. The same one for half an hour, so a picture is not loaded again at every render. */
export function fileAddress(file: string, version: number): string {
  const now = Date.now() + ahead
  const name = `${file}/${version}`
  const had = addresses.get(name)
  if (had && had.until - now > hour / 2) return had.url
  const until = Math.floor(now + hour - 60_000)
  const url = `${base}_aina/file/${keys.page}/${until}/${hmac(keys.fileKey, `${name}/${until}`)}/${name}`
  addresses.set(name, { url, until })
  return url
}
