import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { acceptInvite, issueInvite } from './auth/invites'
import { completeSetup, issueLink, sessionFromLogin } from './auth/logins'
import type { Session } from './core/actor'
import { newId, type ProjectId } from './core/ids'
import { languages } from './core/languages'
import { inLanguage } from './core/speaking'
import { addDays, dayIn } from './core/starters/dates'
import { travelPlan } from './core/starters/travel'
import { travelAppFiles } from './core/starters/travel-app'
import { starterWords } from './core/starters/words'
import { connectPrompt, text } from './core/text'
import { type Browser, browser, site } from './testing/browser'
import { startIdp } from './testing/idp'
import { cleanupTempDirs } from './testing/tmp'
import { createWorld, type World } from './testing/world'

afterEach(cleanupTempDirs)

type Project = { id: ProjectId; name: string; lifecycle: string; role: string }
const NAMES = ['歡迎使用 Aina', '旅行安排']
const client = { userAgent: 'test', ip: null, devices: [] }

const start = (w: World, session: Session) =>
  w.ok<{ open: { projectId: ProjectId; nodeId: string } | null }>(session, 'account.start', {})
const list = async (w: World, session: Session) =>
  (await w.ok<{ projects: Project[] }>(session, 'projects.list', {})).projects
const names = async (w: World, session: Session) => (await list(w, session)).map((p) => p.name)
const tree = async (w: World, session: Session, projectId: ProjectId) => {
  const r = await w.ok<{ basis: number; tree: { id: string; title: string; kind: string }[] }>(
    session,
    'projects.get',
    {
      projectId,
    },
  )
  return { basis: r.basis, nodes: r.tree, byTitle: (t: string) => r.tree.find((n) => n.title === t)?.id ?? '' }
}
const session = (w: World, secret: string | null) => {
  const s = secret ? sessionFromLogin(w.aina.aina, secret, { kind: 'web' }) : null
  if (!s) throw new Error('not logged in')
  return s
}

test('the first admin and someone invited each get the two projects once, as their own', async () => {
  const w = createWorld()
  const setup = issueLink(w.aina.aina, { purpose: 'setup' }, new Date())
  const profile = { username: 'root', displayName: '小安', timezone: 'Asia/Taipei' }
  const admin = session(w, completeSetup(w.aina.aina, setup, profile, client))
  expect((await start(w, admin)).open).not.toBeNull()
  expect(await names(w, admin)).toEqual(NAMES)
  expect((await start(w, admin)).open).toBeNull()
  expect(await names(w, admin)).toEqual(NAMES)

  const invite = issueInvite(w.aina.aina, w.aina.aina.users()[0]?.id as never, { username: null, isAdmin: false })
  const account = { username: 'ann', displayName: '阿安', timezone: 'Asia/Taipei' }
  const accepted = acceptInvite(w.aina.aina, invite.token, account, { kind: 'password', hash: 'x' }, client)
  if (!accepted?.ok) throw new Error('invite refused')
  const ann = session(w, accepted.secret)
  await start(w, ann)
  expect(await names(w, ann)).toEqual(NAMES)
  expect((await list(w, ann)).every((p) => p.role === 'owner' && p.lifecycle === 'active')).toBe(true)

  // Neither sees the other's, and an agent sees its own person's.
  const [adminIds, annIds] = [await list(w, admin), await list(w, ann)]
  expect(adminIds.map((p) => p.id).filter((id) => annIds.some((p) => p.id === id))).toEqual([])
  expect(await w.invoke(admin, 'projects.get', { projectId: annIds[0]?.id })).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  const agent = w.agent({ id: w.aina.aina.userByUsername('ann')?.id as never, session: ann }, '絲揪')
  expect(await names(w, w.agentSession(agent))).toEqual(NAMES)
  w.close()
}, 30_000)

test('SSO gives them on the first login; a person SCIM sent has nothing until they log in', async () => {
  const idp = await startIdp()
  const w = createWorld(undefined, { origins: [site], sso: idp.config({ group: 'family' }) })
  const root = w.user('管理員', { admin: true, username: 'root' })
  const family = idp.addGroup('family')
  const ann = idp.addPerson('ann', { groups: [family] })
  const { token } = await w.ok<{ token: string }>(root.session, 'admin.issue_scim_token', {})
  const sent = await w.aina.http().request(`${site}/scim/v2/Users`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' },
    body: JSON.stringify({ externalId: ann.id, userName: 'ann', active: true }),
  })
  expect(sent.status).toBe(201)
  expect(w.aina.aina.users().map((u) => u.username)).toEqual(['root'])

  const signIn = async (b: Browser) => {
    idp.signIn(ann)
    const started = (await (
      await b.postJson('/auth/sso/start', { purpose: 'login', timezone: 'Asia/Taipei' })
    ).json()) as { url: string }
    const back = (await fetch(started.url, { redirect: 'manual' })).headers.get('location') ?? ''
    await b.open(back.slice(site.length))
    await b.action('account.start')
    return (await (await b.action('projects.list')).json()) as { value: { projects: Project[] } }
  }
  expect((await signIn(browser(w))).value.projects.map((p) => p.name)).toEqual(NAMES)
  expect((await signIn(browser(w))).value.projects.map((p) => p.name)).toEqual(NAMES)
  w.close()
  await idp.stop()
}, 30_000)

