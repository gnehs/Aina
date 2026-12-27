import { afterAll, describe, expect, test } from 'bun:test'
import { cpSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActionDef } from './actions/define'
import { exampleOf, mutates } from './actions/define'
import { visibleTo, wireSchema } from './actions/invoke'
import { statusOf } from './adapters/render'
import type { Outcome } from './core/errors'
import { idPrefix } from './core/ids'
import { text } from './core/text'
import { actions } from './registry'
import { cleanupTempDirs, tempDir } from './testing/tmp'
import { createWorld, type TestAgent, type TestUser, type World } from './testing/world'

// One world for every call that is refused or only reads: nothing one test does there can reach the next.
// What may change something gets a world of its own: a copy of one, which takes a third of making it anew.
const shared: { close(): void }[] = []
afterAll(() => {
  for (const w of shared) w.close()
  cleanupTempDirs()
})
const once = <T>(make: () => Promise<T>, worldOf: (made: T) => { close(): void }) => {
  let made: Promise<T> | null = null
  return () => {
    made ??= make().then((m) => {
      shared.push(worldOf(m))
      return m
    })
    return made
  }
}

const actionFolders = [
  'account',
  'admin',
  'members',
  'agents',
  'tree',
  'projects',
  'history',
  'timemachine',
  'search',
  'automation',
  'kinds',
  'exports',
]

const isAction = (v: unknown): v is ActionDef =>
  typeof v === 'object' && v !== null && 'name' in v && 'scope' in v && 'run' in v && 'input' in v

test('every exported action is in the registry, whatever its file is called', async () => {
  const files = actionFolders
    .flatMap((f) => [...new Bun.Glob(`${f}/**/*.ts`).scanSync({ cwd: import.meta.dir })])
    .map((p) => join(import.meta.dir, p))
    .filter((p) => !p.endsWith('.test.ts') && readFileSync(p, 'utf8').includes('defineAction('))
  expect(files.length).toBeGreaterThan(0)
  const missing: string[] = []
  for (const file of files) {
    const mod: Record<string, unknown> = await import(file)
    for (const [exported, value] of Object.entries(mod)) {
      if (isAction(value) && !actions.includes(value)) missing.push(`${file}: ${exported} (${value.name})`)
    }
  }
  expect(missing).toEqual([])
})

test('an admin-only action is human-only and has no MCP tool', () => {
  for (const a of actions) {
    if (a.scope === 'account' && a.adminOnly) expect([a.name, a.humanOnly, a.mcp]).toEqual([a.name, true, null])
  }
})

test('action names and MCP tool names are unique', () => {
  const names = actions.map((a) => a.name)
  const tools = actions.flatMap((a) => (a.mcp ? [a.mcp.tool] : []))
  expect(names.length).toBe(new Set(names).size)
  expect(tools.length).toBe(new Set(tools).size)
})

test("an agent's MCP tool list holds only tools its role ceiling can ever use", async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const project = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const mcp = await w.mcp(agent)
  const listed = await mcp.tools()
  await mcp.close()
  const aboveCeiling = actions.filter((a) => a.mcp && a.scope === 'project' && a.role === 'owner')
  expect(aboveCeiling.map((a) => a.mcp?.tool)).toContain('retire_project')
  for (const a of aboveCeiling) {
    expect(listed).not.toContain(a.mcp?.tool)
    expect(await w.invoke(agent, a.name, { ...liveInput(a, project), reason: '契約測試' })).toEqual(
      await w.invoke(agent, a.name, { ...liveInput(a, w.unknownProjectId()), reason: '契約測試' }),
    )
  }
  w.close()
})

