import { afterEach, describe, expect, test } from 'bun:test'
import { automationSession } from '../../auth/automation'
import { mintSession, type Session } from '../../core/actor'
import { scopeOf } from '../../core/apps'
import { type NodeId, newId, type ProjectId, type TriggerId } from '../../core/ids'
import { quickDb } from '../../testing/quick-db'
import { cleanupTempDirs, tempDir } from '../../testing/tmp'
import { createWorld, type WorldOptions } from '../../testing/world'

afterEach(cleanupTempDirs)

type Item = {
  rowId: string
  title: string
  start: string
  end?: string
  label?: string
  tableId: string
  column: string
}
type Project = {
  projectId: ProjectId
  basis: number
  unchanged?: true
  sources: { nodeId: string; tableId: string; title: string; table: string }[]
  events: Item[]
  addable?: { nodeId: string; tableId: string; title: string; table: string }[]
}
type Hidden = { projectId: ProjectId; nodeId: string | null }
type Listed = {
  events: Record<string, string>[]
  basis: Record<string, number>
  total: number
  truncated?: string
}

const april = { from: '2026-04-01', to: '2026-05-01' }

async function setup(options?: WorldOptions) {
  const w = createWorld(tempDir('aina-calendar'), options)
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const act = async <T>(action: string, input: Record<string, unknown>, p = projectId, who = ann.session) => {
    const { basis } = await w.ok<{ basis: number }>(who, 'projects.get', { projectId: p })
    return w.ok<T>(who, action, { projectId: p, basis, reason: '測試', ...input })
  }
  const node = async (kind: string, title: string, parentId: string | null = null, p = projectId) =>
    (await act<{ id: NodeId }>('tree.create_node', { parentId, kind, title }, p)).id
  const write = (nodeId: string, rows: Record<string, unknown>[], p = projectId, extra = {}) =>
    act<{ rowIds: string[] }>('database.write_rows', { nodeId, rows, ...extra }, p)
  /** A database with these rows, by name and day, on a calendar view. */
  const calendar = async (
    title: string,
    rows: Record<string, string> = {},
    { parentId = null as string | null, p = projectId } = {},
  ) => {
    const nodeId = await node('database', title, parentId, p)
    await act('database.change_view', { nodeId, change: { op: 'add', name: '月曆', type: 'calendar' } }, p)
    const cells = Object.entries(rows).map(([name, day]) => ({ cells: { 名稱: name, 日期: day } }))
    if (cells.length) await write(nodeId, cells, p)
    return nodeId
  }
  const events = async (input: object = {}, who: Session = ann.session) =>
    (await w.ok<{ projects: Project[] }>(who, 'calendar.events', { ...april, ...input })).projects
  const titles = async (input: object = {}, who: Session = ann.session) =>
    (await events(input, who)).flatMap((p) => p.events.map((e) => e.title))
  const list = (who: Session, input: object = {}) => w.ok<Listed>(who, 'calendar.list_events', { ...april, ...input })
  return { w, ann, projectId, act, node, write, calendar, events, titles, list }
}

/** Neither what was kept out nor how much of it there was. */
const silentAbout = (answer: unknown, ...secrets: string[]) => {
  for (const secret of secrets) expect(JSON.stringify(answer)).not.toContain(secret)
}

test('the events of every project a person can open, with where each is from, in order of start', async () => {
  const { w, ann, projectId, node, calendar, events, list, act } = await setup()
  const trip = await calendar('行程', { 晚餐: '2026-04-02T18:00', 出發: '2026-04-02', 回顧: '2026-05-02' })
  const other = await w.createProject(ann, '工作')
  await calendar('期限', { 報告: '2026-04-01' }, { p: other })
  const plain = await node('database', '帳本')
  await act('database.write_rows', { nodeId: plain, rows: [{ cells: { 名稱: '房租', 日期: '2026-04-03' } }] })

  const [first, second] = await events()
  expect(first).toMatchObject({
    projectId,
    sources: [{ nodeId: trip, title: '行程', table: '資料表 1' }],
    events: [{ title: '出發', start: '2026-04-02' }, { title: '晚餐' }],
  })
  expect(second).toMatchObject({ projectId: other, events: [{ title: '報告' }] })
  expect(first).not.toHaveProperty('addable')
  expect((await events({ projectId }))[0]?.addable).toEqual([
    { nodeId: plain, tableId: expect.any(String), title: '帳本', table: '資料表 1' },
  ])

  const listed = await list(ann.session)
  expect(listed.events.map((e) => [e.title, e.project, e.database, e.table, e.column])).toEqual([
    ['報告', '工作', '期限', '資料表 1', '日期'],
    ['出發', '旅行安排', '行程', '資料表 1', '日期'],
    ['晚餐', '旅行安排', '行程', '資料表 1', '日期'],
  ])
  expect(Object.keys(listed.basis).sort()).toEqual([projectId, other].sort())
  w.close()
})

