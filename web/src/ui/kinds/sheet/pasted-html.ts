/**
 * Rewrites the `text/html` another program put on the clipboard into the little Univer can read here.
 *
 * Univer 1.6.3 asks the browser for the formatting: `node.style` for style attributes, and the
 * `cssRules` of a `<style>` it puts in the page. Our CSP (`style-src 'self'`) blocks both, also in a
 * document that is never shown: `node.style` is empty, and `style.sheet` is null, which Univer does not
 * expect, so the paste throws and nothing happens. It also knows only `.class`, `#id` and tag selectors.
 *
 * So this works out what each element looks like, by means the CSP allows, and hands Univer tables whose
 * cells name one class each, with one `<style>` that has a rule per class.
 *
 * It is anybody's HTML. It is read in a document without a window, where no script runs, nothing loads and
 * no rule reaches the page, and only the attributes and properties named below come out.
 */

/** What a cell holds, where the clipboard says so and its text alone would be read differently. */
export type Exact = { readonly text: string } | { readonly number: number; readonly format: string | null }

/** Starts a cell's text that is an Exact. Unicode keeps this character for a program's own use. */
const MARK = '\uFDD0'
const MARKS = /\uFDD0|&#(x0*fdd0|0*64976);?/gi

/** The Exact this module wrote as the text of a cell. */
export const exactOf = (cell: string): Exact | null =>
  cell.startsWith(MARK) ? (JSON.parse(cell.slice(MARK.length)) as Exact) : null

/** What a sheet keeps of an element's look. The first group is the cell's; the rest goes with its text. */
const PROPERTIES = [
  'background-color',
  'text-align',
  'vertical-align',
  'white-space',
  'word-wrap',
  'border-left',
  'border-right',
  'border-top',
  'border-bottom',
  '--data-rotate',
  'color',
  'font-size',
  'font-weight',
  'font-style',
  'font-family',
  'text-decoration-line',
  // Read back below, not passed on under these names.
  'display',
  '--mso-number-format',
  '--mso-ignore',
] as const
type Property = (typeof PROPERTIES)[number]
type Look = Partial<Record<Property, string>>

const TAG_LOOKS: Record<string, Look> = {
  b: { 'font-weight': 'bold' },
  strong: { 'font-weight': 'bold' },
  th: { 'font-weight': 'bold', 'text-align': 'center' },
  i: { 'font-style': 'italic' },
  em: { 'font-style': 'italic' },
  u: { 'text-decoration-line': 'underline' },
  s: { 'text-decoration-line': 'line-through' },
  strike: { 'text-decoration-line': 'line-through' },
  del: { 'text-decoration-line': 'line-through' },
}

const ATTRIBUTE_LOOKS: Record<string, Property> = {
  bgcolor: 'background-color',
  align: 'text-align',
  valign: 'vertical-align',
  color: 'color',
  face: 'font-family',
}

const BORDERS = ['border-left', 'border-right', 'border-top', 'border-bottom'] as const
/** Google gives every cell this border in its style sheet, for programs that have no grid of their own. */
const GOOGLE_GRID = '1px solid rgb(204, 204, 204)'

const DROPPED =
  'script, style, link, meta, title, base, template, noscript, iframe, object, embed, svg, math, video, audio, comment'
const KEPT_ATTRIBUTES = ['class', 'rowspan', 'colspan', 'span', 'width', 'href', 'data-copy-id', 'data-rangeid']

