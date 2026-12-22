import { afterEach, expect, test } from 'bun:test'
import type { Session } from '../core/actor'
import { Abort } from '../core/errors'
import { type NodeId, newId, type ProjectId, type Rev } from '../core/ids'
import { type NodeRow, nodesTable } from '../core/nodes'
import { eraseTable } from '../core/table'
import { queryIndex } from '../fts/index'
import { storeOf, type WriteHandle } from '../gate/gate'
import { logInvariantProblems } from '../testing/invariant'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'
import { commit, type WriteMeta } from './committer'

afterEach(cleanupTempDirs)

const meta = (action: string, extra: Partial<WriteMeta> = {}): WriteMeta => ({
  action,
  actor: { kind: 'human', userId: 'usr_test', name: 'test' },
  actorKey: 'user:usr_test',
  via: { kind: 'web' },
  reason: null,
  reasonIsClaim: false,
  taskId: null,
  model: null,
  dryRun: false,
  ...extra,
})

function writeHandle(w: World, session: Session, project: ProjectId): WriteHandle {
  const h = w.aina.gate.open(session, project, { mode: 'write', role: 'use' })
  if (!h.ok) throw new Error(h.error.code)
  return h.value
}

const node = (id: NodeId, title: string, extra: Partial<NodeRow> = {}) => ({
  id,
  parent_id: null,
  kind: 'doc',
  title,
  icon: null,
  pos: 'm',
  agent_hidden: 0 as const,
  deleted_at: null,
  ...extra,
})

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶')
  const project = await w.createProject(ann)
  w.grant(bob, project, 'use', ann)
  const a = newId.node()
  const b = newId.node()
  const h = writeHandle(w, ann.session, project)
  const created = commit(h, meta('seed'), 'unchecked', (tx) => {
    tx.put(nodesTable, node(a, '行程'))
    tx.put(nodesTable, node(b, '預算', { pos: 'n' }))
  })
  return { w, ann, bob, project, a, b, basis: created.receipt?.rev as Rev }
}

test('a put stamps the new clock value and lands in log.db with before and after', async () => {
  const { w, ann, project, a, basis } = await setup()
  const h = writeHandle(w, ann.session, project)
  const r = commit(h, meta('rename'), basis, (tx) => tx.put(nodesTable, { ...tx.node(a), title: '每日行程' }))
  expect(r.receipt?.rev).toBe((basis + 1) as Rev)
  expect(h.view().node(a)).toMatchObject({ title: '每日行程', _rev: basis + 1 })
  const logged = storeOf(h).log.all<{ before: string; after: string }>(
    "SELECT before, after FROM change_rows WHERE tbl = '_aina_nodes' AND rev = ?",
    [basis + 1],
  )
  expect(logged.map((l) => [JSON.parse(l.before).title, JSON.parse(l.after).title])).toEqual([['行程', '每日行程']])
  expect(logInvariantProblems(h, [eraseTable(nodesTable)])).toEqual([])
})

test('two identities changing different rows from the same basis both succeed', async () => {
  const { w, ann, bob, project, a, b, basis } = await setup()
  const first = commit(writeHandle(w, ann.session, project), meta('rename'), basis, (tx) =>
    tx.put(nodesTable, { ...tx.node(a), title: '小安改的' }),
  )
  const second = commit(writeHandle(w, bob.session, project), meta('rename'), basis, (tx) =>
    tx.put(nodesTable, { ...tx.node(b), title: '阿寶改的' }),
  )
  expect(first.receipt).not.toBeNull()
  expect(second.receipt).not.toBeNull()
})

test('the later writer of the same row is rejected and gets what the row holds now', async () => {
  const { w, ann, bob, project, a, basis } = await setup()
  commit(writeHandle(w, ann.session, project), meta('rename'), basis, (tx) =>
    tx.put(nodesTable, { ...tx.node(a), title: '小安改的' }),
  )
  const h = writeHandle(w, bob.session, project)
  let error: unknown
  try {
    commit(h, meta('rename'), basis, (tx) => tx.put(nodesTable, { ...tx.node(a), title: '阿寶改的' }))
  } catch (e) {
    error = e
  }
  expect(error).toBeInstanceOf(Abort)
  expect((error as Abort).error).toMatchObject({
    code: 'conflict',
    basis,
    rows: [{ table: '_aina_nodes', key: [a], rev: basis + 1, current: { title: '小安改的' } }],
  })
  expect(h.view().node(a).title).toBe('小安改的')
})

