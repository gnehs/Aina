/**
 * Changing the date of something on the calendar. Its table may not have been read yet: then the item stays
 * where it was put, and the table is written once it can be. What someone else did to the row meanwhile is
 * never written over.
 */
import type { Cells } from '../../../../server/src/kinds/database/model'
import type { Dates } from '../kinds/database/dates'
import { type Item, itemId, type Source } from './items'

export type Move = {
  readonly source: Source
  readonly rowId: string
  /** The column of the start, and of the end where the item has one. */
  readonly column: string
  readonly endColumn?: string | undefined
  /** What the item is called, to speak of it. */
  readonly name: string
  /** What the person saw, and where they put it. */
  readonly from: Dates
  readonly to: Dates
}

export type CellWrite = { readonly column: string; readonly value: string; readonly seen: string }

/** A table as a move needs it. */
export type MoveTable = {
  /** Read, so that it can be written. */
  ready(): boolean
  /** It is not there any more. */
  missing(): boolean
  /** Reads it, or what is new in it. False when that got no answer. */
  open(): Promise<boolean>
  editable(): boolean
  /** Whether it has a column by this id that takes dates. */
  has(column: string): boolean
  /** Null when there is no such row. */
  row(rowId: string): Cells | null
  /** All of them as one step. Returns what takes it back. */
  write(rowId: string, writes: readonly CellWrite[]): () => void
}

/** Why a move came to nothing. */
export type Dropped = 'changed' | 'gone' | 'column-gone' | 'table-gone' | 'read-only'

export type Waiting = Move & {
  /** The table did not answer the last time it was asked. */
  readonly unanswered: boolean
}

type Held = { move: Move; unanswered: boolean; asking: boolean; readonly taken: { back?: () => void } }

const writesOf = ({ column, endColumn, from, to }: Move): CellWrite[] => [
  { column, value: to.start, seen: from.start },
  ...(endColumn !== undefined && from.end !== null && to.end !== null && to.end !== from.end
    ? [{ column: endColumn, value: to.end, seen: from.end }]
    : []),
]

export function createMover(around: { table(source: Source): MoveTable; dropped(move: Move, why: Dropped): void }) {
  const held = new Map<string, Held>()
  let waiting: ReadonlyMap<string, Waiting> = new Map()
  const listeners = new Set<() => void>()
  const tell = () => {
    waiting = new Map([...held].map(([id, h]) => [id, { ...h.move, unanswered: h.unanswered }]))
    for (const l of listeners) l()
  }

  /** `read`: the table has just been read, so a row that differs from what was seen really does. */
  function apply(id: string, h: Held, read: boolean): boolean {
    const { move } = h
    const table = around.table(move.source)
    const drop = (why: Dropped) => {
      held.delete(id)
      around.dropped(move, why)
      return true
    }
    if (table.missing()) return drop('table-gone')
    if (!table.ready()) return false
    if (!table.editable()) return drop('read-only')
    const cells = table.row(move.rowId)
    if (!cells) return read ? drop('gone') : false
    const writes = writesOf(move)
    if (!writes.every((w) => table.has(w.column))) return read ? drop('column-gone') : false
    const stale = writes.some((w) => cells[w.column] !== w.seen && cells[w.column] !== w.value)
    if (stale && !read) return false
    // The two ends of something go together. One cell alone is put to the person by the table itself.
    if (stale && writes.length > 1) return drop('changed')
    held.delete(id)
    h.taken.back = table.write(move.rowId, writes)
    return true
  }

  async function ask(id: string) {
    const h = held.get(id)
    if (!h || h.asking) return
    h.asking = true
    const table = around.table(h.move.source)
    const answered = await table.open()
    h.asking = false
    // Taken back while it was being read.
    if (held.get(id) !== h) return
    h.unanswered = !answered
    if (answered) apply(id, h, true)
    tell()
  }

  return {
    /** Returns what takes it back, whether it has been written by then or not. */
    move(move: Move): () => void {
      const id = itemId(move.source.tableId, move.rowId, move.column)
      const had = held.get(id)
      const h: Held = had ?? { move, unanswered: false, asking: false, taken: {} }
      // Dragged again while it waits: what was seen is still what is there.
      if (had) had.move = { ...move, from: had.move.from }
      held.set(id, h)
      if (writesOf(h.move).every((w) => w.value === w.seen)) held.delete(id)
      else if (!apply(id, h, false)) void ask(id)
      tell()
      return () => {
        if (held.get(id) === h) {
          held.delete(id)
          tell()
        } else h.taken.back?.()
      }
    },
    retry() {
      for (const id of held.keys()) void ask(id)
    },
    /** What is still on its way into a table, by item. */
    waiting: () => waiting,
    subscribe(l: () => void) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
  }
}

export const moveOf = (item: Item, name: string, from: Dates, to: Dates): Move => ({
  source: item.source,
  rowId: item.rowId,
  column: item.column,
  endColumn: item.endColumn,
  name,
  from,
  to,
})
