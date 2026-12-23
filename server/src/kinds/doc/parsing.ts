/**
 * What is done to Markdown around BlockNote's parser (decision 47): its HTML is read as plain text, and what
 * the parser would drop is found. The server's parser runs on jsdom (markdown.ts), the browser's Markdown
 * editor has its own, and both go through here.
 */
import { AUTOLINK, NOTHING } from './inline'
import { isSafeHref, LIST_TYPES, MAX_START, parseEmbedUrl, parseImageSource } from './syntax'

/** What BlockNote's parser gives, as far as `ainaShape` reads it. */
export type Parsed = {
  readonly id: string
  readonly type: string
  readonly props: object
  readonly content?: unknown
  readonly children: readonly Parsed[]
}

/**
 * BlockNote's blocks in Aina's terms: `![t](aina://sheet/x)` is an embed, not an image (15-1 section 3),
 * an item with only a break above what is under it is an empty one (serialize.ts),
 * a heading that cannot fold carries no `isToggleable` (the editor's schema has no such prop), and a
 * table has no header column, which Markdown cannot write (BlockNote finds one in a table of one row).
 */
export function ainaShape(blocks: readonly Parsed[]): unknown[] {
  return blocks.map((b) => {
    const props: Record<string, unknown> = { ...b.props }
    const children = ainaShape(b.children)
    if (b.type === 'image' && typeof props.url === 'string') {
      const embed = parseEmbedUrl(props.url)
      if (embed) return { id: b.id, type: 'embed', props: embed, children: [] }
      const stored = parseImageSource(props.url)
      if (stored) return { ...b, props: { ...props, ...stored }, children }
    }
    if (b.type === 'heading' && props.isToggleable === false) delete props.isToggleable
    if (b.type === 'table' && b.content && typeof b.content === 'object') {
      const { headerCols: _, ...content } = b.content as Record<string, unknown>
      return { ...b, props, content, children }
    }
    const holds = children.length > 0 && LIST_TYPES.has(b.type) && Array.isArray(b.content) ? b.content : []
    if (holds.length === 1 && holds[0]?.text === '\n') return { ...b, props, content: [], children }
    return { ...b, props, children }
  })
}

/** A `<` with what closes it, if it is one that may mean something, or the one a link's address stands in. */
const ANGLE = /\]\(<|(\\*)<(br[ \t]*\/?>|!-- -->|[^\s<>]*>)?/g
/** An address or a mail address that is a link by itself, and a line break. */
const means = (inside: string) =>
  `<${inside}` === NOTHING ||
  /^br[ \t]*\/?>$/.test(inside) ||
  /^[^\s@]+@[^\s@]+\.[^\s@]+>$/.test(inside) ||
  (AUTOLINK.test(`<${inside}`) && isSafeHref(inside.slice(0, -1).replaceAll('\\|', '|')))
/** The one HTML the server writes itself: a captioned picture from another site. */
const FIGURE = /^[ \t]*<figure><img\s[^<>]*><figcaption>[^<>]*<\/figcaption><\/figure>[ \t]*$/

/**
 * Lines outside of code as the parser should read them: a date (`20261224. 聖誕夜`) starts no list, and the
 * backslash of a hard break is no part of the bare address before it; the line break alone says the same.
 */
function plainLines(markdown: string): string {
  if (!/:\/\/|www\.|^[ \t]*\d{7,9}[.)]/im.test(markdown)) return markdown
  const lines = markdown.split('\n')
  let fence: ReturnType<typeof fenceOf> = null
  return lines
    .map((line, i) => {
      if (fence) {
        if (closesFence(line, fence)) fence = null
        return line
      }
      fence = fenceOf(line)
      const own = line.replace(/^([ \t]*(\d{7,9}))(?=[.)](?:[ \t]|$))/, (m, _, n) =>
        Number(n) > MAX_START ? `${m}\\` : m,
      )
      const hard = /(?:^|[^\\])\\$/.test(own) && !!lines[i + 1]?.trim()
      return hard && /https?:\/\/|www\./i.test(own.split(/[\s<>]/).at(-1) ?? '') ? own.slice(0, -1) : own
    })
    .join('\n')
}