test('a row registered with depend() rejects the write when it changed since basis', async () => {
  const { w, ann, bob, project, a, b, basis } = await setup()
  commit(writeHandle(w, ann.session, project), meta('rename'), basis, (tx) =>
    tx.put(nodesTable, { ...tx.node(a), title: '動過了' }),
  )
  expect(() =>
    commit(writeHandle(w, bob.session, project), meta('rename'), basis, (tx) => {
      tx.depend(nodesTable, { id: a })
      tx.put(nodesTable, { ...tx.node(b), title: '依賴 a' })
    }),
  ).toThrow('conflict')
})

test('a write that changes nothing, or changes and restores a row, leaves no record and no new version', async () => {
  const { w, ann, project, a, basis } = await setup()
  const h = writeHandle(w, ann.session, project)
  const noop = commit(h, meta('noop'), basis, (tx) => tx.put(nodesTable, tx.node(a)))
  const roundTrip = commit(h, meta('round trip'), basis, (tx) => {
    tx.put(nodesTable, { ...tx.node(a), title: '暫時' })
    tx.put(nodesTable, { ...tx.node(a), title: '行程' })
  })
  expect(noop.receipt).toBeNull()
  expect(roundTrip.receipt).toBeNull()
  expect(h.view().basis()).toBe(basis)
  expect(h.view().node(a)._rev).toBe(basis)
})

test('a dry run reports the change and persists nothing', async () => {
  const { w, ann, project, a, basis } = await setup()
  const h = writeHandle(w, ann.session, project)
  const r = commit(h, meta('rename', { dryRun: true }), basis, (tx) =>
    tx.put(nodesTable, { ...tx.node(a), title: '試跑' }),
  )
  expect(r.receipt).toMatchObject({ dryRun: true, rows: [{ table: '_aina_nodes', key: [a], op: 'update' }] })
  expect(h.view().node(a).title).toBe('行程')
  expect(storeOf(h).log.get<{ n: number }>('SELECT count(*) AS n FROM changes WHERE action = ?', ['rename'])?.n).toBe(0)
})

test('an agent cannot write rows of a node it is not allowed to see', async () => {
  const { w, ann, project, basis } = await setup()
  const hidden = newId.node()
  commit(writeHandle(w, ann.session, project), meta('hide'), basis, (tx) =>
    tx.put(nodesTable, node(hidden, '私人', { agent_hidden: 1, pos: 'z' })),
  )
  const agent = w.agent(ann, 'Rakazo', { grants: [{ project, role: 'use' }] })
  const h = writeHandle(w, w.agentSession(agent), project)
  expect(() =>
    commit(h, meta('rename'), 'unchecked', (tx) =>
      tx.put(nodesTable, node(hidden, '偷改', { agent_hidden: 1, pos: 'z' })),
    ),
  ).toThrow('not_found')
  expect(() => h.view().node(hidden)).toThrow('not_found')
})

test('the search index changes in the same transaction as the row', async () => {
  const { w, ann, project, a, basis } = await setup()
  const h = writeHandle(w, ann.session, project)
  commit(h, meta('rename'), basis, (tx) => tx.put(nodesTable, { ...tx.node(a), title: '東京飯店清單' }))
  const db = storeOf(h).db
  expect(queryIndex(db, '飯店').map((hit) => hit.node)).toEqual([a])
  expect(queryIndex(db, '行程')).toEqual([])
})

test('draining the outbox twice never duplicates a record', async () => {
  const { w, ann, project, a, basis } = await setup()
  const h = writeHandle(w, ann.session, project)
  const store = storeOf(h)
  commit(h, meta('rename'), basis, (tx) => tx.put(nodesTable, { ...tx.node(a), title: '新標題' }))
  const record = store.log.get<{ id: string }>("SELECT id FROM changes WHERE action = 'rename'")
  const body = store.log.get<{ n: number }>('SELECT count(*) AS n FROM change_rows')?.n
  store.db.run('INSERT INTO _aina_outbox (change_id, rev, body) VALUES (?, ?, ?)', [
    record?.id ?? '',
    basis + 1,
    JSON.stringify({
      id: record?.id,
      kind: 'content',
      rev: basis + 1,
      at: '',
      actor: {},
      actorKey: 'x',
      via: {},
      action: 'rename',
      reason: null,
      reasonIsClaim: false,
      model: null,
      taskId: null,
      undoes: [],
      detail: null,
      rows: [{ table: '_aina_nodes', key: 'dup', node: null, before: null, after: null }],
    }),
  ])
  store.drain()
  expect(store.log.get<{ n: number }>('SELECT count(*) AS n FROM change_rows')?.n).toBe(body)
  expect(logInvariantProblems(h, [eraseTable(nodesTable)])).toEqual([])
})

