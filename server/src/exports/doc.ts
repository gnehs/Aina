/** A document as Word, or as Markdown with its pictures in a folder beside it. */
import type { Writable } from 'node:stream'
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  type ParagraphChild,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx'
import JSZip from 'jszip'
import { createNamer } from '../core/filename'
import { imageSizeOf } from '../core/image-size'
import { text } from '../core/text'
import { type Losses, losses } from '../imports/shape'
import { readGiven } from '../isolate/files'
import { type DocBlock, escapeAlt, type ListItem, parseFileUrl } from '../kinds/doc/blocks'
import { documentMarkdown } from '../kinds/doc/markdown'
import { type ImageSource, xmlSafe } from './shape'

const t = text.exports.lost
type Block = DocBlock | ListItem['children'][number]
type Inline = Extract<Block, { type: 'paragraph' }>['content']
type Doc = {
  readonly blocks: readonly { readonly block: DocBlock; readonly md: string }[]
  readonly images: Readonly<Record<string, ImageSource>>
  readonly titles: Readonly<Record<string, string>>
}

/** Where a link leads once the file has left Aina. */
function outside(href: string, siteUrl: string, lost: Losses): string | null {
  if (href.startsWith('/')) {
    lost.add(t.ainaLink, href)
    return `${siteUrl}${href}`
  }
  if (/^(?:https?:\/\/|mailto:|tel:)/i.test(href)) return href
  lost.add(t.deadLink, href)
  return null
}

function runs(content: Inline, siteUrl: string, lost: Losses): ParagraphChild[] {
  const run = (s: Extract<Inline[number], { type: 'text' }>, extra: object = {}) =>
    xmlSafe(s.text)
      .split('\n')
      .map(
        (line, i) =>
          new TextRun({
            ...extra,
            text: line,
            ...(i ? { break: 1 } : {}),
            ...(s.styles.bold ? { bold: true } : {}),
            ...(s.styles.italic ? { italics: true } : {}),
            ...(s.styles.strike ? { strike: true } : {}),
            ...(s.styles.code ? { font: 'Consolas' } : {}),
          }),
      )
  return content.flatMap((c): ParagraphChild[] => {
    if (c.type === 'text') return run(c)
    const link = outside(c.href, siteUrl, lost)
    if (!link) return c.content.flatMap((s) => run(s))
    return [new ExternalHyperlink({ link, children: c.content.flatMap((s) => run(s, { style: 'Hyperlink' })) })]
  })
}

const headings = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
] as const

const levels = 7
/** Twentieths of a point per level of nesting. */
const indentBy = 720

/** One Word numbering per first number; each list is its own instance of it, so it starts over. */
function numberings() {
  const starts = new Set<number>([1])
  const config = () => [
    ...[...starts].map((start) => ({
      reference: `number-${start}`,
      levels: Array.from({ length: levels }, (_, level) => ({
        level,
        format: LevelFormat.DECIMAL,
        text: `%${level + 1}.`,
        alignment: AlignmentType.LEFT,
        start,
        style: { paragraph: { indent: { left: indentBy * (level + 1), hanging: 360 } } },
      })),
    })),
  ]
  return {
    use: (start: number) => {
      starts.add(start)
      return `number-${start}`
    },
    config,
  }
}

type Out = (Paragraph | Table)[]

