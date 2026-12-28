import { afterEach, describe, expect, test } from 'bun:test'
import { writeMetaFor } from '../../actions/services'
import { commit } from '../../changes/committer'
import type { Session } from '../../core/actor'
import type { Outcome } from '../../core/errors'
import { type NodeId, newId, type ProjectId } from '../../core/ids'
import { nodesTable } from '../../core/nodes'
import { maxRowDocs } from '../../core/row-docs'
import { inLanguage } from '../../core/speaking'
import { dataPaths } from '../../store/paths'
import { openDb } from '../../store/sqlite'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld, everyChange, type TestUser, type World } from '../../testing/world'
import { firstTableId } from './ids'
import { dbRowsTable, rowDocsTable } from './tables'

afterEach(cleanupTempDirs)

type Tree = {
  basis: number
  tree: { id: string; parentId: string | null; kind: string; title: string; row?: { id: string; tableId: string } }[]
}
type Query = { basis: number; rows: { rowId: string; docId?: string; cells: Record<string, unknown> }[] }

const value = <T>(r: Outcome<unknown>): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error))
  return r.value as T
}
const code = (r: Outcome<unknown>) => (r.ok ? 'ok' : r.error.code)
const said = (r: Outcome<unknown>) => (r.ok ? 'ok' : JSON.stringify(r.error))

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const tree = (who: Session = ann.session) => w.ok<Tree>(who, 'projects.get', { projectId, rowDocs: true })
  const basis = async () => (await tree()).basis
  const invoke = async (action: string, input: object, who: Session = ann.session) =>
    w.invoke(who, action, { projectId, basis: await basis(), reason: '整理', ...input })
  const ok = async <T = unknown>(action: string, input: object, who: Session = ann.session) =>
    value<T>(await invoke(action, input, who))
  const nodeId = (await ok<{ id: NodeId }>('tree.create_node', { parentId: null, kind: 'database', title: '書單' })).id
  const query = (who: Session = ann.session) => w.ok<Query>(who, 'database.query', { projectId, nodeId })
  const addRow = async (cells: Record<string, unknown> = { 名稱: '京都散步' }) =>
    (await ok<{ rows: { rowId: string }[] }>('database.write_rows', { nodeId, rows: [{ cells }] })).rows[0]?.rowId ?? ''
  const addDoc = async (rowId: string, markdown = '第一次讀的筆記', who: Session = ann.session) =>
    (await ok<{ docId: NodeId }>('database.add_doc', { nodeId, rowId, markdown }, who)).docId
  const titleOf = async (id: string, who: Session = ann.session) =>
    (await tree(who)).tree.find((n) => n.id === id)?.title
  const read = (id: string, who: Session = ann.session) => w.invoke(who, 'doc.read', { projectId, nodeId: id })
  const found = async (words: string, who: Session = ann.session) =>
    (await w.ok<{ hits: { nodeId: string }[] }>(who, 'search.query', { query: words })).hits.map((h) => h.nodeId)
  const lastChange = async () => (await everyChange(w, ann.session, projectId)).changes[0].id as string
  const undo = async (changeId: string) => w.invoke(ann.session, 'history.undo', { projectId, changeId })
  return {
    w,
    ann,
    agent,
    projectId,
    nodeId,
    ...{ tree, basis, invoke, ok, query, addRow, addDoc, titleOf, read, found, lastChange, undo },
  }
}

/** As many documents as a database takes, in one write, without going through the action that many times. */
function seed(w: World, owner: TestUser, projectId: ProjectId, nodeId: NodeId, count: number) {
  const opened = w.aina.gate.open(owner.session, projectId, { mode: 'write', role: 'use' })
  if (!opened.ok) throw new Error(opened.error.code)
  commit(opened.value, writeMetaFor(w.aina.aina, owner.session, 'test.seed', {}), 'unchecked', (tx) => {
    for (let i = 0; i < count; i++) {
      const rowId = `row_seed${i}`
      const id = newId.node()
      tx.put(dbRowsTable, { node_id: nodeId, table_id: firstTableId(nodeId), row_id: rowId, pos: rowId, cells: '{}' })
      tx.put(nodesTable, {
        ...{ id, parent_id: nodeId, kind: 'doc', title: rowId, icon: null, pos: rowId },
        ...{ agent_hidden: 0 as const, deleted_at: null },
      })
      tx.put(rowDocsTable, { node_id: nodeId, row_id: rowId, doc_id: id })
    }
  })
}