test('a second date column is named beside its events, and list_events names every column', async () => {
  const { w, ann, node, act, write, events, list } = await setup()
  const nodeId = await node('database', '行程')
  await act('database.change_schema', { nodeId, ops: [{ op: 'add', name: '付款期限', type: 'date' }] })
  const add = (name: string, date: string) =>
    act('database.change_view', { nodeId, change: { op: 'add', name, type: 'calendar' }, config: { date } })
  await add('月曆', '日期')
  await add('付款', '付款期限')
  await write(nodeId, [{ cells: { 名稱: '嵐山小火車', 日期: '2026-04-12', 付款期限: '2026-04-09' } }])
  expect((await events())[0]?.events.map((e) => [e.start, e.label])).toEqual([
    ['2026-04-09', '付款期限'],
    ['2026-04-12', undefined],
  ])
  expect((await list(ann.session)).events.map((e) => [e.start, e.column])).toEqual([
    ['2026-04-09', '付款期限'],
    ['2026-04-12', '日期'],
  ])
  w.close()
})

describe('what a link stands for is looked up', () => {
  /** Visits to people, who are in a database of their own. */
  async function visits(config: object, order: Record<string, unknown>[] = []) {
    const x = await setup()
    const people = await x.node('database', '人')
    await x.write(people, [{ cells: { 名稱: '小王' } }, { cells: { 名稱: '小李' } }])
    const nodeId = await x.node('database', '拜訪')
    const add = { op: 'add', name: '對象', type: 'relation', database: '人' }
    await x.act('database.change_schema', { nodeId, ops: [add, ...order] })
    await x.act('database.change_view', { nodeId, change: { op: 'add', name: '月曆', type: 'calendar' }, config })
    await x.write(nodeId, [
      { cells: { 名稱: '看展', 對象: '小王', 日期: '2026-04-05' } },
      { cells: { 名稱: '吃飯', 對象: '小李', 日期: '2026-04-06' } },
    ])
    return { ...x, people }
  }

  test('for a filter, where the name is words', async () => {
    const { w, titles } = await visits({ filters: [{ column: '對象', op: 'contains', value: '王' }] })
    expect(await titles()).toEqual(['看展'])
    w.close()
  })

  test('for the name, where nothing is filtered, and not for an agent kept from what it links to', async () => {
    const { w, ann, projectId, people, titles, list } = await visits({}, [{ op: 'move', column: '對象', after: null }])
    expect(await titles()).toEqual(['小王', '小李'])
    const agent = w.agentSession(w.agent(ann, 'Rakazo'))
    expect((await list(agent)).events.map((e) => e.title)).toEqual(['小王', '小李'])
    w.hide(ann, projectId, people)
    const kept = await list(agent)
    expect(kept.total).toBe(2)
    silentAbout(kept, '小王', '小李')
    w.close()
  })
})

