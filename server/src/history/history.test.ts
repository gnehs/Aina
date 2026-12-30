import { afterEach, expect, test } from 'bun:test'
import { idPrefix } from '../core/ids'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

type Tree = { basis: number; tree: { id: string; parentId: string | null; title: string }[] }
type Change = {
  id: string
  action: string
  groupId: string
  undoes: string[]
  reason: string | null
  reasonIsClaim: boolean
}

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶')
  const projectId = await w.createProject(ann)
  w.grant(bob, projectId, 'use', ann)
  const read = () => w.ok<Tree>(ann.session, 'projects.get', { projectId })
  const titles = async () => (await read()).tree.map((n) => n.title)
  const changes = async () =>
    (await w.ok<{ changes: Change[] }>(ann.session, 'history.read_changes', { projectId })).changes
  const create = async (title: string, extra: object = {}) =>
    (
      await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
        projectId,
        basis: (await read()).basis,
        parentId: null,
        kind: 'doc',
        title,
        ...extra,
      })
    ).id
  return { w, ann, bob, projectId, read, titles, changes, create }
}

test('undoing one change puts its rows back and is recorded as an undo', async () => {
  const { w, ann, projectId, read, titles, changes, create } = await setup()
  const a = await create('第一天')
  await w.ok(ann.session, 'tree.rename_node', { projectId, basis: (await read()).basis, nodeId: a, title: '抵達京都' })
  const [rename] = await changes()
  expect(rename?.action).toBe('tree.rename_node')

  await w.ok(ann.session, 'history.undo', { projectId, changeId: rename?.id })
  expect(await titles()).toEqual(['第一天'])
  expect((await changes())[0]).toMatchObject({ action: 'history.undo', undoes: [rename?.id] })
  w.close()
})

test('undoing a task group reverts every change in it, and only those', async () => {
  const { w, ann, projectId, read, titles, changes, create } = await setup()
  await create('原本就有')
  const agent = w.agent(ann, 'Rakazo')
  const s = w.agentSession(agent)
  const meta = { reason: '整理行程', task_id: 'trip-1' }
  const made = await w.ok<{ id: string }>(s, 'tree.create_node', {
    projectId,
    basis: (await read()).basis,
    parentId: null,
    kind: 'doc',
    title: '新的一天',
    ...meta,
  })
  await w.ok(s, 'tree.rename_node', { projectId, basis: (await read()).basis, nodeId: made.id, title: '嵐山', ...meta })
  expect(await titles()).toEqual(['原本就有', '嵐山'])
  const [rename, made2] = await changes()
  expect(rename).toMatchObject({ reason: '整理行程', reasonIsClaim: true })
  expect(rename?.groupId).toStartWith('task:')
  expect(made2?.groupId).toBe(rename?.groupId)

  await w.ok(ann.session, 'history.undo', { projectId, groupId: rename?.groupId })
  expect(await titles()).toEqual(['原本就有'])
  w.close()
})

test('a target changed later is listed as a conflict and not overwritten until the user chooses', async () => {
  const { w, ann, bob, projectId, read, titles, changes, create } = await setup()
  const a = await create('第一天')
  const b = await create('第二天')
  await w.ok(ann.session, 'tree.rename_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: a,
    title: '小安改的',
    task_id: 'pass',
  })
  await w.ok(ann.session, 'tree.rename_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: b,
    title: '小安也改了',
    task_id: 'pass',
  })
  const [renameB, renameA] = await changes()
  const group = renameB?.groupId
  expect(renameA?.groupId).toBe(group)
  await w.ok(bob.session, 'tree.rename_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: a,
    title: '阿寶後來改的',
  })

  const first = await w.invoke(ann.session, 'history.undo', { projectId, groupId: group })
  expect(first).toMatchObject({
    ok: false,
    error: {
      code: 'undo_conflict',
      conflicts: [
        { table: '_aina_nodes', key: [a], expected: { title: '小安改的' }, current: { title: '阿寶後來改的' } },
      ],
    },
  })
  expect(await titles()).toEqual(['阿寶後來改的', '小安也改了'])

  await w.ok(ann.session, 'history.undo', {
    projectId,
    groupId: group,
    resolutions: [{ table: '_aina_nodes', key: [a], choice: 'keep' }],
  })
  expect(await titles()).toEqual(['阿寶後來改的', '第二天'])
  w.close()
})

