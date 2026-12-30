/**
 * Writing rows from a page. They are shown before the server has them, and taken back when it does not take them.
 * What the page may overwrite is not decided by what it shows: a write goes by what was read when it was asked for,
 * and someone else's newer change is refused as ever.
 */
import { toAinaError } from './api-error'
import type { Basis } from './basis'
import type { Around, RowsWrite } from './data'
import { newRowId } from './data'
import type { Shelf } from './live'
import { type Asked, isPlain, isTable, type Part, type Rows, withPart } from './on-top'
import type { Poll } from './poll'

/** As many as one page is likely to go on writing to. */
const ownKept = 1000
const forget = (own: Map<unknown, unknown> | Set<unknown>) => {
  for (const key of [...own.keys()].slice(0, Math.max(0, own.size - ownKept))) own.delete(key)
}

const withIds = ({ rows = [], deletes = [], ...part }: RowsWrite<unknown>['parts'][number]): Part => ({
  ...part,
  // A row that is shown before it is there keeps its id, and with that its place on the screen.
  rows: rows.map((r) => (r.rowId === undefined ? { ...r, rowId: newRowId(), create: true } : { ...r, rowId: r.rowId })),
  deletes,
})

export function createWrites({ now, writeAtBasis }: Basis, poll: Poll, shelf: Shelf<Rows, Asked>): Around {
  const turns = new Map<string, Promise<unknown>>()
  /**
   * When this page last wrote each row. The server took that write, so nobody had changed the row since the page
   * read it, and it is now as the page left it: the next write may go by this clock.
   */
  const own = new Map<string, number>()
  /** The clocks of its own writes, which do not stand in its way. */
  const mine = new Set<number>()

  function inTurn<T>(rowIds: readonly string[], work: () => Promise<T>): Promise<T> {
    const before = rowIds.flatMap((id) => turns.get(id) ?? [])
    const result = before.length ? Promise.all(before).then(work) : work()
    const done = result.then(
      () => undefined,
      () => undefined,
    )
    for (const id of rowIds) turns.set(id, done)
    void done.then(() => {
      for (const id of rowIds) if (turns.get(id) === done) turns.delete(id)
    })
    return result
  }

  /**
   * The clock a write asked for now goes by. Rows that came back from an earlier look at them may be older than
   * other things the page has read since, and nobody has checked them yet: then it is theirs.
   */
  const startOf = (nodeId: string) => {
    const unchecked = shelf.shown().filter((e) => !e.checked && e.isOf(nodeId))
    return Math.min(now(), ...unchecked.map((e) => e.basis))
  }
  /**
   * The same once it is this write's turn. What the page wrote meanwhile it knows of. Values that go by a name may
   * mean another row since, so those do not go by when the row was written.
   */
  const sinceOwn = (start: number, nodeId: string, parts: readonly Part[]) => {
    let from = start
    while (mine.has(from + 1)) from++
    const touched = parts.flatMap((p) => [...p.rows.filter((r) => !r.create).map((r) => r.rowId), ...p.deletes])
    const at = Math.min(...touched.map((id) => own.get(id) ?? 0))
    if (touched.length === 0 || at <= from) return from
    const plain = parts.every((part) =>
      shelf.shown().some(({ said }) => said && isTable(said, nodeId, part.table) && isPlain(said.columns, part)),
    )
    return plain ? at : from
  }

  return {
    inTurn,
    known(at, rowId) {
      // Whoever asks has its turn with the row, so an answer that is not being read again has what was written before.
      for (const { said, settled, question, basis } of shelf.shown()) {
        if (!said || !settled || question.asked.options.columns || !isTable(said, at.nodeId, at.table)) continue
        const row = said.rows.find((r) => r.rowId === rowId)
        if (row) return { cells: structuredClone(row.cells), basis }
      }
      return null
    },
    async write({ nodeId, parts, send, tables, from }) {
      const named = parts.map(withIds)
      const ids = [...new Set(named.flatMap((p) => [...p.rows.map((r) => r.rowId), ...p.deletes]))]
      const start = startOf(nodeId)
      const settle = shelf.pend(nodeId, (said, { options }) =>
        named.reduce(
          (shown, part) => (isTable(shown, nodeId, part.table) ? withPart(shown, options, part) : shown),
          said,
        ),
      )
      const work = () =>
        // 0: this page has read nothing yet, and finds out how things stand first.
        writeAtBasis((basis) => send(basis, named), from ?? (sinceOwn(start, nodeId, named) || undefined))
      try {
        const done = await (from === undefined ? inTurn(ids, work) : work())
        const { rev } = done
        settle(rev)
        if (rev !== null) {
          for (const p of named) {
            for (const { rowId } of p.rows) {
              own.delete(rowId)
              own.set(rowId, rev)
            }
            for (const id of p.deletes) own.delete(id)
          }
          mine.add(rev)
          forget(own)
          forget(mine)
          poll.wrote(nodeId, rev, tables(done.value))
        }
        return done
      } catch (e) {
        settle(null)
        // Whoever reads a row to change it does that again by itself.
        if (from === undefined && toAinaError(e).code === 'conflict') shelf.again(nodeId)
        throw e
      }
    },
  }
}
