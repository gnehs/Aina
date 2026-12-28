/**
 * The tree is kept between requests. What is kept may never be seen by a reader it was not worked out for,
 * nor outlive a write, so every answer here is held against one from a connection that has kept nothing.
 */
import { afterEach, expect, test } from 'bun:test'
import { writeMetaFor } from '../actions/services'
import { commit, type WriteTx } from '../changes/committer'
import type { Visibility } from '../core/access'
import type { Session } from '../core/actor'
import type { AppScope } from '../core/apps'
import { Abort, RuleViolation } from '../core/errors'
import { type NodeId, newId, type ProjectId, type TableId } from '../core/ids'
import { type NodeRow, nodesTable } from '../core/nodes'
import { firstTableId } from '../kinds/database/ids'
import { dbRowsTable, dbTablesTable, rowDocsTable } from '../kinds/database/tables'
import { type Db, openDb } from '../store/sqlite'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'
import { storeOf } from './gate'
import { createView } from './view'

afterEach(cleanupTempDirs)

const everyone: Visibility = { hideAgentHidden: false, app: null, link: null }

/** All that a view says about which nodes there are. */
function told(db: Db, visibility: Visibility, ids: readonly NodeId[], alsoHidden?: ReadonlySet<string>) {
  const { view, reachable, unreachable } = createView(db, visibility, alsoHidden && { alsoHidden })
  return {
    nodes: view.nodes(),
    docs: ids.map((id) => view.rowDoc(id)),
    stored: ids.map((id) => view.storedNode(id)),
    reachable: ids.filter(reachable),
    unreachable: [...unreachable()].sort(),
  }
}

/** The same from a connection of its own, which has read nothing before. */
function afresh<T>(db: Db, read: (other: Db) => T): T {
  const other = openDb(db.path, 'readonly')
  try {
    return read(other)
  } finally {
    other.close()
  }
}

function open(w: World, session: Session, projectId: ProjectId) {
  const h = w.aina.gate.open(session, projectId, { mode: 'write', role: 'use' })
  if (!h.ok) throw new Error(h.error.code)
  return h.value
}

/** The same numbers every time for one seed. */
function dice(seed: number) {
  let s = seed
  return (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff
    return (s >> 8) % n
  }
}