test('choosing revert on a conflict overwrites it with the state before the undone change', async () => {
  const { w, ann, bob, projectId, read, titles, changes, create } = await setup()
  const a = await create('第一天')
  await w.ok(ann.session, 'tree.rename_node', { projectId, basis: (await read()).basis, nodeId: a, title: '小安改的' })
  const target = (await changes())[0]?.id
  await w.ok(bob.session, 'tree.rename_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: a,
    title: '阿寶後來改的',
  })
  await w.ok(ann.session, 'history.undo', {
    projectId,
    changeId: target,
    resolutions: [{ table: '_aina_nodes', key: [a], choice: 'revert' }],
  })
  expect(await titles()).toEqual(['第一天'])
  w.close()
})

test('undoing a move that would now put a node under its own descendant is a conflict, and the tree stays a tree', async () => {
  const { w, ann, bob, projectId, read, changes, create } = await setup()
  const p = await create('P')
  const x = await create('X', { parentId: p })
  await w.ok(ann.session, 'tree.move_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: x,
    parentId: null,
    afterId: null,
  })
  const move = (await changes())[0]
  await w.ok(bob.session, 'tree.move_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: p,
    parentId: x,
    afterId: null,
  })

  const r = await w.invoke(ann.session, 'history.undo', { projectId, changeId: move?.id })
  expect(r).toMatchObject({
    ok: false,
    error: {
      code: 'undo_conflict',
      conflicts: [{ table: '_aina_nodes', key: [x], rule: '不能把節點搬到它自己或它的子孫底下' }],
    },
  })
  const tree = (await read()).tree
  expect(tree.map((n) => [n.id, n.parentId])).toEqual([
    [x, null],
    [p, x],
  ])
  expect((await changes()).length).toBeGreaterThan(0)
  w.close()
})

test('undoing a create is a conflict while someone else has put a node under it', async () => {
  const { w, ann, bob, projectId, read, titles, changes, create } = await setup()
  const a = await create('A')
  const createA = (await changes())[0]
  await w.ok(bob.session, 'tree.create_node', {
    projectId,
    basis: (await read()).basis,
    parentId: a,
    kind: 'doc',
    title: '阿寶加的',
  })

  const r = await w.invoke(ann.session, 'history.undo', { projectId, changeId: createA?.id })
  expect(r).toMatchObject({
    ok: false,
    error: { code: 'undo_conflict', conflicts: [{ key: [a], rule: '這個節點底下還有其他節點，不能整個移除' }] },
  })
  expect(await titles()).toEqual(['A', '阿寶加的'])

  const forced = await w.invoke(ann.session, 'history.undo', {
    projectId,
    changeId: createA?.id,
    resolutions: [{ table: '_aina_nodes', key: [a], choice: 'revert' }],
  })
  expect(forced).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  expect(await titles()).toEqual(['A', '阿寶加的'])
  w.close()
})

