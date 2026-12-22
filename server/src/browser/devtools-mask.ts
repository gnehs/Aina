/** What an agent may read of a console line or an address: no password, no key, no value of a parameter. */
import { hideAppKeys } from '../core/app-tab'

/** Shorter pieces of a password are everywhere in ordinary text. */
const shortestPiece = 4
const hiddenValue = '***'

function maskUrl(url: string): string {
  const [, scheme = '', rest = ''] = url.match(/^([\w+.-]+:\/\/)(.*)$/s) ?? [null, '', url]
  const [beforeHash = '', hash] = rest.split(/#(.*)/s)
  const [place = '', query] = beforeHash.split(/\?(.*)/s)
  const end = place.indexOf('/')
  const [host, path] = end === -1 ? [place, ''] : [place.slice(0, end), place.slice(end)]
  const names = query
    ?.split('&')
    .map((p) => (p.includes('=') ? `${p.slice(0, p.indexOf('='))}=${hiddenValue}` : p && hiddenValue))
    .join('&')
  return [
    scheme,
    host.slice(host.lastIndexOf('@') + 1),
    path,
    names === undefined ? '' : `?${names}`,
    hash ? `#${hiddenValue}` : '',
  ].join('')
}
/** `https://…/app.js?v=3:12:3`, where the numbers are a line and a column and not a part of the address. */
function maskPlace(place: string): string {
  const [, url = place, at = ''] = place.match(/^(.*?)(:\d+:\d+)$/s) ?? []
  return maskUrl(url) + at
}

const inText = /(?<at>^\s+at (?:.*? \()?)?(?<url>(?:https?|wss?):\/\/[^\s'"<>()`]+)/gm
/** An address without its host, as a page builds them. */
const looseParameter = /([?&][\w.\-[\]%]+)=(?!\*\*\*)[^&\s'"#<>()`]*/g

/** However long the word, so that `bearer of news` stays. */
const bearer = /\b(Bearer\s+)[\w.~+/=-]{8,}/gi

/** `ofApp`: said in a tab with an app, whose page holds keys that Aina gave it. */
export function maskFor(secrets: Iterable<string>, hidden: string, ofApp = false) {
  const forms = new Set<string>()
  for (const s of secrets) {
    for (const form of [s, encodeURIComponent(s), JSON.stringify(s).slice(1, -1)]) forms.add(form)
    forms.add(new URLSearchParams([['', s]]).toString().slice(1))
  }
  // The longest first: a password that starts with another must not leave its rest behind.
  const all = [...forms].sort((a, b) => b.length - a.length)

  /** Chromium shortens long text with a `…` in the middle, and so does this program at the end. */
  const besideCut = (text: string) => {
    if (!text.includes('…')) return text
    let out = text
    for (const s of all) {
      for (let n = s.length - 1; n >= shortestPiece; n--) {
        out = out.replaceAll(`${s.slice(0, n)}…`, `${hidden}…`).replaceAll(`…${s.slice(-n)}`, `…${hidden}`)
      }
    }
    return out
  }
  const secretsIn = (text: string) => {
    const known = all.reduce((t, s) => t.replaceAll(s, hidden), besideCut(text)).replace(bearer, `$1${hiddenValue}`)
    return ofApp ? hideAppKeys(known, hiddenValue) : known
  }
  return {
    text: (text: string) =>
      secretsIn(text)
        .replace(inText, (_, at: string | undefined, url: string) =>
          at === undefined ? maskUrl(url) : at + maskPlace(url),
        )
        .replace(looseParameter, `$1=${hiddenValue}`),
    url: (url: string) => secretsIn(maskUrl(url)),
    place: (place: string) => secretsIn(maskPlace(place)),
  }
}
export type Mask = ReturnType<typeof maskFor>
