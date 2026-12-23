import { afterEach, describe, expect, test } from 'bun:test'
import { agentAccesses } from '../core/access'
import { mintSession } from '../core/actor'
import type { NodeId, ProjectId } from '../core/ids'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestAgent } from '../testing/world'

afterEach(cleanupTempDirs)

async function world() {
  const w = createWorld()
  const ann = w.user('小安')
  const travel = await w.createProject(ann, '家庭旅行')
  const money = await w.createProject(ann, '家計簿')
  const [rakazo, muse] = [w.agent(ann, 'Rakazo'), w.agent(ann, 'Muse')]
  const [asRakazo, asMuse] = [w.agentSession(rakazo), w.agentSession(muse)]
  /** What each of the named projects is to this session. */
  const holds = async (session: typeof asMuse, ...projects: ProjectId[]) => {
    const out: string[] = []
    for (const projectId of projects) {
      const r = await w.invoke(session, 'projects.get', { projectId })
      out.push(r.ok ? (r.value as { project: { role: string } }).project.role : r.error.code)
    }
    return out
  }
  const scope = (agent: TestAgent, to: 'all' | 'listed') =>
    w.ok(ann.session, 'agents.set_scope', { agentId: agent.id, scope: to })
  const set = (agent: TestAgent, projectId: ProjectId, access: string) =>
    w.ok(ann.session, 'agents.set_project_access', { agentId: agent.id, projectId, access })
  return { w, ann, travel, money, rakazo, muse, asRakazo, asMuse, holds, scope, set }
}

test('one agent can be given less than another, project by project, and the other keeps everything', async () => {
  const { w, travel, money, muse, asRakazo, asMuse, holds, set } = await world()
  await set(muse, travel, 'read')
  await set(muse, money, 'private')
  expect(await holds(asMuse, travel, money)).toEqual(['view', 'not_found'])
  expect(await holds(asRakazo, travel, money)).toEqual(['develop', 'develop'])
  await set(muse, money, 'write')
  expect(await holds(asMuse, money)).toEqual(['develop'])
  w.close()
})

test('the strictest holds: what is set for one agent never gives back what is kept from all', async () => {
  const { w, ann, travel, muse, asMuse, holds, set } = await world()
  const role = { write: 'develop', read: 'view', private: 'not_found' } as const
  for (const all of agentAccesses) {
    for (const one of agentAccesses) {
      w.letAgents(ann, travel, all)
      await set(muse, travel, one)
      const stricter = agentAccesses[Math.min(agentAccesses.indexOf(all), agentAccesses.indexOf(one))] ?? 'private'
      expect([all, one, ...(await holds(asMuse, travel))]).toEqual([all, one, role[stricter]])
    }
  }
  w.close()
})

test('kept to some projects, an agent sees neither the rest nor any made later', async () => {
  const { w, ann, travel, money, muse, asMuse, asRakazo, holds, scope, set } = await world()
  await scope(muse, 'listed')
  // What it had goes on; only what comes later is new to it.
  expect(await holds(asMuse, travel, money)).toEqual(['develop', 'develop'])
  await set(muse, money, 'private')
  const later = await w.createProject(ann, '裝潢')
  expect(await holds(asMuse, travel, money, later)).toEqual(['develop', 'not_found', 'not_found'])
  expect(await holds(asRakazo, later)).toEqual(['develop'])
  await set(muse, later, 'read')
  expect(await holds(asMuse, later)).toEqual(['view'])
  // Back to all, a project kept from it stays kept.
  await scope(muse, 'all')
  expect(await holds(asMuse, travel, money, later)).toEqual(['develop', 'not_found', 'view'])
  w.close()
})

