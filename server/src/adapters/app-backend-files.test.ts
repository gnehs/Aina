/**
 * `env.readFile` (docs/decisions/66): which files an app's server may read, and what becomes of one that is
 * being read. What goes between the program and aina is tested with the real runner (backend/host.test.ts).
 */

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { fstatSync } from 'node:fs'
import type { AppConnections } from '../actions/app-connections'
import { automationCaller, type Duty } from '../auth/automation'
import type { BuildId, NodeId, ProjectId, TriggerId } from '../core/ids'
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
import { bytesOf, filesClient } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestUser } from '../testing/world'

setDefaultTimeout(30_000)

/** Something a test does while the program waits for another service. */
let meanwhile: (() => Promise<unknown>) | null = null
const connections: AppConnections = {
  async send() {
    await meanwhile?.()
    return { kind: 'response', status: 200, headers: [], body: new Blob(['ok']).stream() }
  },
}

const program = `
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const file = JSON.parse(url.searchParams.get('file') ?? 'null')
    switch (url.pathname) {
      case '/api/read': {
        const got = await env.readFile(file).catch((e) => e)
        if (!(got instanceof Response)) return Response.json({ code: got.code, message: got.message }, { status: 418 })
        return new Response(got.body)
      }
      case '/api/head': {
        const got = await env.readFile(file)
        await got.body.cancel()
        return Response.json([...got.headers])
      }
      case '/api/many': {
        for (let n = 0; n < 101; n++) await (await env.readFile(file)).arrayBuffer()
        return new Response(await (await env.weather.fetch('/v1')).text())
      }
      case '/api/give-up': {
        const reader = (await env.readFile(file)).body.getReader()
        await reader.read()
        await reader.cancel()
        return new Response('gave up')
      }
      case '/api/cut': {
        const reader = (await env.readFile(file)).body.getReader()
        await reader.read()
        await env.weather.fetch('/now').catch(() => 0)
        const rest = async () => { while (!(await reader.read()).done); return 'whole' }
        globalThis.ainaRead = await rest().catch(() => 'broke')
        return new Response('after')
      }
    }
    return new Response('', { status: 404 })
  },
  async scheduled(controller, env) {
    const found = await env.listFiles().then((l) => l.files.find((f) => f.name === '帳本.txt')).catch(() => null)
    const read = found && (await env.readFile(found).then((r) => r.text()))
    globalThis.ainaByItself = read ?? (await env.readFile({ id: controller.cron }).then(() => 'read', (e) => e.code))
  },
}
`

let s: ServedWorld
let ann: TestUser
let bo: TestUser
let project: ProjectId

type App = { id: NodeId; url: string; previewUrl: string; buildId: BuildId }
/** One app that declares nothing of the library, one that declares all of it. */
let narrow: App
let wide: App

/** A file in the folder of each app, one only the library has, and more that nobody here may read. */
type Ref = { id: string; version?: number }
let own: Ref
let library: Ref
let trashed: Ref
let elsewhere: Ref
let big: Ref
/** More than one piece of a file stream, and of a length nothing else open has. */
const content = new Uint8Array(1536 * 1024 + 13).map((_, n) => (n * 7) % 253)

async function makeApp(title: string, manifest: object): Promise<App> {
  const w = s.world
  const id = await createNode(w, ann.session, project, 'app', title)
  const { folder } = await overview(w, ann.session, project, id)
  const repo = await checkout(s, project, w.agentToken(w.agent(ann, `寫${title}`)))
  repo.write({
    [`${folder}/aina.json`]: ainaJson({ connect: { weather: { url: 'https://weather.example' } }, ...manifest }),
    [`${folder}/src/main.tsx`]: "document.title = '檔'",
    [`${folder}/server/index.ts`]: program,
  })
  expect((await repo.push()).code).toBe(0)
  const [build] = (await overview(w, ann.session, project, id)).versions
  await publish(w, ann, project, id, build?.buildId ?? null)
  await openTo(w, ann, project, id, 'members')
  const { live } = await overview(w, ann.session, project, id)
  return { id, url: live?.url ?? '', previewUrl: build?.previewUrl ?? '', buildId: build?.buildId as BuildId }
}

/** Uploaded through the app's own page, so it goes into the app's own folder. */
async function keep(app: App, name: string, bytes: Uint8Array, more: object = {}): Promise<Ref> {
  const page = await visitor(s, s.world.login(ann.id)).open(app.url)
  const started = await page.api('files.start_own_upload', { name, size: bytes.length, ...more })
  const { value } = (await started.json()) as { value: { uploadId: string } }
  const sent = await page.ask(`uploads/${value.uploadId}?offset=0`, { method: 'PUT', body: bytesOf(bytes) })
  return ((await sent.json()) as { value: Required<Ref> }).value
}

beforeAll(async () => {
  s = serveWorld({ backendRunner: createInProcessRunner().runner, appConnections: connections, sweepMs: 50 })
  const w = s.world
  ann = w.user('小安')
  bo = w.user('小博')
  project = await w.createProject(ann)
  await w.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })
  w.grant(bo, project, 'use', ann)
  narrow = await makeApp('相片牆', {})
  wide = await makeApp('總管', { files: true })
  own = await keep(narrow, '清單.txt', bytesOf('第一版'))
  await keep(narrow, '清單.txt', bytesOf('第二版'), { replace: true })
  big = await keep(narrow, '模型.bin', content)
  const files = filesClient(w, ann, project, s.site)
  library = await files.upload('帳本.txt', '整個檔案庫才看得到')
  trashed = await files.upload('丟掉.txt', '垃圾桶裡的')
  await files.write('files.delete', { fileIds: [trashed.id] })
  const other = await w.createProject(ann, '別的專案')
  elsewhere = await filesClient(w, ann, other, s.site).upload('別處.txt', '別的專案的')
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