export async function writeDocx(out: Writable, title: string, doc: Doc, siteUrl: string) {
  const lost = losses()
  const numbered = numberings()
  let instance = 0

  async function picture(block: Extract<DocBlock, { type: 'image' }>): Promise<Out> {
    const { url, name, caption } = block.props
    const label = caption || name
    const source = doc.images[block.id]
    const asText = (link: string | null) => [
      new Paragraph({
        children: link
          ? [new ExternalHyperlink({ link, children: [new TextRun({ text: label || link, style: 'Hyperlink' })] })]
          : [new TextRun({ text: label, italics: true })],
      }),
    ]
    if (!source) {
      lost.add(parseFileUrl(url) ? t.missingImage : t.webImage, label || url)
      return asText(parseFileUrl(url) ? null : url)
    }
    const data = readGiven(source.path)
    const found = imageSizeOf(data)
    // Word takes no WebP or AVIF.
    if (!found?.width || !found.height || found.type === 'webp' || found.type === 'avif') {
      lost.add(t.imageType, source.name)
      return asText(null)
    }
    // At most the width of the text on the page, keeping the shape.
    const width = Math.min(600, block.props.previewWidth ?? found.width)
    const image = new ImageRun({
      type: found.type,
      data,
      transformation: { width, height: Math.max(1, Math.round((found.height * width) / found.width)) },
      altText: { name: xmlSafe(source.name), title: xmlSafe(label), description: xmlSafe(name || label) },
    })
    return [
      new Paragraph({ children: [image] }),
      ...(caption ? [new Paragraph({ children: [new TextRun({ text: xmlSafe(caption), italics: true })] })] : []),
    ]
  }

  function code(block: Extract<Block, { type: 'codeBlock' }>, indent: number): Paragraph {
    const source = block.content.map((c) => c.text).join('')
    return new Paragraph({
      ...(indent ? { indent: { left: indent } } : {}),
      shading: { fill: 'F2F2F2', type: 'clear', color: 'auto' },
      children: xmlSafe(source)
        .split('\n')
        .map((line, i) => new TextRun({ text: line, font: 'Consolas', ...(i ? { break: 1 } : {}) })),
    })
  }

  /** Numbered items that follow one another are one list; anything else starts the next one over. */
  function items(siblings: readonly Block[], level: number): Out {
    const made: Out = []
    let list: { readonly reference: string; readonly instance: number } | undefined
    for (const block of siblings) {
      if (block.type === 'numberedListItem' || block.type === 'bulletListItem' || block.type === 'checkListItem') {
        const depth = Math.min(level, levels - 1)
        if (block.type !== 'numberedListItem') list = undefined
        else list ??= { reference: numbered.use(block.props.start ?? 1), instance: ++instance }
        const children = runs(block.content, siteUrl, lost)
        made.push(
          block.type === 'checkListItem'
            ? new Paragraph({
                indent: { left: indentBy * (depth + 1), hanging: 360 },
                // Plain characters: every word processor shows them, and reading the file back keeps them.
                children: [new TextRun(block.props.checked ? '☑ ' : '☐ '), ...children],
              })
            : new Paragraph({
                children,
                ...(block.type === 'bulletListItem'
                  ? { bullet: { level: depth } }
                  : {
                      numbering: {
                        reference: list?.reference ?? 'number-1',
                        level: depth,
                        instance: list?.instance ?? 0,
                      },
                    }),
              }),
          ...items(block.children, level + 1),
        )
        continue
      }
      list = undefined
      if (block.type === 'codeBlock') made.push(code(block, indentBy * level))
      else if (block.type === 'paragraph') {
        made.push(
          new Paragraph({
            ...(level ? { indent: { left: indentBy * level } } : {}),
            children: runs(block.content, siteUrl, lost),
          }),
        )
      }
    }
    return made
  }

  const top: Out = []
  let pending: Block[] = []
  const flush = () => {
    top.push(...items(pending, 0))
    pending = []
  }
  for (const { block } of doc.blocks) {
    switch (block.type) {
      case 'bulletListItem':
      case 'numberedListItem':
      case 'checkListItem':
      case 'paragraph':
      case 'codeBlock':
        pending.push(block)
        continue
    }
    flush()
    switch (block.type) {
      case 'heading':
        top.push(
          new Paragraph({
            heading: headings[block.props.level - 1] ?? HeadingLevel.HEADING_6,
            children: runs(block.content, siteUrl, lost),
          }),
        )
        break
      case 'quote':
        top.push(new Paragraph({ style: 'Quote', children: runs(block.content, siteUrl, lost) }))
        break
      case 'divider':
        top.push(new Paragraph({ thematicBreak: true, children: [] }))
        break
      case 'table': {
        const rows = block.content.rows.map(
          (row, i) =>
            new TableRow({
              ...(i === 0 && block.content.headerRows ? { tableHeader: true } : {}),
              children: row.cells.map(
                (cell) =>
                  new TableCell({
                    children: [new Paragraph({ children: runs(cell.content, siteUrl, lost) })],
                  }),
              ),
            }),
        )
        top.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }), new Paragraph({}))
        break
      }
      case 'image':
        top.push(...(await picture(block)))
        break
      case 'embed': {
        const name = doc.titles[block.id] ?? text.exports.hiddenEmbed
        top.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(xmlSafe(name))] }))
        lost.add(t.embed, name)
        break
      }
    }
  }
  flush()

  const file = new Document({
    title: xmlSafe(title),
    numbering: { config: numbered.config() },
    styles: {
      default: { document: { run: { language: { value: 'zh-TW', eastAsia: 'zh-TW' } } } },
      paragraphStyles: [
        {
          id: 'Quote',
          name: 'Quote',
          basedOn: 'Normal',
          run: { italics: true, color: '555555' },
          paragraph: {
            indent: { left: indentBy },
            border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'BBBBBB', space: 8 } },
          },
        },
      ],
    },
    sections: [{ children: top.length ? top : [new Paragraph({})] }],
  })
  out.write(await Packer.toBuffer(file))
  return lost.list()
}