describe('from some projects to all and back', () => {
  test('the list is as it was left, whatever was not on it stays off, one made in between too', async () => {
    const { w, ann, travel, money, muse, asMuse, holds, scope, set } = await world()
    const never = await w.createProject(ann, '沒選過的')
    await scope(muse, 'listed')
    await set(muse, travel, 'read')
    await set(muse, money, 'private')
    await set(muse, never, 'private')
    const later = await w.createProject(ann, '裝潢')
    const before = await holds(asMuse, travel, money, never, later)
    expect(before).toEqual(['view', 'not_found', 'not_found', 'not_found'])
    await scope(muse, 'all')
    expect(await holds(asMuse, later)).toEqual(['develop'])
    const between = await w.createProject(ann, '中間新增的')
    expect(await holds(asMuse, between)).toEqual(['develop'])
    await scope(muse, 'listed')
    expect(await holds(asMuse, travel, money, never, later)).toEqual(before)
    expect(await holds(asMuse, between)).toEqual(['not_found'])
    w.close()
  })

  test('a project set to read or private never becomes writable, whenever it was set and however often it is switched', async () => {
    const { w, ann, holds, scope, set } = await world()
    for (const order of [
      ['all', 'listed', 'all', 'listed', 'all'],
      ['listed', 'all', 'listed', 'all', 'listed'],
    ] as const) {
      for (const setAt of order.keys()) {
        const agent = w.agent(ann, `${order[0]} ${setAt}`)
        const session = w.agentSession(agent)
        const read = await w.createProject(ann, `只讀 ${order[0]} ${setAt}`)
        const shut = await w.createProject(ann, `私人 ${order[0]} ${setAt}`)
        for (const [at, to] of order.entries()) {
          await scope(agent, to)
          if (at === setAt) {
            await set(agent, read, 'read')
            await set(agent, shut, 'private')
          }
          if (at < setAt) continue
          const [ofRead, ofShut] = await holds(session, read, shut)
          expect([order[0], setAt, at, ofRead, ofShut]).toEqual([order[0], setAt, at, 'view', 'not_found'])
        }
      }
    }
    w.close()
  })

  test('an empty list stays empty', async () => {
    const { w, travel, money, muse, asMuse, holds, scope, set } = await world()
    await scope(muse, 'listed')
    await set(muse, travel, 'private')
    await set(muse, money, 'private')
    await scope(muse, 'all')
    await set(muse, travel, 'write')
    await scope(muse, 'listed')
    expect(await holds(asMuse, travel, money)).toEqual(['not_found', 'not_found'])
    w.close()
  })

  test('what is chosen in between holds for a project on the list, and puts none on it', async () => {
    const { w, ann, travel, money, muse, asMuse, holds, scope, set } = await world()
    await scope(muse, 'listed')
    const later = await w.createProject(ann, '裝潢')
    await scope(muse, 'all')
    await set(muse, travel, 'private')
    await set(muse, money, 'read')
    await set(muse, later, 'read')
    await scope(muse, 'listed')
    expect(await holds(asMuse, travel, money, later)).toEqual(['not_found', 'view', 'not_found'])
    // Taking it back leaves the list as it was.
    await scope(muse, 'all')
    await set(muse, travel, 'write')
    await scope(muse, 'listed')
    expect(await holds(asMuse, travel)).toEqual(['develop'])
    w.close()
  })
})

test('kept to some for the first time, the list starts as what it really gets into', async () => {
  const { w, ann, travel, money, muse, asMuse, holds, scope, set } = await world()
  const bob = w.user('阿寶')
  const [shut, open, theirs] = [
    await w.createProject(ann, '所有 AI 夥伴的私人'),
    await w.createProject(bob, '開放成員帶'),
    await w.createProject(bob, '沒開放成員帶'),
  ]
  for (const project of [open, theirs]) w.grant(ann, project, 'develop', bob)
  const bring = (allowed: boolean, projectId: ProjectId) =>
    w.ok(bob.session, 'members.set_member_agents', { projectId, allowed })
  await bring(true, open)
  w.letAgents(ann, shut, 'private')
  await set(muse, travel, 'private')
  await set(muse, money, 'read')
  const all = [travel, money, shut, open, theirs]
  const before = await holds(asMuse, ...all)
  expect(before).toEqual(['not_found', 'view', 'not_found', 'develop', 'not_found'])
  await scope(muse, 'listed')
  expect(await holds(asMuse, ...all)).toEqual(before)
  // Opened to all agents later, they are still not among this one's.
  w.letAgents(ann, shut, 'write')
  await bring(true, theirs)
  expect(await holds(asMuse, shut, theirs)).toEqual(['not_found', 'not_found'])
  w.close()
})