/** Two characters the blocks of this text cannot have: a picture's caption in its address is written encoded. */
function unusedSigns(text: string): string[] {
  const encoded = text.toUpperCase()
  const found: string[] = []
  for (let code = 0x2800; code < 0x2900 && found.length < 2; code++) {
    const sign = String.fromCharCode(code)
    if (!text.includes(sign) && !encoded.includes(encodeURIComponent(sign))) found.push(sign)
  }
  return found
}

/**
 * Markdown parsed with its HTML as plain text: the parser drops the tags it does not know with whatever
 * they hold, so `List<int>` came back as `List` and a comment not at all. A `<` goes in as another sign,
 * one the text does not have, and is put back into the blocks, so it is the same whether it was in code or
 * not. After a bare address it has a space before it, or the parser would take it into the address.
 */
export function parsedPlainly(markdown: string, parse: (markdown: string) => readonly unknown[]): unknown[] {
  const text = plainLines(markdown)
  if (!text.includes('<')) return [...parse(text)]
  // Two signs of braille the text does not have. The second comes after a bare address.
  const [sign = '', stop = ''] = unusedSigns(text)
  const line = (s: string) =>
    FIGURE.test(s)
      ? s
      : s.replace(ANGLE, (m, slashes: string | undefined, inside = '', at: number) => {
          // An escaped one is the parser's to read: in code it keeps its backslash.
          if (slashes === undefined || slashes.length % 2 || means(inside)) return m
          let word = at
          while (word > 0 && !/[\s<>]/.test(s.charAt(word - 1))) word--
          return slashes + (/https?:\/\/|www\./i.test(s.slice(word, at)) ? `\u2003${stop}` : sign) + inside
        })
  const blocks = parse(text.split('\n').map(line).join('\n'))
  return JSON.parse(JSON.stringify(blocks).replace(new RegExp(`${sign}|\u2003${stop}`, 'g'), '<'))
}

