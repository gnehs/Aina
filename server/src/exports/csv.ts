/**
 * CSV for Excel: UTF-8 with a byte order mark, so Chinese is not read as the system code page, CRLF, and
 * text that a spreadsheet would run as a formula made harmless with a leading apostrophe.
 */
export const BOM = '\uFEFF'

/** Leading characters Excel, LibreOffice and Sheets treat as the start of a formula. */
const startsFormula = /^[=+\-@\t\r\n]/
/** A negative number as text means the same whether run or not. */
const negativeNumber = /^-\d+(\.\d+)?$/

export const defuse = (s: string): string => (startsFormula.test(s) && !negativeNumber.test(s) ? `'${s}` : s)

/** Numbers and booleans are written as they are; only what is text can carry a formula. */
export function csvField(value: string | number | boolean | null): string {
  if (value === null) return ''
  const s =
    typeof value === 'string' ? defuse(value) : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value)
  // Semicolons and tabs too: an Excel whose list separator is one of them must not split a field into a formula.
  return /[",;\t\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

export const csvLine = (values: readonly (string | number | boolean | null)[]): string =>
  `${values.map(csvField).join(',')}\r\n`
