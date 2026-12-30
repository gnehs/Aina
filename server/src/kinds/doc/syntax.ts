/**
 * The addresses and lines of Aina's Markdown. Nothing here needs a schema or a parser, so the server and
 * the browser's Markdown editor (decision 47) read and write them with the same code.
 */

/** `sheet`: written before 0.6 (docs/decisions/86). The line stays as it was and shows that there is nothing. */
export const EMBED_KINDS = ['sheet', 'database', 'dashboard', 'app'] as const
export type EmbedKind = (typeof EMBED_KINDS)[number]

export const EMBED_URL =
  /^aina:\/\/(sheet|database|dashboard|app)\/([A-Za-z0-9_-]{1,64})(?:\?view=([A-Za-z0-9_-]{1,64}))?$/

export function parseEmbedUrl(url: string): { kind: EmbedKind; target: string; view: string } | null {
  const m = EMBED_URL.exec(url)
  const kind = EMBED_KINDS.find((k) => k === m?.[1])
  return m?.[2] && kind ? { kind, target: m[2], view: m[3] ?? '' } : null
}

export const embedUrl = (p: { kind: EmbedKind; target: string; view: string }) =>
  `aina://${p.kind}/${p.target}${p.view ? `?view=${p.view}` : ''}`

/** The highest number a list may start at. More digits are a date or a phone number, not a list. */
export const MAX_START = 1_000_000

/** Whether `s` holds a control character (or a space) other than those in `allowed`. */
export function hasControl(s: string, allowed: string): boolean {
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    if ((c < 0x20 || c === 0x7f) && !allowed.includes(ch)) return true
  }
  return false
}

/** Spaces and control characters, and the backslash browsers read as a slash in URLs. */
const unsafeUrl = (s: string) => s.includes(' ') || s.includes('\\') || hasControl(s, '')

/**
 * Where a link may point: the web, mail, phone, a path on this Aina, a fragment, or an embed address.
 * Browsers drop tabs and newlines inside URLs, so `java\nscript:` is refused for its characters before
 * the scheme is even looked at.
 */
export function isSafeHref(href: string): boolean {
  if (href.length === 0 || href.length > 2000 || unsafeUrl(href)) return false
  return /^(?:https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(href) || parseEmbedUrl(href) !== null
}

const STORED_IMAGE = /^aina:\/\/file\/(fl_[0-9A-Z]{26})\/([1-9]\d{0,8})$/

/** One version of a file in the project's library, which is what an image in a doc shows. */
export function parseFileUrl(url: string): { fileId: string; version: number } | null {
  const m = STORED_IMAGE.exec(url)
  return m?.[1] ? { fileId: m[1], version: Number(m[2]) } : null
}

export const fileUrl = (fileId: string, version: number) => `aina://file/${fileId}/${version}`

type ImageProps = {
  readonly url: string
  readonly name: string
  readonly caption: string
  readonly previewWidth?: number | undefined
  readonly naturalWidth?: number | undefined
  readonly naturalHeight?: number | undefined
}

/** Characters in a title or alt text that would end the line's `[…]` or start other inline syntax. */
export const escapeAlt = (s: string) => s.replace(/\s+/g, ' ').replace(/[\\[\]`<]/g, (c) => `\\${c}`)

/**
 * A library picture's Markdown line. What Markdown has no syntax for rides on the address, so an agent
 * that moves the line keeps it: `?width=480&size=1200x800`, and the caption an imported picture came with.
 */
export function imageMarkdown(p: ImageProps): string {
  const query = [
    p.previewWidth ? `width=${p.previewWidth}` : '',
    p.naturalWidth && p.naturalHeight ? `size=${p.naturalWidth}x${p.naturalHeight}` : '',
    p.caption ? `caption=${encodeURIComponent(p.caption).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))}` : '',
  ].filter(Boolean)
  return `![${escapeAlt(p.name)}](${p.url}${query.length ? `?${query.join('&')}` : ''})`
}

const asHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;')

/** Another site's picture. A caption has no place in Markdown, so with one it is the HTML the parser takes back. */
export function webImageMarkdown({ url, name, caption }: ImageProps): string {
  if (!caption) return `![${escapeAlt(name)}](${/[()]/.test(url) ? `<${url.replace(/[()]/g, '\\$&')}>` : url})`
  const alt = name && name !== caption ? ` alt="${asHtml(name)}"` : ''
  return `<figure><img${alt} src="${asHtml(url)}"><figcaption>${asHtml(caption)}</figcaption></figure>`
}

/** `imageMarkdown`'s address taken apart. null when it is not one, so the address is refused as it stands. */
export function parseImageSource(source: string) {
  const [url = '', query, more] = source.split('?')
  if (!parseFileUrl(url) || more !== undefined) return null
  const props: { url: string; caption?: string; previewWidth?: number; naturalWidth?: number; naturalHeight?: number } =
    { url }
  for (const part of query ? query.split('&') : []) {
    const width = /^width=([1-9]\d{0,4})$/.exec(part)
    const size = /^size=([1-9]\d{0,5})x([1-9]\d{0,5})$/.exec(part)
    if (width) props.previewWidth = Number(width[1])
    else if (size) [props.naturalWidth, props.naturalHeight] = [Number(size[1]), Number(size[2])]
    else if (part.startsWith('caption=')) {
      try {
        props.caption = decodeURIComponent(part.slice(8))
      } catch {
        return null
      }
    } else return null
  }
  return props
}

/** What a picture may be written as. Only one of the library gets into a doc: imports make a link of any other, and pictures.ts refuses it. */
export function isSafeImageUrl(url: string): boolean {
  if (parseFileUrl(url)) return true
  return url.length <= 2000 && !unsafeUrl(url) && /^https?:\/\/[^/]/i.test(url)
}

export const LIST_TYPES: ReadonlySet<string> = new Set(['bulletListItem', 'numberedListItem', 'checkListItem'])
