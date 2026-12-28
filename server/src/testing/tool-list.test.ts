/**
 * The MCP tool list: it stays short, what is left out of its schemas changes nothing that is accepted,
 * every tool says what it may do, and asking for some groups of tools only shortens the list.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { exampleOf } from '../actions/define'
import { wireSchema } from '../actions/invoke'
import { toolGroups } from '../adapters/mcp-groups'
import { type JsonSchema, listedSchema } from '../adapters/mcp-schema'
import { z } from '../core/schema'
import { text } from '../core/text'
import { registry } from '../registry'
import { cleanupTempDirs } from './tmp'
import { listedTools, sizeOf } from './tool-list'
import { createWorld } from './world'

afterAll(cleanupTempDirs)

const tools = registry.actions.flatMap((def) => (def.mcp ? [{ def, name: def.mcp.tool }] : []))

describe('size', () => {
  // Every client reads all of this into its model's context. A new tool is expected; tools that grow are
  // not. Raise a number only knowing what it buys; `bun run --cwd server tools:size` prints them.
  test('tools stay short, one by one and together', async () => {
    const listed = await listedTools()
    const all = sizeOf(listed)
    // 860 since browser_act says when to type by keys instead of all at once.
    expect(all.total / all.tools).toBeLessThanOrEqual(860)
    expect(Math.max(...listed.map((t) => JSON.stringify(t).length))).toBeLessThanOrEqual(5_000)
    expect(all.total).toBeLessThanOrEqual(80_000)
    expect(sizeOf(await listedTools('core')).total).toBeLessThanOrEqual(9_000)
  })
})

const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A value the schema takes, with every field given; `branch` picks among the alternatives. */
function sample(schema: unknown, branch: number): unknown {
  if (!object(schema)) return 'a'
  const choices = schema.oneOf ?? schema.anyOf
  if (Array.isArray(choices)) return sample(choices[branch % choices.length], branch)
  if ('const' in schema) return schema.const
  if (Array.isArray(schema.enum)) return schema.enum[branch % schema.enum.length]
  switch (schema.type) {
    case 'object': {
      const fields = object(schema.properties) ? Object.entries(schema.properties) : []
      if (!fields.length) return { a: sample(schema.additionalProperties, branch) }
      return Object.fromEntries(fields.map(([name, field]) => [name, sample(field, branch)]))
    }
    case 'array':
      return [sample(schema.items, branch)]
    case 'integer':
    case 'number':
      return schema.minimum === undefined || Number(schema.minimum) < 1 ? 1 : schema.minimum
    case 'boolean':
      return true
    case 'null':
      return null
    default: {
      const pattern = String(schema.pattern ?? '')
      const prefix = pattern.match(/^\^([a-z]+_)/)?.[1]
      if (prefix) return prefix + (pattern.includes('{26}') ? '0'.repeat(26) : 'a')
      return pattern.startsWith('^t') ? 't1' : 'a'
    }
  }
}

const wrong: readonly unknown[] = [
  null,
  '',
  'x',
  'prj_x',
  'nd_x',
  'x'.repeat(201),
  'x'.repeat(100_001),
  -1,
  0,
  1.5,
  2 ** 60,
  -(2 ** 60),
  true,
  [],
  [''],
  {},
  { '': 1 },
  { ['x'.repeat(101)]: 1 },
]

/** The value with one thing wrong, or at least different, at each place in it. */
function* changed(value: unknown): Generator<unknown> {
  yield* wrong
  if (Array.isArray(value)) {
    for (const n of [101, 201, 1001, 5001]) yield Array.from({ length: n }, () => value[0])
    for (const [i, item] of value.entries()) for (const other of changed(item)) yield value.with(i, other)
  }
  if (!object(value)) return
  yield { ...value, unheard_of: 1 }
  for (const [key, field] of Object.entries(value)) {
    const { [key]: _gone, ...rest } = value
    yield rest
    for (const other of changed(field)) yield { ...value, [key]: other }
  }
}

const compile = (schema: JsonSchema) => {
  const { $schema: _dialect, ...rest } = schema
  const check = new AjvJsonSchemaValidator().getValidator(rest)
  return (value: unknown) => check(value).valid
}

/** What a schema says about which values there are, wherever it says it. */
function limits(schema: unknown, found: string[] = []): string[] {
  if (Array.isArray(schema)) for (const item of schema) limits(item, found)
  if (!object(schema)) return found
  for (const [key, value] of Object.entries(schema)) {
    const told = ['enum', 'const', 'maximum', 'maxItems', 'required'].includes(key)
    if (told && value !== Number.MAX_SAFE_INTEGER) found.push(`${key} ${JSON.stringify(value)}`)
    else limits(value, found)
  }
  return found
}

