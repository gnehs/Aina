/**
 * Cells on the clipboard. They go out as a table for Excel, Google Sheets and Aina's own sheets, as
 * tab-separated text for everything else, and once more as they are stored, so that between two
 * databases an option, a linked row or a file arrives as itself and not by its name.
 */
import {
  type CellValue,
  type Column,
  type ColumnType,
  cellText,
  columnTypes,
  idsOf,
  isLink,
  refOf,
} from '../../../../../server/src/kinds/database/model'

export const CELLS = 'application/x-aina-cells'

/** Cells as they were stored, with the columns they came from. */
export type Grabbed = {
  readonly projectId: string
  readonly nodeId: string
  readonly columns: readonly Column[]
  readonly rows: readonly (readonly (CellValue | null)[])[]
}

/** What is about to be pasted: words from anywhere, or cells of a database. */
export type Clip = { readonly words: readonly (readonly string[])[]; readonly cells: Grabbed | null }

const wordsOf = ({ columns, rows }: Grabbed) =>
  rows.map((row) => columns.map((c, i) => (row[i] === null ? '' : cellText(row[i] ?? undefined, c))))

/** Only a cell that would break the table apart is quoted, as Excel and Google Sheets do it. */
const quoted = (s: string) => (/[\t\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s)

export const toTsv = (words: Clip['words']) => words.map((row) => row.map(quoted).join('\t')).join('\n')

/** The end of a cell in quotes that starts at `at`, or -1 when the quotes there are only words someone typed. */
function closing(s: string, at: number): number {
  let i = s.indexOf('"', at + 1)
  while (i !== -1 && s[i + 1] === '"') i = s.indexOf('"', i + 2)
  const ends = i !== -1 && (i + 1 === s.length || s[i + 1] === '\t' || s[i + 1] === '\n')
  return ends && /[\t\n]/.test(s.slice(at, i)) ? i : -1
}

export function parseTsv(given: string): string[][] {
  // The end of a table from Excel has a line break after it.
  const s = given.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  const rows: string[][] = [[]]
  const delimiter = /[\t\n]/g
  for (let at = 0; ; ) {
    const close = s[at] === '"' ? closing(s, at) : -1
    delimiter.lastIndex = close === -1 ? at : close
    const end = delimiter.exec(s)?.index ?? s.length
    rows.at(-1)?.push(close === -1 ? s.slice(at, end) : s.slice(at + 1, close).replaceAll('""', '"'))
    if (end === s.length) return rows
    if (s[end] === '\n') rows.push([])
    at = end + 1
  }
}

// Styles on the elements: with a <style> of its own the clipboard cannot be pasted in our sheet, whose
// editor reads the rules back and the content policy leaves it none.
const escaped = (s: string) =>
  s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`).replaceAll('\n', '<br style="mso-data-placement:same-cell">')

/** Words stay words in Excel: neither 001 nor something that starts with = turns into anything else there. */
const asWords: readonly ColumnType[] = ['text', 'select', 'multi', 'url', 'relation', 'file']

function toHtml(words: Clip['words'], columns: readonly Column[]): string {
  const cell = (s: string, c: Column | undefined) =>
    `<td${c && asWords.includes(c.type) ? ` style="mso-number-format:'\\@'"` : ''}>${escaped(s)}</td>`
  const rows = words.map((row) => `<tr>${row.map((s, i) => cell(s, columns[i])).join('')}</tr>`)
  return `<meta charset="utf-8"><table>${rows.join('')}</table>`
}

export function putCells(data: Pick<DataTransfer, 'setData'>, cells: Grabbed) {
  const words = wordsOf(cells)
  // Of the rows and files a column can name, only those that are in what is copied.
  const columns = cells.columns.map((c, i) => {
    if (!isLink(c)) return c
    const ids = new Set(cells.rows.flatMap((row) => idsOf(row[i] ?? [])))
    return { ...c, refs: [...ids].flatMap((id) => refOf(c, id) ?? []) }
  })
  data.setData('text/plain', toTsv(words))
  data.setData('text/html', toHtml(words, columns))
  data.setData(CELLS, JSON.stringify({ ...cells, columns }))
}

export function readClip(data: Pick<DataTransfer, 'getData'>): Clip | null {
  const cells = readCells(data.getData(CELLS))
  if (cells) return { words: wordsOf(cells), cells }
  const words = data.getData('text/plain')
  return words ? { words: parseTsv(words), cells: null } : null
}

/** Any page can put this on the clipboard, so it is taken for ours only when it has the shape. */
function readCells(json: string): Grabbed | null {
  if (!json) return null
  try {
    const given = JSON.parse(json) as Partial<Grabbed> | null
    const { projectId, nodeId, columns, rows } = given ?? {}
    if (typeof projectId !== 'string' || typeof nodeId !== 'string') return null
    if (!Array.isArray(columns) || !Array.isArray(rows) || !rows.length) return null
    const named = (x: unknown): x is { id: string; name: string } =>
      typeof x === 'object' &&
      x !== null &&
      'id' in x &&
      typeof x.id === 'string' &&
      'name' in x &&
      typeof x.name === 'string'
    const known = columns.every(
      (c: Column) =>
        named(c) &&
        columnTypes.includes(c.type) &&
        Array.isArray(c.options) &&
        c.options.every(named) &&
        (c.refs === undefined || (Array.isArray(c.refs) && c.refs.every(named))),
    )
    const value = (v: unknown) =>
      v === null ||
      v === true ||
      typeof v === 'string' ||
      typeof v === 'number' ||
      (Array.isArray(v) && v.every((x) => typeof x === 'string'))
    const fit = rows.every((r) => Array.isArray(r) && r.length === columns.length && r.every(value))
    return known && fit && columns.length ? { projectId, nodeId, columns, rows } : null
  } catch {
    return null
  }
}

/** Copies from a menu, where there is no copy command under way. This also works without HTTPS, where the page is not given the clipboard. */
export function copyCells(cells: Grabbed): boolean {
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return
    e.preventDefault()
    e.stopPropagation()
    putCells(e.clipboardData, cells)
  }
  window.addEventListener('copy', onCopy, true)
  try {
    return document.execCommand('copy')
  } finally {
    window.removeEventListener('copy', onCopy, true)
  }
}
