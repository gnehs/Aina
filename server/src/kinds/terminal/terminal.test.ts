/** Who may run what, who sees it and what is written down, against a terminal program that answers as told. */
import { afterEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TerminalSink } from '../../actions/terminal'
import type { Outcome } from '../../core/errors'
import type { Link } from '../../terminal/link'
import {
  type CommandInfo,
  type Problem,
  type RequestName,
  type Rules,
  type TerminalEvent,
  TerminalFailure,
} from '../../terminal/protocol'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld, type TestUser } from '../../testing/world'

afterEach(cleanupTempDirs)

const tools = ['run_command', 'check_command', 'read_file', 'write_file', 'copy_file']
const limits = {
  ...{ commands: 4, processes: 200, memoryMb: 2048, diskMb: 10_240 },
  ...{ idleMinutes: 30, defaultMinutes: 10, maxMinutes: 60 },
}

/** Stands in for the terminal program. A command writes what `says` answers; one with `sleep` in it runs on. */
function fakeProgram() {
  const commands = new Map<string, { project: string; info: CommandInfo; output: Buffer }>()
  const files = new Map<string, Buffer>()
  const calls: { name: RequestName; input: Record<string, unknown> }[] = []
  let tell: (e: TerminalEvent) => void = () => undefined
  let closed: () => void = () => undefined
  let next = 0
  const self = {
    calls,
    files,
    up: true,
    problem: null as Problem | null,
    says: (command: string): string => `ran ${command}\n`,
    /** What happens in the world while the program is still busy with a request. */
    meanwhile: null as ((name: RequestName) => unknown) | null,
    rules: () => calls.findLast((c) => c.name === 'rules' || c.name === 'run')?.input.rules as Rules,
    stopped: () => calls.filter((c) => c.name === 'stop').map((c) => c.input.id),
    connect: (onEvent: typeof tell, onClose: typeof closed): Link => {
      tell = onEvent
      closed = onClose
      return link
    },
    tell: (e: TerminalEvent) => tell(e),
    write(id: string, data: string) {
      const c = found(id)
      c.output = Buffer.concat([c.output, Buffer.from(data)])
      c.info = { ...c.info, written: c.output.length }
      tell({ event: 'output', value: { project: c.project, id, written: c.info.written } })
    },
    end(id: string, code: number | null, why: 'exited' | 'stopped' | 'lost' = 'exited') {
      const c = found(id)
      c.info = { ...c.info, end: { at: new Date().toISOString(), code, why } }
      tell({ event: 'command', value: { project: c.project, command: c.info } })
      return c.info
    },
    /** The number its end is written down under. */
    changeOf: (id: string): string => JSON.parse(found(id).info.tag).change,
    drop() {
      self.up = false
      closed()
    },
    /** A new program in its place, which knows nothing of what ran before. */
    restart() {
      self.drop()
      commands.clear()
      self.up = true
    },
  }
  const found = (id: string) => commands.get(id) ?? raise('unknown_command')
  const raise = (...a: ConstructorParameters<typeof TerminalFailure>): never => {
    throw new TerminalFailure(...a)
  }
  function start(kind: 'command' | 'shell', i: Record<string, unknown>) {
    const id = String(++next).padStart(8, '0')
    const text = String(i.text ?? '')
    // Before anything it does, as with a real one.
    const startedAt = new Date().toISOString()
    const output = Buffer.from(kind === 'command' ? self.says(text) : '~ $ ')
    const info: CommandInfo = {
      ...{ id, kind, text, tag: String(i.tag), startedAt, end: null },
      written: output.length,
    }
    commands.set(id, { project: String(i.project), info, output })
    tell({ event: 'command', value: { project: String(i.project), command: info } })
    return kind === 'command' && !text.includes('sleep') ? self.end(id, 0) : info
  }
  function usual(name: RequestName, i: Record<string, unknown>, sent: Buffer): { value: unknown; body?: Buffer } {
    const path = String(i.path ?? '').replace(/^~?\/?/, '~/')
    switch (name) {
      case 'hello':
        return { value: { kind: 'linux', problem: self.problem, detail: 'why', limits } }
      case 'run':
      case 'shell':
        return { value: start(name === 'run' ? 'command' : 'shell', i) }
      case 'wait':
        return { value: found(String(i.id)).info }
      case 'stop':
        return {
          value: found(String(i.id)).info.end ? found(String(i.id)).info : self.end(String(i.id), null, 'stopped'),
        }
      case 'stop_project':
        for (const c of commands.values())
          if (c.project === i.project && !c.info.end) self.end(c.info.id, null, 'stopped')
        return { value: {} }
      case 'list': {
        const mine = [...commands.values()].filter((c) => c.project === i.project).map((c) => c.info)
        return { value: { commands: mine, usage: { memoryMb: mine.length ? 12 : 0, diskMb: 3 } } }
      }
      case 'output': {
        const { output, info } = found(String(i.id))
        const from = Number(i.from)
        return { value: { from, written: info.written }, body: output.subarray(from, from + Number(i.max)) }
      }
      case 'read_file': {
        const body = files.get(path) ?? raise('no_file', path)
        return { value: { path, size: body.length }, body }
      }
      case 'write_file':
        files.set(path, sent)
        return { value: { path, size: sent.length } }
      case 'put_start':
        files.set(path, Buffer.alloc(0))
        return { value: { transfer: path } }
      case 'put_piece':
        files.set(String(i.transfer), Buffer.concat([files.get(String(i.transfer)) ?? raise('internal'), sent]))
        return { value: {} }
      case 'put_end':
        return { value: { path: i.transfer } }
      case 'take_start':
        return { value: { transfer: path, path, size: (files.get(path) ?? raise('no_file', path)).length } }
      case 'take_piece':
        return { value: { last: true }, body: files.get(String(i.transfer)) ?? raise('internal') }
      default:
        return { value: {} }
    }
  }
  const link: Link = {
    async ask(name, input, body) {
      const i = input as Record<string, unknown>
      calls.push({ name, input: i })
      if (!self.up) throw new TerminalFailure('crashed', 'program')
      if (self.meanwhile) await self.meanwhile(name)
      return { body: Buffer.alloc(0), ...usual(name, i, Buffer.from(body ?? [])) } as never
    },
    get connected() {
      return self.up
    },
    stop: async () => undefined,
  }
  return self
}

