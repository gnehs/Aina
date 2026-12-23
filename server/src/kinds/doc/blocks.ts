/**
 * The shape of a stored doc block (decision 15-1): BlockNote JSON cut down to what Markdown can hold.
 * Every block that reaches a row passes this schema, whether a person's editor sent it or the server
 * parsed it from an agent's Markdown, so a row never holds a colour, an alignment, a merged cell, a
 * `javascript:` link or an image from an unsafe address. Anything else is refused, never cleaned up.
 */
import { z } from '../../core/schema'
import { text } from '../../core/text'

/** One top-level block's JSON, children included. A long table fits; a pasted novel in one cell does not. */
export const MAX_BLOCK_JSON = 100_000
/** Nested list levels below a top-level block. */
const MAX_DEPTH = 6

export const EMBED_KINDS = ['sheet', 'database', 'dashboard', 'app'] as const
export type EmbedKind = (typeof EMBED_KINDS)[number]

const EMBED_URL = /^aina:\/\/(sheet|database|dashboard|app)\/([A-Za-z0-9_-]{1,64})(?:\?view=([A-Za-z0-9_-]{1,64}))?$/

export function parseEmbedUrl(url: string): { kind: EmbedKind; target: string; view: string } | null {
  const m = EMBED_URL.exec(url)
  const kind = EMBED_KINDS.find((k) => k === m?.[1])
  return m?.[2] && kind ? { kind, target: m[2], view: m[3] ?? '' } : null
}

export const embedUrl = (p: { kind: EmbedKind; target: string; view: string }) =>
  `aina://${p.kind}/${p.target}${p.view ? `?view=${p.view}` : ''}`

