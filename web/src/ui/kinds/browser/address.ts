/** Where the address bar goes with what was typed: an address, or a search for anything else. */

const search = 'https://www.google.com/search?q='
export const searchFor = (words: string) => search + encodeURIComponent(words.trim().slice(0, 2000))

/** Names that only a machine on the network at hand answers to: those rarely have a certificate. */
const nearby = /^(localhost|[\w-]+(?=:\d)|[\w-]+(?=\/)|\d{1,3}(\.\d{1,3}){3}|\[[\da-f:.]+\])(:\d{1,5})?([/?#]|$)/i
const domain = /^[^\s/?#:@]+\.[^\s/?#:@.]*[^\s/?#:@.\d][^\s/?#:@.]*\.?(:\d{1,5})?([/?#]|$)/

/** The web address that was typed, or null when it is words to search for. */
export function addressOf(typed: string): string | null {
  const s = typed.trim()
  if (/^https?:\/\//i.test(s)) return URL.canParse(s) ? s : null
  const url = nearby.test(s) ? `http://${s}` : domain.test(s) ? `https://${s}` : null
  return url && URL.canParse(url) ? url : null
}

export function destination(typed: string): string {
  const s = typed.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s
  return addressOf(s) ?? searchFor(s)
}
