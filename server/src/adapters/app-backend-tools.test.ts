/**
 * What an AI collaborator writes a server with (docs/decisions/28): asking it something without a browser,
 * reading what its runs did, and the server of an app in development.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { NodeId, ProjectId } from '../core/ids'
import { ainaJson } from '../testing/aina-json'
import {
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
import { createInProcessRunner } from '../testing/backend-runner'
import { type FakeProgram, fakeProgram } from '../testing/fake-terminal'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'

setDefaultTimeout(30_000)

const backend = createInProcessRunner()
let terminal: FakeProgram
let s: ServedWorld
let ann: TestUser
let vi: TestUser
let agent: TestAgent
let project: ProjectId
let page: NodeId
let trips: NodeId
let folder: string
let live: string
let dev: string
/** What `aina-dev` would say the source of the server is now. */
let source = ''

const program = (word: string) =>
  `
export default {
  async fetch(request, env) {
    const q = new URL(request.url).searchParams
    if (q.has('boom')) throw new Error('王小明的電話 0912')
    if (request.method === 'POST') {
      return Response.json({ did: await env.database('TRIPS').insert({ 名稱: '寫' }).then(() => 'done', (e) => e.code) })
    }
    return Response.json({ word: '${word}' })
  },
  async scheduled(controller, env) {
    await env.database('TRIPS').insert({ 名稱: '排程寫的' })
  },
}
`.replaceAll('TRIPS', trips)

const agentSays = () => s.world.agentSession(agent)
const at = () => ({ projectId: project, nodeId: page })
type Called = { version: number | 'dev'; status: number; body: string; error?: string }
const call = (input: object = {}, session = agentSays()) =>
  s.world.invoke(session, 'apps.call', { ...at(), path: '/api/x', ...input })
const called = async (input: object = {}) => {
  const done = await call(input)
  if (!done.ok) throw new Error(done.error.message)
  return done.value as Called
}
type Run = { who: string; version: string; request: string; status: number | null; output?: string; detail?: string }
const logs = async (session = agentSays(), input: object = {}) =>
  (await s.world.ok<{ runs: Run[] }>(session, 'apps.logs', { ...at(), ...input })).runs
/** As the app's own page asks, for a person. */
async function asked(base: string, path: string) {
  const app = await visitor(s, s.world.login(ann.id)).open(base)
  return s.fetch(new URL(`${app.base}${path}`, s.site).href, {
    headers: { ...says.asking, authorization: `Bearer ${app.meta?.token}` },
  })
}

