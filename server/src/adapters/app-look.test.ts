/** The look of an app's pages (docs/decisions/83): what aina.json may say, and the marks the page has for it. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { coverColorNames } from '../core/covers'
import type { NodeId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import { storeOf } from '../gate/gate'
import {
  builtBeforeLooks,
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
let helper: Parameters<ServedWorld['world']['agentSession']>[0]

const app = () => overview(s.world, ann.session, project, page)
/** Pushes exactly this aina.json, and `files` of the app's folder over what is there. */
async function push(aina: object, files: Record<string, string> = {}) {
  await repo.catchUp()
  const all = { 'aina.json': JSON.stringify(aina), 'src/main.tsx': "document.title = '京都'", ...files }
  repo.write(Object.fromEntries(Object.entries(all).map(([path, content]) => [`${folder}/${path}`, content])))
  const pushed = await repo.push('改風格')
  if (pushed.code !== 0) throw new Error(pushed.out)
  const now = await app()
  const latest = now.latest?.buildId ?? ''
  return { app: now, latest, build: now.versions[0]?.buildId ?? null, number: now.versions[0]?.number, out: pushed.out }
}
async function golive(build: string | null) {
  const done = await publish(s.world, ann, project, page, build)
  expect(done).toMatchObject({ ok: true })
  return done
}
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
  helper = agent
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