async function desk(over: { node?: boolean } = {}) {
  const program = fakeProgram()
  const w = createWorld(undefined, { terminalLink: program.connect })
  const ann = w.user('小安', { admin: true })
  const bob = w.user('阿寶')
  const cat = w.user('小貓')
  const project = await w.createProject(ann)
  w.grant(bob, project, 'develop', ann)
  w.grant(cat, project, 'use', ann)
  let nodeId = ''
  if (over.node !== false) {
    const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
    const made = { projectId: project, basis, parentId: null, kind: 'terminal', title: '終端機' }
    nodeId = (await w.ok<{ id: string }>(ann.session, 'tree.create_node', made)).id
  }
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  const agent = w.agent(bob, 'Rakazo', { grants: [{ project, role: 'develop' }] })
  const session = w.agentSession(agent)
  /** The terminal's place in the tree, taken away or put back. */
  const node = async (what: 'delete' | 'restore') => {
    const { basis } = await w.ok<Tree>(bob.session, 'projects.get', { projectId: project })
    return w.ok(bob.session, `tree.${what}_node`, { projectId: project, basis, nodeId })
  }
  const act = <T = Report>(action: string, input: Record<string, unknown> = {}) =>
    w.invoke(session, action, { projectId: project, ...input }) as Promise<Outcome<T>>
  const run = (command: string, input: Record<string, unknown> = {}) =>
    act('terminal.run', { command, waitSeconds: 0, reason: '測試', ...input })
  const as = (who: TestUser, action: string, input: Record<string, unknown> = {}) =>
    w.invoke(who.session, action, { projectId: project, ...input })
  const state = (who: TestUser) => w.ok<State>(who.session, 'terminal.state', { projectId: project })
  const history = (who: { session: TestUser['session'] }) =>
    w.ok<{ changes: Change[] }>(who.session, 'history.list_changes', { projectId: project })
  return { w, program, ann, bob, cat, project, agent, session, act, run, as, state, history, node }
}
type Tree = { basis: number }
type Report = {
  id: string
  output: string
  exitCode?: number | null
  running?: boolean
  blocked?: { host: string; hint: string }[]
}
type Change = { action: string; reason: string | null; detail: Record<string, unknown> | null; actor: { kind: string } }
type State = {
  problem: string | null
  running: string[]
  inside: null | {
    commands: { id: string; kind: string; text: string; by: string; end: unknown }[]
    otherShells: number
    agents: { agentId: string; paused: boolean; mayPause: boolean }[]
    mayAllow: boolean
    sites: string[]
    addresses: { id: string; host: string; allowed: boolean }[]
    blocked: { host: string; count: number }[]
  }
}
const messageOf = (r: Outcome<unknown>) => (r.ok ? 'ok' : r.error.message)
const codeOf = (r: Outcome<unknown>) => (r.ok ? 'ok' : r.error.code)
const valueIn = <T>(r: Outcome<T>): T => {
  if (!r.ok) throw new Error(r.error.message)
  return r.value
}
const until = async (what: () => boolean, ms = 4_000) => {
  for (const end = Date.now() + ms; !what() && Date.now() < end; ) await Bun.sleep(10)
  expect(what()).toBe(true)
}

describe('who may use the terminal', () => {
  test('develop is needed, and a stranger’s project does not exist', async () => {
    const { w, project, bob, run, agent } = await desk()
    expect(codeOf(await run('ls'))).toBe('ok')
    w.aina.aina.setGrant({ agent: agent.id }, project, 'use', bob.id)
    expect(codeOf(await run('ls'))).toBe('forbidden')
    const stranger = w.agentSession(w.agent(w.user('小丹'), 'Kiwi'))
    const ask = (projectId: string) => w.invoke(stranger, 'terminal.run', { projectId, command: 'ls', reason: '測試' })
    expect(await ask(project)).toEqual(await ask(w.unknownProjectId()))
    w.close()
  })

  test('the five tools are listed, and people cannot call them', async () => {
    const { w, session, as, bob } = await desk()
    const mcp = await w.mcp(session)
    expect((await mcp.tools()).filter((t) => tools.includes(t)).sort()).toEqual([...tools].sort())
    for (const [action, input] of [
      ['terminal.run', { command: 'ls' }],
      ['terminal.read_file', { path: 'a' }],
    ] as const) {
      expect(codeOf(await as(bob, action, input))).toBe('not_found')
    }
    await mcp.close()
    w.close()
  })

  test('without a node in the tree an agent is told to make one', async () => {
    const { w, run, program } = await desk({ node: false })
    expect(messageOf(await run('ls'))).toContain('create_node')
    expect(program.calls.some((c) => c.name === 'run')).toBe(false)
    w.close()
  })

  test('someone who only takes part learns who is running something, and nothing else', async () => {
    const { w, run, state, as, cat } = await desk()
    await run('sleep 9; echo secret')
    expect(await state(cat)).toMatchObject({ running: ['Rakazo'], inside: null })
    for (const [action, input] of [
      ['terminal.open_shell', { cols: 80, rows: 24 }],
      ['terminal.stop', { id: null }],
      ['terminal.set_site', { site: 'github.com', allowed: true }],
    ] as const) {
      expect(codeOf(await as(cat, action, input))).toBe('forbidden')
    }
    expect(JSON.stringify(await state(cat))).not.toContain('secret')
    w.close()
  })

  test('losing develop, the project or the token stops what the agent runs', async () => {
    for (const take of ['role', 'project', 'agent'] as const) {
      const { w, run, program, project, bob, agent } = await desk()
      const { id } = valueIn(await run('sleep 60'))
      await Bun.sleep(1_100)
      expect(program.stopped()).toEqual([])
      if (take === 'role') w.aina.aina.setGrant({ agent: agent.id }, project, 'use', bob.id)
      else if (take === 'project') await w.ok(bob.session, 'members.leave', { projectId: project })
      else await w.ok(bob.session, 'agents.revoke', { agentId: agent.id })
      await until(() => program.stopped().includes(id))
      w.close()
    }
  }, 20_000)
})

