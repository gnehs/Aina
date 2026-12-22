import { afterEach, describe, expect, test } from 'bun:test'
import type { FUniver } from '@univerjs/core/facade'
import type { FWorkbook } from '@univerjs/sheets/facade'
import type { Outcome } from '../../core/errors'
import { type SheetWorld, sheetWorld } from '../../testing/sheet'
import { cleanupTempDirs } from '../../testing/tmp'
import type { WorkbookJson } from './snapshot'

afterEach(cleanupTempDirs)

const code = (o: Outcome<unknown> | null) => (o === null || o.ok ? 'ok' : o.error.code)
type Act = (book: FWorkbook, api: FUniver) => unknown

/** Two people's screens opened on the same version. */
async function screen(s: SheetWorld) {
  const { engine, basis } = await s.open()
  return {
    async send(act: Act) {
      const mutations = await engine.record(() => act(engine.book, engine.api))
      engine.dispose()
      return s.apply(mutations, basis)
    },
  }
}

/** 工作表1 has 「目標」 in A5; 第二張 is empty. */
async function twoTabs() {
  const s = await sheetWorld()
  await s.step((b) => {
    b.getActiveSheet().getRange('A5').setValue('目標')
    b.insertSheet('第二張')
  })
  return s
}
const first = (b: FWorkbook) => b.getSheets()[0] ?? b.getActiveSheet()
const second = (b: FWorkbook) => b.getSheets()[1] ?? b.getActiveSheet()

const formulas = async (s: SheetWorld) => {
  const book: WorkbookJson = (await s.load()).workbook
  return Object.values(book.sheets).flatMap((sheet) =>
    Object.values((sheet as { cellData: Record<string, Record<string, { f?: string }>> }).cellData).flatMap((row) =>
      Object.values(row).flatMap((c) => (c.f ? [c.f] : [])),
    ),
  )
}
const undo = (s: SheetWorld, o: Outcome<unknown> | null) =>
  s.w.invoke(s.ann.session, 'history.undo', {
    projectId: s.project,
    changeId: o?.ok ? o.change?.changeId : undefined,
  })

describe('a change of row order meets a formula its sender has not seen', () => {
  const formulasOf: [string, Act][] = [
    ['in the same tab', (b) => first(b).getRange('C10').setValue('=A5')],
    ['in another tab', (b) => second(b).getRange('A1').setValue('=工作表1!A5')],
    ['as a range that ends below it', (b) => second(b).getRange('A1').setValue('=SUM(工作表1!A1:B9)')],
    [
      'in a dropdown list',
      (b, api) =>
        first(b)
          .getRange('F1')
          .setDataValidation(api.newDataValidation().requireValueInRange(first(b).getRange('A4:A6')).build()),
    ],
  ]
  const changes: [string, Act][] = [
    ['insert', (b) => first(b).insertRowBefore(2)],
    ['delete', (b) => first(b).deleteRows(2, 1)],
    ['move', (b) => first(b).moveRows(first(b).getRange('A5:T5'), 1)],
  ]
  for (const [where, write] of formulasOf)
    for (const [name, change] of changes) {
      // Moving a row about inside a range changes nothing about what the range covers.
      if (name === 'move' && where.startsWith('as a range')) continue
      test(`${name}, a formula ${where}`, async () => {
        const s = await twoTabs()
        const ann = await screen(s)
        expect(code((await s.step(write)).outcome)).toBe('ok')
        expect(code(await ann.send(change))).toBe('conflict')
        // Made on what is there now, Univer rewrites the formula itself.
        expect(code((await s.step(change)).outcome)).toBe('ok')
        s.w.close()
      })
    }

  test('a renamed or deleted tab', async () => {
    for (const change of [(b) => first(b).setName('主表'), (b) => b.deleteSheet(first(b))] as Act[]) {
      const s = await twoTabs()
      const ann = await screen(s)
      await s.step((b) => second(b).getRange('A1').setValue('=工作表1!A5'))
      expect(code(await ann.send(change))).toBe('conflict')
      s.w.close()
    }
  })

  test('formulas it does not move leave it alone', async () => {
    const s = await twoTabs()
    const ann = await screen(s)
    await s.step((b) => {
      first(b).getRange('C1').setValue('=A1+SUM(B:B)')
      second(b).getRange('A1').setValue('=B7&"工作表1!A5"')
      second(b).getRange('A2').setValue('=工作表1!A2')
    })
    expect(code(await ann.send((b) => first(b).insertRowBefore(2)))).toBe('ok')
    expect(await formulas(s)).toEqual(['=A1+SUM(B:B)', '=B7&"工作表1!A5"', '=工作表1!A2'])
    s.w.close()
  })
})