describe('a row’s document', () => {
  test('is an ordinary document under the database, named by the row, read and listed from both sides', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    expect((await t.query()).rows[0]).not.toHaveProperty('docId')
    const docId = await t.addDoc(rowId)
    expect((await t.query()).rows[0]?.docId).toBe(docId)
    const node = (await t.tree()).tree.find((n) => n.id === docId)
    expect(node).toMatchObject({ parentId: t.nodeId, kind: 'doc', title: '京都散步', row: { id: rowId } })
    expect(value<{ row: object }>(await t.read(docId)).row).toMatchObject({ databaseId: t.nodeId, rowId })
    expect(await t.found('第一次讀')).toEqual([docId])
    // The list agents get is of pages: a database with thousands of these would not fit in it.
    const { tree } = await t.w.ok<Tree>(t.agent, 'projects.get', { projectId: t.projectId })
    expect(tree.map((n) => n.id)).toEqual([t.nodeId])
    t.w.close()
  })

  test('a row has one, whoever asks first of two who read the same', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const at = { projectId: t.projectId, nodeId: t.nodeId, rowId, basis: await t.basis(), reason: '筆記' }
    const both = await Promise.all([
      t.w.invoke(t.ann.session, 'database.add_doc', { ...at, markdown: '甲' }),
      t.w.invoke(t.agent, 'database.add_doc', { ...at, markdown: '乙' }),
    ])
    expect(both.map(code).sort()).toEqual(['not_allowed', 'ok'])
    const docId = both.flatMap((r) => (r.ok ? [(r.value as { docId: string }).docId] : []))[0] ?? ''
    expect(said(both.find((r) => !r.ok) as Outcome<unknown>)).toContain(docId)
    expect((await t.tree()).tree.filter((n) => n.row)).toHaveLength(1)
    t.w.close()
  })

  test(`a database takes ${maxRowDocs}, and no more`, async () => {
    const t = await setup()
    seed(t.w, t.ann, t.projectId, t.nodeId, maxRowDocs)
    const rowId = await t.addRow()
    expect(said(await t.invoke('database.add_doc', { nodeId: t.nodeId, rowId }))).toContain(String(maxRowDocs))
    t.w.close()
  }, 120_000)

  test('nothing goes under it, and it is not moved', async () => {
    const t = await setup()
    const docId = await t.addDoc(await t.addRow())
    const under = await t.invoke('tree.create_node', { parentId: docId, kind: 'doc', title: '子頁' })
    expect(said(under)).toContain('資料列的內文底下')
    expect(said(await t.invoke('tree.move_node', { nodeId: docId, parentId: null, afterId: null }))).toContain(
      '不能搬走',
    )
    const page = (await t.ok<{ id: string }>('tree.create_node', { parentId: null, kind: 'doc', title: '頁' })).id
    expect(code(await t.invoke('tree.move_node', { nodeId: page, parentId: docId, afterId: null }))).toBe('not_allowed')
    t.w.close()
  })
})