/** Whether `s` holds a control character (or a space) other than those in `allowed`. */
function hasControl(s: string, allowed: string): boolean {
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
 * that moves the line keeps it: `?width=480&size=1200x800`, and the caption older docs may hold.
 */
export function imageMarkdown(p: ImageProps): string {
  const query = [
    p.previewWidth ? `width=${p.previewWidth}` : '',
    p.naturalWidth && p.naturalHeight ? `size=${p.naturalWidth}x${p.naturalHeight}` : '',
    p.caption ? `caption=${encodeURIComponent(p.caption).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))}` : '',
  ].filter(Boolean)
  return `![${escapeAlt(p.name)}](${p.url}${query.length ? `?${query.join('&')}` : ''})`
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

/** An image is a file in the library or an address on the web. New writes may only add the first (pictures.ts). */
export function isSafeImageUrl(url: string): boolean {
  if (parseFileUrl(url)) return true
  return url.length <= 2000 && !unsafeUrl(url) && /^https?:\/\/[^/]/i.test(url)
}

const plainText = z.string().refine((s) => !hasControl(s, '\t\n\r'), { message: text.doc.issues.controlChars })
const oneLine = z
  .string()
  .max(500)
  .refine((s) => !hasControl(s, ''), { message: text.doc.issues.oneLine })

const BlockIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, { message: text.doc.issues.blockId })

const yes = z.literal(true).exactOptional()
const StyledText = z.strictObject({
  type: z.literal('text'),
  text: plainText,
  styles: z.strictObject({ bold: yes, italic: yes, strike: yes, code: yes }),
})
const Link = z.strictObject({
  type: z.literal('link'),
  href: z.string().refine(isSafeHref, { message: text.doc.issues.unsafeLink }),
  content: z.array(StyledText),
})
const Inline = z.array(z.discriminatedUnion('type', [StyledText, Link]))

/** Colour, background and alignment exist on BlockNote's blocks but not in Markdown: only defaults pass. */
const colour = { textColor: z.literal('default'), backgroundColor: z.literal('default') }
const textProps = { ...colour, textAlignment: z.literal('left') }

const CellProps = z.strictObject({
  colspan: z.literal(1),
  rowspan: z.literal(1),
  ...textProps,
})
const TableContent = z.strictObject({
  type: z.literal('tableContent'),
  columnWidths: z.array(z.null({ message: text.doc.issues.columnWidth })),
  headerRows: z.literal(1).exactOptional(),
  rows: z
    .array(
      z.strictObject({
        cells: z.array(z.strictObject({ type: z.literal('tableCell'), content: Inline, props: CellProps })),
      }),
    )
    .min(1),
})

const leaf = <T extends string, P extends z.ZodRawShape>(type: T, props: P) => ({
  id: BlockIdSchema,
  type: z.literal(type),
  props: z.strictObject(props),
})
const noChildren = { children: z.array(z.never()).max(0, { message: text.doc.issues.childrenOnlyInLists }) }

const Paragraph = z.strictObject({ ...leaf('paragraph', textProps), content: Inline, ...noChildren })
const Heading = z.strictObject({
  ...leaf('heading', { ...textProps, level: z.number().int().min(1).max(6) }),
  content: Inline,
  ...noChildren,
})
const Quote = z.strictObject({ ...leaf('quote', colour), content: Inline, ...noChildren })
const Code = z.strictObject({
  ...leaf('codeBlock', { language: z.string().regex(/^[A-Za-z0-9+#._-]{0,32}$/, { message: text.doc.issues.lang }) }),
  content: z.array(z.strictObject({ type: z.literal('text'), text: plainText, styles: z.strictObject({}) })),
  ...noChildren,
})
const Divider = z.strictObject({ ...leaf('divider', {}), ...noChildren })
const Table = z.strictObject({
  ...leaf('table', { textColor: z.literal('default') }),
  content: TableContent,
  ...noChildren,
})
const pixels = z.number().int().min(1).max(999_999).exactOptional()
const Image = z.strictObject({
  ...leaf('image', {
    textAlignment: z.literal('left'),
    backgroundColor: z.literal('default'),
    name: oneLine,
    url: z.string().refine(isSafeImageUrl, { message: text.doc.issues.unsafeImage }),
    caption: oneLine,
    showPreview: z.literal(true).exactOptional(),
    previewWidth: pixels,
    naturalWidth: pixels,
    naturalHeight: pixels,
  }),
  ...noChildren,
})
/** The node's title is not here: only the reader's own view can say what it is, or that it is there at all. */
const Embed = z.strictObject({
  ...leaf('embed', {
    kind: z.enum(EMBED_KINDS),
    target: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    view: z.string().regex(/^[A-Za-z0-9_-]{0,64}$/),
  }),
  ...noChildren,
})

type ListChild = z.infer<typeof Paragraph> | z.infer<typeof Code> | ListItem
export type ListItem =
  | { id: string; type: 'bulletListItem'; props: z.infer<typeof BulletProps>; content: Inline; children: ListChild[] }
  | {
      id: string
      type: 'numberedListItem'
      props: z.infer<typeof NumberedProps>
      content: Inline
      children: ListChild[]
    }
  | { id: string; type: 'checkListItem'; props: z.infer<typeof CheckProps>; content: Inline; children: ListChild[] }
type Inline = z.infer<typeof Inline>

const BulletProps = z.strictObject(textProps)
const NumberedProps = z.strictObject({ ...textProps, start: z.number().int().min(0).max(1_000_000).exactOptional() })
const CheckProps = z.strictObject({ ...textProps, checked: z.boolean() })

/**
 * List items may hold paragraphs, code and further list items; the Aina serializer indents them (15-1).
 * Told apart by `type` before anything else is read: a plain union tries every shape at every level, and
 * a deeply nested block that is refused would cost three times more per level.
 */
function listItems(depth: number) {
  const children: z.ZodType<ListChild[]> =
    depth >= MAX_DEPTH
      ? z.array(z.never()).max(0, { message: text.doc.issues.tooDeep })
      : z.array(z.discriminatedUnion('type', [Paragraph, Code, ...listItems(depth + 1)]))
  const item = <T extends string, P extends z.ZodType>(type: T, props: P) =>
    z.strictObject({ id: BlockIdSchema, type: z.literal(type), props, content: Inline, children })
  return [
    item('bulletListItem', BulletProps),
    item('numberedListItem', NumberedProps),
    item('checkListItem', CheckProps),
  ] as const
}

export const DocBlockSchema = z.discriminatedUnion('type', [
  Paragraph,
  Heading,
  Quote,
  Code,
  Divider,
  Table,
  Image,
  Embed,
  ...listItems(1),
])
export type DocBlock = z.infer<typeof DocBlockSchema>
export type DocBlockType = DocBlock['type']

export const LIST_TYPES: ReadonlySet<string> = new Set(['bulletListItem', 'numberedListItem', 'checkListItem'])
export const isListItem = (b: { type: string }): b is ListItem => LIST_TYPES.has(b.type)

/** Every id in the block and its children, which must not repeat. */
function ids(block: DocBlock | ListChild, out: string[] = []): string[] {
  out.push(block.id)
  if ('children' in block) for (const c of block.children) ids(c as DocBlock | ListChild, out)
  return out
}

export type BlockIssue = { readonly path: string; readonly message: string }

/**
 * A block from its stored or sent JSON text, or the reasons it is refused. The JSON that is stored is
 * the parsed value re-serialized, so key order is the schema's and equal blocks are equal strings.
 */
export function parseBlock(
  json: string,
): { ok: true; block: DocBlock; json: string } | { ok: false; issues: BlockIssue[] } {
  if (json.length > MAX_BLOCK_JSON)
    return { ok: false, issues: [{ path: '', message: text.doc.issues.blockTooBig(MAX_BLOCK_JSON) }] }
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return { ok: false, issues: [{ path: '', message: text.doc.issues.notJson }] }
  }
  return checkBlock(raw)
}

export function checkBlock(
  raw: unknown,
): { ok: true; block: DocBlock; json: string } | { ok: false; issues: BlockIssue[] } {
  const r = DocBlockSchema.safeParse(raw)
  if (!r.success) return { ok: false, issues: blockIssues(r.error.issues) }
  const all = ids(r.data)
  if (new Set(all).size !== all.length)
    return { ok: false, issues: [{ path: 'id', message: text.doc.issues.duplicateId }] }
  const json = JSON.stringify(r.data)
  if (json.length > MAX_BLOCK_JSON)
    return { ok: false, issues: [{ path: '', message: text.doc.issues.blockTooBig(MAX_BLOCK_JSON) }] }
  return { ok: true, block: r.data, json }
}

/** What to tell the sender. An unknown `type` is said of the block, not of its `type` field. */
const blockIssues = (issues: readonly z.core.$ZodIssue[]): BlockIssue[] =>
  issues.slice(0, 20).map((i) => {
    const unknown = i.code === 'invalid_union'
    const path = unknown ? i.path.slice(0, -1) : i.path
    return { path: path.map(String).join('.'), message: unknown ? text.doc.issues.unknownType : describeIssue(i) }
  })

function describeIssue(i: z.core.$ZodIssue): string {
  if (/[\u3400-\u9fff]/.test(i.message)) return i.message
  switch (i.code) {
    case 'invalid_value':
      return text.doc.issues.notMarkdown(i.values.map(String).join('、'))
    case 'unrecognized_keys':
      return text.doc.issues.unknownKeys(i.keys.join('、'))
    case 'too_big':
      return text.doc.issues.notAllowedHere
    default:
      return text.doc.issues.badValue
  }
}

const EMBED_URLS = new RegExp(EMBED_URL.source.slice(1, -1), 'g')
/** No node has this id, so what names it is shown as naming nothing. */
const NOBODY = 'unseen'

/** A stored block with the nodes it names, in embeds and in links to them, replaced where `seen` says no. */
export function withoutUnseen<R extends { readonly content: string; readonly md: string }>(
  row: R,
  seen: (target: string) => boolean,
): R {
  const urls = (s: string) =>
    s.replace(EMBED_URLS, (url, kind: string, target: string) => (seen(target) ? url : `aina://${kind}/${NOBODY}`))
  const parsed = row.content.includes('"embed"') ? parseBlock(row.content) : null
  const block = parsed?.ok && parsed.block.type === 'embed' ? parsed.block : null
  const content =
    block && !seen(block.props.target)
      ? JSON.stringify({ ...block, props: { ...block.props, target: NOBODY, view: '' } })
      : urls(row.content)
  return { ...row, content, md: urls(row.md) }
}

/** The words in a block and its children, for search and short previews. */
export function plainTextOf(block: DocBlock | ListChild): string {
  const parts: string[] = []
  const inline = (content: Inline) => {
    for (const c of content) {
      if (c.type === 'text') parts.push(c.text)
      else for (const t of c.content) parts.push(t.text)
    }
  }
  const walk = (b: DocBlock | ListChild) => {
    switch (b.type) {
      case 'table':
        for (const row of b.content.rows) for (const cell of row.cells) inline(cell.content)
        break
      case 'image':
        parts.push(b.props.name, b.props.caption)
        break
      case 'embed':
      case 'divider':
        break
      case 'codeBlock':
        for (const t of b.content) parts.push(t.text)
        break
      default:
        inline(b.content)
    }
    if ('children' in b) for (const c of b.children) walk(c as ListChild)
  }
  walk(block)
  return parts.filter(Boolean).join(' ')
}
