import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { openDb } from '../../store/sqlite'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'

afterEach(cleanupTempDirs)

type Table = { basis: number; columns: unknown[]; config: unknown; rows: { cells: unknown }[] }

test('databases made before databases worked, in the trash too, open like a new one and take rows', async () => {
  const w = createWorld()
  const { session } = w.user('小安')
  const projectId = await w.createProject(session)
  const basis = async () => (await w.ok<{ basis: number }>(session, 'projects.get', { projectId })).basis
  const make = async (title: string) =>
    (
      await w.ok<{ id: string }>(session, 'tree.create_node', {
        projectId,
        basis: await basis(),
        parentId: null,
        kind: 'database',
        title,
      })
    ).id
  const read = (nodeId: string) => w.ok<Table>(session, 'database.rows', { projectId, nodeId })
  const write = async (nodeId: string) =>
    w.invoke(session, 'database.write_rows', {
      projectId,
      nodeId,
      basis: await basis(),
      rows: [{ create: true, cells: { 名稱: '清水寺', 日期: '2026-04-01' } }],
    })
  const [open, trashed] = [await make('景點'), await make('舊的')]
  const fresh = await read(open)
  await w.ok(session, 'tree.delete_node', { projectId, basis: await basis(), nodeId: trashed })

  const db = openDb(join(w.dir, 'projects', projectId, 'data.db'))
  for (const t of ['columns', 'views']) db.run(`DELETE FROM _aina_db_${t}`)
  db.run("DELETE FROM _aina_migrations WHERE set_name = 'project.database' AND version = 2")
  db.close()
  expect(await write(open)).toMatchObject({ ok: false })

  w.reopen()
  await w.ok(session, 'tree.restore_node', { projectId, basis: await basis(), nodeId: trashed })
  for (const nodeId of [open, trashed]) {
    expect(await read(nodeId)).toMatchObject({ columns: fresh.columns, config: fresh.config })
    expect(await write(nodeId)).toMatchObject({ ok: true })
    expect((await read(nodeId)).rows).toMatchObject([{ cells: { col_name: '清水寺', col_date: '2026-04-01' } }])
  }
  w.close()
})