describe('when it is there', () => {
  async function gone(t: Awaited<ReturnType<typeof setup>>, docId: string) {
    expect((await t.tree()).tree.map((n) => n.id)).not.toContain(docId)
    expect(code(await t.read(docId))).toBe('not_found')
    expect(await t.found('第一次讀')).toEqual([])
    expect(code(await t.invoke('doc.insert_blocks', { nodeId: docId, afterBlockId: null, markdown: '寫' }))).toBe(
      'not_found',
    )
    expect(code(await t.invoke('tree.restore_node', { nodeId: docId }))).not.toBe('ok')
  }
  async function back(t: Awaited<ReturnType<typeof setup>>, docId: string) {
    expect(value<{ markdown: string }>(await t.read(docId)).markdown).toContain('第一次讀的筆記')
    expect(await t.found('第一次讀')).toEqual([docId])
  }

  test('deleting the row hides it, and undoing that brings it back', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const docId = await t.addDoc(rowId)
    const before = await t.basis()
    await t.ok('database.write_rows', { nodeId: t.nodeId, deletes: [rowId] })
    await gone(t, docId)
    // The web asks whether the tree changed, and no node was written.
    const { trees } = await t.w.ok<{ trees: Record<string, number> }>(t.ann.session, 'projects.versions', {
      trees: [t.projectId],
    })
    expect(trees[t.projectId]).toBeGreaterThan(before)
    value(await t.undo(await t.lastChange()))
    await back(t, docId)
    t.w.close()
  })

  test('so does a table going to the trash, and coming back', async () => {
    const t = await setup()
    await t.ok('database.change_tables', { nodeId: t.nodeId, ops: [{ op: 'add', name: '另一張' }] })
    const tableId = firstTableId(t.nodeId)
    const [row] = (
      await t.ok<{ rows: { rowId: string }[] }>('database.write_rows', {
        nodeId: t.nodeId,
        table: tableId,
        rows: [{ cells: { 名稱: '京都散步' } }],
      })
    ).rows
    const docId = await t.addDoc(row?.rowId ?? '')
    await t.ok('database.change_tables', { nodeId: t.nodeId, ops: [{ op: 'delete', table: tableId }] })
    await gone(t, docId)
    value(await t.undo(await t.lastChange()))
    await back(t, docId)
    t.w.close()
  })

  test('so does the database going to the trash, and coming back', async () => {
    const t = await setup()
    const docId = await t.addDoc(await t.addRow())
    await t.ok('tree.delete_node', { nodeId: t.nodeId })
    expect(code(await t.read(docId))).toBe('not_found')
    expect(await t.found('第一次讀')).toEqual([])
    await t.ok('tree.restore_node', { nodeId: t.nodeId })
    await back(t, docId)
    t.w.close()
  })

  test('a database agents may not see hides it from them', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const docId = await t.addDoc(rowId)
    t.w.hide(t.ann, t.projectId, t.nodeId)
    expect(code(await t.read(docId, t.agent))).toBe('not_found')
    expect(await t.found('第一次讀', t.agent)).toEqual([])
    expect((await t.tree(t.agent)).tree).toEqual([])
    t.w.close()
  })

  test('deleting the document leaves the row, which can have another; the old one is then an ordinary one', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const old = await t.addDoc(rowId)
    await t.ok('tree.delete_node', { nodeId: old })
    expect((await t.query()).rows[0]).not.toHaveProperty('docId')
    const next = await t.addDoc(rowId, '重寫的')
    expect((await t.query()).rows[0]?.docId).toBe(next)
    await t.ok('tree.restore_node', { nodeId: old })
    expect(value<{ markdown: string }>(await t.read(old)).markdown).toContain('第一次讀')
    expect(value<{ row?: object }>(await t.read(old)).row).toBeUndefined()
    expect((await t.query()).rows[0]?.docId).toBe(next)
    t.w.close()
  })
})

describe('a body that came out from under its database', () => {
  test('is an ordinary document, and the row can have another', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const old = await t.addDoc(rowId)
    const point = await t.w.ok<{ id: string }>(t.ann.session, 'timemachine.create_restore_point', {
      projectId: t.projectId,
    })
    await t.ok('tree.delete_node', { nodeId: t.nodeId })
    // Its database is in the trash, so it comes back at the top level.
    await t.ok('timemachine.restore_node', { pointId: point.id, nodeId: old })
    await t.ok('tree.restore_node', { nodeId: t.nodeId })
    expect((await t.tree()).tree.find((n) => n.id === old)).toMatchObject({ parentId: null })
    expect((await t.query()).rows[0]).not.toHaveProperty('docId')
    const next = await t.addDoc(rowId, '重寫的')
    expect((await t.query()).rows[0]?.docId).toBe(next)
    expect(value<{ markdown: string }>(await t.read(old)).markdown).toContain('第一次讀')
    expect(value<{ row?: object }>(await t.read(old)).row).toBeUndefined()
    t.w.close()
  })
})

