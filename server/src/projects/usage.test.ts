/** Who is told what about the disk projects take. How it is counted is store/usage.test.ts. */
import { expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OwnUsage, ProjectUsage } from '../actions/usage'
import { mintSession } from '../core/actor'
import { notFound } from '../core/errors'
import type { NodeId } from '../core/ids'
import { text } from '../core/text'
import { ProgramFailure } from '../programs/wire'
import { createNode } from '../testing/apps'
import { tempDir } from '../testing/tmp'
import { createWorld } from '../testing/world'

type Answer = {
  mine: OwnUsage[]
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

/** A terminal program that answers as told. `failing`: one too old to know what it is asked. */
async function withTerminal(answers: { clearable: number | null; busy: boolean; failing: boolean }) {
  const dir = tempDir('aina-usage-world')
  const asked: { name: string; project: string }[] = []
  const w = createWorld(dir, {
    terminalLink: () =>
      ({
        connected: true,
        rest: () => undefined,
        wake: () => undefined,
        stop: async () => undefined,
        ask: async (name: string, input: { project: string }) => {
          if (name.startsWith('clear')) {
            asked.push({ name, project: input.project })
            if (answers.failing) throw new ProgramFailure('internal')
            return { value: { bytes: answers.busy ? 0 : answers.clearable, busy: answers.busy }, body: Buffer.alloc(0) }
          }
          if (name === 'folder_size') return { value: { bytes: 300 * 1024 * 1024 }, body: Buffer.alloc(0) }
          if (name === 'hello') return { value: { problem: null, kind: 'linux', limits: {}, given: {} } }
          if (name === 'list') return { value: { commands: [], usage: { memoryMb: 0, diskMb: null } } }
          return { value: {}, body: Buffer.alloc(0) }
        },
      }) as never,
  })
  const ann = w.user('小安', { admin: true })
  const bob = w.user('小布')
  const his = await w.createProject(bob, '小布的旅行')
  mkdirSync(join(dir, 'workspaces', his), { recursive: true })
  return { w, ann, bob, his, asked }
}

test('the owner is told how much of the terminal can be cleared, an admin is not, and an old program has nothing', async () => {
  const answers = { clearable: 200 * 1024 * 1024, busy: false, failing: false }
  const { w, ann, bob, his } = await withTerminal(answers)
  const mine = async () => (await w.ok<Answer>(bob.session, 'projects.usage', {})).mine[0]
  expect(await mine()).toMatchObject({ id: his, clearable: answers.clearable })
  const seen = (await w.ok<Answer>(ann.session, 'projects.usage', {})).others?.[0]
  expect(seen?.id).toBe(his)
  expect(seen).not.toHaveProperty('clearable')
  answers.failing = true
  expect(await mine()).toMatchObject({ clearable: 0, parts: { terminal: 300 * 1024 * 1024 } })
})

test('the owner clears it, archived or not, and is told why when something runs there', async () => {
  const answers: Parameters<typeof withTerminal>[0] = { clearable: 5_000_000, busy: false, failing: false }
  const { w, bob, his, asked } = await withTerminal(answers)
  const clear = () => w.invoke(bob.session, 'projects.clear_terminal', { projectId: his })
  expect(await clear()).toMatchObject({ ok: true, value: { cleared: 5_000_000 } })
  answers.busy = true
  expect(await clear()).toMatchObject({ ok: false, error: { code: 'not_allowed', message: text.terminal.inUse } })
  answers.busy = false
  // Still at it is not the same as nothing to clear.
  for (const cleared of [null, 0]) {
    answers.clearable = cleared
    expect(await clear()).toMatchObject({ ok: true, value: { cleared } })
  }
  answers.clearable = 5_000_000
  await w.ok(bob.session, 'projects.retire', { projectId: his })
  expect(await clear()).toMatchObject({ ok: true, value: { cleared: 5_000_000 } })
  answers.failing = true
  expect(await clear()).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  expect(asked.map((a) => a.project)).toEqual([his, his, his, his, his, his])
})

test('nobody else clears it: no admin, no member, no AI agent and no app, and all are told the same', async () => {
  const { w, ann, bob, his, asked } = await withTerminal({ clearable: 5_000_000, busy: false, failing: false })
  const cat = w.user('小城')
  const dan = w.user('小丹')
  w.grant(cat, his, 'develop', bob)
  const page = { id: 'nod_app' as NodeId, title: null }
  const scope = { project: his, page, nodes: new Map(), files: true, preview: false }
  const none = { ok: false as const, error: notFound }
  for (const [who, session] of [
    ['an admin', ann.session],
    ['a member', cat.session],
    ['a stranger', dan.session],
    ['the owner’s own agent', w.agentSession(w.agent(bob, 'Rakazo'))],
    ['an app the owner has open', mintSession(bob.session.actor, { kind: 'app', appId: page.id }, scope)],
  ] as const) {
    expect([who, await w.invoke(session, 'projects.clear_terminal', { projectId: his })]).toEqual([who, none])
  }
  expect(asked).toEqual([])
})