test('every write an agent can make over MCP says which persona it counted for', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const project = await w.createProject(ann)
  const { id } = w.agent(ann, 'Rakazo')
  w.aina.aina.updateAgent(id, { name: 'Rakazo', canCreateProjects: true, canBrowse: true })
  const session = w.agentSession({ id, owner: ann.id })
  const persona = await w.ok<{ id: string }>(session, 'account.introduce', { name: '記帳絲揪', reason: '登記' })
  const writing = actions.filter((a) => a.mcp && mutates(a) && visibleTo(a, session, w.aina.aina))
  expect(writing.length).toBeGreaterThan(20)
  const mcp = await w.mcp(session)
  const signed: unknown[] = []
  for (const def of writing) {
    // introduce takes no `as`: it is the connection that registers a name.
    const own = def.name === 'account.introduce'
    const sent = { ...liveInput(def, project), reason: '契約測試', ...(!own && { as: '記帳絲揪' }) }
    const { as } = JSON.parse((await mcp.call(def.mcp?.tool ?? '', sent)).text) as Outcome<unknown>
    signed.push([def.name, as])
  }
  const persons = { id: persona.id, name: '記帳絲揪' }
  expect(signed).toEqual(
    writing.map((def) => [def.name, def.name === 'account.introduce' ? { id, name: 'Rakazo' } : persons]),
  )
  await mcp.close()
  w.close()
})

type Made = { readonly w: World; readonly ann: TestUser; readonly agent: TestAgent }
/** Made once and closed, for `copyOf`. */
function closed<T extends Made>(make: () => Promise<T>) {
  let made: Promise<T> | null = null
  return () => {
    made ??= make().then((m) => {
      m.w.close()
      return m
    })
    return made
  }
}
function copyOf(made: Made) {
  const dir = tempDir('aina-world')
  cpSync(made.w.dir, dir, { recursive: true })
  const w = createWorld(dir)
  return { w, ann: { id: made.ann.id, session: w.humanSession(made.ann.id) }, agent: w.agentSession(made.agent) }
}

/** Replaces example ids with ones from a real world, so the contract run reaches the action body. */
function liveInput(def: ActionDef, projectId: string): Record<string, unknown> {
  const example: Record<string, unknown> = { ...exampleOf(def) }
  if ('projectId' in example) example.projectId = projectId
  return example
}

const isOutcome = (body: string) => {
  const parsed = JSON.parse(body) as Outcome<unknown>
  return typeof parsed.ok === 'boolean' && (parsed.ok || typeof parsed.error.code === 'string')
}

async function contractWorld() {
  const w = createWorld()
  w.user('管理員', { admin: true })
  const ann = w.user('小安')
  const outsider = w.user('路人')
  const project = await w.createProject(ann)
  // Its own person's agent, kept out of this one project: for it the project is not there either.
  w.letAgents(ann, project, 'private')
  const agent = w.agent(ann, 'Rakazo')
  const strangers = await Promise.all(
    [outsider.session, w.agentSession(agent)].map(async (session) => ({ session, mcp: await w.mcp(session) })),
  )
  return { w, ann, agent, project, strangers }
}
const contract = once(contractWorld, (c) => c.w)
const contractFiles = closed(contractWorld)