describe('a project from before rows had documents', () => {
  test('opens with what was under a database as it was, and its restore points read and restore', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const under = await t.ok<{ id: string }>('tree.create_node', { parentId: t.nodeId, kind: 'doc', title: '舊筆記' })
    await t.ok('doc.insert_blocks', { nodeId: under.id, afterBlockId: null, markdown: '原本的內容' })
    // The project's file as the version before left it.
    const file = dataPaths(t.w.dir).project(t.projectId).dataDb
    const db = openDb(file)
    db.exec(`DROP TABLE _aina_row_docs;
      DELETE FROM _aina_migrations WHERE set_name = 'project.database' AND version = 2`)
    db.close()
    const point = await t.w.ok<{ id: string }>(t.ann.session, 'timemachine.create_restore_point', {
      projectId: t.projectId,
    })

    t.w.reopen()
    const session = t.w.humanSession(t.ann.id)
    const node = (await t.tree(session)).tree.find((n) => n.id === under.id)
    expect(node).toMatchObject({ parentId: t.nodeId, title: '舊筆記' })
    expect(node?.row).toBeUndefined()
    const read = async () => value<{ markdown: string }>(await t.read(under.id, session)).markdown
    expect(await read()).toContain('原本的內容')
    expect((await t.query(session)).rows.map((r) => r.rowId)).toEqual([rowId])

    const at = { projectId: t.projectId, pointId: point.id }
    const then = await t.w.ok<{ tree: { id: string }[] }>(session, 'timemachine.tree_at', at)
    expect(then.tree.map((n) => n.id)).toContain(under.id)
    await t.ok('database.add_doc', { nodeId: t.nodeId, rowId }, session)
    await t.ok('database.write_rows', { nodeId: t.nodeId, deletes: [rowId] }, session)
    await t.ok('tree.delete_node', { nodeId: under.id }, session)
    await t.ok('timemachine.restore_node', { pointId: point.id, nodeId: t.nodeId }, session)
    await t.ok('timemachine.restore_node', { pointId: point.id, nodeId: under.id }, session)
    expect((await t.query(session)).rows.map((r) => r.rowId)).toEqual([rowId])
    expect(await read()).toContain('原本的內容')
    t.w.close()
  })
})

describe('what is on screen hears of it', () => {
  test('a document going to the trash is news of its database, for the apps that read its rows', async () => {
    const t = await setup()
    const docId = await t.addDoc(await t.addRow())
    const changedAt = async () =>
      (
        await t.w.ok<{ changedAt: Record<string, number> }>(t.ann.session, 'apps.versions', {
          ...{ projectId: t.projectId, nodeIds: [t.nodeId], ifThere: [] },
        })
      ).changedAt[t.nodeId] ?? 0
    const before = await changedAt()
    await t.ok('tree.delete_node', { nodeId: docId })
    expect(await changedAt()).toBeGreaterThan(before)
    t.w.close()
  })
})