/** An image is only kept as a sign that there is one: Univer then takes the picture itself from the clipboard. */
const kept = (el: Element, name: string) =>
  KEPT_ATTRIBUTES.includes(name) || (name === 'src' && /^data:image\//i.test(el.getAttribute(name) ?? ''))

/** Excel's names for built-in formats. The dates among them follow the reader's system; Univer reads those itself. */
const NAMED_FORMATS = new Map([
  ['Fixed', '0.00'],
  ['Standard', '#,##0.00'],
  ['Percent', '0.00%'],
  ['Scientific', '0.00E+00'],
])

/** Browsers drop properties they do not know, unless they are custom ones. */
const keepMso = (css: string) => css.replace(/\bmso-(number-format|ignore)\s*:/gi, '--mso-$1:')

export function readablePaste(html: string): string {
  // Renamed first: the parser reports every style attribute it meets as a CSP violation.
  const quiet = html.replace(MARKS, '').replace(/(<[a-z][^<>]*?\s)style(\s*=)/gi, '$1data-style$2')
  const doc = new DOMParser().parseFromString(quiet, 'text/html')
  const looks = new Looks(doc)
  for (const el of doc.querySelectorAll(DROPPED)) el.remove()

  // Google puts a single copied cell on the clipboard without its table.
  const only = doc.querySelector('[data-sheets-root]:not(table)')
  if (only) {
    const table = doc.createElement('table')
    only.replaceWith(table)
    const cell = table.insertRow().insertCell()
    for (const { name, value } of only.attributes) cell.setAttribute(name, value)
    cell.append(...only.childNodes)
  }
  const own = new Map<Element, Look>()
  for (const el of doc.body.querySelectorAll('*')) own.set(el, looks.of(el))
  for (const row of doc.querySelectorAll('tr')) {
    // Excel ends a table with a hidden, empty row that only sets the widths.
    if (own.get(row)?.display === 'none' && !row.textContent?.trim()) row.remove()
  }
  for (const cell of doc.querySelectorAll<HTMLTableCellElement>('td, th')) {
    const look = own.get(cell) ?? {}
    tidy(cell, look, own)
    if (look['--mso-ignore']?.includes('colspan')) unspan(cell)
    limitSpans(cell)
  }
  const classes = new Map<string, string>()
  for (const el of doc.body.querySelectorAll('*')) {
    const rule = ruleOf(own.get(el) ?? {})
    for (const { name } of [...el.attributes]) if (!kept(el, name)) el.removeAttribute(name)
    if (!rule) continue
    const name = classes.get(rule) ?? `look${classes.size}`
    classes.set(rule, name)
    // Last: Univer takes the last class that says anything.
    el.setAttribute('class', `${el.getAttribute('class') ?? ''} ${name}`.trim())
  }
  const css = [...classes].map(([rule, name]) => `.${name}{${rule}}`).join('\n')
  // Inside <math> it is an element that only has the name: a real <style> is reported as a violation as
  // soon as Univer puts it in a document. Univer looks for the name, and csp-styles.ts gives it its `sheet`.
  return `<math><style>${css}</style></math>${doc.body.innerHTML}`
}

/** What each element of a pasted document looks like, from its tag, its attributes and the document's own rules. */
class Looks {
  private readonly rules: CSSStyleRule[] = []
  private readonly known = new Map<string, Look>()
  private readonly scratch: CSSStyleDeclaration
  private readonly google: boolean

  constructor(doc: Document) {
    this.scratch = doc.createElement('i').style
    this.google = doc.querySelector('[data-sheets-root]') !== null
    // Never adopted by a document, so nothing it names is fetched; `@import` is ignored in one of these.
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(keepMso([...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n')))
    this.rules = [...sheet.cssRules].filter((r) => r instanceof CSSStyleRule)
  }

  of(el: Element): Look {
    // Elements that agree on these look the same in every format these programs write.
    const key = [el.tagName, ...el.getAttributeNames().map((n) => `${n}=${el.getAttribute(n)}`)].join('\0')
    const known = this.known.get(key)
    if (known) return { ...known }
    const look: Look = { ...TAG_LOOKS[el.localName] }
    for (const [name, property] of Object.entries(ATTRIBUTE_LOOKS)) {
      const value = el.getAttribute(name)
      if (value) look[property] = value
    }
    // In the order they are written: a rule for a class follows the one for its tag in all of these formats.
    for (const rule of this.rules) if (el.matches(rule.selectorText)) read(rule.style, look)
    this.scratch.cssText = keepMso(el.getAttribute('data-style') ?? '')
    read(this.scratch, look)
    if (this.google) for (const side of BORDERS) if (look[side] === GOOGLE_GRID) delete look[side]
    this.known.set(key, look)
    return { ...look }
  }
}

function read(style: CSSStyleDeclaration, into: Look) {
  for (const p of PROPERTIES) {
    const value = style.getPropertyValue(p)
    if (value) into[p] = value
  }
}

/** The value behind a cell's text, where Google and LibreOffice write it. */
function namedValue(cell: Element, text: string): Exact | null {
  // LibreOffice: language;output language;format
  const libre = cell.getAttribute('sdnum')?.split(';').slice(2).join(';')
  if (libre === '@') return { text }
  const number = Number(cell.getAttribute('sdval') || Number.NaN)
  if (Number.isFinite(number)) return { number, format: libre || null }
  const google = cell.getAttribute('data-sheets-value')
  if (!google) return null
  try {
    // {"1": 2, "2": text} or {"1": 3, "3": number}, and {"1": kind, "2": pattern}
    const value = JSON.parse(google)
    if (value['1'] === 2) return { text }
    if (value['1'] !== 3 || typeof value['3'] !== 'number') return null
    const pattern: unknown = JSON.parse(cell.getAttribute('data-sheets-numberformat') ?? '{}')['2']
    return { number: value['3'], format: typeof pattern === 'string' ? pattern : null }
  } catch {
    return null
  }
}

const hex = (c: string) => `\\${c.charCodeAt(0).toString(16).padStart(4, '0')}`

/** A cell without the wrapping other programs put in it, its look taken from the wrapping where that holds all of it. */
function tidy(cell: Element, look: Look, own: Map<Element, Look>) {
  for (const el of cell.querySelectorAll('*')) if (own.get(el)?.display === 'none') el.remove()
  for (const block of cell.querySelectorAll('p, div')) {
    trim(block)
    if (nextOf(block)) block.after(cell.ownerDocument.createElement('br'))
  }
  for (;;) {
    trim(cell)
    const inner = cell.firstChild
    if (
      !(inner instanceof HTMLElement) ||
      inner.nextSibling ||
      !/^(p|div|span|font|b|strong|i|em|u|s|strike|del)$/.test(inner.localName)
    )
      break
    const { 'background-color': bg, 'text-decoration-line': line, ...text } = own.get(inner) ?? {}
    Object.assign(look, text)
    if (bg) look['background-color'] = bg
    if (line) look['text-decoration-line'] = `${look['text-decoration-line'] ?? ''} ${line}`.trim()
    inner.replaceWith(...inner.childNodes)
  }
  if (cell.childElementCount > 0) return
  const text = (cell.textContent ?? '').trim()
  const format = look['--mso-number-format']
  // Nobody shows a number with a zero in front unless its format says so.
  const isText = format && !/^"?General"?$/i.test(format) ? /^"?\\?@"?$/.test(format) : /^0\d+$/.test(text)
  const exact = isText ? { text } : namedValue(cell, text)
  if (text && exact) cell.textContent = MARK + JSON.stringify(exact)
}

const nextOf = (n: Node) => {
  let next = n.nextSibling
  while (next?.nodeType === Node.TEXT_NODE && !next.textContent?.trim()) next = next.nextSibling
  return next
}

/** Drops what a browser would not show at either end of a block: line breaks in the source and a last `<br>`. */
function trim(block: Element) {
  const blank = (n: Node | null) =>
    n?.nodeType === Node.COMMENT_NODE || (n?.nodeType === Node.TEXT_NODE && /^[\t\r\n ]*$/.test(n.textContent ?? ''))
  while (block.firstChild && blank(block.firstChild)) block.firstChild.remove()
  while (block.lastChild && blank(block.lastChild)) block.lastChild.remove()
  if (block.lastElementChild === block.lastChild && block.lastElementChild?.localName === 'br')
    block.lastElementChild.remove()
}

/** Excel lets long text run over empty cells by a `colspan` that is not a merge. */
function unspan(cell: HTMLTableCellElement) {
  for (let i = cell.colSpan; i > 1; i--) cell.after(cell.ownerDocument.createElement('td'))
  cell.removeAttribute('colspan')
}

/** As a browser reads them: at most 1000 columns, and no further than the last row. Univer walks every cell named. */
function limitSpans(cell: HTMLTableCellElement) {
  if (cell.colSpan > 1) cell.colSpan = Math.min(cell.colSpan, 1000)
  if (cell.rowSpan < 2) return
  const row = cell.closest('tr')
  const table = cell.closest('table')
  if (row && table) cell.rowSpan = Math.min(cell.rowSpan, table.rows.length - row.rowIndex)
}

function ruleOf(look: Look): string {
  return PROPERTIES.flatMap((p) => {
    const value = look[p]
    if (!value || p === 'display' || p === '--mso-ignore') return []
    // Nothing in a value may end the rule or the element it is written in.
    const safe = value.replace(/[<>{}]/g, hex)
    if (p !== '--mso-number-format') return `${p}:${safe}`
    return `mso-number-format:${NAMED_FORMATS.get(value.replaceAll('"', '')) ?? safe}`
  }).join(';')
}