describe('what someone may not see is not there, and nothing counts it', () => {
  test('a project they have not joined answers like one that does not exist', async () => {
    const { w, projectId, calendar } = await setup()
    await calendar('行程', { 秘密會面: '2026-04-02' })
    const bob = w.user('阿寶')
    for (const action of ['calendar.events', 'calendar.list_events']) {
      const named = await w.invoke(bob.session, action, { ...april, projectId })
      expect(named).toEqual(await w.invoke(bob.session, action, { ...april, projectId: w.unknownProjectId() }))
      expect(named).toMatchObject({ ok: false, error: { code: 'not_found' } })
    }
    const all = await w.ok<{ projects: Project[] }>(bob.session, 'calendar.events', april)
    expect(all.projects.map((p) => p.projectId)).not.toContain(projectId)
    silentAbout(all, '秘密會面')
    expect(await w.ok<Listed>(bob.session, 'calendar.list_events', april)).toMatchObject({ events: [], total: 0 })
    w.close()
  })

  test('a project kept private from agents', async () => {
    const { w, ann, projectId, calendar, list } = await setup()
    await calendar('行程', { 秘密會面: '2026-04-02' })
    w.letAgents(ann, projectId, 'private')
    const agent = w.agentSession(w.agent(ann, 'Rakazo'))
    expect(await list(agent)).toMatchObject({ events: [], total: 0, basis: {} })
    expect(await w.invoke(agent, 'calendar.list_events', { ...april, projectId })).toMatchObject({
      error: { code: 'not_found' },
    })
    w.close()
  })

  test('a node hidden from agents, what is under it, what is in the trash and a deleted table', async () => {
    const { w, ann, projectId, act, node, calendar, titles, events, list } = await setup()
    await calendar('行程', { 看得到: '2026-04-01' })
    const hidden = await calendar('機密', { 藏起來的: '2026-04-02' })
    const folder = await node('doc', '機密資料夾')
    await calendar('裡面', { 底下的: '2026-04-03' }, { parentId: folder })
    const trashed = await calendar('舊的', { 垃圾桶裡: '2026-04-04' })
    await act('tree.delete_node', { nodeId: trashed })
    const two = await calendar('兩張', { 留著的: '2026-04-05' })
    const { tables } = await act<{ tables: { tableId: string }[] }>('database.change_tables', {
      nodeId: two,
      ops: [{ op: 'add', name: '刪掉的表' }],
    })
    const table = tables[1]?.tableId
    await act('database.change_view', { nodeId: two, table, change: { op: 'add', name: '月曆', type: 'calendar' } })
    await act('database.write_rows', { nodeId: two, table, rows: [{ cells: { 名稱: '表裡的', 日期: '2026-04-06' } }] })
    await act('database.change_tables', { nodeId: two, ops: [{ op: 'delete', table }] })
    w.hide(ann, projectId, hidden)
    w.hide(ann, projectId, folder)

    expect(await titles()).toEqual(['看得到', '藏起來的', '底下的', '留著的'])
    silentAbout(await events({ projectId }), '垃圾桶裡', '表裡的', '刪掉的表', '舊的')

    const agent = w.agentSession(w.agent(ann, 'Rakazo'))
    const listed = await list(agent)
    expect(listed.total).toBe(2)
    expect(listed.events.map((e) => e.title)).toEqual(['看得到', '留著的'])
    silentAbout(listed, '藏起來的', '底下的', '機密', '裡面', '垃圾桶裡', '表裡的')
    w.close()
  })

  test('drafts and archived projects are left out until they are named', async () => {
    const { w, ann, projectId, calendar, titles } = await setup()
    await calendar('行程', { 舊行程: '2026-04-02' })
    await w.ok(ann.session, 'projects.retire', { projectId })
    const agent = w.agent(ann, 'Rakazo')
    w.aina.aina.updateAgent(agent.id, { name: 'Rakazo', canCreateProjects: true, canBrowse: false })
    const session = w.agentSession(agent)
    const draft = await w.createProject(session, '草稿企劃')
    const nodeId = (
      await w.ok<{ id: string }>(session, 'tree.create_node', {
        ...{ projectId: draft, basis: 0, parentId: null, kind: 'database', title: '草稿行程', reason: '測試' },
      })
    ).id
    const basis = async () => (await w.ok<{ basis: number }>(session, 'projects.get', { projectId: draft })).basis
    await w.ok(session, 'database.change_view', {
      ...{ projectId: draft, basis: await basis(), nodeId, reason: '測試' },
      change: { op: 'add', name: '月曆', type: 'calendar' },
    })
    await w.ok(session, 'database.write_rows', {
      ...{ projectId: draft, basis: await basis(), nodeId, reason: '測試' },
      rows: [{ cells: { 名稱: '草稿的事', 日期: '2026-04-03' } }],
    })
    expect(await titles()).toEqual([])
    expect(await titles({ projectId })).toEqual(['舊行程'])
    expect(await titles({ projectId: draft })).toEqual(['草稿的事'])
    w.close()
  })

  test('calendar.events is for people: neither an agent nor an automation can ask', async () => {
    const { w, ann, projectId, calendar, titles } = await setup()
    await calendar('行程', { 出發: '2026-04-02' })
    const agent = w.agentSession(w.agent(ann, 'Rakazo'))
    const cron = automationSession({
      triggerId: 'trg_calendar' as TriggerId,
      projectId,
      source: 'cron',
      person: ann.id,
    })
    for (const who of [agent, cron])
      for (const input of [april, { ...april, projectId }])
        expect(await w.invoke(who, 'calendar.events', input)).toMatchObject({
          ok: false,
          error: { code: 'not_found' },
        })
    expect(await titles({ projectId })).toEqual(['出發'])
    w.close()
  })

  test('an app cannot ask, and neither can someone with a view link', async () => {
    const { w, ann, projectId, calendar } = await setup()
    const nodeId = await calendar('行程', { 秘密會面: '2026-04-02' })
    // An app that declared the database, and the files too.
    const app = mintSession(
      ann.session.actor,
      { kind: 'app', appId: nodeId },
      scopeOf(projectId, { id: nodeId, title: '看板' }, { read: [nodeId], write: [], files: true, sites: [] }, false),
    )
    for (const action of ['calendar.events', 'calendar.list_events']) {
      expect(await w.invoke(app, action, april)).toMatchObject({ ok: false, error: { code: 'not_found' } })
    }
    const { links } = await w.ok<{ links: { url: string }[] }>(ann.session, 'links.open', {
      projectId,
      nodeId,
      library: false,
    })
    const http = w.aina.http()
    const post = (path: string, body: object, headers: Record<string, string> = {}) =>
      http.request(`${w.aina.siteUrl()}${path}`, {
        method: 'POST',
        headers: { origin: w.aina.siteUrl(), 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      })
    const opened = await post('/api/shared/open', { secret: links[0]?.url.split('#')[1] })
    expect(opened.status).toBe(200)
    const { value } = (await opened.json()) as { value: { linkId: string } }
    const cookie = opened.headers.get('set-cookie')?.split(';')[0] ?? ''
    for (const action of ['calendar.events', 'calendar.list_events']) {
      const r = await post(`/api/shared/${value.linkId}/actions/${action}`, { ...april, projectId }, { cookie })
      expect(r.status).toBe(404)
      expect(await r.text()).not.toContain('秘密會面')
    }
    w.close()
  })
})

describe('what a person turns off on a calendar (calendar.show)', () => {
  async function choosing() {
    const world = await setup()
    const { w, ann, projectId } = world
    const off = async (input: object = {}, who: Session = ann.session) =>
      (await w.ok<{ hidden: Hidden[] }>(who, 'calendar.events', { ...april, ...input })).hidden
    const show = (shown: boolean, source: Partial<Hidden> & { overall?: boolean } = {}, who: Session = ann.session) =>
      w.invoke(who, 'calendar.show', { overall: true, projectId, nodeId: null, shown, ...source })
    return { ...world, off, show }
  }

  test('changes only what the person sees, and each calendar keeps its own', async () => {
    const { w, ann, projectId, calendar, titles, list, off, show } = await choosing()
    const nodeId = await calendar('行程', { 出發: '2026-04-02' })
    const bob = w.user('阿寶', { username: 'bob' })
    await w.ok(ann.session, 'members.add', { projectId, username: 'bob', role: 'view' })

    expect(await show(false)).toMatchObject({ ok: true })
    expect(await show(false)).toMatchObject({ ok: true })
    expect(await off()).toEqual([{ projectId, nodeId: null }])
    expect(await off({ projectId })).toEqual([])
    expect(await off({}, bob.session)).toEqual([])

    // Someone who may only look can still say what they do not want to see.
    expect(await show(false, { overall: false, nodeId }, bob.session)).toMatchObject({ ok: true })
    expect(await off({ projectId }, bob.session)).toEqual([{ projectId, nodeId }])
    expect(await off({}, bob.session)).toEqual([])
    expect(await off({ projectId })).toEqual([])

    // What is off is still answered, so turning it on shows at once; agents are not asked at all.
    expect(await titles()).toEqual(['出發'])
    const agent = w.agentSession(w.agent(ann, 'Rakazo'))
    expect((await list(agent)).events.map((e) => e.title)).toEqual(['出發'])

    expect(await show(true)).toMatchObject({ ok: true })
    expect(await show(true)).toMatchObject({ ok: true })
    expect(await off()).toEqual([])
    w.close()
  })

  test('is said with every answer, a project whose clock has not moved included', async () => {
    const { w, projectId, calendar, events, off, show } = await choosing()
    const nodeId = await calendar('行程', { 出發: '2026-04-02' })
    const [first] = await events()
    await show(false, { nodeId })
    const known = { [projectId]: first?.basis }
    expect(await events({ known })).toEqual([{ projectId, basis: first?.basis, unchanged: true }] as Project[])
    expect(await off({ known })).toEqual([{ projectId, nodeId }])
    w.close()
  })

  test('is not said of what the person cannot see any more, and is remembered for when they can', async () => {
    const { w, ann, projectId, act, calendar, off, show } = await choosing()
    const nodeId = await calendar('行程', { 出發: '2026-04-02' })
    const bob = w.user('阿寶', { username: 'bob' })
    await w.ok(ann.session, 'members.add', { projectId, username: 'bob', role: 'use' })
    await show(false, {}, bob.session)
    await show(false, { nodeId }, bob.session)
    const both = [
      { projectId, nodeId: null },
      { projectId, nodeId },
    ]
    expect(await off({}, bob.session)).toEqual(both)

    await w.ok(ann.session, 'members.remove', { projectId, userId: bob.id })
    expect(await off({}, bob.session)).toEqual([])
    silentAbout(await w.ok(bob.session, 'calendar.events', april), projectId, nodeId)
    await w.ok(ann.session, 'members.add', { projectId, username: 'bob', role: 'view' })
    expect(await off({}, bob.session)).toEqual(both)

    // In the trash it is nobody's to see, and it is off again when it comes back.
    await act('tree.delete_node', { nodeId })
    expect(await off({}, bob.session)).toEqual([{ projectId, nodeId: null }])
    await act('tree.restore_node', { nodeId })
    expect(await off({}, bob.session)).toEqual(both)

    // Kept from agents is not kept from people.
    w.hide(ann, projectId, nodeId)
    expect(await off({}, bob.session)).toEqual(both)
    w.close()
  })

  test('goes with the project when it is deleted for good', async () => {
    const { w, ann, projectId, calendar, show } = await choosing()
    const nodeId = await calendar('行程', { 出發: '2026-04-02' })
    await show(false)
    await show(false, { overall: false, nodeId })
    const kept = () => w.aina.aina.db.all('SELECT * FROM calendar_hidden')
    expect(kept()).toHaveLength(2)
    const { name } = w.aina.aina.project(projectId) ?? { name: '' }
    await w.ok(ann.session, 'projects.retire', { projectId })
    await w.ok(ann.session, 'projects.delete', { projectId, name })
    expect(kept()).toEqual([])
    w.close()
  })

  test('only a database of a project the person can see, and what is not there answers like what never was', async () => {
    const { w, projectId, act, node, calendar, show } = await choosing()
    const nodeId = await calendar('行程', { 出發: '2026-04-02' })
    const doc = await node('doc', '文件')
    const trashed = await calendar('舊的')
    await act('tree.delete_node', { nodeId: trashed })
    const bob = w.user('阿寶')
    const other = await w.createProject(bob, '別人的')
    const never = await show(false, { projectId: w.unknownProjectId() })
    expect(never).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(await show(false, { projectId: other })).toEqual(never)
    expect(await show(false, {}, bob.session)).toEqual(never)
    for (const wrong of [doc, trashed, newId.node()]) expect(await show(false, { nodeId: wrong })).toEqual(never)
    // Of another project of one's own.
    const own = await w.createProject(bob, '另一個')
    expect(await show(false, { projectId: own, nodeId }, bob.session)).toEqual(never)
    expect(await show(false, { overall: false })).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(w.aina.aina.db.all('SELECT * FROM calendar_hidden')).toEqual([])
    expect(projectId).not.toBe(other)
    w.close()
  })

  test('is for people: no agent, automation or app can change it', async () => {
    const { w, ann, projectId, calendar, show } = await choosing()
    const nodeId = await calendar('行程', { 出發: '2026-04-02' })
    const agent = w.agentSession(w.agent(ann, 'Rakazo'))
    const cron = automationSession({ triggerId: 'trg_show' as TriggerId, projectId, source: 'cron', person: ann.id })
    const app = mintSession(
      ann.session.actor,
      { kind: 'app', appId: nodeId },
      scopeOf(projectId, { id: nodeId, title: '看板' }, { read: [nodeId], write: [], files: true, sites: [] }, false),
    )
    for (const who of [agent, cron, app])
      expect(await show(false, {}, who)).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(w.aina.aina.db.all('SELECT * FROM calendar_hidden')).toEqual([])
    w.close()
  })
})

test('a project whose clock has not moved is not read again, and every kind of write moves it', async () => {
  const read: string[] = []
  const openDb: typeof quickDb = (...args) => {
    const db = quickDb(...args)
    const all = db.all.bind(db)
    return Object.assign(db, {
      all: <R>(sql: string, params?: Parameters<typeof all>[1]) => {
        read.push(sql)
        return all<R>(sql, params)
      },
    })
  }
  const { w, ann, projectId, calendar, events, write, act } = await setup({ openDb })
  const nodeId = await calendar('行程', { 出發: '2026-04-02' })
  const [first] = await events()
  const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId })
  let known = { [projectId]: first?.basis }
  expect(read.some((sql) => sql.includes('_aina_db_rows'))).toBe(true)
  read.length = 0
  expect(await events({ known })).toEqual([{ projectId, basis: first?.basis, unchanged: true }] as Project[])
  expect(read.filter((sql) => /_aina_(db_|nodes)/.test(sql))).toEqual([])

  const moves = async (change: () => Promise<unknown>) => {
    await change()
    const [now] = await events({ known })
    expect(now?.unchanged).toBeUndefined()
    known = { [projectId]: now?.basis }
    return now?.events.map((e) => e.title)
  }
  expect(await moves(() => write(nodeId, [{ cells: { 名稱: '回程', 日期: '2026-04-09' } }]))).toEqual(['出發', '回程'])
  expect(await moves(() => act('tree.rename_node', { nodeId, title: '旅程' }))).toHaveLength(2)
  const undo = async () => {
    const { changes } = await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', { projectId })
    await w.ok(ann.session, 'history.undo', { projectId, changeId: changes[0]?.id })
  }
  await moves(undo)
  expect(await moves(() => w.ok(ann.session, 'timemachine.rewind', { projectId, pointId: point.id }))).toEqual(['出發'])
  w.close()
})