test('every write path is held to the table rules: a raw delete of a node with children is rolled back', async () => {
  const { w, ann, project, a, b, basis } = await setup()
  const child = newId.node()
  const h = writeHandle(w, ann.session, project)
  commit(h, meta('seed'), basis, (tx) => tx.put(nodesTable, node(child, '子節點', { parent_id: a })))
  expect(() => commit(h, meta('raw delete'), 'unchecked', (tx) => tx.del(nodesTable, { id: a }))).toThrow('not_allowed')
  expect(() =>
    commit(h, meta('orphan'), 'unchecked', (tx) => tx.put(nodesTable, { ...tx.node(b), parent_id: newId.node() })),
  ).toThrow('not_allowed')
  expect(h.view().node(a).title).toBe('行程')
})

test('a parent chain that loops in stored data is reported as an error instead of hanging the process', async () => {
  const { w, ann, project, a, b } = await setup()
  const h = writeHandle(w, ann.session, project)
  storeOf(h).db.run('UPDATE _aina_nodes SET parent_id = ? WHERE id = ?', [b, a])
  storeOf(h).db.run('UPDATE _aina_nodes SET parent_id = ? WHERE id = ?', [a, b])
  const agent = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project, role: 'use' }] }))
  const http = await w.http(agent, 'history.list_changes', { projectId: project })
  expect(http).toEqual({
    status: 500,
    body: JSON.stringify({ ok: false, error: { code: 'internal', message: '伺服器發生錯誤' } }),
  })
  const mcp = await w.mcp(agent)
  expect(await mcp.call('list_changes', { projectId: project })).toMatchObject({ isError: true, text: http.body })
  await mcp.close()
})

test('a conflict never describes a row the writer may not see: depending on a hidden row is not_found', async () => {
  const { w, ann, project, a, b, basis } = await setup()
  commit(writeHandle(w, ann.session, project), meta('rename'), basis, (tx) =>
    tx.put(nodesTable, { ...tx.node(a), title: '薪資表', agent_hidden: 1 }),
  )
  const agent = w.agent(ann, 'Rakazo', { grants: [{ project, role: 'use' }] })
  const h = writeHandle(w, w.agentSession(agent), project)
  let error: unknown
  try {
    commit(h, meta('rename'), basis, (tx) => {
      tx.depend(nodesTable, { id: a })
      tx.put(nodesTable, { ...tx.node(b), title: '依賴 a' })
    })
  } catch (e) {
    error = e
  }
  expect((error as Abort).error.code).toBe('not_found')
  expect(JSON.stringify((error as Abort).error)).not.toContain('薪資')
})

test('a deleted row keeps the version it was deleted at, so writing it back from an older read is a conflict', async () => {
  const { w, ann, project, a, basis } = await setup()
  const h = writeHandle(w, ann.session, project)
  const row = h.view().node(a)
  commit(h, meta('undo create'), basis, (tx) => tx.del(nodesTable, { id: a }))
  expect(() => commit(h, meta('stale write'), basis, (tx) => tx.put(nodesTable, { ...row, title: '舊的' }))).toThrow(
    'conflict',
  )
  const fresh = h.view().basis()
  expect(commit(h, meta('fresh write'), fresh, (tx) => tx.put(nodesTable, row)).receipt?.rows).toEqual([
    { table: '_aina_nodes', key: [a], op: 'insert' },
  ])
})

test('a basis newer than the clock is invalid instead of never conflicting', async () => {
  const { w, ann, project, a } = await setup()
  const h = writeHandle(w, ann.session, project)
  expect(() =>
    commit(h, meta('rename'), Number.MAX_SAFE_INTEGER as Rev, (tx) =>
      tx.put(nodesTable, { ...tx.node(a), title: 'x' }),
    ),
  ).toThrow('invalid')
})

test('changedAt follows the last write that changed a row of the node, and a detail reaches the log', async () => {
  const { w, ann, project, a, b, basis } = await setup()
  const h = writeHandle(w, ann.session, project)
  expect(h.view().changedAt(a)).toBe(basis)
  const r = commit(h, meta('rename'), basis, (tx) => {
    tx.put(nodesTable, { ...tx.node(a), title: '每日行程' })
    tx.detail({ change: 'sheet', structure: [], cells: ['B3'], cellCount: 1 })
  })
  const rev = r.receipt?.rev as Rev
  expect(h.view().changedAt(a)).toBe(rev)
  expect(h.view().changedAt(b)).toBe(basis)
  const unchanged = commit(h, meta('rename'), rev, (tx) => tx.put(nodesTable, { ...tx.node(b) }))
  expect(unchanged.receipt).toBeNull()
  expect(h.view().changedAt(b)).toBe(basis)
  const logged = storeOf(h).log.get<{ detail: string }>('SELECT detail FROM changes WHERE rev = ?', [rev])
  expect(JSON.parse(logged?.detail ?? 'null')).toEqual({ change: 'sheet', structure: [], cells: ['B3'], cellCount: 1 })
})