describe('a formula written for an older order', () => {
  test('is refused when a tab it names changed since, by row, column or name', async () => {
    const changes: Act[] = [
      (b) => first(b).insertRowBefore(0),
      (b) => first(b).insertColumnBefore(0),
      (b) => first(b).setName('主表'),
    ]
    for (const change of changes) {
      const s = await twoTabs()
      const bob = await screen(s)
      await s.step(change)
      expect(code(await bob.send((b) => second(b).getRange('A1').setValue('=工作表1!A5')))).toBe('conflict')
      s.w.close()
    }
  })

  test('is written when the change was in a tab it does not name', async () => {
    const s = await twoTabs()
    const bob = await screen(s)
    await s.step((b) => first(b).insertRowBefore(0))
    expect(code(await bob.send((b) => second(b).getRange('A1').setValue('=B5')))).toBe('ok')
    s.w.close()
  })

  test('counts for cells filled down from it', async () => {
    const s = await twoTabs()
    await s.step((b) => second(b).getRange('A1').setValue('=工作表1!A5'))
    const bob = await screen(s)
    const ann = await screen(s)
    const filled = await bob.send((b) => second(b).getRange('A1').autoFill(second(b).getRange('A1:A4')))
    expect(code(filled)).toBe('ok')
    expect(code(await ann.send((b) => first(b).insertRowBefore(0)))).toBe('conflict')
    s.w.close()
  })
})

test('naming a range is refused, not dropped without a word', async () => {
  const s = await twoTabs()
  const r = await s.step((b) => b.insertDefinedName('總額', '工作表1!$A$1:$A$3'))
  expect(code(r.outcome)).toBe('invalid')
  s.w.close()
})

describe('undo', () => {
  test('of an insert is refused once someone wrote a formula in the new order', async () => {
    const s = await twoTabs()
    const insert = (await s.step((b) => first(b).insertRowBefore(0))).outcome
    await s.step((b) => second(b).getRange('A1').setValue('=工作表1!A6'))
    const r = await undo(s, insert)
    expect(code(r)).toBe('undo_conflict')
    expect(JSON.stringify(r)).toContain('引用「工作表1」的公式')
    s.w.close()
  })

  test('of an insert puts back the formulas the insert rewrote, and ignores ones it does not move', async () => {
    const s = await twoTabs()
    await s.step((b) => second(b).getRange('A1').setValue('=工作表1!A5'))
    const insert = (await s.step((b) => first(b).insertRowBefore(2))).outcome
    await s.step((b) => second(b).getRange('A2').setValue('=工作表1!A1'))
    expect(await formulas(s)).toEqual(['=工作表1!A6', '=工作表1!A1'])
    expect(code(await undo(s, insert))).toBe('ok')
    expect(await formulas(s)).toEqual(['=工作表1!A5', '=工作表1!A1'])
    s.w.close()
  })

  test('does not bring back a formula written for an older order', async () => {
    const s = await twoTabs()
    await s.step((b) => second(b).getRange('A1').setValue('=工作表1!A5'))
    const erase = (await s.step((b) => second(b).getRange('A1').setValue('別的'))).outcome
    await s.step((b) => first(b).insertRowBefore(0))
    expect(code(await undo(s, erase))).toBe('undo_conflict')
    s.w.close()
  })
})
