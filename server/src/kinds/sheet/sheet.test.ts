import { afterEach, describe, expect, test } from 'bun:test'
import type { Outcome } from '../../core/errors'
import { type SheetWorld, sheetWorld } from '../../testing/sheet'
import { cleanupTempDirs } from '../../testing/tmp'
import type { WireMutation } from './wire'

afterEach(cleanupTempDirs)

type Ok<T> = Extract<Outcome<T>, { ok: true }>
const okOf = <T>(o: Outcome<unknown> | null): Ok<T> => {
  if (!o?.ok) throw new Error(`expected ok, got ${JSON.stringify(o)}`)
  return o as Ok<T>
}

/** A1:A5 hold 1..5 and B1 sums them. */
async function seeded() {
  const s = await sheetWorld()
  okOf(
    (
      await s.step((b) => {
        const ws = b.getActiveSheet()
        ws.getRange('A1:A5').setValues([[1], [2], [3], [4], [5]])
        ws.getRange('B1').setValue('=SUM(A1:A5)')
      })
    ).outcome,
  )
  return s
}

const cellAt = async (s: SheetWorld, a1: string) => {
  const r = await s.w.ok<{ values: unknown[][]; formulas?: (string | null)[][] }>(s.ann.session, 'sheet.read', {
    projectId: s.project,
    nodeId: s.nodeId,
    range: a1,
  })
  return { value: r.values[0]?.[0] ?? null, formula: r.formulas?.[0]?.[0] ?? null }
}

const column = async (s: SheetWorld, range: string) =>
  (
    await s.w.ok<{ values: unknown[][] }>(s.ann.session, 'sheet.read', {
      projectId: s.project,
      nodeId: s.nodeId,
      range,
    })
  ).values.map((r) => r[0])

const changes = (s: SheetWorld) =>
  s.w.ok<{
    changes: {
      id: string
      action: string
      actor: { name: string }
      reason: string | null
      detail: { cells?: string[] } | null
    }[]
  }>(s.ann.session, 'history.list_changes', { projectId: s.project })

const undo = (s: SheetWorld, changeId: string) =>
  s.w.invoke(s.ann.session, 'history.undo', { projectId: s.project, changeId })

describe('a new sheet node', () => {
  test('starts with one empty tab, 1000 rows by 20 columns', async () => {
    const s = await sheetWorld()
    const r = await s.w.ok<{ tabs: { name: string; rows: number; columns: number; used: string | null }[] }>(
      s.ann.session,
      'sheet.read',
      { projectId: s.project, nodeId: s.nodeId },
    )
    expect(r.tabs).toEqual([expect.objectContaining({ name: '工作表1', rows: 1000, columns: 20, used: null })])
    s.w.close()
  })
})

