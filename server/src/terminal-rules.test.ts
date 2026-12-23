/** Promises of the terminal that hold whatever the terminal program does: when folders go, and who may open what. */
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import type { TerminalDeps } from './actions/terminal'
import { text } from './core/text'
import type { Link } from './terminal/link'
import { TerminalFailure } from './terminal/protocol'
import { cleanupTempDirs } from './testing/tmp'
import { createWorld } from './testing/world'

afterEach(cleanupTempDirs)
afterEach(() => void setSystemTime())

/** A program that is not there until `up`, and writes down what it is asked. */
function program() {
  const asked: { name: string; input: unknown }[] = []
  const self = {
    up: false,
    asked,
    named: (name: string) => asked.filter((a) => a.name === name).map((a) => a.input),
    connect: ((_, onClose) => {
      self.drop = () => {
        self.up = false
        onClose()
      }
      return link
    }) as TerminalDeps['connect'],
    drop: (): void => undefined,
  }
  const answers: Record<string, unknown> = {
    hello: { kind: 'linux', problem: null, detail: '', limits: {} },
    list: { commands: [], usage: { memoryMb: 0, diskMb: null } },
  }
  const link: Link = {
    async ask(name, input) {
      if (!self.up) throw new TerminalFailure('crashed', 'program')
      asked.push({ name, input })
      return { value: answers[name] ?? {}, body: Buffer.alloc(0) } as never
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
const until = async (what: () => boolean) => {
  for (let i = 0; i < 200 && !what(); i++) await Bun.sleep(5)
  expect(what()).toBe(true)
}

test('folders of projects that are gone go when the program is first reached, also long after aina started', async () => {
  const p = program()
  const w = createWorld(undefined, { terminalLink: p.connect })
  const ann = w.user('小安')
  const projects = [await w.createProject(ann), await w.createProject(ann)]
  // As compose does it: aina starts, and the terminal only after that.
  await w.aina.terminal.tidy()
  expect(p.named('keep')).toEqual([])
  p.up = true
  // The first use, once aina asks again.
  setSystemTime(Date.now() + 5_100)
  await w.ok(ann.session, 'terminal.state', { projectId: projects[0] })
  await until(() => p.named('keep').length > 0)
  const kept = p.named('keep') as { projects: string[] }[]
  expect(kept.length).toBe(1)
  // Every project there is, or its folder would go too.
  expect(kept[0]?.projects).toEqual(expect.arrayContaining(projects))
  w.close()
})

test('no terminal unless it is asked for by name, also where it could run', async () => {
  const { off, absent } = text.terminal.notReady
  for (const env of [{}, { AINA_TERMINAL: '1' }, { AINA_TERMINAL: 'on' }]) {
    const w = createWorld(undefined, { env })
    const ann = w.user('小安')
    const projectId = await w.createProject(ann)
    const state = await w.ok<{ problem: string }>(ann.session, 'terminal.state', { projectId })
    expect(state.problem).toBe(process.platform === 'darwin' ? off : absent)
    w.close()
  }
})

describe('what commands may reach', () => {
  test('no agent changes it, not even one with the owner’s own role', async () => {
    const p = program()
    p.up = true
    const w = createWorld(undefined, { terminalLink: p.connect })
    const ann = w.user('小安', { admin: true })
    const project = await w.createProject(ann)
    await w.ok(ann.session, 'admin.open_address', {
      host: 'nas.lan',
      ports: [],
      browser: false,
      terminal: true,
      automation: false,
    })
    const [address] = w.aina.aina.addresses.all()
    const agent = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project, role: 'develop' }] }))
    const mcp = await w.mcp(agent)
    const tools = await mcp.tools()
    for (const [action, input] of [
      ['terminal.set_site', { site: 'github.com', allowed: true }],
      ['terminal.set_address', { addressId: address?.id, allowed: true }],
    ] as const) {
      const said = await w.invoke(agent, action, { projectId: project, ...input })
      expect([action, said.ok ? 'ok' : said.error.code]).toEqual([action, 'not_found'])
      expect(tools).not.toContain(action.replace('terminal.', ''))
      // The same input from the owner works.
      expect((await w.invoke(ann.session, action, { projectId: project, ...input })).ok).toBe(true)
    }
    expect(w.aina.aina.terminal.sites(project)).toEqual(['github.com'])
    await mcp.close()
    w.close()
  })
})