/** The same person in every test, for whom apps are built in one process. */
const annId = newId.user()

async function fresh() {
  const w = createWorld()
  const ann = w.user('小安', { id: annId })
  return { w, ann }
}

test('two tabs asking at once make one of each', async () => {
  const { w, ann } = await fresh()
  const other = w.humanSession(ann.id)
  const [a, b] = await Promise.all([start(w, ann.session), start(w, other)])
  expect([a.open === null, b.open === null].sort()).toEqual([false, true])
  expect(await names(w, ann.session)).toEqual(NAMES)
  w.close()
}, 30_000)

test('a server stopped half way leaves no half project, and the next time makes both', async () => {
  const { w, ann } = await fresh()
  w.close()
  const child = Bun.spawnSync(
    [
      'bun',
      join(import.meta.dir, 'testing', 'crash-child.ts'),
      w.dir,
      JSON.stringify({ userId: ann.id, action: 'account.start', input: {} }),
    ],
    { env: { ...process.env, AINA_FAILPOINT: 'starter.between' }, stderr: 'pipe' },
  )
  expect(child.signalCode).toBe('SIGKILL')
  w.reopen()
  expect(await names(w, ann.session)).toEqual(['歡迎使用 Aina'])
  await start(w, ann.session)
  const projects = await list(w, ann.session)
  expect(projects.map((p) => p.name)).toEqual(NAMES)
  for (const p of projects) expect((await tree(w, ann.session, p.id)).nodes.length).toBeGreaterThan(0)
  w.close()
}, 30_000)

test('renaming, archiving or deleting them brings nothing back, and another copy can be added', async () => {
  const { w, ann } = await fresh()
  await start(w, ann.session)
  const [welcome, travel] = await list(w, ann.session)
  await w.ok(ann.session, 'projects.rename', { projectId: welcome?.id, name: '我的' })
  await w.ok(ann.session, 'projects.retire', { projectId: travel?.id })
  await w.ok(ann.session, 'projects.delete', { projectId: travel?.id, name: '旅行安排' })
  expect((await start(w, ann.session)).open).toBeNull()
  expect(await names(w, ann.session)).toEqual(['我的'])

  await w.ok(ann.session, 'projects.add_sample', { sample: 'travel' })
  await w.ok(ann.session, 'projects.add_sample', { sample: 'welcome' })
  await w.ok(ann.session, 'projects.add_sample', { sample: 'travel' })
  expect(await names(w, ann.session)).toEqual(['我的', '旅行安排', '歡迎使用 Aina', '旅行安排 2'])

  const agent = w.agent(ann, '絲揪')
  expect(await w.invoke(w.agentSession(agent), 'projects.add_sample', { sample: 'travel' })).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  w.close()
}, 30_000)

type Rows = { columns: { name: string }[]; rows: { cells: Record<string, unknown> }[]; total: number }

