import { afterEach, describe, expect, test } from 'bun:test'
import ICAL from 'ical.js'
import { mintSession, type Session } from '../../core/actor'
import { scopeOf } from '../../core/apps'
import { instantIn } from '../../core/ics'
import type { NodeId, ProjectId } from '../../core/ids'
import { cleanupTempDirs, tempDir } from '../../testing/tmp'
import { createWorld, type TestUser, type World, type WorldOptions } from '../../testing/world'
import { FEED_EVENTS } from './calendar-feed'

afterEach(cleanupTempDirs)

const site = 'http://localhost:3000'
const now = () => new Date('2026-04-15T04:00:00Z')

type Feed = {
  apple: string
  other: string
  limit: number
  tables: { projectId: ProjectId; tableId: string; title: string; columns: Column[] }[]
}
type Column = { id: string; name: string; included: boolean }

async function setup(options: WorldOptions = {}) {
  const w = createWorld(tempDir('aina-feed'), { now, ...options })
  const ann = w.user('小安')
  const projectId = await w.createProject(ann, '京都旅行')
  const act = async <T>(action: string, input: Record<string, unknown>, p = projectId, who = ann.session) => {
    const { basis } = await w.ok<{ basis: number }>(who, 'projects.get', { projectId: p })
    return w.ok<T>(who, action, { projectId: p, basis, reason: '測試', ...input })
  }
  const node = async (kind: string, title: string, p = projectId) =>
    (await act<{ id: NodeId }>('tree.create_node', { parentId: null, kind, title }, p)).id
  const write = (nodeId: string, rows: Record<string, unknown>[], p = projectId) =>
    act<{ rowIds: string[] }>('database.write_rows', { nodeId, rows, addOptions: true }, p)
  /** A database on a timeline, by 日期 to 結束. */
  const calendar = async (title: string, rows: Record<string, unknown>[] = [], p = projectId) => {
    const nodeId = await node('database', title, p)
    await act(
      'database.change_schema',
      {
        nodeId,
        ops: [
          { op: 'add', name: '結束', type: 'date' },
          { op: 'add', name: '備註', type: 'text' },
          { op: 'add', name: '票券', type: 'file' },
        ],
      },
      p,
    )
    await act(
      'database.change_view',
      { nodeId, change: { op: 'add', name: '時間軸', type: 'timeline' }, config: { date: '日期', end: '結束' } },
      p,
    )
    if (rows.length)
      await write(
        nodeId,
        rows.map((cells) => ({ cells })),
        p,
      )
    return nodeId
  }
  const feed = async (action: string, input: object = {}, who: Session = ann.session) =>
    (await w.ok<{ feed: Feed | null }>(who, action, input)).feed as Feed
  const app = w.aina.http()
  const fetch = (path: string, init: RequestInit = {}) => app.request(`${site}${path}`, init)
  return { w, ann, projectId, act, node, write, calendar, feed, fetch }
}

const person = (w: World, who: TestUser, timezone: string, language: 'en' | null = null) =>
  w.aina.aina.updateProfile(who.id, { name: '小安', timezone, language })

/** As another program reads it. */
function events(file: string) {
  const calendar = new ICAL.Component(ICAL.parse(file))
  return calendar.getAllSubcomponents('vevent').map((event) => {
    const value = (name: string) => event.getFirstPropertyValue(name)
    return {
      uid: String(value('uid')),
      summary: String(value('summary')),
      description: String(value('description') ?? ''),
      url: String(value('url')),
      start: String(value('dtstart')),
      end: value('dtend') === null ? undefined : String(value('dtend')),
    }
  })
}
const summaries = async (res: Response) => events(await res.text()).map((e) => e.summary)
const everything = async (res: Response) => ({
  status: res.status,
  headers: Object.fromEntries(res.headers),
  body: await res.text(),
})