test('nothing in the answer changes while the clock stands still', async () => {
  const { w, ann, projectId, calendar, events } = await setup()
  await calendar('行程', { 出發: '2026-04-02' })
  const bob = w.user('阿寶')
  w.grant(bob, projectId, 'use', ann)
  const before = await events({ projectId }, bob.session)
  await w.ok(ann.session, 'projects.rename', { projectId, name: '改名了' })
  await w.ok(ann.session, 'projects.set_icon', { projectId, icon: 'suitcase' })
  w.grant(bob, projectId, 'view', ann)
  await w.ok(ann.session, 'projects.retire', { projectId })
  const after = await events({ projectId }, bob.session)
  expect(after).toEqual(before)
  w.close()
})

test('an agent is given at most 200 events, told how many there are, and given the clocks of those listed', async () => {
  const { w, ann, projectId, calendar, write, list } = await setup()
  const nodeId = await calendar('行程')
  const hidden = await calendar('機密', { 藏起來的: '2026-04-01' })
  w.hide(ann, projectId, hidden)
  await write(
    nodeId,
    Array.from({ length: 201 }, (_, i) => ({ cells: { 名稱: `第 ${i} 站`, 日期: '2026-04-02' } })),
  )
  const other = await w.createProject(ann, '工作')
  await calendar('期限', { 報告: '2026-04-20' }, { p: other })
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const cut = await list(agent)
  expect([cut.events.length, cut.total]).toEqual([200, 202])
  expect(cut.truncated).toContain('202')
  expect(cut.truncated).toContain('query_table')
  expect(Object.keys(cut.basis)).toEqual([projectId])
  const whole = await list(agent, { from: '2026-04-03' })
  expect(whole).not.toHaveProperty('truncated')
  expect(whole.events.map((e) => e.title)).toEqual(['報告'])
  expect(Object.keys(whole.basis)).toEqual([other])
  w.close()
})