beforeAll(async () => {
  terminal = fakeProgram()
  s = serveWorld({ backendRunner: backend.runner, terminalLink: terminal.connect, sweepMs: 50 })
  const w = s.world
  ann = w.user('小安', { admin: true })
  vi = w.user('小薇')
  project = await w.createProject(ann)
  w.grant(vi, project, 'view', ann)
  agent = w.agent(ann, '小幫手')
  trips = await createNode(w, ann.session, project, 'database', '行程')
  await createNode(w, ann.session, project, 'terminal', '終端機')
  page = await createNode(w, ann.session, project, 'app', '相簿')
  const repo = await checkout(s, project, w.agentToken(agent))
  const app = await overview(w, ann.session, project, page)
  folder = app.folder
  dev = new URL(app.devUrl ?? '').pathname
  repo.write({
    [`${folder}/aina.json`]: ainaJson({ write: [trips] }),
    [`${folder}/src/main.tsx`]: "document.title = '一'",
    [`${folder}/server/index.ts`]: program('上線'),
  })
  expect((await repo.push('改')).code).toBe(0)
  await publish(w, ann, project, page, (await overview(w, ann.session, project, page)).versions[0]?.buildId ?? '')
  await openTo(w, ann, project, page, 'members')
  live = new URL((await overview(w, ann.session, project, page)).live?.url ?? '').pathname
  terminal.dev.set(project, (path) => {
    if (path === `${dev}@aina/start`) return { type: 'text/javascript', body: '' }
    if (!path.startsWith(`${dev}@aina/server?`)) return { type: 'text/plain', body: '', status: 404 }
    const hash = String(Bun.hash(source))
    const files = path.endsWith(`=${hash}`)
      ? null
      : [{ path: `${folder}/server/index.ts`, encoding: 'utf8', content: source }]
    return { type: 'application/json', body: JSON.stringify({ hash, files }) }
  })
  source = program('改到一半')
})
beforeEach(() => {
  backend.printing = ''
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

describe('call_app', () => {
  test('the agent asks the preview as itself, and can only read', async () => {
    expect(await called()).toMatchObject({ version: 2, status: 200, body: '{"word":"上線"}' })
    expect(JSON.parse((await called({ method: 'POST' })).body).did).not.toBe('done')
    expect(backend.units().map((u) => [u.who, u.mode])).toContainEqual([`agent:${agent.id}`, 'preview'])
  })

  test('scheduled() runs once where nothing can be changed', async () => {
    const done = await s.world.ok<{ ran: boolean; detail: string }>(agentSays(), 'apps.call', {
      ...at(),
      event: 'scheduled',
    })
    expect(done.ran).toBe(false)
    expect(done.detail).toContain('只能讀資料')
    expect((await logs()).some((r) => r.request === 'scheduled')).toBe(true)
  })

  test('only the server of the app is there to ask', async () => {
    for (const path of ['/api/../_aina/me', '//other.test/api/x', '/x/y']) {
      const done = await call({ path })
      expect([path, !done.ok && done.error.code]).toEqual([path, 'invalid'])
    }
  })

  test('it stops with a person in control, without write access, and for people', async () => {
    const { aina } = s.world.aina
    const code = async (session = agentSays()) => {
      const done = await call({}, session)
      return done.ok ? 'done' : done.error.code
    }
    for (const state of ['human', 'paused'] as const) {
      aina.setBrowserState(agent.id, project, state)
      expect([state, await code()]).toEqual([state, 'not_allowed'])
    }
    aina.setBrowserState(agent.id, project, 'on')
    for (const [access, said] of [
      ['read', 'forbidden'],
      ['private', 'not_found'],
    ] as const) {
      aina.setAgentProject(agent.id, project, access)
      expect([access, await code()]).toEqual([access, said])
    }
    aina.setAgentProject(agent.id, project, 'write')
    expect(await code(ann.session)).toBe('not_found')
    expect(await code()).toBe('done')
  })
})

describe('get_app_logs', () => {
  test('an agent reads what its own requests printed, and of others on the live version only how they went', async () => {
    backend.printing = '王小明看了第 3 頁'
    await asked(live, 'api/x?q=secret')
    await asked(live, 'api/x?boom=1')
    await asked(`${live}preview/2/`, 'api/previewed')
    backend.printing = '我自己印的'
    await called({ path: '/api/mine?q=secret' })

    const mine = await logs()
    expect(mine[0]).toMatchObject({ who: '你自己', version: 'preview', request: 'GET /api/mine', output: '我自己印的' })
    const theirs = mine.filter((r) => r.who === '小安')
    expect(theirs.map((r) => r.version)).toEqual(['live', 'live'])
    const failed = theirs.find((r) => r.status === null)
    expect(failed?.detail).toContain(`${folder}/server/index.ts:`)
    expect(JSON.stringify(mine)).not.toContain('王小明')
    expect(JSON.stringify(mine)).not.toContain('secret')

    // A person who develops it sees all of it.
    const all = JSON.stringify(await logs(ann.session, { limit: 100 }))
    expect(all).toContain('王小明看了第 3 頁')
    expect(all).toContain('王小明的電話')
    expect(all).toContain('GET /api/previewed')
    expect((await logs(agentSays(), { failedOnly: true })).every((r) => r.status === null)).toBe(true)
  })

  test('someone who may only look has no logs', async () => {
    const done = await s.world.invoke(vi.session, 'apps.logs', at())
    expect(!done.ok && done.error.code).toBe('forbidden')
  })
})

describe('the server of an app in development', () => {
  test('is what the terminal has now, and the next request after a change gets the change', async () => {
    source = program('第一次')
    expect(await (await asked(dev, 'api/x')).json()).toEqual({ word: '第一次' })
    source = program('第二次')
    expect(await (await asked(dev, 'api/x')).json()).toEqual({ word: '第二次' })
    expect(await called({ version: 'dev' })).toMatchObject({ version: 'dev', body: '{"word":"第二次"}' })
    expect(backend.units().map((u) => u.mode)).toContain('dev')
    expect((await logs()).some((r) => r.version === 'dev')).toBe(true)
  })

  test('says where it does not build, and only reads', async () => {
    source = 'export default { fetch: ( }'
    const broken = await called({ version: 'dev' })
    expect([broken.status, broken.error]).toEqual([500, 'build'])
    expect(broken.body).toContain(`${folder}/server/index.ts:1:`)
    source = program('好了')
    expect(JSON.parse((await called({ version: 'dev', method: 'POST' })).body).did).not.toBe('done')
  })

  test('is not there when nothing answers in the terminal', async () => {
    const keep = terminal.dev.get(project)
    terminal.dev.delete(project)
    const off = await called({ version: 'dev' })
    expect([off.status, off.error]).toEqual([503, 'unavailable'])
    if (keep) terminal.dev.set(project, keep)
  })
})