describe('what is in it', () => {
  test('all-day, timed, over days and years, as filled in or in UTC', async () => {
    const { w, ann, calendar, feed, fetch } = await setup()
    person(w, ann, 'Asia/Taipei')
    await calendar('行程', [
      { 名稱: '整天', 日期: '2026-04-02' },
      { 名稱: '跨日', 日期: '2026-04-03', 結束: '2026-04-05' },
      { 名稱: '跨年', 日期: '2026-12-31', 結束: '2027-01-02' },
      { 名稱: '午餐', 日期: '2026-04-06T07:30', 結束: '2026-04-06T09:00' },
      { 名稱: '只有開始', 日期: '2026-04-07T10:00' },
      { 名稱: '結束較早', 日期: '2026-04-08T10:00', 結束: '2026-04-08T09:00' },
      { 名稱: '結束沒時間', 日期: '2026-04-09T10:00', 結束: '2026-04-10' },
      { 名稱: '同天沒時間', 日期: '2026-04-11T10:00', 結束: '2026-04-11' },
      { 名稱: '開始沒時間', 日期: '2026-04-12', 結束: '2026-04-13T18:00' },
      { 名稱: '前一天結束', 日期: '2026-04-14', 結束: '2026-04-01' },
    ])
    const urls = await feed('calendar.feed_open')
    const read = async (path: string) =>
      Object.fromEntries(events(await (await fetch(path)).text()).map((e) => [e.summary, [e.start, e.end]]))

    expect(await read(urls.apple)).toEqual({
      整天: ['2026-04-02', '2026-04-03'],
      跨日: ['2026-04-03', '2026-04-06'],
      跨年: ['2026-12-31', '2027-01-03'],
      午餐: ['2026-04-06T07:30:00', '2026-04-06T09:00:00'],
      只有開始: ['2026-04-07T10:00:00', undefined],
      結束較早: ['2026-04-08T10:00:00', undefined],
      結束沒時間: ['2026-04-09T10:00:00', '2026-04-11T00:00:00'],
      同天沒時間: ['2026-04-11T10:00:00', undefined],
      開始沒時間: ['2026-04-12', '2026-04-14'],
      前一天結束: ['2026-04-14', '2026-04-15'],
    })
    const utc = await read(urls.other)
    expect(utc.午餐).toEqual(['2026-04-05T23:30:00Z', '2026-04-06T01:00:00Z'])
    expect(utc.結束沒時間).toEqual(['2026-04-09T02:00:00Z', '2026-04-10T16:00:00Z'])
    expect(utc.整天).toEqual(['2026-04-02', '2026-04-03'])
    w.close()
  })

  test('a time is taken by the clocks of the person’s zone, across summer time', () => {
    const at = (zone: string, wall: string) => new Date(instantIn(zone, wall)).toISOString().slice(0, 16)
    expect(at('America/New_York', '2026-03-07T12:00')).toBe('2026-03-07T17:00')
    expect(at('America/New_York', '2026-03-09T12:00')).toBe('2026-03-09T16:00')
    // Skipped: read by the clocks from before. Shown twice: the first time.
    expect(at('America/New_York', '2026-03-08T02:30')).toBe('2026-03-08T07:30')
    expect(at('America/New_York', '2026-11-01T01:30')).toBe('2026-11-01T05:30')
    expect(at('Australia/Lord_Howe', '2026-04-05T01:45')).toBe('2026-04-04T14:45')
    expect(at('Asia/Kathmandu', '2026-01-01T00:00')).toBe('2025-12-31T18:15')
  })

  test('nothing a person types gets out of its value, and long lines fold between characters', async () => {
    const { w, calendar, feed, fetch, act, projectId } = await setup()
    const trap = '晚餐\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:假的;a,b\\c'
    const long = `${'京都車站前的咖啡店🍵'.repeat(12)}end`
    const nodeId = await calendar('行程,資料;庫', [
      { 名稱: trap, 日期: '2026-04-02', 備註: 'x\nEND:VEVENT\rEND:VCALENDAR' },
      { 名稱: long, 日期: '2026-04-03' },
    ])
    await act('projects.rename', { projectId, name: '旅行\\安排;一,二' }).catch(() => {})
    const before = await feed('calendar.feed_open', { projectId })
    const [table] = before.tables
    const note = table?.columns.find((c) => c.name === '備註')
    const urls = await feed('calendar.feed_column', {
      projectId,
      of: { projectId, tableId: table?.tableId, columnId: note?.id },
      included: true,
    })
    const file = await (await fetch(urls.apple)).text()
    const lines = file.split('\r\n')
    expect(lines.pop()).toBe('')
    for (const line of lines) {
      expect(line).not.toMatch(/[\r\n]/)
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    }
    expect(lines.filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(2)
    const [first, second] = events(file)
    expect(first?.summary).toBe(trap.replaceAll('\r\n', '\n'))
    expect(first?.description).toBe('行程,資料;庫\n備註：x\nEND:VEVENT\nEND:VCALENDAR')
    expect(second?.summary).toBe(long)
    expect(first?.url).toMatch(
      new RegExp(`^${site}/p/${projectId}/n/${nodeId}\\?table=${table?.tableId}&row=row_\\w+$`),
    )
    w.close()
  })

  test('only the chosen columns are added, and one that is deleted is passed over', async () => {
    const { w, ann, calendar, feed, fetch, act, write, projectId } = await setup()
    const nodeId = await calendar('行程', [{ 名稱: '晚餐', 日期: '2026-04-02', 備註: '靠窗的位子' }])
    await act('database.change_schema', { nodeId, ops: [{ op: 'add', name: '訂位代號', type: 'text' }] })
    const urls = await feed('calendar.feed_open', { projectId })
    const [table] = urls.tables
    expect(table?.columns.map((c) => c.name)).toEqual(['日期', '類別', '結束', '備註', '訂位代號'])
    const file = async () => (await fetch(urls.apple)).text()
    expect(await file()).not.toContain('靠窗的位子')

    const column = (name: string) => table?.columns.find((c) => c.name === name)?.id
    const include = (columnId: string | undefined, included = true) =>
      w.invoke(ann.session, 'calendar.feed_column', {
        projectId,
        of: { projectId, tableId: table?.tableId, columnId },
        included,
      })
    expect((await include(column('備註'))).ok).toBe(true)
    expect(events(await file())[0]?.description).toBe('行程\n備註：靠窗的位子')
    // A column added later is not in it, and neither is its content.
    await act('database.change_schema', { nodeId, ops: [{ op: 'add', name: '金額', type: 'number' }] })
    const [row] = events(await file())
    await write(nodeId, [{ rowId: new URL(row?.url ?? '').searchParams.get('row'), cells: { 金額: 98765 } }])
    expect(await file()).not.toContain('98765')
    // The files column and the title are not offered.
    const { columns } = await w.ok<{ columns: { id: string; name: string }[] }>(ann.session, 'database.rows', {
      projectId,
      nodeId,
    })
    for (const name of ['票券', '名稱']) {
      const id = columns.find((c) => c.name === name)?.id
      expect(id).toBeString()
      expect((await include(id)).ok).toBe(false)
    }
    await act('database.change_schema', { nodeId, ops: [{ op: 'delete', column: '備註' }], discard: true })
    expect(await file()).not.toContain('靠窗的位子')
    expect(events(await file())).toHaveLength(1)
    w.close()
  })

  test('from a year back to two years on, and of too many those nearest today', async () => {
    const { w, calendar, write, feed, fetch } = await setup()
    const nodeId = await calendar('行程', [
      { 名稱: '一年多前', 日期: '2025-04-14' },
      { 名稱: '一年前', 日期: '2025-04-15' },
      { 名稱: '兩年後', 日期: '2028-04-14' },
      { 名稱: '太遠', 日期: '2028-04-16' },
      { 名稱: '早就開始還沒完', 日期: '2024-01-01', 結束: '2026-04-20' },
    ])
    const urls = await feed('calendar.feed_open')
    expect(await summaries(await fetch(urls.apple))).toEqual(['早就開始還沒完', '一年前', '兩年後'])

    for (let i = 0; i < FEED_EVENTS; i += 1000) {
      await write(
        nodeId,
        Array.from({ length: Math.min(1000, FEED_EVENTS - i) }, () => ({
          cells: { 名稱: '今天', 日期: '2026-04-15' },
        })),
      )
    }
    const kept = await summaries(await fetch(urls.apple))
    expect(kept).toHaveLength(FEED_EVENTS)
    expect(kept).toContain('早就開始還沒完')
    expect(kept).not.toContain('一年前')
    expect(kept).not.toContain('兩年後')
    w.close()
  }, 60_000)

  test('an unchanged calendar is the same file with the same tag, in the words of its person', async () => {
    let at = new Date('2026-04-15T04:00:00Z')
    const { w, ann, calendar, feed, fetch, act, node } = await setup({ now: () => at })
    const nodeId = await calendar('行程', [{ 名稱: '晚餐', 日期: '2026-04-02' }])
    await act('database.write_rows', { nodeId, rows: [{ cells: { 日期: '2026-04-03' } }] })
    const { apple } = await feed('calendar.feed_open')
    const first = await fetch(apple)
    expect(Object.fromEntries(first.headers)).toMatchObject({
      'content-type': 'text/calendar; charset=utf-8',
      'cache-control': 'private, no-cache',
      'x-robots-tag': 'noindex, nofollow',
    })
    expect(first.headers.get('set-cookie')).toBeNull()
    const tag = first.headers.get('etag') ?? ''
    const file = await first.text()
    expect(file).toContain('X-WR-CALNAME:Aina 行事曆\r\n')
    expect(file).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT1H\r\nX-PUBLISHED-TTL:PT1H\r\n')
    expect(events(file).map((e) => e.summary)).toEqual(['晚餐', '未命名'])

    at = new Date('2026-04-15T09:00:00Z')
    expect(await (await fetch(apple)).text()).toBe(file)
    for (const held of [tag, `"other", W/${tag}`]) {
      const again = await fetch(apple, { headers: { 'if-none-match': held } })
      expect([again.status, await again.text(), again.headers.get('etag')]).toEqual([304, '', tag])
    }
    const head = await fetch(apple, { method: 'HEAD' })
    expect([head.status, await head.text(), head.headers.get('etag')]).toEqual([200, '', tag])

    const uid = events(file)[0]?.uid
    const row = new URL(events(file)[0]?.url ?? '').searchParams.get('row')
    await act('database.write_rows', { nodeId, rows: [{ rowId: row, cells: { 名稱: '早餐', 日期: '2026-05-01' } }] })
    const moved = await fetch(apple, { headers: { 'if-none-match': tag } })
    expect(moved.status).toBe(200)
    expect(events(await moved.text()).find((e) => e.summary === '早餐')?.uid).toBe(uid)

    person(w, ann, 'UTC', 'en')
    const english = await (await fetch(apple)).text()
    expect(english).toContain('X-WR-CALNAME:Aina calendar\r\n')
    expect(events(english).map((e) => e.summary)).toContain('Untitled')
    await node('doc', '不相干')
    w.close()
  })
})

describe('who reads what', () => {
  test('each person has their own, of what they can see and have not turned off, as it is now', async () => {
    const { w, ann, projectId, calendar, feed, fetch, node } = await setup()
    const ben = w.user('阿本')
    w.grant(ben, projectId, 'view', ann)
    await calendar('行程', [{ 名稱: '晚餐', 日期: '2026-04-02' }])
    const hidden = await calendar('私房', [{ 名稱: '驚喜', 日期: '2026-04-03' }])
    const off = await calendar('雜事', [{ 名稱: '倒垃圾', 日期: '2026-04-04' }])
    const secret = await w.createProject(ann, '工作')
    await calendar('期限', [{ 名稱: '報告', 日期: '2026-04-05' }], secret)
    const old = await w.createProject(ann, '去年')
    await calendar('舊行程', [{ 名稱: '舊事', 日期: '2026-04-06' }], old)
    await w.ok(ann.session, 'projects.retire', { projectId: old, reason: '測試' })

    const mine = await feed('calendar.feed_open')
    const project = await feed('calendar.feed_open', { projectId })
    const theirs = await feed('calendar.feed_open', {}, ben.session)
    const theirProject = await feed('calendar.feed_open', { projectId }, ben.session)
    expect(new Set([mine.apple, project.apple, theirs.apple, theirProject.apple]).size).toBe(4)
    // Asking again leaves the one there is.
    expect((await feed('calendar.feed_open')).apple).toBe(mine.apple)
    const of = async (urls: Feed) => summaries(await fetch(urls.apple))

    w.hide(ann, projectId, hidden)
    await w.ok(ben.session, 'calendar.show', { overall: true, projectId, nodeId: off, shown: false })
    // Hidden from agents only: people see it.
    expect(await of(mine)).toEqual(['晚餐', '驚喜', '倒垃圾', '報告'])
    expect(await of(theirs)).toEqual(['晚餐', '驚喜'])
    // Each calendar has its own choices.
    expect(await of(theirProject)).toEqual(['晚餐', '驚喜', '倒垃圾'])
    await w.ok(ann.session, 'calendar.show', { overall: true, projectId: secret, nodeId: null, shown: false })
    expect(await of(mine)).toEqual(['晚餐', '驚喜', '倒垃圾'])
    // An archived project keeps its own.
    expect(await of(await feed('calendar.feed_open', { projectId: old }))).toEqual(['舊事'])

    await w.ok(ann.session, 'tree.delete_node', {
      projectId,
      nodeId: hidden,
      reason: '測試',
      basis: (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis,
    })
    expect(await of(theirProject)).toEqual(['晚餐', '倒垃圾'])

    // Ben cannot make one for a project he is not in.
    const refused = await w.invoke(ben.session, 'calendar.feed_open', { projectId: secret })
    expect(refused).toMatchObject({ ok: false, error: { code: 'not_found' } })

    await w.ok(ann.session, 'members.remove', { projectId, userId: ben.id })
    expect((await fetch(theirProject.apple)).status).toBe(404)
    expect(await of(theirs)).toEqual([])
    w.grant(ben, projectId, 'view', ann)
    expect(await of(theirProject)).toEqual(['晚餐', '倒垃圾'])

    w.aina.aina.disableUser(ben.id)
    expect((await fetch(theirProject.apple)).status).toBe(404)
    expect((await fetch(theirs.apple)).status).toBe(404)
    w.aina.aina.enableUser(ben.id)
    expect((await fetch(theirs.apple)).status).toBe(200)
    await node('doc', '不相干')
    w.close()
  })

  test('what opens nothing is answered the same, byte for byte, and no cookie or token changes that', async () => {
    const { w, ann, projectId, calendar, feed, fetch } = await setup()
    await calendar('行程', [{ 名稱: '晚餐', 日期: '2026-04-02' }])
    const first = await feed('calendar.feed_open')
    const own = await feed('calendar.feed_open', { projectId })
    const replaced = await feed('calendar.feed_replace')
    expect(replaced.apple).not.toBe(first.apple)
    await feed('calendar.feed_close', { projectId })
    const secretOf = (path: string) => path.split('/')[2] ?? ''
    expect(Buffer.from(secretOf(replaced.apple), 'base64url').length).toBeGreaterThanOrEqual(32)

    const guessed = await everything(await fetch(`/calendar-feed/${'a'.repeat(43)}/floating.ics`))
    expect(guessed.status).toBe(404)
    const cookie = `aina_login=${w.login(ann.id)}`
    for (const path of [
      first.apple,
      first.other,
      own.apple,
      replaced.apple.replace('floating', 'other'),
      `${replaced.apple}/more`,
      '/calendar-feed/',
      '/calendar-feed/x',
    ]) {
      expect(await everything(await fetch(path, { headers: { cookie } }))).toEqual(guessed)
    }
    expect((await fetch(replaced.apple, { headers: { authorization: 'Bearer nonsense' } })).status).toBe(200)

    // The secret is good for this one file and nothing else.
    const secret = secretOf(replaced.apple)
    const post = (path: string, headers: Record<string, string>, body: object = {}) =>
      fetch(path, {
        method: 'POST',
        headers: { origin: site, 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      })
    for (const headers of [{ authorization: `Bearer ${secret}` }, { cookie: `aina_login=${secret}` }]) {
      expect(
        (await post('/api/actions/calendar.events', headers, { from: '2026-04-01', to: '2026-05-01' })).status,
      ).toBe(401)
    }
    expect((await post('/mcp', { authorization: `Bearer ${secret}` })).status).toBe(401)
    expect((await post('/api/shared/open', {}, { secret })).status).toBe(404)
    w.close()
  })

  test('agents and apps can neither make, read nor learn of one', async () => {
    const { w, ann, projectId, calendar, feed, node } = await setup()
    await calendar('行程', [{ 名稱: '晚餐', 日期: '2026-04-02' }])
    const page = await node('app', '地圖')
    const mine = await feed('calendar.feed_open', { projectId })
    const secret = mine.apple.split('/')[2] ?? ''
    const agent = w.agentSession(w.agent(ann, '小幫手'))
    const base = w.humanSession(ann.id)
    const appSession = mintSession(
      base.actor,
      { kind: 'app', appId: page },
      scopeOf(projectId, { id: page, title: '地圖' }, { read: [], write: [], files: true, sites: [] }, false),
    )
    const of = { projectId, tableId: 'tbl_x', columnId: 'x' }
    const asked = {
      'calendar.feed': { projectId },
      'calendar.feed_open': { projectId },
      'calendar.feed_replace': { projectId },
      'calendar.feed_close': { projectId },
      'calendar.feed_column': { projectId, of, included: true },
    }
    const client = await w.mcp(agent)
    const tools = JSON.stringify(await client.list())
    expect(tools).not.toContain('calendar_feed')
    expect(tools).not.toContain('calendar.feed')
    for (const [action, input] of Object.entries(asked)) {
      for (const who of [agent, appSession]) {
        const outcome = await w.invoke(who, action, input)
        expect(outcome).toMatchObject({ ok: false, error: { code: 'not_found' } })
        const http = await w.http(who, action, input)
        expect(http.status).toBe(404)
        expect(http.body).not.toContain(secret)
      }
    }
    await client.close()
    expect((await feed('calendar.feed', { projectId })).apple).toBe(mine.apple)
    w.close()
  })
})