test('a range runs forward, is at most 400 days and is written as days', async () => {
  const { w, ann } = await setup()
  const refused = async (from: string, to: string) => {
    const r = await w.invoke(ann.session, 'calendar.events', { from, to })
    return r.ok ? 'ok' : r.error.code
  }
  expect(await refused('2026-04-01', '2027-05-06')).toBe('ok')
  expect(await refused('2026-04-01', '2027-05-07')).toBe('invalid')
  expect(await refused('2026-04-01', '2026-04-01')).toBe('invalid')
  expect(await refused('2026-05-01', '2026-04-01')).toBe('invalid')
  expect(await refused('2026-02-30', '2026-03-01')).toBe('invalid')
  expect(await refused('2026-04-01T09:00', '2026-05-01')).toBe('invalid')
  w.close()
})

test('what ends on the day it starts is moved whole with what list_events gave', async () => {
  const { w, ann, projectId, node, act, write, list } = await setup()
  const nodeId = await node('database', '行程')
  await act('database.change_schema', { nodeId, ops: [{ op: 'add', name: '回程', type: 'date' }] })
  await act('database.change_view', {
    nodeId,
    change: { op: 'add', name: '時間軸', type: 'timeline' },
    config: { end: '回程' },
  })
  await write(nodeId, [
    { cells: { 名稱: '整天', 日期: '2026-04-05', 回程: '2026-04-05' } },
    { cells: { 名稱: '有開始時間', 日期: '2026-04-05T10:00', 回程: '2026-04-05' } },
    { cells: { 名稱: '有結束時間', 日期: '2026-04-05', 回程: '2026-04-05T18:00' } },
  ])
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const { events, basis } = await list(agent)
  const moved = (date = '') => date.replace('2026-04-05', '2026-04-09')
  await w.ok(agent, 'database.write_rows', {
    ...{ projectId, nodeId, table: events[0]?.tableId, basis: basis[projectId], reason: '改期' },
    rows: events.map((e) => ({
      rowId: e.rowId,
      cells: { [e.column ?? '']: moved(e.start), ...(e.endColumn && { [e.endColumn]: moved(e.end) }) },
    })),
  })
  const { rows } = await w.ok<{ rows: { cells: Record<string, string> }[] }>(ann.session, 'database.query', {
    projectId,
    nodeId,
  })
  expect(rows.map((r) => r.cells)).toEqual([
    { 名稱: '整天', 日期: '2026-04-09', 回程: '2026-04-09' },
    { 名稱: '有開始時間', 日期: '2026-04-09T10:00', 回程: '2026-04-09' },
    { 名稱: '有結束時間', 日期: '2026-04-09', 回程: '2026-04-09T18:00' },
  ])
  w.close()
})

