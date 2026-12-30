/** What Aina put in the page for the app to work with, and how a request is made with it (server/src/auth/apps.ts). */
import { hmac } from './sign'
import { text } from './text'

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
  const res = await send('renew')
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

type OnSent = (bytes: number) => void

/** fetch() cannot say how much of an upload has left, so one that wants to know goes by XMLHttpRequest. */
const upload = (url: string, init: RequestInit & { headers: Record<string, string> }, onSent: OnSent) =>
  new Promise<Response>((resolve, reject) => {
    const { signal } = init
    if (signal?.aborted) return reject(signal.reason)
    const xhr = new XMLHttpRequest()
    const stop = () => xhr.abort()
    signal?.addEventListener('abort', stop)
    xhr.upload.onprogress = (e) => onSent(e.loaded)
    xhr.onloadend = () => {
      signal?.removeEventListener('abort', stop)
      if (xhr.status === 0) reject(signal?.aborted ? signal.reason : new TypeError('no answer'))
      else resolve(new Response(xhr.responseText, { status: xhr.status }))
    }
    xhr.open(init.method ?? 'GET', url)
    for (const [name, value] of Object.entries(init.headers)) xhr.setRequestHeader(name, value)
    xhr.send(init.body as XMLHttpRequestBodyInit)
  })

/** What Aina reads before it knows whose page asks (server/src/adapters/apps.ts), with room for the token. */
const smallBytes = 48 * 1024
const isSmall = (body: string) => body.length <= smallBytes && new TextEncoder().encode(body).length <= smallBytes

/**
 * A page has no origin, so its browser asks Aina before every request that has a header of its own, and never
 * remembers the answer. One of plain text goes at once, so a small one has the token in its first line.
 */
const send = (path: string, init: RequestInit = {}, onSent?: OnSent): Promise<Response> => {
  const url = `${base}_aina/${path}`
  const { body = '' } = init
  if (typeof body === 'string' && isSmall(body)) {
    const headers = { 'content-type': 'text/plain;charset=UTF-8' }
    return fetch(url, { ...init, method: 'POST', headers, body: `${keys.token}\n${body}` })
  }
  const headers = { ...(init.headers as Record<string, string>), authorization: `Bearer ${keys.token}` }
  return onSent ? upload(url, { ...init, headers }, onSent) : fetch(url, { ...init, headers })
}

/**
 * A request to Aina as this page. The token is changed first when it is about to run out, and once more
 * when Aina says it has: performance.now() may stand still while a computer sleeps.
 */
export async function request(path: string, init: RequestInit = {}, onSent?: OnSent): Promise<Response> {
  if (changing || performance.now() > expiresAt - 60_000) await renew()
  const used = keys.token
  const res = await send(path, init, onSent)
  if (res.status !== 401) return res
  if (used === keys.token) await renew()
  const second = await send(path, init, onSent)
  if (second.status === 401) again()
  return second
}

/** Without waiting: for what is sent while the page may be going away. */
export const report = (path: string, init: RequestInit) => send(path, { ...init, keepalive: true })

const hour = 60 * 60_000
const addresses = new Map<string, { url: string; until: number }>()
/** A signed address by what it is of: the same one for half an hour, so a picture is not loaded again at every render. */
function signed(name: string, make: (until: number) => string): string {
  const now = Date.now() + ahead
  const had = addresses.get(name)
  if (had && had.until - now > hour / 2) return had.url
  const until = Math.floor(now + hour - 60_000)
  const url = make(until)
  addresses.set(name, { url, until })
  return url
}

/** The address of one version of a file, or of the current one without a version. */
export function fileAddress(file: string, version = 0): string {
  const name = `${file}/${version}`
  return signed(
    name,
    (until) => `${base}_aina/file/${keys.page}/${until}/${hmac(keys.fileKey, `${name}/${until}`)}/${name}`,
  )
}

/** The address of a map aina.json declares, by its name there. */
export function mapAddress(name: string): string {
  const of = encodeURIComponent(name)
  return signed(
    `map ${of}`,
    (until) => `${base}_aina/map/${keys.page}/${until}/${hmac(keys.fileKey, `map ${of}/${until}`)}/${of}`,
  )
}

/** `/api/…` as the server will be asked for it, without the app's own address. */
function backendPath(path: string): string {
  const url = new URL(path, 'http://app.invalid')
  if (url.host !== 'app.invalid' || !(url.pathname === '/api' || url.pathname.startsWith('/api/'))) {
    throw new TypeError(text.apiPath(path))
  }
  return `${url.pathname.slice(1)}${url.search}`
}

/**
 * The app's own server. Aina's word that the token is out of date is told apart from whatever the program
 * answers by the header only Aina can set.
 */
export async function askBackend(path: string, init: RequestInit = {}): Promise<Response> {
  const url = `${base}${backendPath(path)}`
  const send = () => {
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${keys.token}`)
    return fetch(url, { ...init, headers })
  }
  if (changing || performance.now() > expiresAt - 60_000) await renew()
  const used = keys.token
  const res = await send()
  if (res.headers.get('x-aina-error') !== 'unauthenticated') return res
  if (used === keys.token) await renew()
  const second = await send()
  if (second.headers.get('x-aina-error') === 'unauthenticated') again()
  return second
}

/** An address a picture can use: signed by the page, like a file's, and the same for half an hour. */
export function apiAddress(path: string): string {
  const wanted = backendPath(path)
  return signed(`api ${wanted}`, (until) => {
    const mac = hmac(keys.fileKey, `api /${wanted}/${until}`)
    return `${base}${wanted}${wanted.includes('?') ? '&' : '?'}_aina=${keys.page}.${until}.${mac}`
  })
}