/** A link destination with nothing in it that would end it early. */
const destination = (path: string) =>
  path
    .split('/')
    .map((part) => encodeURIComponent(part).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29')))
    .join('/')

/** `name` is the Markdown file's name without its extension, used inside a zip. */
export async function writeMarkdown(out: Writable, name: string, doc: Doc, siteUrl: string) {
  const lost = losses()
  const namer = createNamer([])
  const pictures: { path: string; source: ImageSource }[] = []
  const byFile = new Map<string, string>()
  const blocks = doc.blocks.map(({ block, md }) => {
    if (block.type === 'embed') {
      const title = doc.titles[block.id] ?? text.exports.hiddenEmbed
      lost.add(t.embed, title)
      // Stands where the embed was, as a block of its own.
      const props = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' } as const
      const stand: DocBlock = { id: block.id, type: 'paragraph', props, content: [], children: [] }
      return { block: stand, md: `### ${title.replace(/[\\`*_[\]<#]/g, '\\$&')}` }
    }
    if (block.type !== 'image') return { block, md }
    const source = doc.images[block.id]
    if (!source) {
      lost.add(parseFileUrl(block.props.url) ? t.missingImage : t.webImage, block.props.caption || block.props.name)
      return { block, md }
    }
    let path = byFile.get(source.path)
    if (!path) {
      path = `images/${namer(source.name)}`
      byFile.set(source.path, path)
      pictures.push({ path, source })
    }
    // What rides on the address is for Aina; a file in a folder has none of it.
    const own = parseFileUrl(block.props.url)
    const alt = escapeAlt(block.props.name || block.props.caption)
    return { block, md: own ? `![${alt}](${destination(path)})` : md }
  })
  const markdown = documentMarkdown(blocks, () => null).markdown.replace(
    /\]\((\/(?!\/)[^)\s]*)\)/g,
    (_, href: string) => {
      lost.add(t.ainaLink, href)
      return `](${siteUrl}${href})`
    },
  )
  if (pictures.length === 0) {
    out.write(markdown)
    return { extension: 'md', mime: 'text/markdown; charset=utf-8', lost: lost.list() }
  }
  const zip = new JSZip()
  zip.file(`${name}.md`, markdown)
  for (const p of pictures) zip.file(p.path, readGiven(p.source.path), { compression: 'STORE' })
  out.write(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }))
  return { extension: 'zip', mime: 'application/zip', lost: lost.list() }
}
