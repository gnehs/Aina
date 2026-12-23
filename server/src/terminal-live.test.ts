/** The whole way, with the real server and real commands: agent, person, library, revoking, shutdown. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { type LiveServer, startLiveServer, until } from './testing/live-server'
import { cleanupTempDirs, tempDir } from './testing/tmp'
import { createWorld } from './testing/world'

setDefaultTimeout(40_000)

type Report = { id: string; output: string; exitCode?: number | null; running?: boolean }
type State = { inside: { commands: { id: string; end: unknown }[] } | null }

// Linux needs the container's rights; there the same is done in the images (docs/guide/terminal.md).
describe.skipIf(process.platform !== 'darwin')('terminal, end to end', () => {
  let dir: string
  let server: LiveServer
  let ids: { project: string; token: string; ann: string; bob: string; bobId: string }

  const start = async () => {
    server = await startLiveServer(dir, { AINA_BROWSER: 'off', AINA_TERMINAL: 'macos' })
  }
  const processesOf = (mark: string) =>
    Bun.spawnSync(['ps', '-axo', 'command='])
      .stdout.toString()
      .split('\n')
      .filter((l) => l.includes(mark)).length
  const as =
    (who: () => { token: string } | { cookie: string }) =>
    async <T = Report>(name: string, input: object = {}): Promise<T> => {
      const r = await server.call<T>(who(), name, { projectId: ids.project, ...input })
      if (!r.ok) throw new Error(`${name}: ${r.error.message} ${JSON.stringify(r.error)}`)
      return r.value
    }
  const agent = as(() => ({ token: ids.token }))
  const ann = as(() => ({ cookie: ids.ann }))
  const run = (command: string, more: object = {}) => agent('terminal.run', { command, reason: '測試', ...more })

  function watch(cookie: string) {
    const url = `${server.base.replace('http', 'ws')}/api/terminal/live/${ids.project}`
    const ws = new WebSocket(url, { headers: server.headersOf({ cookie }) } as never)
    ws.binaryType = 'arraybuffer'
    const seen = { text: '', state: null as State | null, closed: null as number | null }
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') {
        seen.state = (JSON.parse(e.data) as { state: State }).state
        return
      }
      const all = Buffer.from(e.data as ArrayBuffer)
      seen.text += all.subarray(4 + all.readUInt32BE(0)).toString()
      ws.send(JSON.stringify({ type: 'drawn' }))
    }
    ws.onclose = (e) => {
      seen.closed = e.code
    }
    return { ws, seen, send: (m: object) => ws.send(JSON.stringify(m)) }
  }

  beforeAll(async () => {
    dir = tempDir('aina-terminal-live')
    const w = createWorld(dir)
    const a = w.user('小安')
    const b = w.user('阿寶')
    const project = await w.createProject(a)
    w.grant(b, project, 'develop', a)
    const node = { projectId: project, basis: 0, parentId: null, kind: 'terminal', title: '終端機' }
    await w.ok(a.session, 'tree.create_node', node)
    const token = w.agentToken(w.agent(a, 'Rakazo', { grants: [{ project, role: 'develop' }] }))
    ids = { project, token, ann: w.login(a.id), bob: w.login(b.id), bobId: b.id }
    w.close()
    await start()
  })
  afterAll(async () => {
    server.proc.kill('SIGKILL')
    await server.proc.exited
    cleanupTempDirs()
  })

  test('an agent writes a program, runs it and hands the result to the library', async () => {
    const program = 'print("總和", sum(range(5)))\nopen("out.csv", "w").write("a,b\\n1,2\\n")\n'
    await agent('terminal.write_file', { path: 'work/sum.py', content: program, reason: '寫程式' })
    const r = await run('cd work && python3 sum.py; echo oops >&2; exit 3')
    expect(r).toMatchObject({ exitCode: 3, output: '總和 10\noops' })
    const saved = await agent<{ fileId: string; name: string }>('terminal.copy_file', {
      ...{ to: 'library', path: 'work/out.csv', reason: '存成果' },
    })
    expect(saved.name).toBe('out.csv')
    await agent('terminal.copy_file', { to: 'terminal', fileId: saved.fileId, path: 'back.csv', reason: '拿回來' })
    expect((await run('cat back.csv')).output).toBe('a,b\n1,2')
  })

  test('nothing outside its folder: not Aina’s data, and nothing through a link', async () => {
    expect(existsSync(join(dir, 'aina.db'))).toBe(true)
    const r = await run(`cat "${dir}/aina.db"; ls "${dir}/projects"; ln -s "${dir}/aina.db" db; ln -s /dev/zero zero`)
    expect(r.output.match(/not permitted/g)?.length).toBe(2)
    for (const path of ['db', 'zero', `${dir}/aina.db`, '../../aina.db']) {
      const refused = await server.call({ token: ids.token }, 'terminal.copy_file', {
        ...{ projectId: ids.project, to: 'library', path, reason: '測試' },
      })
      expect([path, refused.ok]).toEqual([path, false])
    }
    const { files } = await ann<{ files: { name: string }[] }>('files.list')
    expect(files.map((f) => f.name)).toEqual(['out.csv'])
  })

  test('a person types in their own shell and sees what an agent runs as it happens', async () => {
    const screen = watch(ids.ann)
    const { id } = await ann('terminal.open_shell', { cols: 80, rows: 24 })
    await until(() => screen.seen.state?.inside?.commands.some((c) => c.id === id) ?? false)
    screen.send({ type: 'watch', id })
    screen.send({ type: 'input', id, data: 'echo $((40 + 2)) 你好; stty size\r' })
    await until(() => screen.seen.text.includes('42 你好') && screen.seen.text.includes('24 80'))

    const job = await run('for i in 1 2 3; do echo tick $i; sleep 0.3; done', { waitSeconds: 0 })
    await until(() => screen.seen.state?.inside?.commands.some((c) => c.id === job.id) ?? false)
    screen.seen.text = ''
    screen.send({ type: 'watch', id: job.id })
    await until(() => screen.seen.text === 'tick 1\ntick 2\ntick 3\n')
    await ann('terminal.stop', { id })
    screen.ws.close()
  })

  test('the live view needs this site, a login and the project', async () => {
    for (const [headers, code] of [
      [{ origin: server.base }, 401],
      [{ cookie: `aina_login=${ids.ann}`, origin: 'https://evil.test' }, 403],
      [{ cookie: `aina_login=${ids.ann}` }, 403],
      [{ authorization: `Bearer ${ids.token}`, origin: server.base }, 404],
    ] as const) {
      const upgrade = {
        ...{ connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13' },
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      }
      const url = `${server.base}/api/terminal/live/${ids.project}`
      expect([headers, (await fetch(url, { headers: { ...headers, ...upgrade } })).status]).toEqual([headers, code])
    }
  })

  test('taking develop away cuts the live view and ends the shell', async () => {
    const screen = watch(ids.bob)
    const bob = as(() => ({ cookie: ids.bob }))
    const { id } = await bob('terminal.open_shell', { cols: 80, rows: 24 })
    await until(() => screen.seen.state?.inside?.commands.some((c) => c.id === id) ?? false)
    await ann('members.set_role', { userId: ids.bobId, role: 'use' })
    await until(() => screen.seen.closed === 4401, 3_000)
    await until(async () => {
      const { changes } = await ann<{ changes: { detail: { change?: string; open?: boolean } | null }[] }>(
        'history.list_changes',
      )
      return changes.some((c) => c.detail?.change === 'terminal_shell' && c.detail.open === false)
    }, 4_000)
  })

  test('a server that restarts asks its viewers to come back, and does not turn them away', async () => {
    const screen = watch(ids.ann)
    await until(() => screen.seen.state !== null)
    server.proc.kill('SIGTERM')
    await server.proc.exited
    await until(() => screen.seen.closed !== null)
    expect(screen.seen.closed).toBe(1001)
    await start()
    const again = watch(ids.ann)
    await until(() => again.seen.state?.inside != null)
    again.ws.close()
  })

  test('nothing an agent started is left when the server stops, however it stops', async () => {
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      const mark = `900${crypto.getRandomValues(new Uint16Array(1))[0]}`
      await run(`sleep ${mark} & (trap '' HUP TERM; sleep ${mark}) & wait`, { waitSeconds: 0 })
      await until(() => processesOf(`sleep ${mark}`) >= 2)
      server.proc.kill(signal)
      await server.proc.exited
      await until(() => processesOf(`sleep ${mark}`) === 0)
      await start()
    }
    // The first was ended in order, so its end is in the history; the folder is as it was.
    const { changes } = await ann<{ changes: { detail: { why?: string } | null }[] }>('history.list_changes')
    expect(changes.filter((c) => c.detail?.why === 'stopped').length).toBeGreaterThan(0)
    expect(readdirSync(join(dir, 'workspaces', ids.project))).toContain('back.csv')
  })
})