describe('undo, rewind and restore lose nothing', () => {
  test('undoing the creation of a row someone has since written a document for is refused', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const made = await t.lastChange()
    const docId = await t.addDoc(rowId)
    const refused = await t.undo(made)
    expect(said(refused)).toContain('undo_conflict')
    expect(said(refused)).toContain('已經有內文')
    expect(value<{ markdown: string }>(await t.read(docId)).markdown).toContain('第一次讀')
    // Once it is deleted there is nothing in the way, and it stays in the history.
    await t.ok('tree.delete_node', { nodeId: docId })
    value(await t.undo(made))
    expect((await t.query()).rows).toEqual([])
    t.w.close()
  })

  test('undoing the making of a document takes it away, unless more was written in it since', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const docId = await t.addDoc(rowId)
    const made = await t.lastChange()
    value(await t.undo(made))
    expect(code(await t.read(docId))).toBe('not_found')
    expect((await t.query()).rows[0]).not.toHaveProperty('docId')
    // Redo, under the name the row has by now.
    const undone = await t.lastChange()
    await t.ok('database.write_rows', { nodeId: t.nodeId, rows: [{ rowId, cells: { 名稱: '奈良散步' } }] })
    value(await t.undo(undone))
    expect(await t.titleOf(docId)).toBe('奈良散步')

    const other = await t.addRow({ 名稱: '另一本' })
    const written = await t.addDoc(other)
    const creation = await t.lastChange()
    await t.ok('doc.insert_blocks', { nodeId: written, afterBlockId: null, markdown: '後來補的一段' }, t.agent)
    expect(said(await t.undo(creation))).toContain('undo_conflict')
    expect(value<{ markdown: string }>(await t.read(written)).markdown).toContain('後來補的一段')
    t.w.close()
  })

  test('rewinding takes the document and the link together', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const before = await t.w.ok<{ id: string }>(t.ann.session, 'timemachine.create_restore_point', {
      projectId: t.projectId,
    })
    const docId = await t.addDoc(rowId)
    const after = await t.w.ok<{ id: string }>(t.ann.session, 'timemachine.create_restore_point', {
      projectId: t.projectId,
    })
    await t.w.ok(t.ann.session, 'timemachine.rewind', { projectId: t.projectId, pointId: before.id })
    expect(code(await t.read(docId))).toBe('not_found')
    expect((await t.query()).rows[0]).not.toHaveProperty('docId')
    await t.w.ok(t.ann.session, 'timemachine.rewind', { projectId: t.projectId, pointId: after.id })
    expect((await t.query()).rows[0]?.docId).toBe(docId)
    t.w.close()
  })

  test('restoring the database puts its rows back and leaves documents and whose they are', async () => {
    const t = await setup()
    const kept = await t.addRow()
    const point = await t.w.ok<{ id: string }>(t.ann.session, 'timemachine.create_restore_point', {
      projectId: t.projectId,
    })
    const docId = await t.addDoc(kept)
    await t.ok('database.write_rows', { nodeId: t.nodeId, rows: [{ rowId: kept, cells: { 名稱: '改過的' } }] })
    const later = await t.addRow({ 名稱: '後來的' })
    const laterDoc = await t.addDoc(later, '後來那一列的筆記')
    await t.ok('timemachine.restore_node', { pointId: point.id, nodeId: t.nodeId })
    expect((await t.query()).rows.map((r) => r.docId)).toEqual([docId])
    expect(await t.titleOf(docId)).toBe('京都散步')
    // Its row is not in that point, so it is hidden with it, and comes back with it.
    expect(code(await t.read(laterDoc))).toBe('not_found')
    value(await t.undo(await t.lastChange()))
    expect(value<{ markdown: string }>(await t.read(laterDoc)).markdown).toContain('後來那一列')
    t.w.close()
  })
})

