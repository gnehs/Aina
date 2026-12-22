/**
 * Deleting a project whose files are the terminal program's, with the real program on whatever this machine
 * offers (terminal/host.test.ts says where that is).
 */
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hostConfig } from '../terminal/config'
import { startHost } from '../terminal/host'
import { createLink, type Link } from '../terminal/link'
import { createLinux } from '../terminal/linux'
import { createMacos } from '../terminal/macos'
import { createNode } from '../testing/apps'
import { alive, limited, toolsFor } from '../testing/terminal'
import { createWorld } from '../testing/world'

setDefaultTimeout(60_000)
const mac = process.platform === 'darwin'
const able = mac || (process.platform === 'linux' && process.getuid?.() === 0 && !!process.env.AINA_TERMINAL_TEST)

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

test.skipIf(!able)('its commands end and its working folder goes, and another project keeps both', async () => {
  const dir = realpathSync(mkdtempSync(join(process.env.AINA_TERMINAL_TEST ?? tmpdir(), 'aina-delete-')))
  made.push(dir)
  // Passed through by the projects' users, as /data is.
  if (!mac) chmodSync(dir, 0o711)
  const workspaces = join(dir, 'workspaces')
  mkdirSync(workspaces, { mode: 0o711 })
  const config = {
    ...limited(
      hostConfig(
        { AINA_ORIGIN: 'http://aina.test:3000' },
        {
          workspaces,
          socket: join(dir, 's.sock'),
          self: [process.execPath, join(import.meta.dir, '../terminal/main.ts')],
        },
      ),
    ),
    runtime: join(dir, 'run'),
  }
  const places = { ...config, log: console.error }
  let host = await startHost(config, mac ? createMacos(places) : createLinux(places))
  const to = { socket: config.socket, ownSocket: '', workspaces: '', told: () => ({ set: {}, origins: '' }), env: {} }
  // The program knows one aina at a time, so this asks through the same connection.
  let link: Link | undefined
  const w = createWorld(dir, {
    terminalLink: (onEvent, onClose) => {
      link = createLink(to, onEvent, onClose)
      return link
    },
  })
  if (!link) throw new Error('aina asked for no terminal')
  const { begin, until, sh } = toolsFor(link)

  const ann = w.user('小安')
  const [first, second, other] = [
    await w.createProject(ann, '第一個'),
    await w.createProject(ann, '第二個'),
    await w.createProject(ann, '別的'),
  ]
  const pids: number[] = []
  for (const id of [first, second, other]) {
    // Without one, aina ends what runs there the next time it looks, once a second.
    await createNode(w, ann.session, id, 'terminal', '終端機')
    await sh(id, 'mkdir -p deep/er && echo hi > deep/er/x && ln -s / deep/root')
    const run = await begin(id, 'echo pid $$; exec sleep 300')
    pids.push(Number((await until(id, run, 'pid ')).match(/pid (\d+)/)?.[1]))
  }
  // Each project's files are its own user's, where users can be told apart.
  if (!mac) expect(lstatSync(join(workspaces, first)).uid).not.toBe(lstatSync(join(workspaces, other)).uid)

  /** Beside what is the program's own: a file, and the link to the packages for every project. */
  const folders = () =>
    readdirSync(workspaces)
      .filter((name) => name.startsWith('prj_'))
      .sort()
  const gone = async (projectId: typeof first, name: string) => {
    await w.ok(ann.session, 'projects.retire', { projectId })
    await w.ok(ann.session, 'projects.delete', { projectId, name })
    await w.aina.deletion.settle()
  }
  await gone(first, '第一個')
  expect(folders()).toEqual([second, other].sort())
  expect(existsSync(w.aina.paths.project(first).dir)).toBe(false)
  expect((await sh(other, 'cat deep/er/x')).out).toBe('hi')
  if (mac) expect([alive(pids[0] ?? 0), alive(pids[2] ?? 0)]).toEqual([false, true])

  // While the program is away the folder waits for it, and nobody else touches it.
  await host.stop()
  const said = console.error
  console.error = () => undefined
  await gone(second, '第二個')
  console.error = said
  expect(existsSync(join(workspaces, second, 'deep', 'er', 'x'))).toBe(true)
  expect(existsSync(w.aina.paths.project(second).dir)).toBe(false)
  host = await startHost(config, mac ? createMacos(places) : createLinux(places))
  for (let i = 0; i < 40 && existsSync(join(workspaces, second)); i++) {
    await Bun.sleep(500)
    await w.aina.deletion.settle()
  }
  expect(folders()).toEqual([other])

  await w.aina.terminal.stop()
  w.close()
  await host.stop()
})
