/**
 * A document as the page its PDF is printed from (docs/decisions/87): A4, black on white, after the light
 * look of the document screen. Every word of it is escaped. The browser that prints it runs no script and
 * answers only for `/p/<number>`, so the pictures are the only thing it names.
 */
import type { Writable } from 'node:stream'
import { covers, spansOf } from '../core/font-pieces'
import type { Language } from '../core/languages'
import { text } from '../core/text'
import { losses } from '../imports/shape'
import type { DocBlock } from '../kinds/doc/blocks'
import { type Block, type Doc, type Inline, outside } from './doc'
import { type PrintFace, printOrder, xmlSafe } from './shape'

const t = text.exports.lost

const entities: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
const escapeHtml = (s: string) => xmlSafe(s).replace(/[&<>"']/g, (c) => entities[c] as string)

/**
 * The fonts that come with the job (`fonts.ts`), the reader's language first, Latin letters and figures included.
 * What none of them has goes to a font of the machine: of the browser image first, then of macOS.
 */
const withOurs = (order: readonly string[], then: string) => [...order.map((f) => `"aina-${f}"`), then].join(', ')
const faces: Readonly<Record<Language, string>> = {
  'zh-TW': withOurs(printOrder['zh-TW'], '"Noto Sans CJK TC", "PingFang TC", sans-serif'),
  'zh-CN': withOurs(printOrder['zh-CN'], '"Noto Sans CJK SC", "PingFang SC", sans-serif'),
  ja: withOurs(printOrder.ja, '"Noto Sans CJK JP", "Hiragino Sans", sans-serif'),
  en: withOurs(printOrder.en, '"Noto Sans CJK TC", "PingFang TC", sans-serif'),
}

/**
 * Which pieces draw what the page says. Every family takes only what the ones before it do not have, so a word of
 * another language is still drawn with a font that comes along, and prints alike on every machine.
 */
export function facesFor(said: string, all: readonly PrintFace[], language: Language): number[] {
  // With the figures of the page numbers.
  const points = new Set([...said, ...'0123456789 /'].map((c) => c.codePointAt(0) ?? 0))
  const chosen: number[] = []
  for (const family of printOrder[language]) {
    const had = new Set<number>()
    for (const [i, face] of all.entries()) {
      if (face.family !== family) continue
      const spans = spansOf(face.range)
      const found = [...points].filter((p) => covers(spans, p))
      if (!found.length) continue
      chosen.push(i)
      for (const p of found) had.add(p)
    }
    for (const p of had) points.delete(p)
  }
  return chosen
}

/** The page asks for the face `all[n]` as `/f/n`. */
const fontRule = (face: PrintFace, n: number) =>
  `@font-face{font-family:"aina-${face.family}";font-weight:${face.weight};font-display:block;src:url(/f/${n}) format("woff2");unicode-range:${face.range}}`

const cssFor = (language: Language) => `
@page { size: A4; margin: 20mm 18mm; @bottom-center { content: counter(page) " / " counter(pages); font: 9pt ${faces[language]}; color: #58635f; } }
:root { color-scheme: light; }
body { margin: 0; color: #161c1a; background: #fff; font: 11pt/1.7 ${faces[language]}; overflow-wrap: anywhere; }
h1, h2, h3, h4, h5, h6 { line-height: 1.4; font-weight: 600; margin: 1.4em 0 0.4em; break-after: avoid; break-inside: avoid; }
h1 { font-size: 17pt; } h2 { font-size: 14.5pt; } h3 { font-size: 12.5pt; } h4, h5, h6 { font-size: 11pt; }
h1.title { font-size: 22pt; margin-top: 0; }
p { margin: 0.5em 0; min-height: 1.7em; orphans: 2; widows: 2; white-space: pre-wrap; }
a { color: #17734a; text-underline-offset: 2px; }
s { color: #4c5754; }
code, pre { font-family: ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", ${faces[language].replace('sans-serif', 'monospace')}; }
code { font-size: 0.875em; background: #f4f6f5; border-radius: 3px; padding: 0.1em 0.35em; box-decoration-break: clone; }
pre { font-size: 9.5pt; line-height: 1.6; background: #f4f6f5; border-radius: 6px; padding: 10px 14px; margin: 0.8em 0; white-space: pre-wrap; tab-size: 2; box-decoration-break: clone; }
pre code { font-size: inherit; background: none; padding: 0; }
blockquote { margin: 0.6em 0; padding: 1px 0 1px 14px; border-inline-start: 3px solid #d3d9d6; color: #4c5754; white-space: pre-wrap; }
hr { border: 0; border-top: 1px solid #d3d9d6; margin: 1.2em 0; }
ul, ol { margin: 0.4em 0; padding-inline-start: 24px; }
li { margin: 0.15em 0; white-space: pre-wrap; }
li > p, li > pre, li > ul, li > ol { margin-block: 0.15em; }
ul.checks { list-style: none; }
.check { position: relative; }
.check > .box { position: absolute; inset-inline-start: -19px; top: 0.4em; width: 10px; height: 10px; border: 1.2px solid #7b8783; border-radius: 3px; }
.check.done > .box { background: #17734a; border-color: #17734a; }
.check.done > .box::after { content: ""; position: absolute; left: 3px; top: 0.5px; width: 2.5px; height: 6px; border: solid #fff; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
.check.done > .words { color: #4c5754; text-decoration: line-through; }
table { border-collapse: collapse; width: 100%; margin: 0.8em 0; font-size: 10pt; line-height: 1.6; }
table.many { font-size: 8.5pt; }
table.very-many { font-size: 7pt; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 1px solid #d3d9d6; padding: 4px 8px; text-align: start; vertical-align: top; white-space: pre-wrap; }
table.many th, table.many td, table.very-many th, table.very-many td { padding: 2px 3px; }
th { background: #f4f6f5; font-weight: 600; }
figure { margin: 0.8em 0; break-inside: avoid; }
img { display: block; max-width: 100%; max-height: 225mm; }
figcaption { font-size: 9.5pt; color: #4c5754; margin-top: 4px; }
.missing { color: #4c5754; font-style: italic; }
.embed { border: 1px solid #d3d9d6; border-radius: 6px; padding: 8px 14px; font-weight: 600; break-inside: avoid; }
`

const listTags = { bulletListItem: 'ul', numberedListItem: 'ol', checkListItem: 'ul' } as const

export function writePage(
  out: Writable,
  title: string,
  doc: Doc,
  siteUrl: string,
  language: Language,
  fonts: readonly PrintFace[],
) {
  const lost = losses()

  const words = (content: Inline): string =>
    content
      .map((c) => {
        if (c.type === 'link') {
          const link = outside(c.href, siteUrl, lost)
          const inner = words(c.content)
          return link ? `<a href="${escapeHtml(link)}">${inner}</a>` : inner
        }
        let s = escapeHtml(c.text)
        if (c.styles.code) s = `<code>${s}</code>`
        if (c.styles.bold) s = `<strong>${s}</strong>`
        if (c.styles.italic) s = `<em>${s}</em>`
        if (c.styles.strike) s = `<s>${s}</s>`
        return s
      })
      .join('')

  function picture(block: Extract<DocBlock, { type: 'image' }>): string {
    const { url, name, caption, previewWidth } = block.props
    const label = caption || name
    const source = doc.images[block.id]
    if (source?.number === undefined) {
      if (source) lost.add(t.imageNotShown, source.name)
      else lost.add(t.missingImage, label || url)
      return `<p class="missing">${escapeHtml(label)}</p>`
    }
    // At most as wide as it is shown on the screen, and never wider or taller than the page.
    const width = previewWidth ? ` style="max-width:min(100%, ${Math.round(previewWidth)}px)"` : ''
    const under = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''
    return `<figure><img src="/p/${source.number}" alt="${escapeHtml(label)}"${width}>${under}</figure>`
  }

  function table(block: Extract<DocBlock, { type: 'table' }>): string {
    const { rows, headerRows } = block.content
    const line = (row: (typeof rows)[number], cell: 'th' | 'td') =>
      `<tr>${row.cells.map((c) => `<${cell}>${words(c.content)}</${cell}>`).join('')}</tr>`
    const columns = Math.max(...rows.map((r) => r.cells.length))
    const size = columns > 12 ? ' class="very-many"' : columns > 7 ? ' class="many"' : ''
    const head = headerRows && rows[0] ? `<thead>${line(rows[0], 'th')}</thead>` : ''
    const body = rows.slice(head ? 1 : 0).map((r) => line(r, 'td'))
    return `<table${size}>${head}<tbody>${body.join('')}</tbody></table>`
  }

  function one(block: Block): string {
    switch (block.type) {
      case 'paragraph':
        return `<p>${words(block.content)}</p>`
      case 'heading':
        return `<h${block.props.level}>${words(block.content)}</h${block.props.level}>`
      case 'quote':
        return `<blockquote>${words(block.content)}</blockquote>`
      case 'codeBlock':
        return `<pre><code>${escapeHtml(block.content.map((c) => c.text).join(''))}</code></pre>`
      case 'divider':
        return '<hr>'
      case 'table':
        return table(block)
      case 'image':
        return picture(block)
      case 'embed': {
        const name = doc.titles[block.id] ?? text.exports.hiddenEmbed
        lost.add(t.embed, name)
        return `<p class="embed">${escapeHtml(name)}</p>`
      }
      case 'checkListItem': {
        const state = block.props.checked ? 'check done' : 'check'
        return `<li class="${state}"><span class="box"></span><span class="words">${words(block.content)}</span>${all(block.children)}</li>`
      }
      case 'bulletListItem':
      case 'numberedListItem':
        return `<li>${words(block.content)}${all(block.children)}</li>`
    }
  }

  /** List items of one kind that follow one another are one list. */
  function all(blocks: readonly Block[]): string {
    let html = ''
    let open: Block['type'] | null = null
    const close = () => {
      if (open) html += `</${listTags[open as keyof typeof listTags]}>`
      open = null
    }
    for (const block of blocks) {
      if (block.type !== open) close()
      if (!open && block.type in listTags) {
        open = block.type
        if (block.type === 'numberedListItem') html += `<ol start="${block.props.start ?? 1}">`
        else html += block.type === 'checkListItem' ? '<ul class="checks">' : '<ul>'
      }
      html += one(block)
    }
    close()
    return html
  }

  // No white space between tags: in a paragraph, a cell or an item it would be printed.
  const body = all(doc.blocks.map((b) => b.block))
  const heading = escapeHtml(title)
  // The tags are in Latin letters, whose pieces every page takes, and what `&amp;` and the like stand for is in them.
  const chosen = facesFor(`${heading}${body}`, fonts, language)
  const style = chosen.map((n) => fontRule(fonts[n] as PrintFace, n)).join('') + cssFor(language)
  out.write(
    `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><title>${heading}</title><style>${style}</style></head><body><h1 class="title">${heading}</h1>${body}</body></html>`,
  )
  return { lost: lost.list(), fonts: chosen }
}