test('removing an agent removes what was chosen for it, and nothing of another', async () => {
  const { w, ann, travel, money, muse, rakazo, set } = await world()
  for (const agent of [muse, rakazo]) {
    await set(agent, travel, 'read')
    await set(agent, money, 'private')
  }
  const kept = () => [muse, rakazo].map((agent) => w.aina.aina.agentProjects(agent.id).length)
  expect(kept()).toEqual([2, 2])
  await w.ok(ann.session, 'agents.revoke', { agentId: muse.id })
  expect(kept()).toEqual([0, 2])
  w.close()
})

test('to an agent a project kept from it answers in every way as one that does not exist', async () => {
  const { w, money, muse, asMuse, set } = await world()
  await set(muse, money, 'private')
  const nowhere = 'prj_01JEXAMPLE0000000000000000' as ProjectId
  for (const [action, input] of [
    ['projects.get', {}],
    ['history.list_changes', {}],
    ['tree.create_node', { basis: 0, parentId: null, kind: 'doc', title: 'x', reason: '測試' }],
  ] as const) {
    const kept = await w.invoke(asMuse, action, { ...input, projectId: money })
    expect(kept).toEqual(await w.invoke(asMuse, action, { ...input, projectId: nowhere }))
    expect(kept).toMatchObject({ ok: false, error: { code: 'not_found' } })
  }
  for (const [action, input] of [
    ['projects.list', {}],
    ['search.query', { query: '家計' }],
  ] as const) {
    const answer = JSON.stringify(await w.ok(asMuse, action, input))
    expect([action, answer.includes(money), answer.includes('家計簿')]).toEqual([action, false, false])
  }
  w.close()
})

test('a project an agent kept to some makes is among them, and among no other agent’s', async () => {
  const { w, ann, muse, rakazo, asMuse, asRakazo, holds, scope } = await world()
  await scope(muse, 'listed')
  await scope(rakazo, 'listed')
  const made = await w.ok<{ id: ProjectId }>(asMuse, 'projects.create', { name: '讀書會', reason: '整理書單' })
  const id = made.id
  expect(await holds(asMuse, id)).toEqual(['develop'])
  expect(await holds(asRakazo, id)).toEqual(['not_found'])
  expect(await w.ok(ann.session, 'agents.list', {})).toMatchObject({
    agents: expect.arrayContaining([
      expect.objectContaining({ id: muse.id, projects: expect.arrayContaining([{ projectId: id, access: 'write' }]) }),
    ]),
  })
  w.close()
})

describe('only the person the agent is', () => {
  test('neither an agent, an app nor an automation changes what an agent may do', async () => {
    const { w, ann, travel, muse, asMuse } = await world()
    const { actor } = ann.session
    if (actor.kind !== 'human') throw new Error('a person')
    const app = mintSession(
      actor,
      { kind: 'app', appId: 'nod_app' },
      {
        project: travel,
        page: { id: 'nod_app' as NodeId, title: null },
        nodes: new Map(),
        files: false,
        preview: false,
      },
    )
    const automation = mintSession(
      { kind: 'automation', source: 'cron', authorizedBy: actor.userId, project: travel, ceiling: 'develop' },
      { kind: 'cron' },
    )
    for (const session of [asMuse, app, automation]) {
      for (const [action, input] of [
        ['agents.set_scope', { agentId: muse.id, scope: 'all' }],
        ['agents.set_project_access', { agentId: muse.id, projectId: travel, access: 'write' }],
        ['agents.approve_connection', { code: 'WDJB-MJHT', agent: { name: 'x', projects: 'all' }, expiresAt: null }],
      ] as const) {
        const r = await w.invoke(session, action, { ...input, reason: '我想看' })
        expect([action, r.ok]).toEqual([action, false])
      }
    }
    w.close()
  })

  test('nobody else changes my agent, and I name no project I cannot see', async () => {
    const { w, ann, travel, muse } = await world()
    const bob = w.user('阿寶')
    const bobs = await w.createProject(bob, '阿寶的')
    expect(await w.invoke(bob.session, 'agents.set_scope', { agentId: muse.id, scope: 'listed' })).toMatchObject({
      error: { code: 'not_found' },
    })
    for (const projectId of [bobs, travel]) {
      const who = projectId === bobs ? ann : bob
      const r = await w.invoke(who.session, 'agents.set_project_access', {
        agentId: muse.id,
        projectId,
        access: 'write',
      })
      expect(r).toMatchObject({ error: { code: 'not_found' } })
    }
    w.close()
  })
})
