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
 * `login`: as `load`, but nobody was logged in, as far as a page can tell that has no origin.
 * `open`: the person followed a link out of Aina. `doc`: open the document of a row, for whoever reads the app.
 */
export type FrameMessage =
  | { readonly aina: 'at' | 'load' | 'login'; readonly path: string }
  | { readonly aina: 'open'; readonly url: unknown }
  | { readonly aina: 'doc'; readonly id: string }

/**
 * The message, if it is one; a path of it stays under `base`. Say who sent it by comparing event.source first.
 * The address of `open` is not checked here: outsideLink does that.
 */
export function frameMessage(data: unknown, base: string, here: string): FrameMessage | null {
  if (typeof data !== 'object' || data === null || !('aina' in data)) return null
  const { aina } = data
  if (aina === 'open') return 'url' in data ? { aina, url: data.url } : null
  if (aina === 'doc') {
    const id = 'id' in data ? data.id : null
    return typeof id === 'string' && id.length <= 100 && /^[\w-]+$/.test(id) ? { aina, id } : null
  }
  const path = 'path' in data ? data.path : null
  if ((aina !== 'at' && aina !== 'load' && aina !== 'login') || typeof path !== 'string' || path.length > 4000)
    return null
  if (!path.startsWith(base) || !URL.canParse(path, here)) return null
  return new URL(path, here).pathname.startsWith(base) ? { aina, path } : null
}

/** An address the person may be asked about. `url` is what opens, and `host` is where that goes. */
export type OutsideLink = { readonly url: string; readonly host: string }
/** Why nobody is asked. What each means is in core/text-link.ts. */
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
 * When the person is asked, for one app on one page: one question at a time, and only while they have just
 * pressed something in the app.
 *
 * A browser says that somebody pressed, and not where. The press that answers a question is on the page around
 * the app and counts for five seconds, in WebKit also after it opened a tab, and by then the focus is back in the
 * app. So for as long, and half a second more, nothing an app sends is taken for a press in it, or it could ask
 * again by itself for ever. Without the half second it could: Enter answers in the moment it is pressed.
 */
export function linkGate(own: readonly string[]) {
  let asking = false
  let quiet = 0
  let told = 0
  return {
    ask(raw: unknown, pressed: boolean, now: number): OutsideLink | LinkRefusal | 'asking' | 'unpressed' | 'quiet' {
      if (asking) return 'asking'
      if (!pressed) return 'unpressed'
      if (now < quiet) return 'quiet'
      const found = outsideLink(raw, own)
      asking = typeof found !== 'string'
      return found
    },
    /** The person opened it, or did not. */
    answer(now: number) {
      asking = false
      quiet = now + 5500
    },
    /** How long the person is told to wait. 0 once they were: an app may go on asking, and it is said once. */
    wait(now: number): number {
      if (told === quiet) return 0
      told = quiet
      return Math.max(0, quiet - now)
    },
  }
}

/**
 * 「開啟」 does nothing for half a second after the question shows, and after every press that came too early:
 * whoever is pressing away in an app has not read the question yet. `ready` hears when it works.
 */
export function linkDelay(ready: (works: boolean) => void) {
  let works = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const set = (to: boolean) => {
    works = to
    ready(to)
  }
  const wait = () => {
    clearTimeout(timer)
    set(false)
    timer = setTimeout(() => set(true), 500)
  }
  wait()
  return {
    /** Whether this press opens the link. */
    press(): boolean {
      if (!works) wait()
      return works
    },
    stop: () => clearTimeout(timer),
  }
}