/** A code block's first line: its marks, and whether it stands in a quote. The parser takes none on an item's own line. */
export function fenceOf(line: string): { readonly mark: string; readonly quoted: boolean } | null {
  const m = /^[ \t]*((?:>[ \t]*)*)(`{3,}(?=[^`]*$)|~{3,})/.exec(line)
  return m?.[2] ? { mark: m[2], quoted: m[1] !== '' } : null
}
/** Its last line has as many marks and nothing else. */
export function closesFence(line: string, { mark, quoted }: { readonly mark: string; readonly quoted: boolean }) {
  const m = /^[ \t]*((?:>[ \t]*)*)(`{3,}|~{3,})[ \t]*$/.exec(line)
  return !!m?.[2]?.startsWith(mark) && (m[1] !== '') === quoted
}

/** A table row's cells as the parser cuts them. */
function cellsOf(line: string): string[] {
  const row = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return row.split(/(?<!\\)\|/).map((c) => c.trim())
}
const RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/

/** Every table row but the header, as `row` gives it back. `width` is how many cells the header has. */
export function withRows(markdown: string, row: (cells: string[], width: number, line: string) => string): string {
  const lines = markdown.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const fence = fenceOf(line)
    if (fence) {
      for (i++; i < lines.length && !closesFence(lines[i] ?? '', fence); ) i++
      continue
    }
    const rule = lines[i + 1] ?? ''
    if (!line.includes('|') || !rule.includes('|') || !RULE.test(rule)) continue
    const width = cellsOf(line).length
    for (i += 2; lines[i]?.includes('|'); i++) lines[i] = row(cellsOf(lines[i] ?? ''), width, lines[i] ?? '')
    i--
  }
  return lines.join('\n')
}

/** The address of another site's picture, in Markdown and in the one HTML there is (`FIGURE`). */
const PICTURE = /(!\[(?:\\.|[^\]\\\n])*\]\()(<https?:(?:\\.|[^<>\\\n])*>|https?:(?:\\.|[^\s\\)])*)(?=[ \t]*\))/gi
const FIGURE_SOURCE = /^([ \t]*<figure><img\s[^<>]*?src=")(https?:[^"<>]*)(?="[^<>]*><figcaption>)/gim
/** An address the way the parser gives it back: `https://a.b:443/圖.png` is `https://a.b/%E5%9C%96.png`. */
const asParsed = (_: string, before: string, written: string): string => {
  const address = written.replace(/^<|>$/g, '').replace(/\\([!-/:-@[-`{-~])/g, '$1')
  return before + (URL.canParse(address) ? new URL(address).href : address)
}

/**
 * What a text says, line by line: letters, digits, and signs Markdown has no use for, a tick or an emoji.
 * Those Markdown is free to change are left out.
 */
const words = (markdown: string): string[][] =>
  markdown
    .replace(/<br[ \t]*\/?>/gi, ' ')
    // List numbers are counted afresh.
    .replace(/^([ \t]*(?:(?:>|[-+*])[ \t]*)*)\d{1,9}[.)](?=\s|$)/gm, '$1')
    // Nor are the titles of links and pictures kept (decision 15-1).
    .replace(/(\]\((?:<[^>\n]*>|[^\s"']*))[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\))[ \t]*\)/g, '$1)')
    .replace(PICTURE, asParsed)
    .replace(FIGURE_SOURCE, asParsed)
    // A name that only repeats the caption is not kept beside it.
    .replace(/( alt="([^"<>\n]*)")([^<>\n]*><figcaption>)(?=\2<\/figcaption>)/g, '$3')
    // A library picture's size may be written in another order, and an embed's title is the node's own.
    .replace(/(aina:\/\/file\/\w+\/\d+)\?[^)\s]*/g, '$1')
    .replace(/!\[(?:\\.|[^\]\\\n])*\](?=\(aina:\/\/(?:sheet|database|dashboard|app)\/)/g, '![]')
    // A link that says its own address is written with one of the two.
    .replace(/\[((?:\\.|[^\]\\\n])*)\]\(<?((?:\\.|[^\s<>()\\])*)>?\)/g, (m, label: string, href: string) =>
      label.replace(/\\(.)|[*_~]/g, '$1') === href.replace(/\\(.)/g, '$1').replace(/[*_~]/g, '') ? href : m,
    )
    .toLowerCase()
    .split('\n')
    .map((line) => line.match(/[\p{L}\p{N}$%&;@^{}]|[^\p{ASCII}\s]/gu) ?? [])

export type Loss = { readonly why: 'wouldDrop' | 'rowTooWide' | 'codeInLink'; readonly near: string }

/** The parser drops the link and keeps the code. */
export const CODE_IN_LINK = /\[[^\]\n`]*(`+)[^`\n]+\1[^\]\n]*\]\([^)\n]*\)/

/**
 * What `source` says that is not in `rendered`, or null: all of it must still be there, in order. A parser
 * that drops a tag or an empty link is caught without knowing what it drops; the cells of a row beyond the
 * header's are counted, for they may hold nothing but a dash.
 */
export function lossOf(source: string, rendered: string, blocks: readonly { readonly type: string }[]): Loss | null {
  const short = (line: string) => (line.trim().length > 80 ? `${line.trim().slice(0, 80)}…` : line.trim())
  if (blocks.some((b) => b.type === 'table')) {
    let wide: string | null = null
    withRows(source, (cells, width, line) => {
      if (cells.slice(width).some((c) => c !== '')) wide ??= line
      return line
    })
    if (wide !== null) return { why: 'rowTooWide', near: short(wide) }
  }
  const lines = source.split('\n')
  // `[]()` has no letters to miss and leaves nothing at all.
  if (source.trim() !== '' && rendered.trim() === '') return { why: 'wouldDrop', near: short(source) }
  const kept = words(rendered).flat()
  let at = 0
  for (const [i, said] of words(source).entries()) {
    for (const ch of said) {
      while (at < kept.length && kept[at] !== ch) at++
      if (at++ < kept.length) continue
      const code = CODE_IN_LINK.exec(source)?.[0]
      return code ? { why: 'codeInLink', near: short(code) } : { why: 'wouldDrop', near: short(lines[i] ?? '') }
    }
  }
  return null
}