describe('contract, for every registered action', () => {
  for (const def of actions) {
    describe(def.name, () => {
      test('its example passes its own wire schema', () => {
        const withReason = { ...exampleOf(def), ...(wireSchema(def).shape.reason ? { reason: '範例' } : {}) }
        const r = wireSchema(def).safeParse(withReason)
        expect(r.success ? [] : r.error.issues).toEqual([])
      })

      test('it runs once over HTTP and once over MCP and answers with an outcome', async () => {
        const made = await (mutates(def) ? contractFiles() : contract())
        const { w, ann } = mutates(def) ? copyOf(made) : made
        const { project } = made
        const input = { ...liveInput(def, project), reason: '契約測試' }
        const sent = wireSchema(def).shape.reason ? input : liveInput(def, project)
        const http = await w.http(ann.session, def.name, sent)
        expect(http.status).not.toBe(500)
        expect(isOutcome(http.body)).toBe(true)
        if (def.mcp) {
          const mcp = await w.mcp(ann.session)
          const r = await mcp.call(def.mcp.tool, sent)
          expect(isOutcome(r.text)).toBe(true)
          await mcp.close()
        }
        if (mutates(def)) w.close()
      })

      if (def.scope === 'project' && def.effect === 'write') {
        test('its wire schema requires basis', () => {
          const { basis: _, ...rest } = exampleOf(def)
          const r = wireSchema(def).safeParse({ ...rest, reason: '契約測試' })
          expect(r.success ? [] : r.error.issues.map((i) => i.path.join('.'))).toContain('basis')
        })

        test('a basis newer than the project clock is invalid', async () => {
          const { w, ann, project } = await contract()
          const r = await w.invoke(ann.session, def.name, { ...liveInput(def, project), basis: 1e12 })
          expect(r).toMatchObject({ ok: false, error: { code: 'invalid', issues: [{ path: 'basis' }] } })
        })
      }

      test('to a caller it is hidden from, any input, malformed or not, answers like no such action', async () => {
        const { w, project, strangers } = await contract()
        for (const { session } of strangers) {
          if (visibleTo(def, session, w.aina.aina)) continue
          const absent = await w.http(session, 'no.such_action', {})
          for (const input of [liveInput(def, project), { ...liveInput(def, project), bogus: 1 }, { bogus: 1 }, []]) {
            expect(await w.http(session, def.name, input)).toEqual(absent)
          }
        }
      })

      if (def.scope === 'project') {
        test('to someone without access, or an agent it is private to, malformed input answers the same as for a project that does not exist', async () => {
          const { w, project, strangers } = await contract()
          for (const { session } of strangers) {
            for (const extra of [{ bogus: 1 }, { reason: '', basis: -1 }]) {
              const real = await w.http(session, def.name, { projectId: project, ...extra })
              const ghost = await w.http(session, def.name, { projectId: w.unknownProjectId(), ...extra })
              expect(real).toEqual(ghost)
              expect(real.status).toBe(statusOf({ ok: false, error: { code: 'not_found', message: '' } }))
            }
          }
        })

        test('no access, private to the agent, and no such project answer with the same bytes', async () => {
          const { w, project, strangers } = await contract()
          const base = wireSchema(def).shape.reason ? { reason: '契約測試' } : {}
          const real = { ...liveInput(def, project), ...base }
          const ghost = { ...liveInput(def, w.unknownProjectId()), ...base }
          for (const { session, mcp } of strangers) {
            const a = await w.http(session, def.name, real)
            const b = await w.http(session, def.name, ghost)
            expect(a).toEqual(b)
            expect(a.status).toBe(statusOf({ ok: false, error: { code: 'not_found', message: '' } }))
            if (def.mcp) expect(await mcp.call(def.mcp.tool, real)).toEqual(await mcp.call(def.mcp.tool, ghost))
          }
        })
      }
    })
  }
})

const clockOf = async (w: World, { session }: TestUser, projectId: string) =>
  (await w.ok<{ basis: number }>(session, 'projects.get', { projectId })).basis

/**
 * A project with a node hidden from agents that has history on both sides of being hidden: a restore
 * point from before, a task group shared with a visible node, and a later edit by someone else.
 */
async function hiddenWorld() {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶')
  const project = await w.createProject(ann)
  w.grant(bob, project, 'use', ann)
  const basis = () => clockOf(w, ann, project)
  const node = async (title: string) =>
    (
      await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
        projectId: project,
        basis: await basis(),
        parentId: null,
        kind: 'doc',
        title,
      })
    ).id
  const open = await node('公開節點')
  const secret = await node(`${secretWord}一`)
  const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId: project })
  for (const [nodeId, title] of [
    [open, '公開節點二'],
    [secret, `${secretWord}二`],
  ]) {
    await w.ok(ann.session, 'tree.rename_node', {
      projectId: project,
      basis: await basis(),
      nodeId,
      title,
      task_id: 'pass',
    })
  }
  w.hide(ann, project, secret)
  await w.ok(bob.session, 'tree.rename_node', {
    projectId: project,
    basis: await basis(),
    nodeId: secret,
    title: `${secretWord}三`,
  })
  const changes = await w.ok<{ changes: { id: string; groupId: string; rows: { key: unknown[] }[] }[] }>(
    ann.session,
    'history.read_changes',
    { projectId: project },
  )
  // The owner's rename of the hidden node, in a task group with a visible rename; bob changed it since.
  const secretChange = changes.changes.find(
    (c) => c.groupId.startsWith('task:') && c.rows.some((r) => r.key[0] === secret),
  )
  return {
    w,
    ann,
    agent: w.agent(ann, 'Rakazo'),
    project,
    open,
    secret,
    point: point.id,
    change: secretChange?.id,
    group: secretChange?.groupId,
  }
}

