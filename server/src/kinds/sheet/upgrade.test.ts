import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { openDb } from '../../store/sqlite'
import { sheetWorld } from '../../testing/sheet'
import { cleanupTempDirs } from '../../testing/tmp'
import type { WireMutation } from './wire'

afterEach(cleanupTempDirs)

const typed: WireMutation[] = [
  {
    id: 'sheet.mutation.set-range-values',
    params: { subUnitId: 'sheet1', cellValue: { 0: { 0: { v: '神戶' } } } },
    cells: [['sheet1', 0, 0, { v: '神戶' }]],
  },
]

test('a sheet made before sheets could be edited opens like a new one and takes what is typed', async () => {
  const s = await sheetWorld()
  const fresh = (await s.load()).workbook
  const db = openDb(join(s.w.dir, 'projects', s.project, 'data.db'))
  for (const t of ['tabs', 'layout', 'ids']) db.run(`DELETE FROM _aina_sheet_${t}`)
  db.run("DELETE FROM _aina_migrations WHERE set_name = 'project.sheet' AND version = 4")
  db.close()
  expect(await s.apply(typed, await s.basis())).toMatchObject({ ok: false })

  s.w.reopen()
  const { basis, workbook } = await s.load()
  expect(workbook).toEqual(fresh)
  expect(await s.apply(typed, basis)).toMatchObject({ ok: true })
  expect((await s.load()).workbook).toMatchObject({ sheets: { sheet1: { cellData: { 0: { 0: { v: '神戶' } } } } } })
  s.w.close()
})