const store = () => {
  const h = s.world.aina.gate.open(ann.session, project, { mode: 'read', role: 'view' })
  if (!h.ok) throw new Error(h.error.code)
  return storeOf(h.value)
}
/** A version of this source as a server holds it that was built before there had to be a look, and is updated. */
async function old(files: Record<string, string> = {}) {
  const built = await push({ look: { style: 'tool' } }, files)
  const tried = await push({}, files)
  builtBeforeLooks(store(), built.build ?? '', tried.latest)
  return { build: built.build, number: built.number }
}
/** The page and its files as they are sent to one login, but for what every visit has anew. */
let reader: ReturnType<typeof visitor>
async function served(path: string) {
  s.advance(10_000)
  reader ??= visitor(s, s.world.login(ann.id))
  const opened = await reader.open(path)
  const sources = [...opened.body.matchAll(/(?:src|href)="([^"]+\/_aina\/p\/[^"]+)"/g)].map(([, at = '']) => at)
  const files = await Promise.all(sources.map(async (at) => (await opened.file(at)).text()))
  return {
    status: opened.status,
    html: opened.body
      .replace(/<meta name="aina-app" content="[^"]*">/, '')
      .replace(/\/_aina\/p\/[^/]+\//g, '/_aina/p/'),
    files,
  }
}

test('the page says the look of the version it is of, forward and back, and an old one without says nothing', async () => {
  const plain = await old()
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

  // Going back to one from before is as it ever was.
  await golive(plain.build)
  expect((await open(live)).body).not.toMatch(/data-aina-|aina-icon/)
})

const mine = {
  'src/main.tsx': "import './a.css'\ndocument.body.append(document.createElement('button'))",
  'src/a.css': '.a {\n  color: #0b5257;\n}',
}

test('without a look it does not build, and is told what to do and where its own parts are', async () => {
  const before = (await app()).versions.length
  const { app: now, out } = await push({ read: [] }, mine)
  expect(now.latest?.ok).toBe(false)
  expect(now.versions).toHaveLength(before)
  const { noLook, own } = text.apps.build
  expect(now.latest?.issues).toMatchObject([
    { file: `${folder}/aina.json`, code: 'no_look', message: noLook },
    { file: `${folder}/src/a.css`, line: 2, message: own.color, source: 'color: #0b5257;' },
    { file: `${folder}/src/main.tsx`, line: 2, message: own.button },
  ])
  expect(out).toContain('read_skill')
  // With the build's own errors, when it has any.
  const broken = await push({}, { ...mine, 'src/main.tsx': `${mine['src/main.tsx']}\nimport './nope'` })
  expect(broken.app.latest?.issues.map((i) => i.code ?? i.file)).toEqual([
    'no_look',
    `${folder}/src/main.tsx`,
    `${folder}/src/a.css`,
    `${folder}/src/main.tsx`,
  ])
})

test('a look that says nothing is none', async () => {
  for (const look of [null, 'tool', ['tool']]) {
    const { app: now } = await push({ look })
    expect(now.latest?.issues).toMatchObject([{ code: 'no_look' }])
  }
  const { app: now } = await push({ look: { style: 'fancy' } })
  expect(now.latest?.issues.map((i) => i.code ?? null)).toEqual([null])
})

test('one still as Aina put it there builds without a look, until anybody changes it', async () => {
  const w = s.world
  const helped = w.agentSession(helper)
  const sample = await createNode(w, ann.session, project, 'app', '範例')
  const { folder: at } = await overview(w, helped, project, sample)
  await repo.catchUp()
  const without = async (says: string, ...by: string[]) => {
    repo.write({ [`${at}/aina.json`]: '{}', [`${at}/src/main.tsx`]: `document.title = '${says}'` })
    await repo.git('add', '-A')
    await repo.git('commit', '-qm', says, ...by)
    expect(await repo.git('push', '-q', 'origin', 'main')).toMatchObject({ code: 0 })
    return (await overview(w, helped, project, sample)).latest
  }
  expect(await without('範例', '--author=Aina <aina@localhost>')).toMatchObject({ ok: true })
  expect(await without('改過')).toMatchObject({ ok: false, issues: [{ code: 'no_look' }] })
})

test('with a look its own parts are only mentioned, and only what the page is made of', async () => {
  const other = { '../../packages/other/src/index.ts': "export const x = () => document.createElement('table')" }
  const { app: now } = await push({ look: { style: 'tool' } }, { ...mine, ...other })
  expect(now.latest?.ok).toBe(true)
  expect(now.latest?.issues.map((i) => i.message)).toEqual([text.apps.build.own.color, text.apps.build.own.button])
})

test('a version from before stays exactly as it was until one with a look goes live', async () => {
  const sheet = { 'src/main.tsx': "import './a.css'\ndocument.title = '舊'", 'src/a.css': 'b { margin: 0 }' }
  const from = await old(sheet)
  await golive(from.build)
  const live = new URL((await app()).live?.url ?? '').pathname
  const was = await served(live)
  expect(was.files).toHaveLength(2)

  // Looking again, and starting again, build nothing: the old source is not tried behind anybody's back.
  s.restart()
  const seen = await app()
  expect([seen.latest?.ok, seen.live?.number, seen.versions[0]?.buildId]).toEqual([true, from.number, from.build])
  expect(await served(live)).toEqual(was)

  const refused = await push({}, { 'src/main.tsx': "document.title = '新'" })
  expect([refused.app.latest?.ok, refused.app.live?.number]).toEqual([false, from.number])
  expect(refused.app.latest?.issues[0]?.code).toBe('no_look')
  expect(await served(live)).toEqual(was)

  // Code it shares with other apps is its source as well.
  repo.write({
    'packages/words/package.json': '{ "name": "words" }',
    'packages/words/src/index.ts': 'export default 1',
  })
  expect((await repo.push('共用的字')).code).toBe(0)
  expect((await app()).latest?.ok).toBe(false)
  expect(await served(live)).toEqual(was)

  const moved = await push({ look: { style: 'tool' } }, { 'src/main.tsx': "document.title = '新'" })
  expect(moved.app.latest?.ok).toBe(true)
  await golive(moved.build)
  expect((await served(live)).html).toContain('data-aina-look="tool"')
  await golive(from.build)
  expect(await served(live)).toEqual(was)
})

test('going back in time to before the look tries the old source, and what is live is the old version', async () => {
  const from = await old({ 'src/main.tsx': "document.title = '以前'" })
  await golive(from.build)
  const live = new URL((await app()).live?.url ?? '').pathname
  const was = await served(live)
  const point = await s.world.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', {
    projectId: project,
    name: '換樣子之前',
  })
  await golive((await push({ look: { style: 'story' } })).build)
  await s.world.ok(ann.session, 'timemachine.rewind', { projectId: project, pointId: point.id })
  // An agent's look waits for what it starts to build.
  const back = await overview(s.world, s.world.agentSession(helper), project, page)
  expect([back.live?.number, back.latest?.ok, back.latest?.issues[0]?.code]).toEqual([from.number, false, 'no_look'])
  expect(await served(live)).toEqual(was)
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
