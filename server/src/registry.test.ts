import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActionDef } from './actions/define'
import { visibleTo, wireSchema } from './actions/invoke'
import { statusOf } from './adapters/render'
import type { Outcome } from './core/errors'
import { idPrefix } from './core/ids'
import { actions } from './registry'
import { cleanupTempDirs } from './testing/tmp'
import { createWorld } from './testing/world'

// One world for every call that is refused or only reads: nothing one test does there can reach the next.
// What may change something gets a world of its own.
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
  const agent = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project, role: 'develop' }] }))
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

const onlyReads = (def: ActionDef) => def.scope === 'project' && def.effect === 'read'

/** Replaces example ids with ones from a real world, so the contract run reaches the action body. */
function liveInput(def: ActionDef, projectId: string): Record<string, unknown> {
  const example: Record<string, unknown> = { ...(def.example as Record<string, unknown>) }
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
  const strangers = [outsider.session, w.agentSession(w.agent(ann, 'Rakazo'))]
  return { w, ann, project, outsider, strangers, outside: await w.mcp(outsider.session) }
}
const contract = once(contractWorld, (c) => c.w)

describe('contract, for every registered action', () => {
  for (const def of actions) {
    describe(def.name, () => {
      test('its example passes its own wire schema', () => {
        const withReason = { ...(def.example as object), ...(wireSchema(def).shape.reason ? { reason: '範例' } : {}) }
        const r = wireSchema(def).safeParse(withReason)
        expect(r.success ? [] : r.error.issues).toEqual([])
      })

      test('it runs once over HTTP and once over MCP and answers with an outcome', async () => {
        const { w, ann, project } = await (onlyReads(def) ? contract() : contractWorld())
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
        if (!onlyReads(def)) w.close()
      })

      if (def.scope === 'project' && def.effect === 'write') {
        test('its wire schema requires basis', () => {
          const { basis: _, ...rest } = def.example as Record<string, unknown>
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
        for (const session of strangers) {
          if (visibleTo(def, session, w.aina.aina)) continue
          const absent = await w.http(session, 'no.such_action', {})
          for (const input of [liveInput(def, project), { ...liveInput(def, project), bogus: 1 }, { bogus: 1 }, []]) {
            expect(await w.http(session, def.name, input)).toEqual(absent)
          }
        }
      })

      if (def.scope === 'project') {
        test('to someone without access, malformed input answers the same as for a project that does not exist', async () => {
          const { w, project, outsider } = await contract()
          for (const extra of [{ bogus: 1 }, { reason: '', basis: -1 }]) {
            const real = await w.http(outsider.session, def.name, { projectId: project, ...extra })
            const ghost = await w.http(outsider.session, def.name, { projectId: w.unknownProjectId(), ...extra })
            expect(real).toEqual(ghost)
            expect(real.status).toBe(statusOf({ ok: false, error: { code: 'not_found', message: '' } }))
          }
        })

        test('no access and no such project answer with the same bytes', async () => {
          const { w, project, outsider, outside } = await contract()
          const base = wireSchema(def).shape.reason ? { reason: '契約測試' } : {}
          const real = { ...liveInput(def, project), ...base }
          const ghost = { ...liveInput(def, w.unknownProjectId()), ...base }
          const a = await w.http(outsider.session, def.name, real)
          const b = await w.http(outsider.session, def.name, ghost)
          expect(a).toEqual(b)
          expect(a.status).toBe(statusOf({ ok: false, error: { code: 'not_found', message: '' } }))
          if (def.mcp) {
            expect(await outside.call(def.mcp.tool, real)).toEqual(await outside.call(def.mcp.tool, ghost))
          }
        })
      }
    })
  }
})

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
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })).basis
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
    'history.list_changes',
    { projectId: project },
  )
  // The owner's rename of the hidden node, in a task group with a visible rename; bob changed it since.
  const secretChange = changes.changes.find(
    (c) => c.groupId.startsWith('task:') && c.rows.some((r) => r.key[0] === secret),
  )
  const agent = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project, role: 'develop' }] }))
  return {
    w,
    agent,
    project,
    open,
    secret,
    point: point.id,
    change: secretChange?.id,
    group: secretChange?.groupId,
    basis,
  }
}

const secretWord = '薪資機密'
const hidden = once(hiddenWorld, (h) => h.w)

describe('an agent never reads a hidden node through any action, error responses included', () => {
  for (const def of actions) {
    test(def.name, async () => {
      const h = await (onlyReads(def) ? hidden() : hiddenWorld())
      const example = def.example as Record<string, unknown>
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
        for (const basis of [0, await h.basis()]) {
          const input = fill(target, basis)
          variants.push(input)
          if ('changeId' in input) {
            const { changeId: _, ...rest } = input
            variants.push({ ...rest, groupId: h.group })
          }
        }
      }
      const mcp = def.mcp ? await h.w.mcp(h.agent) : null
      for (const input of variants) {
        const sent = wireSchema(def).shape.reason ? { ...input, reason: '探測' } : input
        expect((await h.w.http(h.agent, def.name, sent)).body).not.toContain(secretWord)
        if (mcp && def.mcp) expect((await mcp.call(def.mcp.tool, sent)).text).not.toContain(secretWord)
      }
      await mcp?.close()
      if (!onlyReads(def)) h.w.close()
    })
  }
})
