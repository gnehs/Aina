/**
 * The shape of a stored doc block (decision 15-1): BlockNote JSON cut down to what Markdown can hold.
 * Every block that reaches a row passes this schema, whether a person's editor sent it or the server
 * parsed it from an agent's Markdown, so a row never holds a colour, an alignment, a merged cell, a
 * `javascript:` link or an image from an unsafe address. Anything else is refused, never cleaned up.
 *
 * The browser's Markdown editor asks the same schema before it sends (decision 47), so nothing here brings
 * the server's words along: a rule names its message in `text.doc.issues`, and blocks.ts says it.
 */
import { z } from 'zod'
import type { text } from '../../core/text'
import { EMBED_KINDS, hasControl, isSafeHref, isSafeImageUrl, MAX_START } from './syntax'

// Zod tries `new Function` as soon as an object schema is made, and a page's CSP reports each try as an error.
if ('document' in globalThis) z.config({ jitless: true })

/** Keys of `text.doc.issues` that are a plain sentence. */
export type IssueKey = {
  [K in keyof typeof text.doc.issues]: (typeof text.doc.issues)[K] extends string ? K : never
}[keyof typeof text.doc.issues]
const says = (key: IssueKey) => ({ message: key })

/** One top-level block's JSON, children included. A long table fits; a pasted novel in one cell does not. */
export const MAX_BLOCK_JSON = 100_000
/** Nested list levels below a top-level block. */
const MAX_DEPTH = 6

const plainText = z.string().refine((s) => !hasControl(s, '\t\n\r'), says('controlChars'))
const oneLine = z
  .string()
  .max(500)
  .refine((s) => !hasControl(s, ''), says('oneLine'))

const BlockIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, says('blockId'))

const yes = z.literal(true).exactOptional()
const StyledText = z.strictObject({
  type: z.literal('text'),
  text: plainText,
  styles: z.strictObject({ bold: yes, italic: yes, strike: yes, code: yes }),
})
const Link = z.strictObject({
  type: z.literal('link'),
  href: z.string().refine(isSafeHref, says('unsafeLink')),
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
  columnWidths: z.array(z.null(says('columnWidth'))),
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
const noChildren = { children: z.array(z.never()).max(0, says('childrenOnlyInLists')) }

const Paragraph = z.strictObject({ ...leaf('paragraph', textProps), content: Inline, ...noChildren })
const Heading = z.strictObject({
  ...leaf('heading', { ...textProps, level: z.number().int().min(1).max(6) }),
  content: Inline,
  ...noChildren,
})
const Quote = z.strictObject({ ...leaf('quote', colour), content: Inline, ...noChildren })
const Code = z.strictObject({
  ...leaf('codeBlock', { language: z.string().regex(/^[A-Za-z0-9+#._-]{0,32}$/, says('lang')) }),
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
    url: z.string().refine(isSafeImageUrl, says('unsafeImage')),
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

export type ListChild = z.infer<typeof Paragraph> | z.infer<typeof Code> | ListItem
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
export type Inline = z.infer<typeof Inline>

const BulletProps = z.strictObject(textProps)
const NumberedProps = z.strictObject({
  ...textProps,
  start: z.number().int().min(0).max(MAX_START, says('startTooBig')).exactOptional(),
})
const CheckProps = z.strictObject({ ...textProps, checked: z.boolean() })

/**
 * List items may hold paragraphs, code and further list items; the Aina serializer indents them (15-1).
 * Told apart by `type` before anything else is read: a plain union tries every shape at every level, and
 * a deeply nested block that is refused would cost three times more per level.
 */
function listItems(depth: number) {
  const children: z.ZodType<ListChild[]> =
    depth >= MAX_DEPTH
      ? z.array(z.never()).max(0, says('tooDeep'))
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

/** Whether the server would take this block, for the editor that is about to send it. */
export const isDocBlock = (block: unknown): block is DocBlock =>
  JSON.stringify(block).length <= MAX_BLOCK_JSON && DocBlockSchema.safeParse(block).success