describe('the title is the first column', () => {
  test('from every path that writes it, undo included', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const docId = await t.addDoc(rowId)
    const tableId = firstTableId(t.nodeId)
    await t.ok('database.write_rows', { nodeId: t.nodeId, rows: [{ rowId, cells: { 名稱: '一' } }] })
    expect(await t.titleOf(docId)).toBe('一')
    const written = await t.lastChange()
    const { columns } = await t.w.ok<{ columns: { id: string }[] }>(t.ann.session, 'database.rows', {
      projectId: t.projectId,
      nodeId: t.nodeId,
      tableId,
    })
    const first = columns[0]?.id ?? ''
    await t.ok('database.save_rows', { nodeId: t.nodeId, table: tableId, rows: [{ rowId, cells: { [first]: '二' } }] })
    expect(await t.titleOf(docId)).toBe('二')
    await t.ok('database.write_tables', {
      nodeId: t.nodeId,
      writes: [{ table: tableId, rows: [{ rowId, cells: { 名稱: '三' } }] }],
    })
    expect(await t.titleOf(docId)).toBe('三')
    await t.ok('database.write_rows', { nodeId: t.nodeId, rows: [{ rowId, cells: { 名稱: null } }] })
    expect(await t.titleOf(docId)).toBe('未命名')
    // An undo of the first write meets the later ones in the row, not in the title.
    const refused = await t.undo(written)
    expect(said(refused)).not.toContain('_aina_nodes')
    value(await t.undo(await t.lastChange()))
    expect(await t.titleOf(docId)).toBe('三')
    t.w.close()
  })

  test('changing what the first column says, or which it is, renames the documents', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const docId = await t.addDoc(rowId)
    await t.ok('database.change_schema', {
      nodeId: t.nodeId,
      ops: [{ op: 'add', name: '作者', type: 'text' }],
    })
    await t.ok('database.write_rows', { nodeId: t.nodeId, rows: [{ rowId, cells: { 作者: '小安' } }] })
    await t.ok('database.change_schema', { nodeId: t.nodeId, ops: [{ op: 'move', column: '作者', after: null }] })
    expect(await t.titleOf(docId)).toBe('小安')
    await t.ok('database.change_schema', { nodeId: t.nodeId, ops: [{ op: 'delete', column: '作者' }], discard: true })
    expect(await t.titleOf(docId)).toBe('京都散步')
    t.w.close()
  })

  test('a title that says less than the cell is not written over it', async () => {
    const t = await setup()
    for (const long of ['甲'.repeat(300), '第一行\n第二行']) {
      const rowId = await t.addRow({ 名稱: long })
      const docId = await t.addDoc(rowId)
      const shown = (await t.titleOf(docId)) ?? ''
      expect(said(await t.invoke('tree.rename_node', { nodeId: docId, title: `${shown.slice(0, 20)}改` }))).toContain(
        '要在資料庫裡改',
      )
      expect((await t.query()).rows.find((r) => r.rowId === rowId)?.cells.名稱).toBe(long)
    }
    t.w.close()
  })

  test('the name of a blank row stays in the language it was given in, whoever writes next', async () => {
    const t = await setup()
    const rowId = await t.addRow({})
    const docId = await t.addDoc(rowId)
    expect(await t.titleOf(docId)).toBe('未命名')
    const columns = { nodeId: t.nodeId, ops: [{ op: 'add', name: '備註', type: 'text' }] }
    await inLanguage('en', () => t.ok('database.change_schema', columns))
    await inLanguage('en', () =>
      t.ok('database.write_rows', { nodeId: t.nodeId, rows: [{ rowId, cells: { 備註: 'a' } }] }),
    )
    expect(await t.titleOf(docId)).toBe('未命名')
    await t.ok('database.write_rows', { nodeId: t.nodeId, rows: [{ rowId, cells: { 名稱: '嵐山' } }] })
    expect(await t.titleOf(docId)).toBe('嵐山')
    t.w.close()
  })

  test('renaming the document writes the cell, and says why where that column is not one to type in', async () => {
    const t = await setup()
    const rowId = await t.addRow()
    const docId = await t.addDoc(rowId)
    await t.ok('tree.rename_node', { nodeId: docId, title: '嵐山' }, t.agent)
    expect((await t.query()).rows[0]?.cells).toMatchObject({ 名稱: '嵐山' })
    expect(await t.titleOf(docId)).toBe('嵐山')
    value(await t.undo(await t.lastChange()))
    expect((await t.query()).rows[0]?.cells).toMatchObject({ 名稱: '京都散步' })
    expect(await t.titleOf(docId)).toBe('京都散步')
    await t.ok('database.change_schema', { nodeId: t.nodeId, ops: [{ op: 'add', name: '評分', type: 'number' }] })
    await t.ok('database.change_schema', { nodeId: t.nodeId, ops: [{ op: 'move', column: '評分', after: null }] })
    expect(said(await t.invoke('tree.rename_node', { nodeId: docId, title: '清水寺' }))).toContain('評分')
    t.w.close()
  })
})
