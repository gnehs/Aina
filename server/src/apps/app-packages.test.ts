import { afterAll, beforeAll, expect, test } from 'bun:test'
import { configFromEnv } from '../app'
import type { NodeId, ProjectId } from '../core/ids'
import { text } from '../core/text'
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
import { createInProcessRunner } from '../testing/backend-runner'
import { type FakeNpm, fakeNpm } from '../testing/npm'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'

/** From a push to the list a person sees before the app goes live. */
let npm: FakeNpm
let s: ServedWorld
let ann: TestUser
let agent: TestAgent
let project: ProjectId
let trip: NodeId
let budget: NodeId
let repo: Checkout
let folders: string[]
/** (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add)) */
const addWasm = Buffer.from('0061736d0100000001070160027f7f017f030201000707010361646400000a09010700200020016a0b', 'hex')

/** As the agent, whose question waits for what is still being built. */
const see = (node: NodeId) => overview(s.world, s.world.agentSession(agent), project, node)
beforeAll(async () => {
  npm = fakeNpm()
  npm.add({ name: 'left', version: '1.0.0' }, { 'index.js': 'module.exports = "LEFT ONE"' })
  npm.add({ name: 'left', version: '1.1.0' }, { 'index.js': 'module.exports = "LEFT TWO"' })
  npm.add({ name: 'right', version: '1.0.0' }, { 'index.js': 'module.exports = "RIGHT"' })
  npm.add({ name: 'maker', version: '1.0.0' }, { 'index.js': 'module.exports = (s) => new Function("a", s)' })
  const calls = "import add from './add.wasm'\nexport default (a, b) => new WebAssembly.Instance(add).exports.add(a, b)"
  npm.add({ name: 'adder', version: '1.0.0' }, { 'index.js': calls, 'add.wasm': addWasm })
  s = serveWorld({ npm: npm.url, backendRunner: createInProcessRunner().runner })
  ann = s.world.user('小安')
  project = await s.world.createProject(ann)
  agent = s.world.agent(ann, '小幫手')
  trip = await createNode(s.world, ann.session, project, 'app', '行程')
  budget = await createNode(s.world, ann.session, project, 'app', '預算')
  repo = await checkout(s, project, s.world.agentToken(agent))
  folders = [(await see(trip)).folder, (await see(budget)).folder]
})
afterAll(async () => {
  await s.close()
  await npm.stop()
  cleanupTempDirs()
})

const [show, silent] = ["import x from 'left'\ndocument.title = x\n", "document.title = 'none'\n"]
const push = async (files: Record<string, string>) => {
  repo.write(files)
  const r = await repo.push()
  if (r.code !== 0) throw new Error(r.out)
  return r.out
}

test('a push with a package builds a version that says what came from npm, and only for the app that uses it', async () => {
  await push({ [`${folders[0]}/src/main.tsx`]: silent, [`${folders[1]}/src/main.tsx`]: silent })
  const before = { trip: (await see(trip)).versions.length, budget: (await see(budget)).versions.length }
  const out = await push({ ...npm.repo({ left: '1.0.0' }), [`${folders[0]}/src/main.tsx`]: show })
  expect(out).toContain('建置成功')
  const now = await see(trip)
  expect(now.versions[0]?.packages).toEqual([{ name: 'left', version: '1.0.0', bytes: expect.any(Number) }])
  // The lockfile is everyone's, but nothing about the other app changed.
  expect((await see(budget)).versions.length).toBe(before.budget)
  expect(now.versions.length).toBe(before.trip + 1)
})

test('another version of a package is another version of the app, though its own files are the same', async () => {
  const before = (await see(trip)).versions.length
  await push(npm.repo({ left: '1.1.0' }))
  expect((await see(trip)).versions[0]?.packages).toMatchObject([{ name: 'left', version: '1.1.0' }])
  // One nobody imports changes no app.
  await push(npm.repo({ left: '1.1.0', right: '1.0.0' }))
  expect((await see(trip)).versions.length).toBe(before + 1)
})

test('only who may open the app sees what it is made of; someone with its link gets the app and nothing about npm', async () => {
  const vi = s.world.user('小薇')
  s.world.grant(vi, project, 'view', ann)
  const version = (await see(trip)).versions[0]
  await publish(s.world, ann, project, trip, version?.buildId ?? null)
  expect(await overview(s.world, vi.session, project, trip)).toMatchObject({ live: null, versions: [], latest: null })
  await openTo(s.world, ann, project, trip, 'members')
  expect((await overview(s.world, vi.session, project, trip)).versions[0]?.packages).toMatchObject([{ name: 'left' }])

  const link = (await openTo(s.world, ann, project, trip, 'link')).link ?? ''
  const asked = npm.asked.length
  const guest = visitor(s, null)
  const page = await guest.open(link)
  expect(await (await page.file(page.script())).text()).toContain('LEFT TWO')
  expect((await page.api('apps.get', { projectId: project, nodeId: trip })).status).toBe(404)
  // An app makes its own pages out of any address that names no file, so that is the app once more.
  const further = await guest.open(new URL('npm/left', link).href)
  expect([further.status, further.base]).toEqual([200, page.base])
  expect(further.body).not.toContain('left')
  for (const path of ['npm/left/-/left-1.1.0.tgz', 'packages/left-1.1.0.tgz'])
    expect([path, (await guest.request(`${page.base}${path}`)).status]).toEqual([path, 404])
  // Asked for with what the visitor's own page has, so it is not for want of a token.
  expect(await page.renew()).toBe(200)
  for (const path of ['npm/left', 'packages/left', 'npm/left/-/left-1.1.0.tgz'])
    expect([path, (await page.ask(path)).status]).toEqual([path, 404])
  expect(npm.asked.length).toBe(asked)
  await openTo(s.world, ann, project, trip, 'private')
})

