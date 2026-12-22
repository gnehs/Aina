/** Who may run what, who sees it and what is written down, against a terminal program that answers as told. */
import { afterEach, describe, expect, test } from 'bun:test'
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
    drop() {
      self.up = false
      closed()
    },
  }
  const found = (id: string) => commands.get(id) ?? raise('unknown_command')
  const raise = (...a: ConstructorParameters<typeof TerminalFailure>): never => {
    throw new TerminalFailure(...a)
  }
  function start(kind: 'command' | 'shell', i: Record<string, unknown>) {
    const id = String(++next).padStart(8, '0')
    const text = String(i.text ?? '')
    const output = Buffer.from(kind === 'command' ? self.says(text) : '~ $ ')
    const info: CommandInfo = {
      ...{ id, kind, text, tag: String(i.tag), startedAt: new Date().toISOString(), end: null },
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
        return { value: { commands: mine, usage: { memoryMb: 12, diskMb: 3 } } }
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
  if (over.node !== false) {
    const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
    const node = { projectId: project, basis, parentId: null, kind: 'terminal', title: '終端機' }
    await w.ok(ann.session, 'tree.create_node', node)
  }
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  const agent = w.agent(bob, 'Rakazo', { grants: [{ project, role: 'develop' }] })
  const session = w.agentSession(agent)
  const act = <T = Report>(action: string, input: Record<string, unknown> = {}) =>
    w.invoke(session, action, { projectId: project, ...input }) as Promise<Outcome<T>>
  const run = (command: string, input: Record<string, unknown> = {}) =>
    act('terminal.run', { command, waitSeconds: 0, reason: '測試', ...input })
  const as = (who: TestUser, action: string, input: Record<string, unknown> = {}) =>
    w.invoke(who.session, action, { projectId: project, ...input })
  const state = (who: TestUser) => w.ok<State>(who.session, 'terminal.state', { projectId: project })
  const history = (who: { session: TestUser['session'] }) =>
    w.ok<{ changes: Change[] }>(who.session, 'history.list_changes', { projectId: project })
  return { w, program, ann, bob, cat, project, agent, session, act, run, as, state, history }
}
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
        ...{ host, ports: [], ...use },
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
    const seen = { state: null as State | null, shown: '', frames: 0, ended: false }
    const sink: TerminalSink = {
      tell: (m) => {
        seen.state = (m as { state: State }).state
      },
      show: (_head, bytes) => {
        seen.frames++
        seen.shown += Buffer.from(bytes).toString()
      },
      end: () => {
        seen.ended = true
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