describe('writes from the browser', () => {
  test('a batch is one change; content that did not change writes nothing', async () => {
    const s = await seeded()
    const again = await s.step((b) => b.getActiveSheet().getRange('A1').setValue(1))
    expect(okOf(again.outcome).change).toBeUndefined()
    const edit = await s.step((b) =>
      b
        .getActiveSheet()
        .getRange('A2:A3')
        .setValues([[20], [30]]),
    )
    expect(okOf(edit.outcome).change).toBeDefined()
    expect((await changes(s)).changes[0]?.detail?.cells).toEqual(['工作表1!A2', '工作表1!A3'])
    s.w.close()
  })

  test('two people editing different cells both land; the same cell conflicts', async () => {
    const s = await seeded()
    const bob = s.w.user('阿寶')
    s.w.grant(bob, s.project, 'use', s.ann)
    const a = await s.open()
    const b = await s.open(bob.session)
    const ma = await a.engine.record(() => a.engine.book.getActiveSheet().getRange('C1').setValue('安'))
    const mb = await b.engine.record(() => b.engine.book.getActiveSheet().getRange('C2').setValue('寶'))
    okOf(await s.apply(ma, a.basis))
    okOf(await s.apply(mb, b.basis, bob.session))
    const mb2 = await b.engine.record(() => b.engine.book.getActiveSheet().getRange('C1').setValue('寶寶'))
    const r = await s.apply(mb2, b.basis, bob.session)
    expect(r).toMatchObject({ ok: false, error: { code: 'conflict' } })
    a.engine.dispose()
    b.engine.dispose()
    expect(await column(s, 'C1:C2')).toEqual(['安', '寶'])
    s.w.close()
  })

  test('after someone inserts a row, a write by the old position is rejected', async () => {
    const s = await seeded()
    const stale = await s.open()
    okOf((await s.step((b) => b.getActiveSheet().insertRowBefore(0))).outcome)
    const m = await stale.engine.record(() => stale.engine.book.getActiveSheet().getRange('A3').setValue(99))
    stale.engine.dispose()
    expect(await s.apply(m, stale.basis)).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(await column(s, 'A1:A6')).toEqual([null, 1, 2, 3, 4, 5])
    s.w.close()
  })

  test('unknown mutations, positions outside the sheet and a readback that does not match are refused', async () => {
    const s = await seeded()
    const basis = await s.basis()
    const send = (m: WireMutation) => s.apply([m], basis)
    expect(await send({ id: 'sheet.mutation.something-new', params: {} })).toMatchObject({
      ok: false,
      error: { code: 'invalid', issues: [{ message: expect.stringContaining('something-new') }] },
    })
    expect(
      await send({
        id: 'sheet.mutation.set-range-values',
        params: { subUnitId: 'sheet1', cellValue: { 5000: { 0: { v: 1 } } } },
        cells: [['sheet1', 5000, 0, { v: 1 }]],
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(
      await send({
        id: 'sheet.mutation.set-range-values',
        params: { subUnitId: 'sheet1', cellValue: { 0: { 0: { v: 1 } } } },
        cells: [['sheet1', 7, 7, { v: 1 }]],
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(await column(s, 'A1:A1')).toEqual([1])
    s.w.close()
  })

  test('deleting rows deletes their cells, and undoing the delete brings them back', async () => {
    const s = await seeded()
    const del = okOf((await s.step((b) => b.getActiveSheet().deleteRows(1, 2))).outcome)
    expect(await column(s, 'A1:A3')).toEqual([1, 4, 5])
    expect(await cellAt(s, 'B1')).toEqual({ value: 10, formula: '=SUM(A1:A3)' })
    okOf(await undo(s, del.change?.changeId ?? ''))
    expect(await column(s, 'A1:A5')).toEqual([1, 2, 3, 4, 5])
    expect(await cellAt(s, 'B1')).toEqual({ value: 15, formula: '=SUM(A1:A5)' })
    s.w.close()
  })
})

describe('agents', () => {
  async function withAgent(role: 'use' | 'view' = 'use') {
    const s = await seeded()
    const agent = s.w.agentSession(s.w.agent(s.ann, 'Rakazo', { grants: [{ project: s.project, role }] }))
    return { s, agent }
  }

  test('read a range over MCP with values, formulas and headers', async () => {
    const { s, agent } = await withAgent()
    const mcp = await s.w.mcp(agent)
    const r = await mcp.call('read_sheet', { projectId: s.project, nodeId: s.nodeId, range: 'A1:B2' })
    await mcp.close()
    expect(r.isError).toBe(false)
    expect(JSON.parse(r.text)).toMatchObject({
      ok: true,
      value: {
        tab: '工作表1',
        range: 'A1:B2',
        values: [
          [1, 15],
          [2, null],
        ],
        formulas: [
          [null, '=SUM(A1:A5)'],
          [null, null],
        ],
      },
    })
    s.w.close()
  })

  test('write a value with a reason; formulas are recomputed and the log says which cell', async () => {
    const { s, agent } = await withAgent()
    const mcp = await s.w.mcp(agent)
    const r = await mcp.call('edit_sheet', {
      projectId: s.project,
      nodeId: s.nodeId,
      basis: await s.basis(),
      range: 'A3',
      values: [[30]],
      reason: '更新金額',
    })
    await mcp.close()
    expect(JSON.parse(r.text)).toMatchObject({ ok: true, value: { changed: ['工作表1!A3'], values: [[30]] } })
    expect(await cellAt(s, 'B1')).toEqual({ value: 42, formula: '=SUM(A1:A5)' })
    const last = (await changes(s)).changes[0]
    expect(last).toMatchObject({ actor: { name: 'Rakazo' }, reason: '更新金額', detail: { cells: ['工作表1!A3'] } })
    const own = await s.w.ok<{ changes: { detail: unknown }[] }>(agent, 'history.list_changes', {
      projectId: s.project,
    })
    expect(own.changes[0]?.detail).toEqual({ change: 'sheet', structure: [], cells: ['工作表1!A3'], cellCount: 1 })
    // The browser sees the computed value in what it loads.
    const loaded = await s.load()
    const sheet = loaded.workbook.sheets.sheet1 as { cellData: Record<number, Record<number, { v?: unknown }>> }
    expect(sheet.cellData[0]?.[1]?.v).toBe(42)
    s.w.close()
  })

  test('write a formula and get its value back', async () => {
    const { s, agent } = await withAgent()
    const r = await s.w.ok<{ values: unknown[][] }>(agent, 'sheet.edit_range', {
      projectId: s.project,
      nodeId: s.nodeId,
      basis: await s.basis(),
      range: 'C1:C2',
      values: [['=B1*2', '小計']].map((row) => [row[0]]).concat([['小計']]),
      reason: '加總',
    })
    expect(r.values).toEqual([[30], ['小計']])
    s.w.close()
  })

  test('insert a row; formula references shift', async () => {
    const { s, agent } = await withAgent()
    await s.w.ok(agent, 'sheet.edit_structure', {
      projectId: s.project,
      nodeId: s.nodeId,
      basis: await s.basis(),
      op: 'insert',
      at: '1',
      reason: '加標題列',
    })
    expect(await cellAt(s, 'B2')).toEqual({ value: 15, formula: '=SUM(A2:A6)' })
    s.w.close()
  })

  test('a values shape that does not match the range is explained', async () => {
    const { s, agent } = await withAgent()
    const r = await s.w.invoke(agent, 'sheet.edit_range', {
      projectId: s.project,
      nodeId: s.nodeId,
      basis: await s.basis(),
      range: 'A1:B2',
      values: [[1]],
      reason: '測試',
    })
    expect(r).toMatchObject({ ok: false, error: { code: 'invalid', issues: [{ path: 'values' }] } })
    s.w.close()
  })

  test('an agent with view only cannot write, and a hidden sheet answers like a missing one', async () => {
    const { s, agent } = await withAgent('view')
    const input = {
      projectId: s.project,
      nodeId: s.nodeId,
      basis: await s.basis(),
      range: 'A1',
      values: [[0]],
      reason: '測試',
    }
    expect((await s.w.invoke(agent, 'sheet.edit_range', input)).ok).toBe(false)
    const user = s.w.agentSession(s.w.agent(s.ann, 'Mika', { grants: [{ project: s.project, role: 'use' }] }))
    s.w.hide(s.ann, s.project, s.nodeId)
    const hidden = await s.w.invoke(user, 'sheet.read', { projectId: s.project, nodeId: s.nodeId, range: 'A1' })
    const missing = await s.w.invoke(user, 'sheet.read', {
      projectId: s.project,
      nodeId: s.w.unknownNodeId(),
      range: 'A1',
    })
    expect(hidden).toEqual(missing)
    const version = (nodeId: string) => s.w.invoke(user, 'sheet.version', { projectId: s.project, nodeId })
    expect(await version(s.nodeId)).toEqual(await version(s.w.unknownNodeId()))
    expect(await s.w.invoke(user, 'sheet.edit_range', { ...input, basis: await s.basis() })).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    })
    s.w.close()
  })
})

describe('a member with view', () => {
  test('reads the sheet, but cannot write it or read its history', async () => {
    const s = await seeded()
    const ben = s.w.user('小本')
    s.w.grant(ben, s.project, 'view', s.ann)
    const at = { projectId: s.project, nodeId: s.nodeId }
    const read = await s.w.ok<{ values: unknown[][] }>(ben.session, 'sheet.read', { ...at, range: 'A1:A2' })
    expect(read.values).toEqual([[1], [2]])
    expect((await s.load(ben.session)).workbook.sheets.sheet1).toBeDefined()
    expect((await s.w.invoke(ben.session, 'sheet.version', at)).ok).toBe(true)
    const write = { ...at, basis: await s.basis(), reason: null }
    const denied = { ok: false, error: { code: 'forbidden', need: 'use' } }
    expect(await s.w.invoke(ben.session, 'sheet.edit_range', { ...write, range: 'A1', values: [[0]] })).toMatchObject(
      denied,
    )
    expect(await s.w.invoke(ben.session, 'sheet.edit_structure', { ...write, op: 'insert', at: '1' })).toMatchObject(
      denied,
    )
    expect((await s.step((b) => b.getActiveSheet().getRange('A1').setValue(0), ben.session)).outcome).toMatchObject(
      denied,
    )
    expect(await s.w.invoke(ben.session, 'history.list_changes', { projectId: s.project })).toMatchObject(denied)
    expect(await column(s, 'A1:A2')).toEqual([1, 2])
    s.w.close()
  })
})

test('inserting a row does not refuse someone who changes only the tab color', async () => {
  const s = await sheetWorld()
  const mine = await s.open()
  await s.step((b) => b.getActiveSheet().insertRowBefore(0))
  const color = await mine.engine.record(() => mine.engine.book.getActiveSheet().setTabColor('#ff0000'))
  mine.engine.dispose()
  expect(await s.apply(color, mine.basis)).toMatchObject({ ok: true })
  s.w.close()
})

describe('one screen writing several times', () => {
  const cell = (row: number, col: number, v: string): WireMutation => ({
    id: 'sheet.mutation.set-range-values',
    params: { subUnitId: 'sheet1', cellValue: { [row]: { [col]: { v } } } },
    cells: [['sheet1', row, col, { v }]],
  })
  const id = '7b0c8f0e-6d5e-4a5f-9c39-0d6b0f6f2a11'
  type Applied = { rev: number; current: boolean }

  /** What a browser sends: its basis, what it wrote itself since, and which batch this is. */
  async function browser() {
    const s = await sheetWorld()
    const basis = await s.basis()
    const send = async (batch: number, own: number[], ...mutations: WireMutation[]) =>
      s.w.invoke(s.ann.session, 'sheet.apply', {
        projectId: s.project,
        nodeId: s.nodeId,
        basis,
        own,
        screen: { id, batch },
        mutations,
      })
    return { s, basis, send }
  }

  test('its own last write does not refuse its next one after someone wrote elsewhere', async () => {
    const { s, basis, send } = await browser()
    okOf(await s.apply([cell(8, 8, '別人')], basis))
    const one = okOf<Applied>(await send(1, [], cell(0, 0, '一'))).value
    expect(one.current).toBe(false)
    expect(okOf<Applied>(await send(2, [one.rev], cell(0, 0, '二'))).value.current).toBe(false)
    expect((await cellAt(s, 'A1')).value).toBe('二')
    s.w.close()
  })

  test('someone else’s write on top of its own still refuses it', async () => {
    const { s, send } = await browser()
    const one = okOf<Applied>(await send(1, [], cell(0, 0, '一'))).value
    okOf(await s.apply([cell(0, 0, '別人')], await s.basis()))
    expect(await send(2, [one.rev], cell(0, 0, '二'))).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect((await cellAt(s, 'A1')).value).toBe('別人')
    s.w.close()
  })

  test('a batch sent again after its answer was lost is written once and answers the same', async () => {
    const { s, basis, send } = await browser()
    okOf(await s.apply([cell(8, 8, '別人')], basis))
    const first = okOf<Applied>(await send(1, [], cell(0, 0, '一')))
    const again = okOf<Applied>(await send(1, [], cell(0, 0, '一')))
    expect(again.value).toEqual(first.value)
    expect(again.change).toBeUndefined()
    expect((await changes(s)).changes.filter((c) => c.action === 'sheet.apply')).toHaveLength(2)
    s.w.close()
  })
})

describe('history and undo on a sheet', () => {
  test('undo one cell edit', async () => {
    const s = await seeded()
    const edit = okOf((await s.step((b) => b.getActiveSheet().getRange('A2').setValue(200))).outcome)
    okOf(await undo(s, edit.change?.changeId ?? ''))
    expect(await column(s, 'A1:A3')).toEqual([1, 2, 3])
    s.w.close()
  })

  test('undo an inserted row after someone edited a cell below it: their value stays in its cell', async () => {
    const s = await seeded()
    const insert = okOf((await s.step((b) => b.getActiveSheet().insertRowBefore(1))).outcome)
    // A5 is now the old A4.
    okOf((await s.step((b) => b.getActiveSheet().getRange('A5').setValue(400))).outcome)
    okOf(await undo(s, insert.change?.changeId ?? ''))
    expect(await column(s, 'A1:A5')).toEqual([1, 2, 3, 400, 5])
    expect(await cellAt(s, 'B1')).toEqual({ value: 411, formula: '=SUM(A1:A5)' })
    s.w.close()
  })

  test('undo an inserted row someone has written into is a conflict', async () => {
    const s = await seeded()
    const insert = okOf((await s.step((b) => b.getActiveSheet().insertRowBefore(1))).outcome)
    okOf((await s.step((b) => b.getActiveSheet().getRange('A2').setValue('新的'))).outcome)
    const r = await undo(s, insert.change?.changeId ?? '')
    expect(r).toMatchObject({ ok: false, error: { code: 'undo_conflict' } })
    expect(await column(s, 'A1:A3')).toEqual([1, '新的', 2])
    s.w.close()
  })

  test('a row height left by an undone insert never shows up on a row inserted later', async () => {
    const s = await seeded()
    const insert = okOf((await s.step((b) => b.getActiveSheet().insertRowBefore(1))).outcome)
    okOf((await s.step((b) => b.getActiveSheet().hideRows(1, 1))).outcome)
    okOf(await undo(s, insert.change?.changeId ?? ''))
    okOf((await s.step((b) => b.getActiveSheet().insertRowBefore(500))).outcome)
    const sheet = (await s.load()).workbook.sheets.sheet1 as { rowData: Record<string, unknown> }
    expect(sheet.rowData[500]).toBeUndefined()
    expect(sheet.rowData).toEqual({})
    s.w.close()
  })

  test('rewinding restores the sheet, and a basis read before the rewind cannot write', async () => {
    const s = await seeded()
    const point = await s.w.ok<{ id: string }>(s.ann.session, 'timemachine.create_restore_point', {
      projectId: s.project,
    })
    okOf((await s.step((b) => b.getActiveSheet().insertRowBefore(0))).outcome)
    okOf((await s.step((b) => b.getActiveSheet().getRange('A1').setValue('標題'))).outcome)
    const stale = await s.open()
    const before = (
      await s.w.ok<{ version: number }>(s.ann.session, 'sheet.version', { projectId: s.project, nodeId: s.nodeId })
    ).version
    await s.w.ok(s.ann.session, 'timemachine.rewind', { projectId: s.project, pointId: point.id })
    expect(await column(s, 'A1:A5')).toEqual([1, 2, 3, 4, 5])
    const after = (
      await s.w.ok<{ version: number }>(s.ann.session, 'sheet.version', { projectId: s.project, nodeId: s.nodeId })
    ).version
    expect(after).toBeGreaterThan(before)
    const m = await stale.engine.record(() => stale.engine.book.getActiveSheet().getRange('C1').setValue('舊的'))
    stale.engine.dispose()
    expect(await s.apply(m, stale.basis)).toMatchObject({ ok: false, error: { code: 'conflict' } })
    s.w.close()
  })
})