test('undoing a group does not quietly revert what someone else did between two of its changes', async () => {
  const { w, ann, bob, projectId, read, changes, create } = await setup()
  const q = await create('Q')
  const x = await create('X')
  const agent = w.agent(ann, 'Rakazo')
  const s = w.agentSession(agent)
  const meta = { reason: '整理', task_id: 'tidy' }
  await w.ok(s, 'tree.rename_node', { projectId, basis: (await read()).basis, nodeId: x, title: 'X1', ...meta })
  await w.ok(bob.session, 'tree.move_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: x,
    parentId: q,
    afterId: null,
  })
  await w.ok(s, 'tree.rename_node', { projectId, basis: (await read()).basis, nodeId: x, title: 'X2', ...meta })
  const group = (await changes())[0]?.groupId

  const r = await w.invoke(ann.session, 'history.undo', { projectId, groupId: group })
  expect(r).toMatchObject({
    ok: false,
    error: {
      code: 'undo_conflict',
      conflicts: [{ key: [x], expected: { title: 'X1', parent_id: null }, current: { title: 'X1', parent_id: q } }],
    },
  })
  expect((await read()).tree.find((n) => n.id === x)).toMatchObject({ title: 'X2', parentId: q })

  await w.ok(ann.session, 'history.undo', {
    projectId,
    groupId: group,
    resolutions: [{ table: '_aina_nodes', key: [x], choice: 'keep' }],
  })
  expect((await read()).tree.find((n) => n.id === x)).toMatchObject({ title: 'X2', parentId: q })
  w.close()
})

test('an agent undoing a group that also touched a hidden node undoes only what it can see, and learns nothing about the rest', async () => {
  const { w, ann, bob, projectId, read, changes, create } = await setup()
  const open = await create('公開')
  const secret = await create('薪資表')
  const meta = { task_id: 'pass' }
  await w.ok(ann.session, 'tree.rename_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: open,
    title: '公開二',
    ...meta,
  })
  await w.ok(ann.session, 'tree.rename_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: secret,
    title: '薪資表二',
    ...meta,
  })
  w.hide(ann, projectId, secret)
  await w.ok(bob.session, 'tree.rename_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: secret,
    title: '裁員名單',
  })
  const group = (await changes()).find((c) => c.action === 'tree.rename_node' && c.groupId.startsWith('task:'))?.groupId

  const agent = w.agent(ann, 'Rakazo')
  const s = w.agentSession(agent)
  const http = await w.http(s, 'history.undo', { projectId, groupId: group, reason: '撤銷' })
  const mcp = await w.mcp(s)
  const viaMcp = await mcp.call('undo', { projectId, groupId: group, reason: '撤銷' })
  await mcp.close()
  for (const body of [http.body, viaMcp.text]) expect(body).not.toMatch(/薪資|裁員/)
  expect(http.status).toBe(200)
  const titles = (await read()).tree.map((n) => n.title)
  expect(titles).toEqual(['公開', '裁員名單'])
  w.close()
})

test('listing history with a limit counts only changes the caller can see', async () => {
  const { w, ann, projectId, read, create } = await setup()
  await create('公開')
  const secret = await create('私人')
  w.hide(ann, projectId, secret)
  await w.ok(ann.session, 'tree.rename_node', {
    projectId,
    basis: (await read()).basis,
    nodeId: secret,
    title: '私人二',
  })
  const agent = w.agent(ann, 'Rakazo')
  const latest = await w.ok<{ changes: { action: string }[] }>(w.agentSession(agent), 'history.list_changes', {
    projectId,
    limit: 1,
  })
  expect(latest.changes.map((c) => c.action)).toEqual(['tree.create_node'])
  w.close()
})

test('asking for the changes of a hidden node answers an agent like a node that does not exist', async () => {
  const { w, ann, projectId, read, changes, create } = await setup()
  const open = await create('公開')
  const secret = await create('私人')
  for (const nodeId of [open, secret]) {
    const { basis } = await read()
    await w.ok(ann.session, 'tree.rename_node', { projectId, basis, nodeId, title: '改過', task_id: 'both' })
  }
  const groupId = (await changes()).find((c) => c.action === 'tree.rename_node')?.groupId
  // One change that holds rows of both nodes.
  await w.ok(ann.session, 'history.undo', { projectId, groupId })
  w.hide(ann, projectId, secret)

  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const of = (session: typeof agent, nodeId: string) =>
    w.ok(session, 'history.list_changes', { projectId, row: { table: '_aina_nodes', key: [nodeId] } })
  expect(await of(agent, secret)).toEqual(await of(agent, `${idPrefix.node}01JEXAMPLE0000000000000000`))
  expect(await of(agent, open)).not.toEqual({ changes: [] })
  expect(await of(ann.session, secret)).not.toEqual({ changes: [] })
  w.close()
})