test('over MCP an agent makes a calendar, finds what is on it and moves it with what it was given', async () => {
  const { w, ann, projectId } = await setup()
  const mcp = await w.mcp(w.agentSession(w.agent(ann, 'Rakazo')))
  const call = async <T>(tool: string, args: Record<string, unknown>) => {
    const r = await mcp.call(tool, args)
    if (r.isError) throw new Error(r.text)
    return (JSON.parse(r.text) as { value: T }).value
  }
  const basis = async () => (await call<{ basis: number }>('get_project', { projectId })).basis
  const writing = async (tool: string, args: Record<string, unknown>) =>
    call<{ id: string }>(tool, { projectId, basis: await basis(), reason: '測試', ...args })
  const { id: nodeId } = await writing('create_node', { parentId: null, kind: 'database', title: '行程' })
  await writing('change_schema', { nodeId, ops: [{ op: 'add', name: '回程', type: 'date' }] })
  await writing('change_view', { nodeId, change: { op: 'add', name: '時間軸', type: 'timeline' } })
  await writing('write_rows', {
    nodeId,
    rows: [{ cells: { 名稱: '京都', 日期: '2026-04-03', 回程: '2026-04-05' } }],
  })

  const found = await call<Listed>('list_events', april)
  const [event] = found.events
  expect(event).toMatchObject({
    title: '京都',
    column: '日期',
    start: '2026-04-03',
    endColumn: '回程',
    end: '2026-04-05',
  })
  if (!event) throw new Error('no event')
  await call('write_rows', {
    ...{ projectId: event.projectId, nodeId: event.nodeId, table: event.tableId, reason: '改期' },
    basis: found.basis[event.projectId ?? ''],
    rows: [
      { rowId: event.rowId, cells: { [event.column ?? '']: '2026-04-10', [event.endColumn ?? '']: '2026-04-12' } },
    ],
  })
  expect((await call<Listed>('list_events', april)).events).toMatchObject([{ start: '2026-04-10', end: '2026-04-12' }])
  await mcp.close()
  w.close()
})
