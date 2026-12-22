/**
 * What makes a browser tab one that tries out an app (docs/decisions/17): which addresses belong to the app,
 * what of a request reaches it, and what its page holds that an agent does not read. Aina and the browser
 * program both go by this file and by nothing else, so a change of where apps are is a change here.
 */
import { pathOf, placeAt, platformPath } from './apps'

/** Where an app is, with a slash at the end. Under it is the app's, but for the addresses it has beside the live one. */
export type AppBase = string

const at = (path: string) => {
  const found = placeAt(path)
  return found && pathOf(found.place)
}

/**
 * The only addresses that are answered, shown and opened in such a tab: one of the app's, not another it has
 * under that, and the few files of the platform's that its pages use. `..` is gone once a URL is parsed.
 */
export function isAppAddress(base: AppBase, url: string): boolean {
  const [own, asked] = [URL.parse(base), URL.parse(url)]
  if (!own || !asked || asked.origin !== own.origin) return false
  return at(asked.pathname) === own.pathname || asked.pathname.startsWith(platformPath)
}

/** The address of a page of the app, or null: outside of it, or one of the platform's own beside its pages. */
export function appPageAt(base: AppBase, path: string): string | null {
  if (!path.startsWith('/')) return null
  const url = URL.parse(`${base}${path.slice(1)}`)
  if (!url || !isAppAddress(base, url.href)) return null
  const own = [`${URL.parse(base)?.pathname}_aina`, platformPath]
  return own.some((p) => url.pathname.startsWith(p)) ? null : url.href
}

/**
 * The request headers Aina is told, in small letters. Never `cookie`: the page has none that Aina gave it, and
 * what it set itself is not Aina's to read. `authorization` holds the page's own token, which counts in this
 * tab only. Not `sec-fetch-*`: with them the tab would get the page around the app and not the app.
 */
export const appRequestHeaders: ReadonlySet<string> = new Set([
  ...['accept', 'authorization', 'content-type', 'origin', 'range', 'if-range'],
])

/**
 * Keys as Aina makes them for an app's page (`randomSecret` in auth/logins.ts) and signatures made with them:
 * 32 random bytes in base64url. Known by their look, because a page has some before it asks for anything.
 */
const key = /[\w-]{43,}/g
/** What is left of one where Chromium shortened a long text. */
const piece = /[\w-]{12,}(?=…)|(?<=…)[\w-]{12,}/g
export const hideAppKeys = (text: string, instead: string) => text.replace(key, instead).replace(piece, instead)