describe('the listed schema', () => {
  test.each(tools)('$name: takes all the full one takes, and what more it lets by is still refused', ({ def }) => {
    const full = z.toJSONSchema(wireSchema(def), { io: 'input' })
    // Left out, the server would still refuse, so only this says a model was never told the choices.
    expect(limits(listedSchema(full))).toEqual(limits(full))
    const before = compile(full)
    const after = compile(listedSchema(full))
    const taken = [exampleOf(def), sample(full, 0), sample(full, 1), sample(full, 2), sample(full, 3)]
    expect(before(exampleOf(def))).toBe(true)
    const narrowed: unknown[] = []
    const let_by: unknown[] = []
    for (const base of taken) {
      for (const value of [base, ...changed(base)]) {
        const [was, is] = [before(value), after(value)]
        if (was && !is) narrowed.push(value)
        if (!was && is && wireSchema(def).safeParse(value).success) let_by.push(value)
      }
    }
    expect(narrowed).toEqual([])
    expect(let_by).toEqual([])
  })

  test('keeps the choices of an enum and how high a number goes', () => {
    const listed = (tool: string) => {
      const def = registry.byTool(tool)
      if (!def) throw new Error(`no ${tool}`)
      return JSON.stringify(listedSchema(z.toJSONSchema(wireSchema(def), { io: 'input' })))
    }
    expect(listed('create_node')).toContain('"enum":["doc","sheet","database","app","browser","terminal"]')
    expect(listed('check_command')).toContain('"maximum":50')
  })

  test('keeps what tells which id goes where, and how long a reason may be', () => {
    const def = registry.byTool('write_rows')
    if (!def) throw new Error('no write_rows')
    const listed = JSON.stringify(listedSchema(z.toJSONSchema(wireSchema(def), { io: 'input' })))
    expect(listed).toContain('"nodeId":{"type":"string","pattern":"^nd_"}')
    expect(listed).toContain('"reason":{"type":"string","maxLength":1000}')
    expect(listed).toContain('"task_id":{"type":"string"}')
    expect(listed).not.toContain('$schema')
  })
})

/** Named here, so that a tool starts to claim it is harmless only by a change to this list too. */
const readOnly =
  `list_projects get_project search whoami read_skill list_changes list_restore_points tree_at_restore_point
  read_sheet read_doc query_table list_tables query_sql list_events list_files get_file get_download_url preview_import
  preview_import_rows export_node get_app browser_read browser_screenshot browser_devtools read_file list_triggers
  list_runs get_run list_secrets get_app_logs call_app`.split(/\s+/)
const onlyAdds = `create_project create_node restore_node create_restore_point introduce insert_doc restore_files
  save_export import_file import_tables request_help request_approval suggest_login add_row_doc`.split(/\s+/)

describe('annotations', () => {
  test('every tool has a title and says whether it reads, adds, or may destroy', async () => {
    const w = createWorld()
    const ann = w.user('小安', { admin: true })
    const agent = w.agent(ann, '小波')
    w.aina.aina.updateAgent(agent.id, { name: '小波', canCreateProjects: true, canBrowse: true })
    const seen = new Map<string, unknown>()
    // Between them: a person sees what only an owner may do, the agent what only agents have.
    for (const session of [ann.session, w.agentSession(agent)]) {
      const mcp = await w.mcp(session)
      for (const t of await mcp.list()) seen.set(t.name, t.annotations)
      await mcp.close()
    }
    w.close()
    expect([...seen.keys()].sort()).toEqual(tools.map((t) => t.name).sort())
    expect(Object.keys(text.mcp.titles).sort()).toEqual(tools.map((t) => t.name).sort())
    for (const { name } of tools) {
      const title = text.mcp.titles[name]
      const expected = readOnly.includes(name)
        ? { title, readOnlyHint: true }
        : { title, readOnlyHint: false, destructiveHint: !onlyAdds.includes(name) }
      expect([name, seen.get(name)]).toEqual([name, expected])
    }
    const removes = tools.filter((t) => /delete|retire|remove|undo/.test(t.name)).map((t) => t.name)
    expect(removes.length).toBeGreaterThan(4)
    expect(removes.filter((n) => readOnly.includes(n) || onlyAdds.includes(n))).toEqual([])
  })
})

