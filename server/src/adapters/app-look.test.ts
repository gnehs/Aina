/** The look of an app's pages (docs/decisions/83): what aina.json may say, and the marks the page has for it. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { coverColorNames } from '../core/covers'
import type { NodeId, ProjectId } from '../core/ids'
import {
  type Checkout,
  checkout,
  createNode,
  openTo,
  overview,
  publish,
  type ServedWorld,
  says,
  serveWorld,
  visitor,
} from '../testing/apps'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestUser } from '../testing/world'

// Builds and pushes for real, which takes a while on a busy machine.
setDefaultTimeout(60_000)

let s: ServedWorld
let ann: TestUser
let bo: TestUser
let vi: TestUser
let project: ProjectId
let page: NodeId
let repo: Checkout
let folder: string

const app = () => overview(s.world, ann.session, project, page)
async function push(aina: object) {
  repo.write({ [`${folder}/aina.json`]: JSON.stringify(aina), [`${folder}/src/main.tsx`]: "document.title = '京都'" })
  const pushed = await repo.push('改風格')
  if (pushed.code !== 0) throw new Error(pushed.out)
  const now = await app()
  return { app: now, build: now.versions[0]?.buildId ?? null, number: now.versions[0]?.number }
}
const golive = (build: string | null) => publish(s.world, ann, project, page, build)
const open = async (path: string, who: TestUser | null = ann) => {
  s.advance(10_000)
  return visitor(s, who && s.world.login(who.id)).open(path)
}
/** What is on <html> of the page, and its icon. */
const marksOf = (html: string) => ({
  root: html.match(/<html lang="zh-Hant-TW"([^>]*)>/)?.[1]?.trim(),
  icon: decodeURIComponent(html.match(/<meta name="aina-icon" content="data:image\/svg\+xml,([^"]*)">/)?.[1] ?? ''),
})
const root = async (path: string, who?: TestUser | null) => marksOf((await open(path, who)).body).root

beforeAll(async () => {
  s = serveWorld()
  const w = s.world
  ann = w.user('小安')
  bo = w.user('小博')
  vi = w.user('路人')
  project = await w.createProject(ann)
  await w.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })
  w.grant(bo, project, 'view', ann)
  const agent = w.agent(ann, '小幫手')
  page = await createNode(w, ann.session, project, 'app', '京都旅行')
  // The first look at it builds what Aina put in.
  await overview(w, w.agentSession(agent), project, page)
  repo = await checkout(s, project, w.agentToken(agent))
  folder = (await app()).folder
  await repo.git('pull', '-q', '--rebase')
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

test('what cannot be is said with where it is and what may be written', async () => {
  const said = async (look: unknown) => {
    const { app: now } = await push({ look })
    return now.latest?.ok ? 'built' : (now.latest?.issues.map((i) => i.text).join('\n') ?? '')
  }
  expect(await said({ style: 'fancy' })).toMatch(/look\.style.*tool.*story.*poster/)
  expect(await said({ color: 'teal' })).toMatch(/look\.style.*tool.*story.*poster/)
  expect(await said({ style: 'tool', density: 'normal' })).toMatch(/look\.density.*compact.*roomy/)
  const hex = await said({ style: 'tool', color: '#0b5257' })
  for (const name of coverColorNames) expect(hex).toContain(name)
  expect(await said({ style: 'tool', font: 'serif' })).toContain('font')
  expect(await said('tool')).toContain('look')
  expect(await said({ style: 'poster', density: 'roomy', color: 'pink' })).toBe('built')
})

test('the page says the look of the version it is of, forward and back, and one without a look says nothing', async () => {
  const plain = await push({ read: [] })
  const poster = await push({ look: { style: 'poster', density: 'roomy', color: 'pink' }, cover: { color: 'sky' } })
  await golive(plain.build)
  const live = new URL((await app()).live?.url ?? '').pathname
  const preview = (n: number | null | undefined) => `${live}preview/${n}/`

  const before = await open(live)
  // Letter for letter what it was before there were looks.
  expect(before.body).toStartWith('<!doctype html>\n<html lang="zh-Hant-TW"><head><meta charset="utf-8">')
  expect(before.body).not.toMatch(/data-aina-|aina-icon/)
  const pink = 'data-aina-look="poster" data-aina-color="pink" data-aina-density="roomy"'
  expect(await root(preview(poster.number))).toBe(pink)
  expect(await root(live)).toBe('')

  await golive(poster.build)
  const now = await open(live)
  expect(marksOf(now.body).root).toBe(pink)
  expect(marksOf(now.body).icon).toMatch(/^<svg [^>]*viewBox="0 0 24 24">.*<path .*<\/svg>$/)
  expect(await root(preview(plain.number))).toBe('')
  // Nothing more is allowed for it than before.
  expect(now.headers.get('content-security-policy')).toBe(before.headers.get('content-security-policy') ?? 'none')

  await golive(plain.build)
  expect((await open(live)).body).not.toMatch(/data-aina-|aina-icon/)
})

test('without a colour of its own it has the cover’s, and an app Aina has just made is a tool', async () => {
  const { build } = await push({ look: { style: 'story' }, cover: { color: 'sky' } })
  await golive(build)
  const live = new URL((await app()).live?.url ?? '').pathname
  expect(await root(live)).toBe('data-aina-look="story" data-aina-color="sky"')
  expect(await root(`${live}preview/1/`)).toMatch(/^data-aina-look="tool" data-aina-color="[a-z]+"$/)
})

test('nobody else can tell that an app has one: not by the refusal, nor by the page around it', async () => {
  const { build } = await push({ look: { style: 'story', color: 'pink' } })
  await golive(build)
  const live = new URL((await app()).live?.url ?? '').pathname
  const link = new URL((await openTo(s.world, ann, project, page, 'link')).link ?? '').pathname
  expect(await root(link, null)).toBe('data-aina-look="story" data-aina-color="pink"')
  await openTo(s.world, ann, project, page, 'private')
  const nowhere = await open('/app/app-never/', vi)
  for (const [path, who] of [
    [live, vi],
    [live, bo],
    [`${live}preview/1/`, bo],
    [link, null],
  ] as const) {
    const refused = await open(path, who)
    expect(refused.body).not.toMatch(/data-aina-|aina-icon|pink/)
    if (who) expect([refused.status, refused.body]).toEqual([nowhere.status, nowhere.body])
  }
  const around = await visitor(s, s.world.login(ann.id)).request(live, { headers: says.opening })
  expect(await around.text()).not.toMatch(/data-aina-|aina-icon/)
})
