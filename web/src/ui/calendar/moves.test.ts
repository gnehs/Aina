import { expect, test } from 'bun:test'
import type { Cells } from '../../../../server/src/kinds/database/model'
import type { NodeId, ProjectId } from '../../domain'
import { itemId, type Source } from './items'
import { type CellWrite, createMover, type Dropped, type Move } from './moves'

const source: Source = {
  projectId: 'prj_1' as ProjectId,
  nodeId: 'node_1' as NodeId,
  tableId: 't',
  title: '旅行',
  table: '資料表',
  views: [],
}
const id = itemId('t', 'r', 'day')

/** A table that is read only when the test says so. */
function world({ ready = false, cells = { day: '2026-04-01' } as Cells | null } = {}) {
  const table = {
    ...{ ready, missing: false, editable: true, cells, columns: ['day', 'end'] },
    ...{ writes: [] as CellWrite[][], undone: 0 },
  }
  let answer: (ok: boolean) => void = () => {}
  const dropped: Dropped[] = []
  let opens = 0
  const mover = createMover({
    table: () => ({
      ready: () => table.ready,
      missing: () => table.missing,
      editable: () => table.editable,
      has: (column) => table.columns.includes(column),
      open: () => {
        opens++
        return new Promise((resolve) => {
          answer = resolve
        })
      },
      row: () => table.cells,
      write: (_, writes) => {
        table.writes.push([...writes])
        return () => void table.undone++
      },
    }),
    dropped: (_, why) => dropped.push(why),
  })
  /** The read comes back: with the table, or with nothing. */
  const read = async (ok = true) => {
    if (ok) table.ready = true
    answer(ok)
    await Promise.resolve()
  }
  return { mover, table, dropped, read, opens: () => opens }
}

const move = (to: string, from = '2026-04-01', more: Partial<Move> = {}): Move => ({
  source,
  rowId: 'r',
  column: 'day',
  name: '清水寺',
  from: { start: from, end: null },
  to: { start: to, end: null },
  ...more,
})
const bar = (start: string, end: string) =>
  move(start, '2026-04-01', {
    endColumn: 'end',
    from: { start: '2026-04-01', end: '2026-04-03' },
    to: { start, end },
  })

test('a table that is read takes it at once, and it can be taken back', () => {
  const { mover, table, opens } = world({ ready: true })
  const back = mover.move(move('2026-04-08'))
  expect(table.writes).toEqual([[{ column: 'day', value: '2026-04-08', seen: '2026-04-01' }]])
  expect([mover.waiting().size, opens()]).toEqual([0, 0])
  back()
  expect(table.undone).toBe(1)
})

test('until it is read the item waits where it was put, and is written once it is', async () => {
  const { mover, table, read } = world()
  mover.move(move('2026-04-08'))
  expect(mover.waiting().get(id)?.to.start).toBe('2026-04-08')
  expect(table.writes).toEqual([])
  await read()
  expect(table.writes).toEqual([[{ column: 'day', value: '2026-04-08', seen: '2026-04-01' }]])
  expect(mover.waiting().size).toBe(0)
})

test('dragged twice while it waits, one write of what was seen first', async () => {
  const { mover, table, read, opens } = world()
  mover.move(move('2026-04-08'))
  mover.move(move('2026-04-09', '2026-04-08'))
  expect(opens()).toBe(1)
  await read()
  expect(table.writes).toEqual([[{ column: 'day', value: '2026-04-09', seen: '2026-04-01' }]])
})

test('dragged back, or taken back, before the table is read: nothing is written', async () => {
  const dragged = world()
  dragged.mover.move(move('2026-04-08'))
  dragged.mover.move(move('2026-04-01', '2026-04-08'))
  await dragged.read()
  const undone = world()
  undone.mover.move(move('2026-04-08'))()
  await undone.read()
  expect([dragged.table.writes, undone.table.writes]).toEqual([[], []])
  expect(dragged.mover.waiting().size + undone.mover.waiting().size).toBe(0)
})

test('a read that fails leaves it waiting, and it is tried again', async () => {
  const { mover, table, read } = world()
  mover.move(move('2026-04-08'))
  await read(false)
  expect(mover.waiting().get(id)?.unanswered).toBe(true)
  mover.retry()
  await read()
  expect(table.writes).toHaveLength(1)
})

test('one cell that someone else changed goes to the table, which puts it to the person', async () => {
  const { mover, table, read, dropped } = world({ cells: { day: '2026-04-05' } })
  mover.move(move('2026-04-08'))
  await read()
  expect(table.writes).toEqual([[{ column: 'day', value: '2026-04-08', seen: '2026-04-01' }]])
  expect(dropped).toEqual([])
})

test('both ends move together, and neither when someone else changed one of them', async () => {
  const same = world({ ready: true, cells: { day: '2026-04-01', end: '2026-04-03' } })
  same.mover.move(bar('2026-04-08', '2026-04-10'))
  expect(same.table.writes[0]?.map((w) => [w.column, w.value])).toEqual([
    ['day', '2026-04-08'],
    ['end', '2026-04-10'],
  ])
  const changed = world({ cells: { day: '2026-04-01', end: '2026-04-05' } })
  changed.mover.move(bar('2026-04-08', '2026-04-10'))
  await changed.read()
  expect([changed.table.writes, changed.dropped]).toEqual([[], ['changed']])
})

test('a table already read is read again before a row that differs is believed to', async () => {
  const { mover, table, read, dropped, opens } = world({ ready: true, cells: { day: '2026-03-30' } })
  mover.move(move('2026-04-08'))
  expect(opens()).toBe(1)
  table.cells = { day: '2026-04-01' }
  await read()
  expect([table.writes.length, dropped]).toEqual([1, []])
})

test('a row, column or table that went meanwhile, or the right to change it: said, and nothing written', async () => {
  const gone = world({ cells: null })
  gone.mover.move(move('2026-04-08'))
  await gone.read()
  const column = world()
  column.mover.move(move('2026-04-08'))
  column.table.columns = ['end']
  await column.read()
  const end = world({ cells: { day: '2026-04-01', end: '2026-04-03' } })
  end.mover.move(bar('2026-04-08', '2026-04-10'))
  end.table.columns = ['day']
  await end.read()
  const table = world()
  table.mover.move(move('2026-04-08'))
  table.table.missing = true
  await table.read()
  const locked = world()
  locked.mover.move(move('2026-04-08'))
  locked.table.editable = false
  await locked.read()
  expect(
    [gone, column, end, table, locked].map((w) => [w.dropped, w.table.writes.length, w.mover.waiting().size]),
  ).toEqual([
    [['gone'], 0, 0],
    [['column-gone'], 0, 0],
    [['column-gone'], 0, 0],
    [['table-gone'], 0, 0],
    [['read-only'], 0, 0],
  ])
})
