/**
 * Univer is the oracle (decision 15-9): after each operation, the workbook the server rebuilds from
 * its tables must equal Univer's own state after running the same operation.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { Dimension } from '@univerjs/core'
import type { FUniver } from '@univerjs/core/facade'
import type { FWorkbook } from '@univerjs/sheets/facade'
import { buildTrip, diff, normalize, sheetWorld } from '../../testing/sheet'
import { cleanupTempDirs } from '../../testing/tmp'

afterEach(cleanupTempDirs)

type Op = { name: string; act: (book: FWorkbook, api: FUniver) => unknown }

const plan = (b: FWorkbook) => {
  const ws = b.getSheetByName('行程')
  if (!ws) throw new Error('no plan tab')
  return ws
}
const list = (b: FWorkbook) => {
  const ws = b.getSheetByName('清單')
  if (!ws) throw new Error('no list tab')
  return ws
}

const ops: Op[] = [
  { name: '1a 改一格的值 清單!D3', act: (b) => list(b).getRange('D3').setValue(20000) },
  { name: '1b 改一格的底色 行程!C10', act: (b) => plan(b).getRange('C10').setBackground('#FF0000') },
  { name: '1c 清除內容 行程!A20:A22', act: (b) => plan(b).getRange('A20:A22').clearContent() },
  { name: '2a 插入一列 行程 第10列前', act: (b) => plan(b).insertRowBefore(9) },
  { name: '2b 刪除一列 行程 第12列', act: (b) => plan(b).deleteRow(11) },
  { name: '2c 插入一欄 行程 F欄前', act: (b) => plan(b).insertColumnBefore(5) },
  { name: '2d 刪除一欄 行程 G欄', act: (b) => plan(b).deleteColumn(6) },
  { name: '3a 合併 B4:B8 上方插入', act: (b) => plan(b).insertRowBefore(3) },
  { name: '3b 合併 B4:B8 中間插入', act: (b) => plan(b).insertRowBefore(5) },
  { name: '3c 合併 B4:B8 下緣插入', act: (b) => plan(b).insertRowBefore(7) },
  { name: '3d 合併 B4:B8 正下方插入', act: (b) => plan(b).insertRowBefore(8) },
  { name: '3e 刪除合併的第一列', act: (b) => plan(b).deleteRow(3) },
  { name: '3f 取消合併', act: (b) => plan(b).getRange('A15:T30').breakApart() },
  { name: '4 插入一列 清單 第5列前（跨表參照、備註、下拉在下方）', act: (b) => list(b).insertRowBefore(4) },
  { name: '5 刪除有備註的列 清單 第7列', act: (b) => list(b).deleteRow(6) },
  {
    name: '6 移動列 清單 第3列到第6列前',
    act: (b) => list(b).moveRows(list(b).getRange(2, 0, 1, list(b).getMaxColumns()), 5),
  },
  {
    name: '7 移動欄 行程 C欄到 F欄前',
    act: (b) => plan(b).moveColumns(plan(b).getRange(0, 2, plan(b).getMaxRows(), 1), 5),
  },
  { name: '8 隱藏列和改列高', act: (b) => plan(b).hideRows(14, 2).setRowHeights(2, 3, 40) },
  { name: '9 凍結改變', act: (b) => plan(b).setFrozenRows(2) },
  { name: '10 分頁顏色和格線', act: (b) => list(b).setTabColor('#FF8800').setHiddenGridlines(true) },
  { name: '11 改分頁名', act: (b) => list(b).setName('花費清單') },
  { name: '12 新增分頁再刪掉', act: (b) => b.deleteSheet(b.insertSheet('暫存')) },
  { name: '13 對齊', act: (b) => plan(b).getRange('B1:K1').setHorizontalAlignment('center') },
  { name: '14 粗體', act: (b) => plan(b).getRange('A2:A5').setFontWeight('bold') },
  { name: '15 插入儲存格 下移', act: (b) => plan(b).getRange('C10').insertCells(Dimension.ROWS) },
  { name: '16 刪除儲存格 左移', act: (b) => plan(b).getRange('B12').deleteCells(Dimension.COLUMNS) },
  { name: '17 清除格式', act: (b) => plan(b).getRange('A2:A3').clearFormat() },
  {
    name: '18a 新增備註 行程!M2',
    act: (b) => plan(b).getRange('M2').setValue('看這裡').createOrUpdateNote({ note: '搬家', width: 100, height: 40 }),
  },
  {
    name: '18b 剪下 M2 貼到 N3（備註跟著格子走）',
    act: (_b, api) =>
      api.executeCommand('sheet.command.move-range', {
        fromRange: { startRow: 1, endRow: 1, startColumn: 12, endColumn: 12 },
        toRange: { startRow: 2, endRow: 2, startColumn: 13, endColumn: 13 },
      }),
  },
  { name: '19 自動填滿 A2:A3 到 A2:A8', act: (b) => plan(b).getRange('A2:A3').autoFill(plan(b).getRange('A2:A8')) },
  { name: '20 刪除欄 清單第一欄', act: (b) => b.getSheets()[1]?.deleteColumn(0) },
]

describe('the sheet the server rebuilds equals Univer after each operation', () => {
  test('building the trip fixture', async () => {
    const s = await sheetWorld()
    await buildTrip(s)
    const { engine } = await s.open()
    const fromServer = normalize(engine.book.save())
    engine.dispose()
    expect(Object.keys(fromServer).filter((k) => k.includes('!')).length).toBeGreaterThan(60)
    s.w.close()
  }, 60_000)

  test('each operation in sequence', async () => {
    const s = await sheetWorld()
    await buildTrip(s)
    const failures: string[] = []
    for (const op of ops) {
      const r = await s.step(op.act)
      if (r.outcome && !r.outcome.ok) {
        failures.push(`${op.name}: rejected ${JSON.stringify(r.outcome.error)}`)
        continue
      }
      if (!r.mutations.length) failures.push(`${op.name}: no mutations captured`)
      const bad = diff(normalize(r.expected), normalize(await s.rebuilt()))
      if (bad.length) failures.push(`${op.name}:\n  ${bad.slice(0, 12).join('\n  ')}`)
    }
    expect(failures).toEqual([])
    s.w.close()
  }, 120_000)
})