describe('groups of tools', () => {
  test('every tool is in a group, and every name in a group is a tool', () => {
    const grouped = new Set(Object.values(toolGroups).flat())
    expect(tools.map((t) => t.name).filter((n) => !grouped.has(n))).toEqual([])
    expect([...grouped].filter((n) => !registry.byTool(n))).toEqual([])
  })

  /** A tool's description naming a tool its group has no use listing. */
  const elsewhere: Readonly<Record<string, string>> = {
    // What search says of a row it found: only of use to whoever reads databases, who has `data`.
    'search query_table': 'core',
  }

  test('what a tool says to use is listed with it', () => {
    const missing = Object.entries(toolGroups).flatMap(([group, own]) => {
      const have = new Set([...(toolGroups.core ?? []), ...own])
      return own.flatMap((name) => {
        const said = registry.byTool(name)?.summary ?? ''
        return tools
          .filter((t) => !have.has(t.name) && new RegExp(`(?<![a-z_])${t.name}(?![a-z_])`).test(said))
          .filter((t) => elsewhere[`${name} ${t.name}`] !== group)
          .map((t) => `${group}: ${name} names ${t.name}`)
      })
    })
    expect(missing).toEqual([])
  })

  test('asking for a group lists it and core', async () => {
    const listed = (await listedTools('docs')).map((t) => t.name)
    const wanted = new Set([...(toolGroups.core ?? []), ...(toolGroups.docs ?? [])])
    expect(listed.sort()).toEqual([...wanted].sort())
  })

  test('a tool left out says how to list it, the same whatever it is called with, and does nothing', async () => {
    const w = createWorld()
    const ann = w.user('小安')
    const bob = w.user('小波')
    const mine = await w.createProject(ann, '旅行')
    const theirs = await w.createProject(bob, '不給看')
    const mcp = await w.mcp(w.agentSession(w.agent(ann, '阿米')), 'docs')
    const projects = [mine, theirs, w.unknownProjectId(), 'nonsense']
    const said = await Promise.all(
      projects.map((projectId) => mcp.call('run_command', { projectId, command: 'ls', reason: '看' })),
    )
    expect(new Set(said.map((s) => s.text)).size).toBe(1)
    expect(said[0]?.isError).toBe(true)
    expect(JSON.parse(said[0]?.text ?? '').error).toEqual({
      code: 'not_allowed',
      message: text.mcp.notListed('run_command', ['app', 'terminal']),
    })
    const basis = (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: mine })).basis
    const written = await mcp.call('change_tables', { projectId: mine, basis, reason: '建' })
    expect(written.text).toContain('not_allowed')
    expect((await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: mine })).basis).toBe(basis)
    await mcp.close()
    w.close()
  })

  test('a tool the session may not have at all stays not_found, listed or not', async () => {
    const w = createWorld()
    const agent = w.agent(w.user('小安'), '阿米')
    w.aina.aina.updateAgent(agent.id, { name: '阿米', canCreateProjects: true, canBrowse: false })
    for (const groups of ['', 'docs', 'manage', 'browser']) {
      const mcp = await w.mcp(w.agentSession(agent), groups)
      const listed = await mcp.tools()
      // Only an owner retires a project, this agent was not given the browser, and the last is no tool.
      for (const tool of ['retire_project', 'browser_open', 'no_such_tool']) {
        expect(listed).not.toContain(tool)
        expect(JSON.parse((await mcp.call(tool, {})).text).error.code).toBe('not_found')
      }
      await mcp.close()
    }
    w.close()
  })

  test('over HTTP the address picks them; a name that is no group is refused with the names there are', async () => {
    const w = createWorld()
    const token = w.agentToken(w.agent(w.user('小安'), '阿米'))
    const app = w.aina.http()
    const list = async (query: string) => {
      const res = await app.request(`${w.aina.siteUrl()}/mcp${query}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      })
      const body = (await res.json()) as { result?: { tools: unknown[] }; error?: { message: string } }
      return { status: res.status, count: body.result?.tools.length, message: body.error?.message }
    }
    // Before who is asking, so nobody approves a connection and only then finds it refused.
    const unsigned = await app.request(`${w.aina.siteUrl()}/mcp?tools=dcos`, { method: 'POST' })
    expect([unsigned.status, unsigned.headers.get('www-authenticate')]).toEqual([400, null])
    const all = await list('')
    expect(all.count).toBeGreaterThan(60)
    expect(await list('?tools=')).toEqual(all)
    expect((await list('?tools=core')).count).toBe(toolGroups.core?.length)
    const both = await list('?tools=docs&tools=automation')
    expect(both.count).toBe((await list('?tools=docs,automation')).count)
    for (const query of ['?tools=dcos', '?tools=docs,dcos', '?tools=constructor']) {
      const refused = await list(query)
      expect([refused.status, refused.count]).toEqual([400, undefined])
      expect(refused.message).toContain('automation')
    }
    w.close()
  })
})
