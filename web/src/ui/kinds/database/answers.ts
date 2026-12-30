/** What a person fills in for a row that is not there yet, and what of it can go in its cells. Pure: the form shows it. */
import { type CellValue, type Column, readCell } from '../../../../../server/src/kinds/database/model'
import { writable } from './rules'
import type { CellFill } from './session'

/** `raw`: as it was typed, read once it is handed in. `column` is as it was when that was given. */
export type Answer = { readonly column: Column } & ({ readonly raw: string } | { readonly value: CellValue | null })
/** By column. One that is not here was left alone. */
export type Answers = ReadonlyMap<string, Answer>

/** Types whose answer is a piece of text, for `readCell` to make something of. */
export const isRaw = ({ type }: Column) => type === 'text' || type === 'number' || type === 'url' || type === 'date'

/** The columns a row can be given something in: the others are worked out, or out of reach. */
export const questionsOf = (columns: readonly Column[]) => columns.filter(writable)

export const answersOf = (cells: readonly Omit<CellFill, 'rowId'>[]): Answers =>
  new Map(
    cells.map(({ column, value }) => [
      column.id,
      isRaw(column) ? { column, raw: value === null ? '' : String(value) } : { column, value },
    ]),
  )

const given = (a: Answer | undefined): CellValue | null =>
  a === undefined
    ? null
    : 'raw' in a
      ? a.raw.trim() || null
      : typeof a.value === 'object' && !a.value?.length
        ? null
        : a.value

/** The columns that have to be filled in and are not. `coming`: those with files still on their way. */
export const missingIn = (answers: Answers, columns: readonly Column[], coming: ReadonlySet<string> = new Set()) =>
  questionsOf(columns)
    .filter((c) => c.required && !coming.has(c.id) && given(answers.get(c.id)) === null)
    .map((c) => c.id)

/** Whether anything is different from what the form began with. */
export const touched = (now: Answers, start: Answers) =>
  [...new Set([...now.keys(), ...start.keys()])].some(
    (id) => JSON.stringify(given(now.get(id))) !== JSON.stringify(given(start.get(id))),
  )

/**
 * What goes in the row's cells, or the columns whose answer does not fit. An answer to a column that is gone, or
 * is of another kind now, is handed on as it was given: the table puts that to the person like any other clash.
 */
export function readAnswers(
  answers: Answers,
  columns: readonly Column[],
): { readonly cells: readonly Omit<CellFill, 'rowId'>[]; readonly wrong: ReadonlySet<string> } {
  const cells: Omit<CellFill, 'rowId'>[] = []
  const wrong = new Set<string>()
  for (const [id, answer] of answers) {
    const value = given(answer)
    if (value === null) continue
    if (!('raw' in answer)) {
      cells.push({ column: answer.column, value })
      continue
    }
    const now = columns.find((c) => c.id === id)
    const column = now && isRaw(now) ? now : answer.column
    const read = readCell(answer.raw, column)
    if (!read.ok) wrong.add(id)
    else if (read.value !== null) cells.push({ column, value: read.value })
  }
  return { cells, wrong }
}
