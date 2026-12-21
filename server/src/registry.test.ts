import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { ActionDef } from './actions/define'
import { wireSchema } from './actions/invoke'
import { statusOf } from './adapters/render'
import type { Outcome } from './core/errors'
import { actions } from './registry'
import { cleanupTempDirs } from './testing/tmp'
import { createWorld } from './testing/world'

afterEach(cleanupTempDirs)

const actionFolders = ['account', 'tree', 'projects', 'history', 'timemachine', 'search', 'kinds']

const isAction = (v: unknown): v is ActionDef =>
  typeof v === 'object' && v !== null && 'name' in v && 'scope' in v && 'run' in v && 'input' in v

test('every exported action in an actions.ts file is in the registry', async () => {
  const files = actionFolders.flatMap((f) =>
    [...new Bun.Glob(`${f}/**/actions.ts`).scanSync({ cwd: import.meta.dir })].map((p) => join(import.meta.dir, p)),
  )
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

describe('contract, for every registered action', () => {
  for (const def of actions) {
    describe(def.name, () => {
      test('its example passes its own wire schema', () => {
        const withReason = { ...(def.example as object), ...(wireSchema(def).shape.reason ? { reason: '範例' } : {}) }
        const r = wireSchema(def).safeParse(withReason)
        expect(r.success ? [] : r.error.issues).toEqual([])
      })

      test('it runs once over HTTP and once over MCP and answers with an outcome', async () => {
        const w = createWorld()
        const ann = w.user('小安')
        const project = await w.createProject(ann)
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
        w.close()
      })

      if (def.scope === 'project' && def.effect === 'write') {
        test('its wire schema requires basis', () => {
          const { basis: _, ...rest } = def.example as Record<string, unknown>
          const r = wireSchema(def).safeParse({ ...rest, reason: '契約測試' })
          expect(r.success ? [] : r.error.issues.map((i) => i.path.join('.'))).toContain('basis')
        })

        test('a basis newer than the project clock is invalid', async () => {
          const w = createWorld()
          const ann = w.user('小安')
          const project = await w.createProject(ann)
          const r = await w.invoke(ann.session, def.name, { ...liveInput(def, project), basis: 1e12 })
          expect(r).toMatchObject({ ok: false, error: { code: 'invalid', issues: [{ path: 'basis' }] } })
          w.close()
        })
      }

      if (def.scope === 'project') {
        test('no access and no such project answer with the same bytes', async () => {
          const w = createWorld()
          const ann = w.user('小安')
          const outsider = w.user('路人')
          const project = await w.createProject(ann)
          const base = wireSchema(def).shape.reason ? { reason: '契約測試' } : {}
          const real = { ...liveInput(def, project), ...base }
          const ghost = { ...liveInput(def, w.unknownProjectId()), ...base }
          const a = await w.http(outsider.session, def.name, real)
          const b = await w.http(outsider.session, def.name, ghost)
          expect(a).toEqual(b)
          expect(a.status).toBe(statusOf({ ok: false, error: { code: 'not_found', message: '' } }))
          if (def.mcp) {
            const mcp = await w.mcp(outsider.session)
            expect(await mcp.call(def.mcp.tool, real)).toEqual(await mcp.call(def.mcp.tool, ghost))
            await mcp.close()
          }
          w.close()
        })
      }
    })
  }
})