async function ask(app: App, who: TestUser, path: string, file: unknown, url = app.url) {
  const page = await visitor(s, s.world.login(who.id)).open(url)
  return s.fetch(new URL(`${page.base}api/${path}?file=${encodeURIComponent(JSON.stringify(file))}`, s.site).href, {
    headers: { ...says.asking, authorization: `Bearer ${page.meta?.token}` },
  })
}
const textOf = async (app: App, file: Ref) => (await ask(app, bo, 'read', file)).text()
const answerTo = async (app: App, file: unknown) => {
  const res = await ask(app, bo, 'read', file)
  return [res.status, await res.text()]
}

describe('what an app’s server reads of a file', () => {
  test('every byte, of the current version or the one asked for, with its type and length', async () => {
    const got = new Uint8Array(await (await ask(narrow, bo, 'read', big)).arrayBuffer())
    expect(Buffer.from(got).equals(Buffer.from(content))).toBe(true)
    expect([await textOf(narrow, { id: own.id }), await textOf(narrow, { id: own.id, version: 1 })]).toEqual([
      '第二版',
      '第一版',
    ])
    expect(await (await ask(narrow, bo, 'head', { id: own.id })).json()).toEqual([
      ['content-length', '9'],
      ['content-type', 'text/plain'],
    ])
  })

  test('its own folder, and the whole library once aina.json says "files": true', async () => {
    expect(await textOf(wide, library)).toBe('整個檔案庫才看得到')
    expect(await textOf(wide, { id: own.id })).toBe('第二版')
    expect((await answerTo(narrow, library))[0]).toBe(418)
    // A preview reads too: it changes nothing.
    expect(await (await ask(narrow, ann, 'read', { id: own.id }, narrow.previewUrl)).text()).toBe('第二版')
  })

  test('whatever is wrong, it is told the same', async () => {
    const refused = await answerTo(narrow, library)
    expect(JSON.parse(refused[1] as string)).toMatchObject({ code: 'not_found' })
    for (const file of [
      elsewhere,
      trashed,
      { id: 'fil_01ARZ3NDEKTSV4RRFFQ69G5FAV' },
      { id: own.id, version: 99 },
      { id: own.id, version: -1 },
      { id: own.id, version: 1.5 },
      { id: '../../aina.db' },
      { id: 'x'.repeat(5000) },
      { id: 7 },
    ]) {
      expect([file, await answerTo(narrow, file)]).toEqual([file, refused])
    }
    for (const file of [elsewhere, trashed]) expect(await answerTo(wide, file)).toEqual(refused)
  })

  test('an automation reads in scheduled() what aina.json of its app lets it', async () => {
    const read = async (app: App) => {
      const duty: Duty = { triggerId: 'trg_one' as TriggerId, projectId: project, source: 'cron', person: ann.id }
      const label = new URL(app.url).pathname.split('/')[2] ?? ''
      const ran = await s.world.aina.backends.scheduled({
        caller: automationCaller(duty, app.buildId, () => true),
        place: { label, at: { kind: 'live' } },
        trial: null,
        at: { cron: library.id, scheduledTime: 0 },
      })
      expect(ran).toEqual({ ok: true })
      return (globalThis as { ainaByItself?: string }).ainaByItself
    }
    expect([await read(wide), await read(narrow)]).toEqual(['整個檔案庫才看得到', 'not_found'])
  })

  test('is none of the requests a run may send out', async () => {
    expect(await (await ask(narrow, bo, 'many', own)).text()).toBe('ok')
  })
})

/** Descriptors of this process that are open on a file as long as `content`. */
function held(): number {
  let n = 0
  for (let fd = 0; fd < 4096; fd++) {
    try {
      const of = fstatSync(fd)
      if (of.isFile() && of.size === content.length) n++
    } catch {
      // Not open.
    }
  }
  return n
}
const letGo = async () => {
  for (let n = 0; held() > 0 && n < 500; n++) await Bun.sleep(10)
  return held()
}

describe('a file that is being read', () => {
  test('is closed when the program gives it up', async () => {
    expect(await (await ask(narrow, bo, 'give-up', big)).text()).toBe('gave up')
    expect(await letGo()).toBe(0)
  })

  test('breaks off and is closed once the person may not go on', async () => {
    let during = 0
    meanwhile = async () => {
      during = held()
      await s.world.ok(ann.session, 'members.remove', { projectId: project, userId: bo.id })
    }
    expect((await ask(narrow, bo, 'cut', big)).status).toBe(404)
    for (let n = 0; !('ainaRead' in globalThis) && n < 500; n++) await Bun.sleep(10)
    expect((globalThis as { ainaRead?: string }).ainaRead).toBe('broke')
    expect(during).toBeGreaterThan(0)
    expect(await letGo()).toBe(0)
    meanwhile = null
  })
})