test('two agents using the same task_id get separate groups, so undoing one leaves the other', async () => {
  const { w, ann, projectId, read, titles, changes, create } = await setup()
  const a = await create('A')
  const b = await create('B')
  const one = w.agentSession(w.agent(ann, '甲'))
  const two = w.agentSession(w.agent(ann, '乙'))
  const meta = { reason: '整理', task_id: 'cleanup' }
  await w.ok(one, 'tree.rename_node', { projectId, basis: (await read()).basis, nodeId: a, title: '甲改的', ...meta })
  await w.ok(two, 'tree.rename_node', { projectId, basis: (await read()).basis, nodeId: b, title: '乙改的', ...meta })
  const [byTwo, byOne] = await changes()
  expect(byTwo?.groupId).not.toBe(byOne?.groupId)

  await w.ok(ann.session, 'history.undo', { projectId, groupId: byOne?.groupId })
  expect(await titles()).toEqual(['A', '乙改的'])
  w.close()
})

test('undoing an undo of a create brings the node back', async () => {
  const { w, ann, projectId, titles, changes, create } = await setup()
  await create('A')
  const made = (await changes())[0]
  await w.ok(ann.session, 'history.undo', { projectId, changeId: made?.id })
  expect(await titles()).toEqual([])
  const undone = (await changes())[0]
  expect(undone?.action).toBe('history.undo')
  await w.ok(ann.session, 'history.undo', { projectId, changeId: undone?.id })
  expect(await titles()).toEqual(['A'])
  w.close()
})