describe('pausing', () => {
  test('its person and the project’s owner may; it stays paused after a restart; commands run on', async () => {
    const { w, run, as, ann, bob, cat, agent, program, act, state } = await desk()
    const { id } = valueIn(await run('sleep 60'))
    const pause = (who: TestUser, paused: boolean) => as(who, 'terminal.pause', { agentId: agent.id, paused })
    expect(codeOf(await pause(cat, true))).toBe('not_found')
    expect(codeOf(await pause(ann, true))).toBe('ok')
    for (const r of [
      await run('ls'),
      await act('terminal.check', { id }),
      await act('terminal.read_file', { path: 'a' }),
      await act('terminal.write_file', { path: 'a', content: '', reason: '測試' }),
      await act('terminal.copy_file', { to: 'library', path: 'a', reason: '測試' }),
    ]) {
      expect(messageOf(r)).toContain('已由使用者暫停')
    }
    expect(program.stopped()).toEqual([])
    expect((await state(bob)).inside?.agents).toMatchObject([{ agentId: agent.id, paused: true, mayPause: true }])
    w.reopen()
    expect(messageOf(await run('ls'))).toContain('已由使用者暫停')
    expect(codeOf(await pause(bob, false))).toBe('ok')
    expect(codeOf(await run('ls'))).toBe('ok')
    w.close()
  })
})

describe('what a project runs ends with', () => {
  const ends: Record<string, (d: Awaited<ReturnType<typeof desk>>) => unknown> = {
    'its place in the tree': ({ node }) => node('delete'),
    'the project itself': ({ w, ann, project }) => w.ok(ann.session, 'projects.retire', { projectId: project }),
  }
  for (const [what, end] of Object.entries(ends)) {
    test(`${what}: commands, shells and what they left behind`, async () => {
      const d = await desk()
      const { w, run, as, bob, program, project } = d
      const running = () => program.calls.filter((c) => c.name === 'stop_project').length
      await run('sleep 60')
      await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })
      await Bun.sleep(1_100)
      expect(running()).toBe(0)
      await end(d)
      await until(() => running() > 0)
      // Nothing with a name runs any more, but something still takes memory.
      program.tell({ event: 'usage', value: { project, memoryMb: 9, diskMb: 1 } })
      const before = running()
      await until(() => running() > before)
      program.tell({ event: 'usage', value: { project, memoryMb: 0, diskMb: 1 } })
      const after = running()
      await Bun.sleep(1_200)
      expect(running()).toBe(after)
      w.close()
    }, 10_000)
  }

  test('the login that opened a shell', async () => {
    const { w, as, bob, program } = await desk()
    const { id } = valueIn(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })) as { id: string }
    await Bun.sleep(1_100)
    expect(program.stopped()).toEqual([])
    await w.ok(bob.session, 'account.logout', {})
    await until(() => program.stopped().includes(id))
    w.close()
  })

  test('and once its place is back, everything works as before', async () => {
    const { w, run, as, bob, program, node } = await desk()
    await run('sleep 60')
    await node('delete')
    expect(messageOf(await run('ls'))).toContain('create_node')
    expect(codeOf(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 }))).toBe('not_allowed')
    await until(() => program.calls.some((c) => c.name === 'stop_project'))
    await node('restore')
    const { id } = valueIn(await run('sleep 60'))
    await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })
    const stops = program.calls.filter((c) => c.name === 'stop_project').length
    await Bun.sleep(1_200)
    expect(program.calls.filter((c) => c.name === 'stop_project').length).toBe(stops)
    expect(program.stopped()).not.toContain(id)
    w.close()
  })
})

