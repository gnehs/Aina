import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { acceptInvite, issueInvite } from './auth/invites'
import { completeSetup, issueLink, sessionFromLogin } from './auth/logins'
import type { Session } from './core/actor'
import { newId, type ProjectId } from './core/ids'
import { languages } from './core/languages'
import { inLanguage } from './core/speaking'
import { addDays, dayIn } from './core/starters/dates'
import { leavesOn, travelPlan } from './core/starters/travel'
import { starterWords } from './core/starters/words'
import { connectPrompt, text } from './core/text'
import { type Browser, browser, site } from './testing/browser'
import { startIdp } from './testing/idp'
import { cleanupTempDirs } from './testing/tmp'
import { createWorld, type World } from './testing/world'

afterEach(cleanupTempDirs)

type Project = { id: ProjectId; name: string; lifecycle: string; role: string }
const NAMES = ['歡迎使用 Aina', '北海道旅遊']
/** No test here goes to npm. What the sample APP then is depends on what is on this machine. */
const offline = { npm: 'http://127.0.0.1:9' }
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
  const w = createWorld(undefined, offline)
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
  const w = createWorld(undefined, { ...offline, origins: [site], sso: idp.config({ group: 'family' }) })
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
  const w = createWorld(undefined, offline)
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
  await w.ok(ann.session, 'projects.delete', { projectId: travel?.id, name: '北海道旅遊' })
  expect((await start(w, ann.session)).open).toBeNull()
  expect(await names(w, ann.session)).toEqual(['我的'])

  await w.ok(ann.session, 'projects.add_sample', { sample: 'travel' })
  await w.ok(ann.session, 'projects.add_sample', { sample: 'welcome' })
  await w.ok(ann.session, 'projects.add_sample', { sample: 'travel' })
  expect(await names(w, ann.session)).toEqual(['我的', '北海道旅遊', '歡迎使用 Aina', '北海道旅遊 2'])

  const agent = w.agent(ann, '絲揪')
  expect(await w.invoke(w.agentSession(agent), 'projects.add_sample', { sample: 'travel' })).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  w.close()
}, 30_000)

type Rows = { columns: { name: string }[]; rows: { cells: Record<string, unknown> }[]; total: number }