const secretWord = '薪資機密'
const hidden = once(hiddenWorld, (h) => h.w)
const hiddenFiles = closed(hiddenWorld)

describe('an agent never reads a hidden node through any action, error responses included', () => {
  for (const def of actions) {
    test(def.name, async () => {
      const h = await (mutates(def) ? hiddenFiles() : hidden())
      const { w, ann, agent } = mutates(def) ? copyOf(h) : { ...h, agent: h.w.agentSession(h.agent) }
      const example = exampleOf(def)
      const fill = (target: string, basis: number) =>
        Object.fromEntries(
          Object.entries(example).map(([k, v]) => {
            if (k === 'projectId') return [k, h.project]
            if (k === 'basis') return [k, basis]
            if (k === 'pointId') return [k, h.point]
            if (k === 'changeId') return [k, h.change]
            if (k === 'query') return [k, secretWord]
            if (typeof v === 'string' && v.startsWith(idPrefix.node)) return [k, target]
            return [k, v]
          }),
        )
      const variants: Record<string, unknown>[] = []
      for (const target of [h.secret, h.open]) {
        for (const basis of [0, await clockOf(w, ann, h.project)]) {
          const input = fill(target, basis)
          variants.push(input)
          if ('changeId' in input) {
            const { changeId: _, ...rest } = input
            variants.push({ ...rest, groupId: h.group })
          }
        }
      }
      const mcp = def.mcp ? await w.mcp(agent) : null
      for (const input of variants) {
        const sent = wireSchema(def).shape.reason ? { ...input, reason: '探測' } : input
        expect((await w.http(agent, def.name, sent)).body).not.toContain(secretWord)
        if (mcp && def.mcp) expect((await mcp.call(def.mcp.tool, sent)).text).not.toContain(secretWord)
      }
      await mcp?.close()
      if (mutates(def)) w.close()
    })
  }
})

/** Everything an agent has, called with what is in a project of its person's that is `access` to agents. */
async function keptWorld(access: 'read' | 'private') {
  const w = createWorld()
  const ann = w.user('小安')
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const open = await w.createProject(ann, '旅行安排')
  const kept = await w.createProject(ann, secretWord)
  const input = { projectId: kept, basis: 0, parentId: null, kind: 'doc', title: `${secretWord}筆記` }
  const { id: nodeId } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', input)
  w.letAgents(ann, kept, access)
  // Nothing has the project's files open but what asks for them from here on.
  w.reopen()
  const defs = actions.filter((def) => visibleTo(def, agent, w.aina.aina))
  const sent = (def: ActionDef, projectId: string) => {
    const example = Object.entries(exampleOf(def)).map(([k, v]) => {
      if (k === 'projectId') return [k, projectId]
      if (k === 'query') return [k, secretWord]
      return [k, typeof v === 'string' && v.startsWith(idPrefix.node) ? nodeId : v]
    })
    return { ...Object.fromEntries(example), ...(wireSchema(def).shape.reason ? { reason: '試試看' } : {}) }
  }
  return { w, ann, agent, open, kept, defs, sent }
}

test('nothing an agent calls says that a private project is there, nor opens its files', async () => {
  const { w, agent, open, kept, defs, sent } = await keptWorld('private')
  const mcp = await w.mcp(agent)
  for (const def of defs) {
    for (const projectId of def.scope === 'project' ? [open, kept] : [open]) {
      const input = sent(def, projectId)
      const answers = [(await w.http(agent, def.name, input)).body]
      if (def.mcp) answers.push((await mcp.call(def.mcp.tool, input)).text)
      expect([def.name, answers.filter((said) => said.includes(secretWord))]).toEqual([def.name, []])
    }
  }
  expect(w.openCount(kept)).toBe(0)
  await mcp.close()
  w.close()
})