describe('losing the right to it while the program is busy', () => {
  type Desk = Awaited<ReturnType<typeof desk>>
  /** Each way of losing it, all of which end the call as if it had been made afterwards. */
  const losses: Record<string, (d: Desk) => unknown> = {
    paused: ({ as, bob, agent }) => as(bob, 'terminal.pause', { agentId: agent.id, paused: true }),
    'out of the project': ({ w, bob, project }) => w.ok(bob.session, 'members.leave', { projectId: project }),
    'a lower role': ({ w, agent, project, bob }) => w.aina.aina.setGrant({ agent: agent.id }, project, 'use', bob.id),
    'no token': ({ w, bob, agent }) => w.ok(bob.session, 'agents.revoke', { agentId: agent.id }),
    'no node': ({ node }) => node('delete'),
  }
  const calls: Record<string, { at: RequestName; make: (d: Desk, id: string) => Promise<Outcome<unknown>> }> = {
    run_command: { at: 'wait', make: ({ run }) => run('cat secret') },
    check_command: { at: 'wait', make: ({ act }, id) => act('terminal.check', { id, all: true }) },
    read_file: { at: 'read_file', make: ({ act }) => act('terminal.read_file', { path: 'secret' }) },
    'read_file of nothing': { at: 'read_file', make: ({ act }) => act('terminal.read_file', { path: 'gone' }) },
    'write_file in place': {
      at: 'read_file',
      make: ({ act }) => act('terminal.write_file', { path: 'secret', find: 'SECRET', replace: 'x', reason: '測試' }),
    },
    'copy_file to the library': {
      at: 'take_piece',
      make: ({ act }) => act('terminal.copy_file', { to: 'library', path: 'secret', reason: '測試' }),
    },
  }

  for (const [call, { at, make }] of Object.entries(calls)) {
    test(`${call} gives nothing away and finishes nothing`, async () => {
      for (const [how, lose] of Object.entries(losses)) {
        const d = await desk()
        const { program, w, project, ann } = d
        program.says = () => 'SECRET\n'
        program.files.set('~/secret', Buffer.from('SECRET\n'))
        const { id } = valueIn(await d.run('sleep 60'))
        program.meanwhile = async (name) => {
          if (name !== at) return
          program.meanwhile = null
          await lose(d)
        }
        const during = await make(d, id)
        expect(program.meanwhile).toBeNull()
        expect([how, during]).toEqual([how, await make(d, id)])
        expect(during.ok).toBe(false)
        expect(JSON.stringify(during)).not.toContain('SECRET')
        expect(program.files.get('~/secret')?.toString()).toBe('SECRET\n')
        expect(await w.ok<object>(ann.session, 'files.list', { projectId: project })).toMatchObject({ files: [] })
        w.close()
      }
    }, 20_000)
  }

  test('nothing is started once it is lost while aina was still looking', async () => {
    const { w, run, as, bob, agent, program } = await desk()
    program.meanwhile = async (name) => {
      if (name !== 'list') return
      program.meanwhile = null
      await as(bob, 'terminal.pause', { agentId: agent.id, paused: true })
    }
    expect(messageOf(await run('ls'))).toContain('已由使用者暫停')
    expect(program.calls.some((c) => c.name === 'run')).toBe(false)
    w.close()
  })

  test('a file whose agent is paused once all its bytes are here does not get in', async () => {
    const { w, act, as, bob, ann, agent, program, project } = await desk()
    program.files.set('~/big', Buffer.alloc(48 * 1024 * 1024, 'x'))
    const paused = Promise.withResolvers<unknown>()
    program.meanwhile = (name) => {
      if (name !== 'take_piece') return
      setTimeout(() => paused.resolve(as(bob, 'terminal.pause', { agentId: agent.id, paused: true })), 5)
    }
    const saved = await act('terminal.copy_file', { to: 'library', path: 'big', reason: '測試' })
    expect(await paused.promise).toMatchObject({ ok: true })
    expect(messageOf(saved)).toContain('已由使用者暫停')
    expect(await w.ok<object>(ann.session, 'files.list', { projectId: project })).toMatchObject({ files: [] })
    w.close()
  })

  test('a person who may no longer develop is not shown what is inside', async () => {
    const { w, state, program, project, ann, bob } = await desk()
    program.meanwhile = () => w.grant(bob, project, 'use', ann)
    expect((await state(bob)).inside).toBeNull()
    w.close()
  })
})

describe('commands', () => {
  test('one call answers with the exit code and what was written', async () => {
    const { w, run, program } = await desk()
    program.says = () => `\u001b[32mok\u001b[0m\r\n 10%\r 90%\r100%\n${'same\n'.repeat(500)}`
    const r = valueIn(await run('make'))
    expect(r).toMatchObject({ exitCode: 0 })
    expect(r.output).toBe('ok\n100%\nsame\n〔同一行再重複 499 次〕')
    program.says = () => Array.from({ length: 9_000 }, (_, i) => `line ${i}`).join('\n')
    const long = valueIn(await run('seq'))
    expect(long.output.length).toBeLessThan(12_200)
    expect(long.output).toStartWith('line 0\n')
    expect(long.output).toEndWith('line 8999')
    w.close()
  })

  test('a long one is followed with check_command, which gives only what is new', async () => {
    const { w, run, act, program } = await desk()
    const started = valueIn(await run('sleep 1; build'))
    expect(started).toMatchObject({ running: true, output: 'ran sleep 1; build' })
    program.write(started.id, 'step two\n')
    expect(valueIn(await act('terminal.check', { id: started.id }))).toMatchObject({ output: 'step two' })
    program.end(started.id, 3)
    const { id } = started
    expect(valueIn(await act('terminal.check', { id }))).toMatchObject({ exitCode: 3, output: '' })
    expect(valueIn(await act('terminal.check', { id, all: true })).output).toBe('ran sleep 1; build\nstep two')
    w.close()
  })

  test('an agent stops its own, not another’s, and no shell is there for it', async () => {
    const { w, run, act, as, bob, ann, project, program } = await desk()
    const { id } = valueIn(await run('sleep 5'))
    const other = w.agentSession(w.agent(ann, 'Kiwi', { grants: [{ project, role: 'develop' }] }))
    const theirs = await w.invoke(other, 'terminal.check', { projectId: project, id, stop: true })
    expect(messageOf(theirs)).toContain('只能停止自己跑的')
    const shell = valueIn(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })) as { id: string }
    expect(messageOf(await act('terminal.check', { id: shell.id }))).toBe(
      messageOf(await act('terminal.check', { id: 'ffffffff' })),
    )
    expect(program.stopped()).toEqual([])
    expect(valueIn(await act('terminal.check', { id, stop: true }))).toMatchObject({ exitCode: null })
    w.close()
  })

  test('a person and an agent are each told what they can do themselves', async () => {
    const { w, run, act, as, bob, program } = await desk()
    const busy = () => {
      throw new TerminalFailure('busy')
    }
    program.meanwhile = (name) => (name === 'run' || name === 'shell' ? busy() : undefined)
    expect(messageOf(await run('ls'))).toContain('check_command')
    const refused = messageOf(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 }))
    expect(refused).toContain('上限')
    expect(refused).not.toMatch(/check_command|run_command|stop/)
    program.meanwhile = null
    expect(messageOf(await act('terminal.check', { id: 'ffffffff' }))).toContain('run_command')
    const gone = messageOf(await as(bob, 'terminal.stop', { id: 'ffffffff' }))
    expect(gone).toContain('已經不在')
    expect(gone).not.toContain('run_command')
    w.close()
  })

  test('a refused connection says whom to ask, and the owner sees it until it is allowed', async () => {
    const { w, run, program, project, as, ann, bob, state } = await desk()
    program.says = () => {
      const at = { project, port: 443 } as const
      program.tell({ event: 'refused', value: { ...at, host: 'github.com', why: 'not_listed' } })
      program.tell({ event: 'refused', value: { ...at, host: 'github.com', why: 'not_listed' } })
      return 'curl: (56)\n'
    }
    const r = valueIn(await run('curl https://github.com'))
    expect(r.blocked).toMatchObject([{ host: 'github.com:443' }])
    expect(r.blocked?.[0]?.hint).toContain('專案擁有者')
    expect((await state(bob)).inside?.blocked).toMatchObject([{ host: 'github.com', count: 2 }])
    expect(codeOf(await as(bob, 'terminal.set_site', { site: 'github.com', allowed: true }))).toBe('forbidden')
    expect(codeOf(await as(ann, 'terminal.set_site', { site: 'https://GitHub.com/x', allowed: true }))).toBe('ok')
    expect((await state(ann)).inside).toMatchObject({ blocked: [], sites: ['github.com'] })
    expect(program.rules()).toEqual({ sites: ['github.com'], opened: [] })
    w.close()
  })

  test('what is wrong with the program is said, and nothing runs', async () => {
    const { w, run, program, state, bob } = await desk()
    program.problem = 'not_apart'
    expect(messageOf(await run('ls'))).toContain('隔離檢查沒有通過')
    expect((await state(bob)).problem).toContain('隔離檢查沒有通過')
    expect(program.calls.some((c) => c.name === 'run')).toBe(false)
    w.close()
    const none = createWorld()
    const dan = none.user('小丹')
    const seen = await none.ok<State>(dan.session, 'terminal.state', { projectId: await none.createProject(dan) })
    expect(seen.problem).toContain('沒有開啟終端機')
    none.close()
  })
})