test('whatever is written, tried out or refused, every reader sees what a fresh connection does', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const projectId = await w.createProject(ann)
  const database = await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', {
    ...{ projectId, basis: 0, parentId: null, kind: 'database', title: '書單' },
  })
  const { db } = storeOf(open(w, ann.session, projectId))
  const second = newId.table()
  const tables: TableId[] = [firstTableId(database.id), second]
  const rowIds = Array.from({ length: 6 }, (_, i) => `row_${i}`)
  const ids: NodeId[] = [database.id]
  const done = { written: 0, tried: 0, refused: 0 }

  const app: AppScope = {
    ...{ project: projectId, page: { id: database.id, title: '書單' }, files: false, preview: false },
    nodes: new Map([[database.id, 'write'] as const]),
  }
  const check = (at: string) => {
    const hidden = new Set<string>([database.id])
    const readers: [string, Visibility, ReadonlySet<string>?][] = [
      ['person', everyone],
      ['agent', { ...everyone, hideAgentHidden: true }],
      ['app', { ...everyone, hideAgentHidden: true, app }],
      ['link', { ...everyone, hideAgentHidden: true, link: { root: database.id, library: false } }],
      ['restore point', everyone, hidden],
      ['person again', everyone],
    ]
    for (const [name, visibility, alsoHidden] of readers) {
      const fresh = afresh(db, (other) => told(other, visibility, ids, alsoHidden))
      expect({ at, name, ...told(db, visibility, ids, alsoHidden) }).toEqual({ at, name, ...fresh })
    }
  }

  const rolls = dice(7)
  const any = <T>(list: readonly T[]): T => list[rolls(list.length)] as T
  const stamp = '2026-04-01T00:00:00.000Z'
  const stored = (id: NodeId) => db.get<NodeRow>('SELECT * FROM _aina_nodes WHERE id = ?', [id])
  const row = (row_id: string) =>
    db.get<{ table_id: string }>('SELECT * FROM _aina_db_rows WHERE node_id = ? AND row_id = ?', [database.id, row_id])
  const table = (table_id: TableId, deleted_at: string | null) => ({
    ...{ table_id, node_id: database.id, name: table_id, pos: table_id === second ? 'b' : 'a', deleted_at },
  })
  const putRow = (tx: WriteTx, row_id: string, table_id: TableId) =>
    tx.put(dbRowsTable, { node_id: database.id, table_id, row_id, pos: row_id, cells: '{}' })
  const newNode = (tx: WriteTx, parent_id: NodeId | null) => {
    const id = newId.node()
    ids.push(id)
    tx.put(nodesTable, {
      ...{ id, parent_id, kind: 'doc', title: id, icon: null, pos: id, agent_hidden: 0, deleted_at: null },
    })
    return id
  }
  /** All of these come back now and then, or nothing would be left to write to. */
  const lost = () =>
    db.all<{ id: NodeId }>('SELECT id FROM _aina_nodes WHERE deleted_at IS NOT NULL OR agent_hidden = 1')
  const there = () => [
    null,
    ...createView(db, everyone)
      .view.nodes()
      .map((n) => n.id as NodeId),
  ]
  const change = (tx: WriteTx, patch: (n: NodeRow) => Partial<NodeRow>) => {
    const n = stored(any(ids))
    if (n) tx.put(nodesTable, { ...n, ...patch(n) })
  }
  const steps: ((tx: WriteTx) => void)[] = [
    (tx) => newNode(tx, any(there())),
    (tx) => change(tx, () => ({ title: `第 ${rolls(1000)} 天` })),
    (tx) => change(tx, () => ({ parent_id: any([null, ...ids]) })),
    (tx) => change(tx, (n) => ({ agent_hidden: n.agent_hidden ? 0 : 1 })),
    (tx) => change(tx, (n) => ({ deleted_at: n.deleted_at ? null : stamp })),
    (tx) => tx.del(nodesTable, { id: any(ids) }),
    (tx) => {
      for (const { id } of lost()) {
        const n = stored(id)
        if (n) tx.put(nodesTable, { ...n, agent_hidden: 0, deleted_at: null })
      }
    },
    (tx) => putRow(tx, any(rowIds), any(tables)),
    (tx) => putRow(tx, any(rowIds), any(tables)),
    (tx) => tx.del(dbRowsTable, { node_id: database.id, row_id: any(rowIds) }),
    (tx) => tx.put(dbTablesTable, table(second, any([null, stamp]))),
    (tx) => {
      const row_id = any(rowIds)
      if (row(row_id)) tx.put(rowDocsTable, { node_id: database.id, row_id, doc_id: newNode(tx, database.id) })
    },
  ]
  const n = 400
  for (let i = 0; i < n; i++) {
    const session = rolls(4) === 0 ? agent : ann.session
    const dryRun = rolls(5) === 0
    const meta = { ...writeMetaFor(w.aina.aina, session, 'test.step', { reason: '整理' }), dryRun }
    const h = open(w, session, projectId)
    try {
      const { receipt } = commit(h, meta, 'unchecked', (tx) => {
        for (let k = rolls(3); k >= 0; k--) any(steps)(tx)
      })
      if (receipt) done[dryRun ? 'tried' : 'written']++
    } catch (e) {
      // A node put under itself is found on the way to the rules.
      const looped = e instanceof Error && e.message.startsWith('corrupt tree')
      if (!(e instanceof Abort || e instanceof RuleViolation || looped)) throw e
      done.refused++
    }
    check(`step ${i}`)
  }
  // The steps are of some use only while all three happen, and while rows have documents.
  expect(Math.min(done.written, done.tried, done.refused)).toBeGreaterThan(20)
  expect(afresh(db, (other) => createView(other, everyone).tree().stored.docs.size)).toBeGreaterThan(0)
  w.close()
})

type Tree = { basis: number; tree: { id: string; title: string }[] }

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const projectId = await w.createProject(ann)
  const read = (who: Session = ann.session) => w.ok<Tree>(who, 'projects.get', { projectId })
  const titles = async (who?: Session) => (await read(who)).tree.map((n) => n.title)
  const create = async (title: string) =>
    (
      await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', {
        ...{ projectId, basis: (await read()).basis, parentId: null, kind: 'doc', title },
      })
    ).id
  const rename = async (nodeId: NodeId, title: string, extra: object = {}) =>
    w.invoke(ann.session, 'tree.rename_node', { projectId, basis: (await read()).basis, nodeId, title, ...extra })
  return { w, ann, agent, projectId, read, titles, create, rename }
}

