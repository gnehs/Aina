/** What an app's page may do. The web app's frame, the outer page's frame and the header on every app page all take it from here. */

/**
 * No allow-same-origin: an app is a program nobody at Aina has read, so it has no origin of its own and
 * reaches neither Aina's page nor its cookies. No allow-top-navigation and no allow-popups: it cannot
 * take the person anywhere else. A link out is asked of the page around it, which asks the person.
 */
export const frameSandbox = [
  'allow-scripts', // An app is JavaScript.
  'allow-forms', // Its forms submit to its own script.
  'allow-modals', // confirm() before it deletes something.
  'allow-downloads', // A file it offers can be saved.
].join(' ')

/** What a frame around an app hands on to it: copying, when the person clicks. */
export const frameAllow = 'clipboard-write'

/**
 * What an app's frame tells the page around it. `at`: the app moved to this path. `load`: put the frame
 * in again at this path, because a page that has no origin cannot bring the person's login along itself.
 * `open`: the person followed a link out of Aina.
 */
export type FrameMessage =
  { readonly aina: 'at' | 'load'; readonly path: string } | { readonly aina: 'open'; readonly url: unknown }

/**
 * The message, if it is one; a path of it stays under `base`. Say who sent it by comparing event.source first.
 * The address of `open` is not checked here: outsideLink does that.
 */
export function frameMessage(data: unknown, base: string, here: string): FrameMessage | null {
  if (typeof data !== 'object' || data === null || !('aina' in data)) return null
  const { aina } = data
  if (aina === 'open') return 'url' in data ? { aina, url: data.url } : null
  const path = 'path' in data ? data.path : null
  if ((aina !== 'at' && aina !== 'load') || typeof path !== 'string' || path.length > 4000) return null
  if (!path.startsWith(base) || !URL.canParse(path, here)) return null
  return new URL(path, here).pathname.startsWith(base) ? { aina, path } : null
}

/** An address the person may be asked about. `url` is what opens, and `host` is where that goes. */
export type OutsideLink = { readonly url: string; readonly host: string }
/** Why nobody is asked. What each means is in core/text.ts. */
export type LinkRefusal = 'address' | 'long' | 'protocol' | 'login' | 'own'

/**
 * `raw` is whatever an app sent. `own` is every host name Aina is at. The page around the app runs this from
 * its own script (adapters/pages.ts), so it uses nothing but what a browser has.
 */
export function outsideLink(raw: unknown, own: readonly string[]): OutsideLink | LinkRefusal {
  if (typeof raw !== 'string') return 'address'
  if (raw.length > 2000) return 'long'
  if (!URL.canParse(raw)) return 'address'
  const url = new URL(raw)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'protocol'
  if (url.username || url.password) return 'login'
  const bare = (name: string) => name.replace(/\.+$/, '')
  const host = bare(url.hostname)
  // And this computer by any name, which may be where Aina is.
  const here = /^(.*\.)?localhost$|^127\.\d+\.\d+\.\d+$|^0\.0\.0\.0$|^\[(::1?|::ffff:7f[0-9a-f:]*)\]$/
  if (here.test(host) || own.some((name) => bare(name) === host)) return 'own'
  // Percent encoding makes it longer than what was sent, and this is what is shown.
  return url.href.length > 2000 ? 'long' : { url: url.href, host: url.hostname }
}

/**
 * When the person is asked, for one app on one page: one question at a time, only while they have just
 * pressed something, and not for a while after they said no, longer each time in a row.
 */
export function linkGate(own: readonly string[]) {
  let asking = false
  let noes = 0
  let answered = 0
  let quiet = 0
  return {
    ask(raw: unknown, pressed: boolean, now: number): OutsideLink | LinkRefusal | 'asking' | 'unpressed' | 'quiet' {
      if (asking) return 'asking'
      if (!pressed) return 'unpressed'
      if (now < quiet) return 'quiet'
      const found = outsideLink(raw, own)
      asking = typeof found !== 'string'
      return found
    },
    /** `went`: the person opened it. */
    answer(went: boolean, now: number) {
      if (went || now - answered > 30_000) noes = 0
      asking = false
      answered = now
      if (went) return
      noes++
      quiet = now + Math.min(60_000, 500 * 2 ** noes)
    },
  }
}