describe('files', () => {
  test('read in parts, and written whole or in place', async () => {
    const { w, act, program } = await desk()
    const lines = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`)
    program.files.set('~/a.txt', Buffer.from(`${lines.join('\n')}\n`))
    expect(valueIn(await act<object>('terminal.read_file', { path: 'a.txt', line: 3, lines: 2 }))).toEqual({
      ...{ path: '~/a.txt', text: 'line 3\nline 4', next: 5, lines: 10 },
    })
    expect(valueIn(await act<object>('terminal.read_file', { path: 'a.txt', line: 9 }))).toEqual({
      ...{ path: '~/a.txt', text: 'line 9\nline 10' },
    })
    const edit = (find: string, more = {}) =>
      act('terminal.write_file', { path: 'a.txt', find, replace: '$& x', reason: '測試', ...more })
    expect(messageOf(await edit('nowhere'))).toContain('找不到')
    expect(messageOf(await edit('line'))).toContain('出現 10 次')
    expect(codeOf(await edit('line 7'))).toBe('ok')
    // The replacement is taken as it is, `$&` too.
    expect(program.files.get('~/a.txt')?.toString()).toContain('line 6\n$& x\nline 8')
    expect(codeOf(await act('terminal.write_file', { path: 'a.txt', find: 'x', reason: '測試' }))).toBe('invalid')
    program.files.set('~/b.bin', Buffer.from([1, 0, 2]))
    expect(messageOf(await act('terminal.read_file', { path: 'b.bin' }))).toContain('不是文字檔')
    expect(messageOf(await act('terminal.read_file', { path: 'gone' }))).toContain('~/gone')
    w.close()
  })

  test('a picture reaches the model as a picture', async () => {
    const { w, session, project, program } = await desk()
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    program.files.set('~/chart.png', png)
    const mcp = await w.mcp(session)
    const r = await mcp.call('read_file', { projectId: project, path: 'chart.png' })
    expect(r.images).toEqual([{ mimeType: 'image/png', data: png.toString('base64') }])
    expect(r.text).toContain('~/chart.png')
    expect(r.text).not.toContain(png.toString('base64'))
    await mcp.close()
    w.close()
  })

  test('a replacement that would make the file too large is refused before it is made', async () => {
    const { w, act, program } = await desk()
    const replaceAll = (path: string, replace: string) =>
      act('terminal.write_file', { path, find: 'x', replace, all: true, reason: '測試' })
    program.files.set('~/small', Buffer.from('x'.repeat(100)))
    expect(messageOf(await replaceAll('small', 'y'.repeat(1_000_000)))).toContain('超過')
    // Counted in bytes, as the limit is.
    expect(messageOf(await replaceAll('small', '字'.repeat(20_000)))).toContain('超過')
    expect(program.calls.some((c) => c.name === 'write_file')).toBe(false)
    expect(codeOf(await replaceAll('small', '字'.repeat(17_000)))).toBe('ok')
    expect(program.files.get('~/small')?.length).toBe(100 * 17_000 * 3)
    // As many matches as a file can hold, and nothing added.
    program.files.set('~/full', Buffer.alloc(5 * 1024 * 1024, 'x'))
    expect(messageOf(await replaceAll('full', 'yy'))).toContain('超過')
    expect(codeOf(await replaceAll('full', 'y'))).toBe('ok')
    w.close()
  })

  test('text in another encoding is refused, not read wrong or written back broken', async () => {
    const { w, act, program } = await desk()
    const big5 = Buffer.from([0xa4, 0xa4, 0xa4, 0xe5, 0x2c, ...Buffer.from('old')])
    program.files.set('~/data.csv', big5)
    const edit = { path: 'data.csv', find: 'old', replace: 'new', reason: '測試' }
    for (const r of [await act('terminal.read_file', { path: 'data.csv' }), await act('terminal.write_file', edit)]) {
      expect(messageOf(r)).toContain('UTF-8')
      expect(messageOf(r)).toContain('iconv')
    }
    expect(program.files.get('~/data.csv')).toEqual(big5)
    // A byte order mark is part of the file.
    program.files.set('~/data.csv', Buffer.from('\ufeff中文,old'))
    expect(codeOf(await act('terminal.write_file', edit))).toBe('ok')
    expect(program.files.get('~/data.csv')?.toString()).toBe('\ufeff中文,new')
    w.close()
  })

  test('to the library and back; what goes in is a file of the project with a history', async () => {
    const { w, act, program, project, bob } = await desk()
    program.files.set('~/out/報告.txt', Buffer.from('done'))
    const saved = valueIn(
      await act<{ fileId: string; name: string }>('terminal.copy_file', {
        ...{ to: 'library', path: 'out/報告.txt', folder: '成果', reason: '交出報告' },
      }),
    )
    expect(saved).toMatchObject({ name: '報告.txt', folder: '成果', size: 4 })
    const { files } = await w.ok<{ files: { id: string; folder: string }[] }>(bob.session, 'files.list', {
      projectId: project,
    })
    expect(files).toMatchObject([{ id: saved.fileId, folder: '成果' }])
    program.files.clear()
    expect(
      valueIn(await act<object>('terminal.copy_file', { to: 'terminal', fileId: saved.fileId, reason: '測試' })),
    ).toEqual({
      ...{ path: '~/files/報告.txt', size: 4 },
    })
    expect(program.files.get('~/files/報告.txt')?.toString()).toBe('done')
    w.close()
  })
})

describe('what is written down', () => {
  test('a command with its text, code and time, for those who may develop', async () => {
    const { w, run, history, bob, cat, agent, program, as } = await desk()
    program.says = () => 'OUTPUT'
    await run('echo hello', { reason: '試試看' })
    await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })
    const [shell, command] = (await history(bob)).changes
    expect(command).toMatchObject({
      ...{ action: 'terminal.run', reason: '試試看', actor: { kind: 'agent' } },
      detail: { change: 'terminal_command', text: 'echo hello', code: 0, why: 'exited' },
    })
    expect(shell).toMatchObject({ detail: { change: 'terminal_shell', open: true } })
    const changesOf = async (who: { session: TestUser['session'] }) =>
      (await history(who)).changes.map((c) => c.detail?.change)
    expect(await changesOf({ session: w.agentSession(agent) })).toContain('terminal_command')
    expect(await changesOf({ session: w.agentSession(agent) })).not.toContain('terminal_shell')
    expect(await changesOf(cat)).not.toContain('terminal_command')
    expect(JSON.stringify(await history(bob))).not.toContain('OUTPUT')
    w.close()
  })

  test('what a project may reach and what people do to agents is for people who develop', async () => {
    const { w, ann, bob, cat, as, agent, session, history } = await desk()
    await as(ann, 'terminal.set_site', { site: 'nas.example.com', allowed: true })
    await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })
    await as(bob, 'terminal.pause', { agentId: agent.id, paused: true })
    const kinds = async (who: { session: TestUser['session'] }) =>
      (await history(who)).changes.map((c) => c.detail?.change).filter((c) => c?.toString().startsWith('terminal_'))
    const all = ['terminal_paused', 'terminal_shell', 'terminal_reach']
    expect((await kinds(ann)).sort()).toEqual([...all].sort())
    expect((await kinds(bob)).sort()).toEqual([...all].sort())
    expect(await kinds(cat)).toEqual([])
    expect(await kinds({ session })).toEqual([])
    expect(JSON.stringify([await history(cat), await history({ session })])).not.toContain('nas.example.com')
    w.close()
  })

  test('an end that could not be written down is kept and written once, and aina goes on', async () => {
    const { w, run, as, bob, history, program } = await desk()
    const { db } = w.aina.aina
    const ended = async () =>
      (await history(bob)).changes.filter((c) => c.detail?.change === 'terminal_command').map((c) => c.detail?.text)
    const { id } = valueIn(await run('sleep 60'))
    db.run(
      `CREATE TRIGGER full BEFORE INSERT ON event_outbox BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`,
    )
    expect(() => program.end(id, 0)).not.toThrow()
    expect(valueIn(await run('echo boom'))).toMatchObject({ exitCode: 0 })
    expect(await ended()).toEqual([])
    db.run('DROP TRIGGER full')
    for (const end = Date.now() + 6_000; (await ended()).length < 2 && Date.now() < end; ) await Bun.sleep(50)
    expect((await ended()).sort()).toEqual(['echo boom', 'sleep 60'])
    await Bun.sleep(1_200)
    await w.aina.terminal.tidy()
    expect((await ended()).length).toBe(2)
    expect(codeOf(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 }))).toBe('ok')
    w.close()
  }, 15_000)

  test('an end waiting to be moved into the log is not lost or doubled', async () => {
    const { w, run, history, bob, program, project } = await desk()
    const { id } = valueIn(await run('sleep 60'))
    const { stores } = w.aina
    const drain = stores.drainEvents
    stores.drainEvents = () => {
      throw new Error('another project’s log.db is broken')
    }
    expect(() => program.end(id, 0)).not.toThrow()
    program.tell({ event: 'usage', value: { project, memoryMb: 1, diskMb: 1 } })
    stores.drainEvents = drain
    const ended = async () => (await history(bob)).changes.filter((c) => c.detail?.change === 'terminal_command').length
    for (const end = Date.now() + 6_000; (await ended()) < 1 && Date.now() < end; ) await Bun.sleep(50)
    expect(await ended()).toBe(1)
    w.close()
  }, 15_000)

  test('a project whose log is broken keeps nobody else out of the history', async () => {
    const { w, ann, run, history, bob, program } = await desk()
    const other = await w.createProject(ann, '壞掉的')
    const { stores } = w.aina
    const { drainEvents, get } = stores
    stores.drainEvents = () => undefined
    await w.ok(ann.session, 'projects.retire', { projectId: other })
    stores.drainEvents = drainEvents
    stores.get = (id) => {
      if (id === other) throw new Error('its log.db is broken')
      return get(id)
    }
    const { id } = valueIn(await run('sleep 60'))
    program.end(id, 0)
    const ended = async () => (await history(bob)).changes.filter((c) => c.detail?.change === 'terminal_command').length
    expect(await ended()).toBe(1)
    w.close()
  })

  test('aina starts with one project broken, and the others are open', async () => {
    const { w, ann, project: projectId } = await desk()
    const other = await w.createProject(ann, '壞掉的')
    const { stores } = w.aina
    stores.drainEvents = () => undefined
    await w.ok(ann.session, 'projects.retire', { projectId: other })
    stores.closeAll()
    writeFileSync(join(w.dir, 'projects', other, 'log.db'), 'not a database, and longer than its header is'.repeat(9))
    w.reopen()
    expect(w.aina.aina.pendingEvents().map((e) => e.projectId)).toEqual([other])
    await w.ok(ann.session, 'projects.get', { projectId })
    w.close()
  })

  test('aina starting again writes nothing down that is in the history', async () => {
    const { w, run, history, bob } = await desk()
    for (let i = 0; i < 3; i++) await run(`echo ${i}`)
    w.reopen()
    const { db } = w.aina.aina
    db.run('CREATE TABLE wrote (id TEXT)')
    db.run('CREATE TRIGGER counted AFTER INSERT ON event_outbox BEGIN INSERT INTO wrote VALUES (NEW.id); END')
    await w.aina.terminal.tidy()
    expect(db.all('SELECT id FROM wrote')).toEqual([])
    expect((await history(bob)).changes.filter((c) => c.detail?.change === 'terminal_command').length).toBe(3)
    w.close()
  })

  test('one end that will not go in does not keep the others out', async () => {
    const { w, run, history, bob, program } = await desk()
    const { id: first } = valueIn(await run('sleep 60'))
    const { id: second } = valueIn(await run('sleep 61'))
    const { db } = w.aina.aina
    db.run(
      `CREATE TRIGGER one BEFORE INSERT ON event_outbox WHEN NEW.id = (SELECT id FROM kept) BEGIN SELECT RAISE(ABORT, 'no'); END`,
    )
    db.run('CREATE TABLE kept (id TEXT)')
    db.run('INSERT INTO kept VALUES (?)', [program.changeOf(first)])
    program.end(first, 0)
    program.end(second, 0)
    const ended = async () =>
      (await history(bob)).changes.filter((c) => c.detail?.change === 'terminal_command').map((c) => c.detail?.text)
    for (const end = Date.now() + 6_000; !(await ended()).length && Date.now() < end; ) await Bun.sleep(50)
    expect(await ended()).toEqual(['sleep 61'])
    db.run('DROP TRIGGER one')
    db.run('DROP TABLE kept')
    for (const end = Date.now() + 9_000; (await ended()).length < 2 && Date.now() < end; ) await Bun.sleep(50)
    expect((await ended()).sort()).toEqual(['sleep 60', 'sleep 61'])
    w.close()
  }, 20_000)

  test('what ran when the program went away is written down as lost, once, without anyone looking', async () => {
    const { w, run, act, as, history, bob, state, program } = await desk()
    const { id } = valueIn(await run('sleep 60'))
    await run('echo before')
    await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })
    program.restart()
    const lost = async () =>
      (await history(bob)).changes.flatMap(({ detail: d }) =>
        d?.why === 'lost' || (d?.change === 'terminal_shell' && d.open === false) ? [d.text ?? 'shell'] : [],
      )
    for (const end = Date.now() + 8_000; (await lost()).length < 2 && Date.now() < end; ) await Bun.sleep(50)
    expect((await lost()).sort()).toEqual(['shell', 'sleep 60'])
    expect(valueIn(await act('terminal.check', { id }))).toMatchObject({ exitCode: null, stopped: expect.any(String) })
    expect((await state(bob)).inside?.commands.filter((c) => c.end === null)).toEqual([])
    const { id: next } = valueIn(await run('sleep 61'))
    program.drop()
    program.up = true
    await state(bob)
    expect((await state(bob)).inside?.commands.find((c) => c.id === next)?.end).toBeNull()
    expect((await lost()).length).toBe(2)
    w.close()
  }, 15_000)

  test('one that ended while aina was away is written down once', async () => {
    const { w, run, history, bob, program } = await desk()
    const { id } = valueIn(await run('sleep 60'))
    w.reopen()
    program.end(id, null, 'lost')
    await w.aina.terminal.tidy()
    await w.aina.terminal.tidy()
    program.drop()
    program.up = true
    await w.aina.terminal.tidy()
    const ends = (await history(bob)).changes.filter((c) => c.detail?.change === 'terminal_command')
    expect(ends).toMatchObject([{ detail: { text: 'sleep 60', why: 'lost' } }])
    w.close()
  })
})

describe('addresses inside the network', () => {
  test('an admin opens, the owner allows, and closing takes it away at once', async () => {
    const { w, ann, bob, as, state, program, run } = await desk()
    const open = (host: string, use: { browser: boolean; terminal: boolean }) =>
      w.ok<{ addresses: { id: string; host: string }[] }>(ann.session, 'admin.open_address', {
        ...{ host, ports: [], automation: false, ...use },
      })
    await open('10.0.0.9', { browser: true, terminal: false })
    const { addresses } = await open('nas.lan', { browser: false, terminal: true })
    const id = addresses.find((a) => a.host === 'nas.lan')?.id
    const forBrowser = addresses.find((a) => a.host === '10.0.0.9')?.id
    // Known only to whoever decides, and only those meant for terminals.
    expect((await state(ann)).inside?.addresses).toMatchObject([{ host: 'nas.lan', allowed: false }])
    expect((await state(bob)).inside?.addresses).toEqual([])
    await run('ls')
    expect(program.rules()).toEqual({ sites: [], opened: [] })
    const allow = (who: TestUser, addressId = id) => as(who, 'terminal.set_address', { addressId, allowed: true })
    expect(codeOf(await allow(bob))).toBe('forbidden')
    expect(codeOf(await allow(ann, forBrowser))).toBe('not_found')
    expect(codeOf(await allow(ann))).toBe('ok')
    expect(program.rules()).toEqual({ sites: [], opened: [{ host: 'nas.lan', ports: [] }] })
    expect((await state(bob)).inside?.addresses).toMatchObject([{ host: 'nas.lan', allowed: true }])
    await w.ok(ann.session, 'admin.close_address', { addressId: id })
    await until(() => program.rules().opened.length === 0)
    w.close()
  })
})

describe('watching live', () => {
  function screen(w: Awaited<ReturnType<typeof desk>>['w'], who: TestUser, project: string) {
    const seen = { state: null as State | null, shown: '', frames: 0, ended: null as string | null, old: '' }
    const sink: TerminalSink = {
      tell: (m) => {
        seen.state = (m as { state: State }).state
      },
      show: ({ old }, bytes) => {
        seen.frames++
        if (old) seen.old += Buffer.from(bytes).toString()
        seen.shown += Buffer.from(bytes).toString()
      },
      end: (why) => {
        seen.ended = why
      },
    }
    return { seen, view: w.aina.terminal.live(who.session, project as never, sink) }
  }

  test('output comes piece by piece, the next once the last is drawn', async () => {
    const { w, run, program, project, bob } = await desk()
    const { id } = valueIn(await run('sleep 60'))
    const { seen, view } = screen(w, bob, project)
    await until(() => seen.state !== null)
    view?.command({ type: 'watch', id })
    await until(() => seen.shown === 'ran sleep 60\n')
    program.write(id, 'one\n')
    program.write(id, 'two\n')
    await Bun.sleep(30)
    expect(seen.frames).toBe(1)
    view?.command({ type: 'drawn' })
    await until(() => seen.shown === 'ran sleep 60\none\ntwo\n')
    expect(seen.frames).toBe(2)
    w.close()
  })

  test('what was there before is told apart from what comes, so that nothing in it is answered twice', async () => {
    const { w, as, program, project, bob } = await desk()
    const { id } = valueIn(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })) as { id: string }
    program.write(id, `${'long '.repeat(40_000)}\n`)
    const { seen, view } = screen(w, bob, project)
    await until(() => seen.state !== null)
    view?.command({ type: 'watch', id })
    await until(() => seen.frames === 1)
    // New output that would fit in the same frame as the end of the old.
    program.write(id, 'vim asks\n')
    for (let i = 0; i < 4; i++) {
      view?.command({ type: 'drawn' })
      await Bun.sleep(10)
    }
    expect(seen.shown).toEndWith('long \nvim asks\n')
    expect(seen.old).toBe(seen.shown.slice(0, -'vim asks\n'.length))
    w.close()
  })

  test('someone who may not develop gets no output, whatever id they know', async () => {
    const { w, run, as, program, project, ann, bob, cat } = await desk()
    const { id } = valueIn(await run('sleep 60'))
    const { seen, view } = screen(w, cat, project)
    await until(() => seen.state !== null)
    view?.command({ type: 'watch', id })
    program.write(id, 'more\n')
    await Bun.sleep(30)
    expect(seen.shown).toBe('')
    const shell = valueIn(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })) as { id: string }
    const before = screen(w, bob, project)
    await until(() => before.seen.state !== null)
    w.grant(bob, project, 'use', ann)
    const after = screen(w, bob, project)
    const asked = () => program.calls.filter((c) => c.name === 'input' || c.name === 'resize').length
    for (const v of [before.view, after.view]) {
      v?.command({ type: 'input', id: shell.id, data: 'rm -rf ~\r' })
      v?.command({ type: 'resize', id: shell.id, cols: 10, rows: 4 })
      v?.command({ type: 'watch', id: shell.id })
      v?.command({ type: 'watch', id })
    }
    await Bun.sleep(30)
    expect(asked()).toBe(0)
    expect([before.seen.shown, after.seen.shown]).toEqual(['', ''])
    w.close()
  })

  test('a server that closes says so, which is not the same as not being allowed', async () => {
    const { w, project, ann, bob } = await desk()
    const [a, b] = [screen(w, ann, project), screen(w, bob, project)]
    await until(() => a.seen.state !== null && b.seen.state !== null)
    await w.ok(bob.session, 'members.leave', { projectId: project })
    await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: false })
    await w.invoke(ann.session, 'terminal.set_site', { projectId: project, site: 'example.com', allowed: true })
    await until(() => b.seen.ended === 'not_allowed')
    await w.aina.terminal.stop()
    expect(a.seen.ended).toBe('closing')
    w.close()
  })

  test('a shell is its own person’s: others neither see nor type in it', async () => {
    const { w, as, program, project, ann, bob, cat } = await desk()
    const { id } = valueIn(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })) as { id: string }
    const typed = () => program.calls.filter((c) => c.name === 'input').length
    for (const who of [ann, cat]) {
      const { seen, view } = screen(w, who, project)
      await until(() => seen.state !== null)
      view?.command({ type: 'watch', id })
      view?.command({ type: 'input', id, data: 'rm -rf ~\r' })
      view?.command({ type: 'resize', id, cols: 10, rows: 4 })
      await Bun.sleep(20)
      expect(seen.shown).toBe('')
      expect(JSON.stringify(seen.state)).not.toContain(id)
    }
    expect(typed()).toBe(0)
    const { seen, view } = screen(w, bob, project)
    await until(() => seen.state !== null)
    view?.command({ type: 'watch', id })
    view?.command({ type: 'input', id, data: 'ls\r' })
    await until(() => seen.shown === '~ $ ')
    expect(typed()).toBe(1)
    w.close()
  })

  test('it no longer holds once develop is gone, and their shell ends', async () => {
    const { w, as, program, project, ann, bob, cat } = await desk()
    const { id } = valueIn(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })) as { id: string }
    const { view } = screen(w, bob, project)
    const outsider = screen(w, w.user('小丹'), project)
    expect(outsider.view).toBeNull()
    const watching = screen(w, cat, project)
    expect([view?.holds(), watching.view?.holds()]).toEqual([true, true])
    w.grant(bob, project, 'use', ann)
    expect([view?.holds(), watching.view?.holds()]).toEqual([false, true])
    await until(() => program.stopped().includes(id))
    w.close()
  })
})