test.each(languages)(
  'the trip holds together in %s: its dates, its sums, what the doc links to and the APP',
  async (l) => {
    const { w, ann } = await fresh()
    const words = starterWords[l]
    const { pages, tables: named, columns } = words.travel
    await inLanguage(l, () => start(w, ann.session))
    expect(await names(w, ann.session)).toEqual([words.welcome.name, words.travel.name])
    const [welcome, travel] = await list(w, ann.session)
    const projectId = travel?.id as ProjectId
    const t = await tree(w, ann.session, projectId)
    const first = leavesOn(dayIn('UTC', new Date()))
    const appTitle = pages.app.replace('{month}', first.slice(0, 7))
    expect(t.nodes.map((n) => [n.kind, n.title])).toEqual([
      ['doc', pages.overview],
      ['app', appTitle],
      ['database', pages.data],
      ['doc', pages.ideas],
    ])

    const data = t.byTitle(pages.data)
    const query = (table: string) =>
      w.ok<Rows>(ann.session, 'database.query', { projectId, nodeId: data, table, limit: 500 })
    const plan = await query(named.plan)
    const days = [...new Set(plan.rows.map((r) => r.cells[columns.plan.date] as string))].sort()
    expect(days).toEqual(Array.from({ length: 6 }, (_, i) => addDays(first, i)))
    // What a ride leaves from and arrives at, and what a stop shows on the map, is a place with a position.
    const places = await query(named.places)
    const known = new Set(
      places.rows.flatMap((r) => [r.cells[columns.places.name], r.cells[columns.places.aliases]] as string[]),
    )
    const shown = plan.rows.flatMap((r) => (r.cells[columns.plan.map] as string | undefined) ?? [])
    expect(shown.filter((s) => !known.has(s) && s !== words.travel.taoyuan)).toEqual([])

    // One row for each expense: every hotel and the pass cost what the database says they do, and the view adds them up.
    const costs = await w.ok<Rows & { summaries: { value: number }[] }>(ann.session, 'database.query', {
      projectId,
      nodeId: data,
      table: named.costs,
      summaries: [{ column: columns.costs.yen, kind: 'sum' }],
    })
    const items = costs.rows.map((r) => [r.cells[columns.costs.item], r.cells[columns.costs.yen]])
    const priced = [
      ...(await query(named.stays)).rows.map((r) => [r.cells[columns.stays.name], r.cells[columns.stays.price]]),
      ...(await query(named.passes)).rows.map((r) => [r.cells[columns.passes.name], r.cells[columns.passes.price]]),
    ]
    expect(items).toEqual([...priced, [words.travel.costs.meals, 45_000], [words.travel.costs.tickets, 16_000]])
    expect(costs.summaries[0]?.value).toBe(166_000)
    const { tables } = await w.ok<{ tables: { id: string; name: string }[] }>(ann.session, 'database.table_names', {
      projectId,
      nodeId: data,
    })
    expect(tables.map((x) => x.name)).toEqual(Object.values(named))
    const shownCosts = await w.ok<{
      columns: { id: string; name: string }[]
      views: { config: { summaries: Record<string, string> } }[]
    }>(ann.session, 'database.rows', { projectId, nodeId: data, tableId: tables.at(-1)?.id })
    const yen = shownCosts.columns.find((c) => c.name === columns.costs.yen)?.id ?? ''
    expect(shownCosts.views[0]?.config.summaries).toEqual({ [yen]: 'sum' })

    const read_ = async (title: string) =>
      (await w.ok<{ markdown: string }>(ann.session, 'doc.read', { projectId, nodeId: t.byTitle(title) })).markdown
    const doc = await read_(pages.overview)
    for (const title of [appTitle, pages.data, pages.ideas]) {
      expect(doc).toContain(`(/p/${projectId}/n/${t.byTitle(title)})`)
    }
    // The APP shows the part of the ideas under the heading with the free day.
    const free = addDays(first, 4)
    expect(await read_(pages.ideas)).toContain(`## ${Number(free.slice(5, 7))}/${Number(free.slice(8))} `)

    const history = await w.ok<{ changes: { action: string; reason: string | null }[] }>(
      ann.session,
      'history.read_changes',
      { projectId },
    )
    expect(history.changes.filter((c) => c.action === 'apps.push').map((c) => c.reason)).toEqual([
      inLanguage(l, () => text.starters.reason),
    ])
    const agent = w.agent(ann, '絲揪')
    const app = await w.ok<{ live: unknown; access: { level: string } }>(w.agentSession(agent), 'apps.get', {
      projectId,
      nodeId: t.byTitle(appTitle),
    })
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

test('the trip leaves on the next 12 July that is two weeks away or more, across the new year too', () => {
  expect(leavesOn('2026-11-01')).toBe('2027-07-12')
  expect(leavesOn('2027-01-01')).toBe('2027-07-12')
  // Just far enough, and one day too close.
  expect(leavesOn('2027-06-28')).toBe('2027-07-12')
  expect(leavesOn('2027-06-29')).toBe('2028-07-12')
  expect(leavesOn('2027-07-12')).toBe('2028-07-12')
  const words = starterWords['zh-TW']
  const plan = travelPlan('2027-06-29', words)
  expect(plan.days).toEqual(['2028-07-12', '2028-07-13', '2028-07-14', '2028-07-15', '2028-07-16', '2028-07-17'])
  // The weekday is that year's, and what has to be done before leaving is not yet due.
  expect(plan.written[0]?.long).toBe('2028 年 7/12（三）')
  const { task, due, done } = words.travel.columns.prep
  expect(plan.rows.prep.filter((r) => !r[done] && String(r[due]) <= '2027-06-29')).toEqual([])
  expect(plan.rows.prep.map((r) => r[task])).toContain('訂 7/13 的壽司店')
  // Late evening in Taipei is already the next day in Tokyo and still the same day in UTC.
  const at = new Date('2026-12-31T16:30:00Z')
  expect([dayIn('UTC', at), dayIn('Asia/Taipei', at)]).toEqual(['2026-12-31', '2027-01-01'])
})
