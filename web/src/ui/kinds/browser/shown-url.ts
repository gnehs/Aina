/** Addresses as the frame around a page shows them: short, and never so that a site passes for another. */

export type ShownUrl = {
  /** `none`: neither, there is no connection to judge. */
  readonly connection: 'secure' | 'open' | 'none'
  readonly host: string
  readonly rest: string
}

const isWeb = (protocol: string) => protocol === 'https:' || protocol === 'http:'

/** Encoded letters of three or four bytes. Only what is written in Han, kana, bopomofo or hangul is read out. */
const encoded = /(?:%E[0-9A-F]%[89AB][0-9A-F]%[89AB][0-9A-F]|%F[0-4](?:%[89AB][0-9A-F]){3})+/gi
const readable =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Hangul}\u3001\u3002\uff01-\uff5e]+$/u
const readOut = (s: string) =>
  s.replace(encoded, (run) => {
    try {
      const said = decodeURIComponent(run)
      return readable.test(said) ? said : run
    } catch {
      return run
    }
  })

/** A host in another script stays in its `xn--` form: a letter that looks like a Latin one is told apart. */
export function shownUrl(url: string): ShownUrl {
  if (!URL.canParse(url)) return { connection: 'none', host: url, rest: '' }
  const { protocol, host, pathname, search, hash } = new URL(url)
  if (!isWeb(protocol)) return { connection: 'none', host: url, rest: '' }
  const rest = pathname + search + hash
  return {
    connection: protocol === 'https:' ? 'secure' : 'open',
    host: host.replace(/^www\.(?=[^.]+\.[^.])/, ''),
    rest: rest === '/' ? '' : readOut(rest),
  }
}

/** Where a link leads: its whole address, without the name before the @ that may pose as the site. */
export function shownLink(url: string): string {
  if (!URL.canParse(url)) return url
  const u = new URL(url)
  u.username = ''
  u.password = ''
  return readOut(u.href)
}

export const hostOf = (url: string) =>
  URL.canParse(url) && isWeb(new URL(url).protocol) ? new URL(url).host.replace(/^www\.(?=[^.]+\.[^.])/, '') : ''