test('what will not work when it runs is said to who pushed, and stays with the version', async () => {
  const out = await push({
    ...npm.repo({ left: '1.1.0', maker: '1.0.0' }),
    [`${folders[1]}/src/main.tsx`]: "import make from 'maker'\nconsole.log(make)\n",
  })
  expect(out).toContain('建置成功')
  expect(out).toContain('maker@1.0.0 裡有 eval 或 new Function')
})

test('npm being away keeps what is live, piles up no failures, and mends itself', async () => {
  const live = (await see(trip)).versions[0]
  await publish(s.world, ann, project, trip, live?.buildId ?? null)
  npm.state.down = true
  const files = { ...npm.repo({ left: '1.0.0', maker: '1.0.0', right: '1.0.0' }) }
  files[`${folders[0]}/src/main.tsx`] = "import r from 'right'\ndocument.title = r\n"
  expect(await push(files)).toContain('連不到 npm')
  const asked = npm.asked.length
  for (let i = 0; i < 3; i++) await see(trip)
  expect(npm.asked.length).toBe(asked)
  for (let i = 0; i < 3; i++) {
    s.advance(61_000)
    await see(trip)
  }
  expect(npm.asked.length).toBeGreaterThan(asked)
  const failing = await see(trip)
  expect(failing.live?.buildId).toBe(live?.buildId)
  expect(failing.versions[0]?.buildId).toBe(live?.buildId)

  npm.state.down = false
  s.advance(61_000)
  const mended = await see(trip)
  expect(mended.versions[0]?.packages).toMatchObject([{ name: 'right' }])
})

test('another npm is for tests: on this machine, and never where Aina is in use', () => {
  const at = 'http://localhost:4873'
  expect(configFromEnv({ AINA_NPM_REGISTRY: at }).npm).toBe(at)
  expect(() => configFromEnv({ AINA_NPM_REGISTRY: 'https://npm.example' })).toThrow(text.cli.badNpm)
  expect(() => configFromEnv({ AINA_NPM_REGISTRY: at, NODE_ENV: 'production' })).toThrow(text.cli.npmInProduction)
  expect(configFromEnv({ NODE_ENV: 'production' }).npm).toBeUndefined()
})

test('a program imports a .wasm of the repo or of a package as a WebAssembly.Module or as bytes, and a page may not', async () => {
  const [folder] = folders
  const server = [
    "import added from 'adder'",
    "import theirs from 'adder/add.wasm'",
    "import ours from './add.wasm'",
    "import theirBytes from 'adder/add.wasm' with { type: 'bytes' }",
    "import ourBytes from './add.wasm' with { type: 'bytes' }",
    'const add = (module) => new WebAssembly.Instance(module).exports.add(40, 2)',
    'const compiled = (bytes) => add(new WebAssembly.Module(bytes))',
    'export default { fetch: () => Response.json([add(ours), add(theirs), compiled(ourBytes), compiled(theirBytes), added(1, 2)]) }',
  ].join('\n')
  repo.write({ [`${folder}/server/add.wasm`]: addWasm })
  await push({
    ...npm.repo({ adder: '1.0.0' }),
    [`${folder}/server/index.ts`]: server,
    [`${folder}/src/main.tsx`]: silent,
  })
  const [version] = (await see(trip)).versions
  await publish(s.world, ann, project, trip, version?.buildId ?? null)
  const page = await visitor(s, s.world.login(ann.id)).open(
    (await overview(s.world, ann.session, project, trip)).live?.url ?? '',
  )
  const headers = { ...says.asking, authorization: `Bearer ${page.meta?.token}` }
  const answer = await s.fetch(new URL(`${page.base}api/sum`, s.site).href, { headers })
  expect(await answer.json()).toEqual([42, 42, 42, 42, 3])

  for (const from of ['adder/add.wasm', '../server/add.wasm']) {
    repo.write({ [`${folder}/src/main.tsx`]: `import m from '${from}'\nconsole.log(m)\n` })
    expect(await repo.push().then((r) => r.out)).toContain('.wasm')
    expect((await see(trip)).latest?.issues.map((i) => i.message).join()).toContain('.wasm')
  }
})
