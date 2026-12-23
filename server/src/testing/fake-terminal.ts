/** A terminal program that answers as told, and a project with one in it: who may do what, without Linux or a Mac. */

import { expect } from 'bun:test'
import type { Outcome } from '../core/errors'
import type { GivenSettings } from '../core/settings'
import type { CheckedOut } from '../terminal/checkout'
import type { Door } from '../terminal/door'
import type { Link } from '../terminal/link'
import {
  type CommandInfo,
  type Problem,
  type RequestName,
  type Rules,
  type TerminalEvent,
  TerminalFailure,
} from '../terminal/protocol'
import { createWorld, type TestUser, type World } from './world'

const limits = {
  ...{ commands: 4, processes: 200, memoryMb: 2048, diskMb: 10_240 },
  ...{ idleMinutes: 30, defaultMinutes: 10, maxMinutes: 60 },
}

type DevSaid = { type: string; body: string | Uint8Array; status?: number; lasting?: boolean }

/** Stands in for the terminal program. A command writes what `says` answers; one with `sleep` in it runs on. */
export function fakeProgram() {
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
    /** What its own environment says of the settings. */
    given: { values: {}, names: {} } as GivenSettings,
    /** How ~/app is when it is looked at. */
    repo: 'ready' as CheckedOut,
    movedAt: 0,
    /** What the server an app is developed with says at a path, by project. */
    dev: new Map<string, (path: string) => DevSaid | Promise<DevSaid>>(),
    /** Where a command's git comes in, when a test has one (work-in-place.test.ts). */
    door: null as Door | null,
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
        return { value: { kind: 'linux', problem: self.problem, detail: 'why', limits, given: self.given } }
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
      case 'checkout':
        return { value: { state: self.repo, movedAt: self.movedAt } }
      case 'dev_open':
        if (!self.dev.has(String(i.project))) raise('no_server')
        tell({ event: 'dev_said', value: { project: String(i.project), socket: String(i.socket), data: 'hello' } })
        return { value: {} }
      case 'door_answer':
        exchange(i).head(Number(i.status), String(i.type))
        return { value: {} }
      case 'door_drop':
        exchange(i).drop()
        return { value: {} }
      default:
        return { value: {} }
    }
  }
  const exchange = (i: Record<string, unknown>) => self.door?.exchange(String(i.exchange)) ?? raise('unknown_transfer')
  /** What takes its time in the real one too. */
  async function slow(name: RequestName, i: Record<string, unknown>, sent: Buffer) {
    if (name === 'door_take') {
      const piece = await exchange(i).take()
      return { value: { last: piece === null }, body: Buffer.from(piece ?? []) }
    }
    if (name === 'door_give') {
      if (sent.length) await exchange(i).give(sent)
      if (i.last) exchange(i).end()
      return { value: {} }
    }
    if (name === 'dev_get') {
      const { body, ...said } = await (self.dev.get(String(i.project)) ?? raise('no_server'))(String(i.path))
      return { value: { status: 200, lasting: false, ...said }, body: Buffer.from(body) }
    }
    return usual(name, i, sent)
  }
  const link: Link = {
    async ask(name, input, body) {
      const i = input as Record<string, unknown>
      calls.push({ name, input: i })
      if (!self.up) throw new TerminalFailure('crashed', 'program')
      if (self.meanwhile) await self.meanwhile(name)
      return { body: Buffer.alloc(0), ...(await slow(name, i, Buffer.from(body ?? []))) } as never
    },
    get connected() {
      return self.up
    },
    rest: () => undefined,
    wake: () => undefined,
    stop: async () => undefined,
  }
  return self
}

export type FakeProgram = ReturnType<typeof fakeProgram>

export async function desk(over: { node?: boolean; in?: (program: FakeProgram) => World } = {}) {
  const program = fakeProgram()
  const w = over.in?.(program) ?? createWorld(undefined, { terminalLink: program.connect })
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
export type Tree = { basis: number }
export type Report = {
  id: string
  output: string
  exitCode?: number | null
  running?: boolean
  blocked?: { host: string; hint: string }[]
}
export type Change = {
  action: string
  reason: string | null
  detail: Record<string, unknown> | null
  actor: { kind: string }
}
export type State = {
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
export const messageOf = (r: Outcome<unknown>) => (r.ok ? 'ok' : r.error.message)
export const codeOf = (r: Outcome<unknown>) => (r.ok ? 'ok' : r.error.code)
export const valueIn = <T>(r: Outcome<T>): T => {
  if (!r.ok) throw new Error(r.error.message)
  return r.value
}
export const until = async (what: () => boolean, ms = 4_000) => {
  for (const end = Date.now() + ms; !what() && Date.now() < end; ) await Bun.sleep(10)
  expect(what()).toBe(true)
}