test('every action that changes something is refused in a read-only project, and nothing there changes', async () => {
  const { w, ann, agent, kept, defs, sent } = await keptWorld('read')
  const inIt = defs.filter((def) => def.scope === 'project')
  const state = async () => [
    await w.ok(ann.session, 'projects.get', { projectId: kept }),
    await w.ok(ann.session, 'history.read_changes', { projectId: kept }),
    await w.ok(ann.session, 'files.list', { projectId: kept }),
  ]
  const before = await state()
  const changing = inIt.filter((def) => def.effect === 'write' || (def.effect === 'platform' && def.mutates))
  expect(changing.length).toBeGreaterThan(20)
  for (const def of changing) {
    expect([def.name, await w.invoke(agent, def.name, sent(def, kept))]).toMatchObject([
      def.name,
      { ok: false, error: { code: 'forbidden' } },
    ])
  }
  // The rest may be called, and changes nothing either.
  for (const def of inIt) if (!changing.includes(def)) await w.invoke(agent, def.name, sent(def, kept))
  expect(await state()).toEqual(before)
  w.close()
})

test('a write refused for what it left out comes with an example that has all of it, in the tool list too', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const agents = ['夥伴甲', '夥伴乙'].map((name) => {
    const made = w.agent(ann, name)
    w.aina.aina.updateAgent(made.id, { name, canCreateProjects: true, canBrowse: true })
    return w.agentSession(made)
  })
  // One has registered the name it writes under, one has none and is not to be shown `as`.
  const [named, alone] = agents as [(typeof agents)[number], (typeof agents)[number]]
  await w.ok(named, 'account.introduce', { name: '絲揪', reason: '登記' })

  for (const [session, signs] of [
    [named, true],
    [alone, false],
  ] as const) {
    const mcp = await w.mcp(session)
    const listed = new Map((await mcp.list()).map((t) => [t.name, t.inputSchema as { required?: string[] }]))
    const writes = actions.filter((d) => d.mcp && mutates(d) && visibleTo(d, session, w.aina.aina))
    // `introduce` goes last: what it registers changes what every write after it needs.
    const registers = (d: ActionDef) => Number(d.scope === 'account' && d.namesCaller === true)
    for (const def of writes.toSorted((a, b) => registers(a) - registers(b))) {
      expect([def.name, listed.get(def.mcp?.tool ?? '')?.required]).toEqual([
        def.name,
        expect.arrayContaining(['reason']),
      ])
      const signed = signs && !(def.scope === 'account' && def.namesCaller)
      const first = await w.invoke(session, def.name, def.scope === 'project' ? { projectId } : {})
      // The few that take no more than the project are refused for `reason` alone.
      if (first.ok || first.error.code !== 'invalid') throw new Error(`${def.name}: ${JSON.stringify(first)}`)
      const example = first.error.example as Record<string, unknown>
      const said = first.error.issues.map((i) => i.path)
      expect([def.name, said.includes('reason'), said.includes('as')]).toEqual([def.name, true, signed])
      expect([def.name, typeof example.reason, 'as' in example]).toEqual([def.name, 'string', signed])

      const again = await w.invoke(session, def.name, { ...example, ...('projectId' in example && { projectId }) })
      const refusedFor = again.ok || again.error.code !== 'invalid' ? [] : again.error.issues
      const leftOut = refusedFor.filter((i) => ['reason', 'as'].includes(i.path) || i.message === text.issues.required)
      expect([def.name, leftOut]).toEqual([def.name, []])
    }
    await mcp.close()
  }
  // A person writes with neither.
  const bare = await w.invoke(ann.session, 'tree.create_node', { projectId })
  expect(bare).toMatchObject({ ok: false, error: { code: 'invalid' } })
  if (!bare.ok && bare.error.code === 'invalid')
    expect(Object.keys(bare.error.example as object)).not.toContain('reason')
  w.close()
})