test('a node is gone for agents on the read after it was hidden, and people keep seeing it in between', async () => {
  const { w, ann, agent, projectId, titles, create } = await setup()
  await create('行程')
  const secret = await create('帳戶')
  for (let i = 0; i < 2; i++) {
    expect(await titles(agent)).toEqual(['行程', '帳戶'])
    expect(await titles()).toEqual(['行程', '帳戶'])
  }
  w.hide(ann, projectId, secret)
  for (let i = 0; i < 2; i++) {
    expect(await titles(agent)).toEqual(['行程'])
    expect(await titles()).toEqual(['行程', '帳戶'])
  }
  w.hide(ann, projectId, secret, false)
  expect(await titles(agent)).toEqual(['行程', '帳戶'])
  w.close()
})

test('a write that was only tried out, or refused, leaves the tree readers had', async () => {
  const { w, read, titles, create, rename } = await setup()
  const a = await create('行程')
  const { basis } = await read()
  expect(await rename(a, '試試看', { dry_run: true })).toMatchObject({ ok: true })
  expect(await titles()).toEqual(['行程'])
  await rename(a, '抵達京都')
  expect(await rename(a, '晚了一步', { basis })).toMatchObject({ ok: false, error: { code: 'conflict' } })
  expect(await titles()).toEqual(['抵達京都'])
  w.close()
})

test('the read after a rewind gives the tree of that point', async () => {
  const { w, ann, projectId, titles, create, rename } = await setup()
  const a = await create('行程')
  const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', {
    projectId,
    name: '出發前',
  })
  await rename(a, '抵達京都')
  await create('回程')
  expect(await titles()).toEqual(['抵達京都', '回程'])
  await w.ok(ann.session, 'timemachine.rewind', { projectId, pointId: point.id })
  expect(await titles()).toEqual(['行程'])
  w.close()
})

test('what one reader is given cannot be changed for the next', async () => {
  const { w, ann, projectId, create, titles } = await setup()
  const id = await create('行程')
  const view = open(w, ann.session, projectId).view()
  view.nodes().pop()
  const mine = view.node(id) as { title: string }
  expect(() => {
    mine.title = '別的'
  }).toThrow(TypeError)
  expect(await titles()).toEqual(['行程'])
  w.close()
})

test('through a link, some columns or one page of the rows are those of the whole rows', async () => {
  const { w, ann, projectId, read } = await setup()
  const { id } = await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', {
    ...{ projectId, basis: (await read()).basis, parentId: null, kind: 'database', title: '書單' },
  })
  const rows = Array.from({ length: 9 }, (_, i) => ({ cells: { 名稱: `第 ${i} 本書` } }))
  await w.ok(ann.session, 'database.write_rows', { projectId, basis: (await read()).basis, nodeId: id, rows })
  const h = w.aina.gate.open(ann.session, projectId, { mode: 'manage', role: 'owner' })
  if (!h.ok) throw new Error(h.error.code)
  const page = { by: 'pos', limit: 4, offset: 3 } as const
  const ids = (from: { row_id: string; _rev: number }[]) => from.map((r) => [r.row_id, r._rev])
  const shown = w.aina.gate.asLinked(h.value, { root: id, library: false })
  const own = h.value.view()
  expect(ids(shown.listOnly(dbRowsTable, id, ['row_id'], {}, page))).toEqual(
    ids(own.listOnly(dbRowsTable, id, ['row_id'], {}, page)),
  )
  expect(ids(shown.listOnly(dbRowsTable, id, ['row_id']))).toEqual(ids(own.list(dbRowsTable, { node_id: id })))

  const other = await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', {
    ...{ projectId, basis: (await read()).basis, parentId: null, kind: 'doc', title: '隨手記' },
  })
  const elsewhere = w.aina.gate.asLinked(h.value, { root: other.id, library: false })
  expect(() => elsewhere.listOnly(dbRowsTable, id, ['row_id'])).toThrow(Abort)
  expect(() => elsewhere.extentOf(dbRowsTable, id, { last: 'pos', texts: ['cells'] })).toThrow(Abort)
  w.close()
})