test('an agent deleting a folder takes hidden nodes along unseen; people see how many, and undo brings them back', async () => {
  const { w, ann, projectId, read, titles, create } = await setup()
  const folder = await create('公開資料夾')
  const plain = await create('另一個資料夾')
  const secret = await create('薪資SECRET', { parentId: folder })
  await create('明細SECRET', { parentId: secret })
  await create('看得到的子節點', { parentId: folder })
  w.hide(ann, projectId, secret)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const mcp = await w.mcp(agent)
  const strip = (s: string) =>
    s.replace(/(chg|nd)_[0-9A-Z]{26}/g, 'ID').replace(/"(at|rev|basis)":("[^"]*"|\d+)/g, '"$1":X')
  const del = async (nodeId: string) =>
    strip((await mcp.call('delete_node', { projectId, basis: (await read()).basis, nodeId, reason: '整理' })).text)
  expect(await del(folder)).toEqual(await del(plain))
  const log = JSON.parse((await mcp.call('list_changes', { projectId, limit: 2 })).text).value.changes as {
    detail?: unknown
  }[]
  await mcp.close()
  expect(log.map((c) => c.detail ?? null)).toEqual([null, null])
  expect(JSON.stringify(log)).not.toContain('SECRET')

  const people = (
    await w.ok<{ changes: { id: string; detail: unknown }[] }>(ann.session, 'history.read_changes', { projectId })
  ).changes
  expect(people.map((c) => c.detail).slice(0, 2)).toEqual([null, { change: 'hidden_along', nodes: 2 }])
  await w.ok(ann.session, 'history.undo', { projectId, changeId: people[1]?.id })
  expect(await titles()).toEqual(expect.arrayContaining(['公開資料夾', '薪資SECRET', '明細SECRET', '看得到的子節點']))
  w.close()
})

type Summary = {
  changes: { id: string; reason?: string; changed?: Record<string, number>; rows?: unknown[] }[]
  next?: string
  note?: string
}

test('an agent gets a line for each change, and the rows only of the one it asks about, cut to fit', async () => {
  const { w, ann, projectId, read, create } = await setup()
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const doc = await create('很長的文件', { kind: 'doc' })
  const long = '長'.repeat(30_000)
  await w.ok(agent, 'doc.insert_blocks', {
    projectId,
    nodeId: doc,
    basis: (await read()).basis,
    afterBlockId: null,
    markdown: long,
    reason: '寫很長',
  })
  const list = (input: object = {}) => w.ok<Summary>(agent, 'history.list_changes', { projectId, ...input })

  const listed = await list()
  const [written] = listed.changes
  expect(written).toMatchObject({ by: 'Rakazo', reason: '寫很長', nodes: [{ id: doc, title: '很長的文件' }] })
  expect(written?.rows).toBeUndefined()
  expect(JSON.stringify(listed).length).toBeLessThan(2_000)

  const one = await list({ changeId: written?.id })
  expect(JSON.stringify(one).length).toBeLessThan(5_000)
  expect(one.note).toContain('row')
  const [row] = (one.changes[0]?.rows ?? []) as { table: string; key: unknown[] }[]
  const whole = await list({ changeId: written?.id, row: { table: row?.table, key: row?.key } })
  expect(JSON.stringify(whole)).toContain(long)

  // What is listed is what `undo` takes.
  await w.ok(agent, 'history.undo', { projectId, changeId: written?.id, reason: '改回來' })
  w.close()
})

test('an answer of the history stops at its limit and says how to get the rest, with nothing left out', async () => {
  const { w, ann, projectId, read, create } = await setup()
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const doc = await create('文件', { kind: 'doc' })
  const paragraphs = Array.from({ length: 150 }, (_, i) => `第 ${i} 段 ${'字'.repeat(400)}`).join('\n\n')
  await w.ok(agent, 'doc.insert_blocks', {
    projectId,
    nodeId: doc,
    basis: (await read()).basis,
    afterBlockId: null,
    markdown: paragraphs,
    reason: '很多段',
  })
  for (let i = 0; i < 3; i++) await create(`第 ${i} 個`)
  const list = (input: object) => w.ok<Summary>(agent, 'history.list_changes', { projectId, ...input })

  const first = await list({ limit: 2 })
  const rest = await list({ limit: 500, cursor: first.next })
  expect([...first.changes, ...rest.changes].map((c) => c.id)).toEqual(
    (await list({ limit: 500 })).changes.map((c) => c.id),
  )

  const written = rest.changes.find((c) => c.reason === '很多段')
  let cursor: string | undefined
  let rows = 0
  do {
    const page = await list({ changeId: written?.id, cursor })
    expect(JSON.stringify(page).length).toBeLessThan(45_000)
    rows += page.changes.flatMap((c) => c.rows ?? []).length
    cursor = page.next
  } while (cursor)
  expect(rows).toBeGreaterThanOrEqual(150)
  expect(rows).toBe(Object.values(written?.changed ?? {}).reduce((a, b) => a + b, 0))
  w.close()
})

test('a page asks at once about the versions it shows, and hears only of those made since it was last looked at', async () => {
  const { w, ann, bob, projectId, read, changes, create } = await setup()
  await create('第一天')
  await create('第二天')
  await create('第三天')
  type Made = Change & { rev: number; at: string }
  const [third, second, first] = (await changes()) as Made[]
  if (!first || !second || !third) throw new Error('three changes')
  const ask = async (input: object) =>
    (await w.ok<{ changes: Made[] }>(ann.session, 'history.read_changes', { projectId, kind: 'content', ...input }))
      .changes
  const revs = [first.rev, third.rev]
  expect((await ask({ revs })).map((c) => c.id)).toEqual([third.id, first.id])
  expect((await ask({ revs, since: new Date(Date.parse(first.at) - 1).toISOString() })).length).toBe(2)
  expect(await ask({ revs, since: third.at })).toEqual([])
  expect(await ask({ revs: [(await read()).basis + 1] })).toEqual([])

  const eve = w.user('小艾')
  const asked = { projectId, revs }
  expect(await w.invoke(eve.session, 'history.read_changes', asked)).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  expect((await w.ok<{ changes: Made[] }>(bob.session, 'history.read_changes', asked)).changes.length).toBe(2)
  w.close()
})
