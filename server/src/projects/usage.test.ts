/** Who is told what about the disk projects take. How it is counted is store/usage.test.ts. */
import { expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ProjectUsage } from '../actions/usage'
import { mintSession } from '../core/actor'
import type { NodeId } from '../core/ids'
import { createNode } from '../testing/apps'
import { tempDir } from '../testing/tmp'
import { createWorld } from '../testing/world'

type Answer = {
  mine: ProjectUsage[]
  others: (ProjectUsage & { owner: string })[] | null
  freeBytes: number | null
}

async function two() {
  const w = createWorld()
  const ann = w.user('小安', { admin: true })
  const bob = w.user('小布')
  const hers = await w.createProject(ann, '小安的帳本')
  const his = await w.createProject(bob, '小布的旅行')
  const shared = await w.createProject(ann, '分享給小布的')
  w.grant(bob, shared, 'develop', ann)
  await createNode(w, bob.session, his, 'doc', '日記的標題')
  return { w, ann, bob, hers, his, shared }
}

test('a person is told of the projects they own, archived ones too, and of nothing else', async () => {
  const { w, ann, bob, hers, his, shared } = await two()
  await w.ok(bob.session, 'projects.retire', { projectId: his })
  const answer = await w.ok<Answer>(bob.session, 'projects.usage', {})
  expect(answer.mine.map((p) => [p.id, p.name, p.state])).toEqual([[his, '小布的旅行', 'retired']])
  expect([answer.others, answer.freeBytes]).toEqual([null, null])
  const said = (await w.http(bob.session, 'projects.usage', {})).body
  for (const theirs of [hers, shared, '小安的帳本', '分享給小布的', ann.id]) expect(said).not.toContain(theirs)

  const [only] = answer.mine
  expect(only?.total).toBe(Object.values(only?.parts ?? {}).reduce((n: number, b) => n + (b ?? 0), 0))
  expect(only?.parts.content).toBeGreaterThan(0)
  expect(only?.parts.history).toBeGreaterThan(0)
})

test('an admin is also told the name, owner and size of the others, and nothing of what is in them', async () => {
  const { w, ann, hers, his, shared } = await two()
  const answer = await w.ok<Answer>(ann.session, 'projects.usage', {})
  expect(answer.mine.map((p) => p.id).sort()).toEqual([hers, shared].sort())
  expect(answer.others?.map((p) => [p.id, p.name, p.owner])).toEqual([[his, '小布的旅行', '小布']])
  expect(answer.freeBytes).toBeGreaterThan(0)
  expect((await w.http(ann.session, 'projects.usage', {})).body).not.toContain('日記的標題')
})

test('an AI agent cannot ask, nor can an app in its visitor’s name', async () => {
  const { w, ann, hers } = await two()
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  expect(await w.invoke(agent, 'projects.usage', {})).toMatchObject({ ok: false, error: { code: 'not_found' } })
  const page = { id: 'nod_app' as NodeId, title: null }
  const scope = { project: hers, page, nodes: new Map(), files: true, preview: false }
  const app = mintSession(ann.session.actor, { kind: 'app', appId: page.id }, scope)
  expect(await w.invoke(app, 'projects.usage', {})).toMatchObject({ ok: false, error: { code: 'not_found' } })
})

test('who stops being an admin, or loses a project, while it is measured is answered as they are by then', async () => {
  const dir = tempDir('aina-usage-world')
  const release = Promise.withResolvers<void>()
  const asked = Promise.withResolvers<void>()
  let asks = 0
  const w = createWorld(dir, {
    terminalLink: () =>
      ({
        connected: true,
        rest: () => undefined,
        wake: () => undefined,
        stop: async () => undefined,
        ask: async (name: string) => {
          if (name === 'folder_size') {
            asks += 1
            asked.resolve()
            await release.promise
            return { value: { bytes: 7 }, body: Buffer.alloc(0) }
          }
          if (name === 'hello') return { value: { problem: null, kind: 'linux', limits: {}, given: {} } }
          if (name === 'list') return { value: { commands: [], usage: { memoryMb: 0, diskMb: null } } }
          return { value: {}, body: Buffer.alloc(0) }
        },
      }) as never,
  })
  const ann = w.user('小安', { admin: true })
  const bob = w.user('小布')
  w.user('小城', { admin: true })
  const kept = await w.createProject(ann, '留著的')
  const given = await w.createProject(ann, '送人的')
  await w.createProject(bob, '小布的')
  mkdirSync(join(dir, 'workspaces', kept), { recursive: true })
  writeFileSync(join(dir, 'workspaces', kept, 'f'), 'x')

  const first = w.ok<Answer>(ann.session, 'projects.usage', {})
  const second = w.ok<Answer>(ann.session, 'projects.usage', {})
  await asked.promise
  w.aina.aina.setAdmin(ann.id, false)
  w.aina.aina.setProjectOwner(given, bob.id)
  release.resolve()

  for (const answer of await Promise.all([first, second])) {
    expect(answer.mine.map((p) => [p.id, p.parts.terminal])).toEqual([[kept, 7]])
    expect([answer.others, answer.freeBytes]).toEqual([null, null])
  }
  // Both waited for one measurement. A project without a folder is not asked about.
  expect(asks).toBe(1)
})

test('with the terminal program unreachable the working folder is unknown and the rest is there', async () => {
  const dir = tempDir('aina-usage-world')
  const w = createWorld(dir, {
    terminalLink: () =>
      ({
        connected: false,
        rest: () => undefined,
        wake: () => undefined,
        stop: async () => undefined,
        ask: () => Promise.reject(new Error('gone')),
      }) as never,
  })
  const ann = w.user('小安')
  const withFolder = await w.createProject(ann, '有資料夾')
  const without = await w.createProject(ann, '沒有資料夾')
  mkdirSync(join(dir, 'workspaces', withFolder), { recursive: true })

  const { mine } = await w.ok<Answer>(ann.session, 'projects.usage', {})
  const of = (id: string) => mine.find((p) => p.id === id)?.parts
  expect(of(withFolder)?.terminal).toBeNull()
  expect(of(withFolder)?.content).toBeGreaterThan(0)
  expect(of(without)?.terminal).toBe(0)
})