/** Columns the APP's code reads, sorts by or writes to. */
const columnsIn = (code: string) => [
  ...new Set(
    [...code.matchAll(/cells\['([^']+)'\]|column: '([^']+)'|\{ (\S+): done \}/g)].map((m) => m[1] ?? m[2] ?? m[3]),
  ),
]

test.each(languages)(
  'the trip holds together in %s: relations, sums, what the doc shows and the APP',
  async (l) => {
    const { w, ann } = await fresh()
    const words = starterWords[l]
    const { pages, tables: named, columns } = words.travel
    await inLanguage(l, () => start(w, ann.session))
    expect(await names(w, ann.session)).toEqual([words.welcome.name, words.travel.name])
    const [welcome, travel] = await list(w, ann.session)
    const projectId = travel?.id as ProjectId
    const t = await tree(w, ann.session, projectId)
    expect(t.nodes.map((n) => [n.kind, n.title])).toEqual([
      ['doc', pages.overview],
      ['sheet', pages.schedule],
      ['database', pages.data],
      ['app', pages.app],
    ])

    const data = t.byTitle(pages.data)
    const query = (table: string) =>
      w.ok<Rows>(ann.session, 'database.query', { projectId, nodeId: data, table, limit: 500 })
    const [places, bookings, plan] = [await query(named.places), await query(named.bookings), await query(named.plan)]
    const placeNames = new Set(places.rows.map((r) => r.cells[columns.places.name]))
    for (const r of [...bookings.rows, ...plan.rows]) {
      for (const ref of (r.cells[columns.bookings.place] ?? r.cells[columns.plan.place] ?? []) as string[]) {
        expect(placeNames).toContain(ref.replace(/ \(row_\w+\)$/, ''))
      }
    }
    expect(plan.rows.filter((r) => r.cells[columns.plan.place]).length).toBeGreaterThan(5)

    const days = [...new Set(plan.rows.map((r) => r.cells[columns.plan.date] as string))].sort()
    const today = dayIn('UTC', new Date())
    expect(days).toEqual(Array.from({ length: 5 }, (_, i) => addDays(today, 60 + i)))

    const sheet = t.byTitle(pages.schedule)
    const read = (range: string) =>
      w.ok<{ values: unknown[][]; formulas?: (string | null)[][]; merges: string[] }>(ann.session, 'sheet.read', {
        projectId,
        nodeId: sheet,
        range,
      })
    const whole = await read('A1:F30')
    expect(whole.merges.length).toBeGreaterThan(8)
    const label = whole.values.findIndex((r) => r[0] === words.travel.sheet.total)
    const items = whole.values.slice(label - 6, label).map((r) => r[1] as number)
    const sum = items.reduce((a, b) => a + b, 0)
    expect(whole.values[label]?.[1]).toBe(sum)
    expect(whole.formulas?.[label]?.[1]).toStartWith('=SUM(')
    expect(whole.values[label + 1]?.[1]).toBe(Math.round(sum / 3))
    const booked = bookings.rows.reduce((a, r) => a + (r.cells[columns.bookings.cost] as number), 0)
    expect(booked).toBeLessThan(sum)

    const doc = await w.ok<{ markdown: string }>(ann.session, 'doc.read', {
      projectId,
      nodeId: t.byTitle(pages.overview),
    })
    const at = (title: string) => `/p/${projectId}/n/${t.byTitle(title)}`
    const { tables } = await w.ok<{ tables: { id: string; name: string }[] }>(ann.session, 'database.table_names', {
      projectId,
      nodeId: data,
    })
    const bookingsTable = tables.find((x) => x.name === named.bookings)?.id
    for (const link of [
      `(${at(pages.data)}?table=${bookingsTable})`,
      `(${at(pages.schedule)})`,
      `(${at(pages.app)})`,
    ]) {
      expect(doc.markdown).toContain(link)
    }
    // The link to the bookings opens their calendar: it is the first of the table's views.
    const table = await w.ok<{ views: { type: string }[] }>(ann.session, 'database.rows', {
      projectId,
      nodeId: data,
      tableId: bookingsTable,
    })
    expect(table.views[0]?.type).toBe('calendar')
    const history = await w.ok<{ changes: { action: string; reason: string | null }[] }>(
      ann.session,
      'history.read_changes',
      {
        projectId,
      },
    )
    expect(history.changes.filter((c) => c.action === 'apps.push').map((c) => c.reason)).toEqual([
      inLanguage(l, () => text.starters.reason),
    ])

    const agent = w.agent(ann, '絲揪')
    const app = await w.ok<{ latest: { ok: boolean; issues: unknown[] }; live: unknown; access: { level: string } }>(
      w.agentSession(agent),
      'apps.get',
      { projectId, nodeId: t.byTitle(pages.app) },
    )
    expect(app.latest).toMatchObject({ ok: true, issues: [] })
    const code = travelAppFiles('today', data, words, l).at(-1)?.content ?? ''
    const used = columnsIn(code)
    expect(used).toHaveLength(6)
    expect(plan.columns.map((c) => c.name)).toEqual(expect.arrayContaining(used))
    expect(code).toContain(`table: "${named.plan}"`)
    // Without a word about it, the page and its components are in Traditional Chinese.
    expect(code.match(/documentElement\.lang = '(.+)'/)?.[1]).toBe(l === 'zh-TW' ? undefined : l)
    // Going live stays the person's decision, and nobody else may open it.
    expect(app.live).toBeNull()
    expect(app.access.level).toBe('private')

    const wt = await tree(w, ann.session, welcome?.id as ProjectId)
    const guide = await w.ok<{ markdown: string }>(ann.session, 'doc.read', {
      projectId: welcome?.id,
      nodeId: wt.byTitle(words.welcome.page),
    })
    expect(guide.markdown).toContain(inLanguage(l, () => connectPrompt('http://localhost:3000')))
    expect(guide.markdown).toContain(`/p/${projectId}/n/${t.byTitle(pages.overview)}`)
    for (const absent of [words.welcome.more.browser, words.welcome.more.terminal]) {
      expect(guide.markdown).not.toContain(absent)
    }
    w.close()
  },
  60_000,
)

test('the days are counted from today, across the new year too', () => {
  const plan = travelPlan('2026-11-01', starterWords['zh-TW'])
  expect(plan.days).toEqual(['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'])
  // Late evening in Taipei is already the next day in Tokyo and still the same day in UTC.
  const at = new Date('2026-12-31T16:30:00Z')
  expect([dayIn('UTC', at), dayIn('Asia/Taipei', at)]).toEqual(['2026-12-31', '2027-01-01'])
})
