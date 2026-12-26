/**
 * When packages are cleared, who is let in meanwhile, and how they come back, with real commands and a real
 * pnpm (see host.test.ts for where these run). What is cleared at all is in clear.test.ts.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMirror } from '../apps/packages/mirror'
import { askingFor, npmAt } from '../apps/packages/npm'
import { terminalWords } from '../core/text-programs'
import { fakeNpm } from '../testing/npm'
import { idOf, limited, none, someone, toolsFor } from '../testing/terminal'
import { hostConfig } from './config'
import { npmUrl } from './door'
import { type HostConfig, startHost } from './host'
import { createLink } from './link'
import { createLinux } from './linux'
import { createMacos } from './macos'
import type { Events } from './protocol'
import type { Sandbox } from './sandbox'

setDefaultTimeout(60_000)

const mac = process.platform === 'darwin'
const able = mac || (process.platform === 'linux' && process.getuid?.() === 0 && !!process.env.AINA_TERMINAL_TEST)
const [A, B] = [idOf(1), idOf(2)]
const mb = 1024 * 1024
const day = 24 * 60 * 60_000
const words = terminalWords.packages

const stops: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop()
})

type Times = NonNullable<HostConfig['clearing']>
/** Packages are cleared by themselves only where `times` says so. */
async function started(times: Times = { unusedMs: day, sweepMs: day }, over = (sandbox: Sandbox) => sandbox) {
  const dir = realpathSync(mkdtempSync(join(process.env.AINA_TERMINAL_TEST ?? tmpdir(), 'aina-clearing-')))
  if (!mac) chmodSync(dir, 0o711)
  const workspaces = join(dir, 'workspaces')
  const npm = fakeNpm()
  npm.add(
    { name: 'large', version: '1.0.0', scripts: { postinstall: 'touch "$HOME/ran-script"' } },
    { 'index.js': "module.exports = 'found'", 'data.bin': crypto.getRandomValues(Buffer.alloc(65536)) },
  )
  npm.add({ name: 'filler', version: '1.0.0' }, { 'data.bin': Buffer.alloc(3 * mb, 'x') })
  const mirror = createMirror({ npm: askingFor({ ask: npmAt(npm.url), now: Date.now }), base: npmUrl })

  let runs = 0
  /** The program and aina's end of it, started on the same folders as before. */
  async function begin(given: Times) {
    const socket = join(dir, `s${++runs}.sock`)
    const self = [process.execPath, join(import.meta.dir, 'main.ts')]
    const env = { AINA_TERMINAL_KIT: process.env.AINA_TERMINAL_KIT, AINA_ORIGIN: 'http://aina.test' }
    const config = {
      ...limited(hostConfig(env, { workspaces, socket, self })),
      ...{ runtime: join(dir, 'run'), clearing: given },
    }
    const logged: string[] = []
    const log = (m: string) => void logged.push(m)
    const sandbox = mac ? createMacos({ ...config, log }) : createLinux({ ...config, log })
    const host = await startHost(config, over(sandbox), log)
    async function servePackage(e: Events['npm']) {
      const at = { project: e.project, exchange: e.exchange }
      const res = await mirror(e.project, e.path, e.accept)
      const body = Buffer.from(await res.arrayBuffer())
      const type = res.headers.get('content-type') ?? ''
      await link.ask('door_answer', { ...at, status: res.status, type, note: null })
      await link.ask('door_give', { ...at, last: true }, body)
    }
    const link = createLink(
      { socket, ownSocket: '', workspaces: '', told: () => ({ set: {}, origins: '' }), env: {} },
      (e) => {
        // Whoever asked may be gone by the time there is an answer.
        if (e.event === 'npm') void servePackage(e.value).catch(() => undefined)
      },
    )
    await link.ask('hello', {})
    const stop = async () => {
      await link.stop()
      await host.stop()
    }
    return { link, logged, stop, ...toolsFor(link) }
  }
  let now = await begin(times)
  stops.push(async () => {
    await now.stop()
    await npm.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  const home = (project: string) => join(workspaces, project)
  const t = {
    npm,
    home,
    workspaces,
    note: (project: string) => join(workspaces, `.${project}.json`),
    get on() {
      return now
    },
    async restart(given: Times) {
      await now.stop()
      now = await begin(given)
    },
    sh: (project: string, script: string) => now.sh(project, script),
    clear: async (project: string) => (await now.link.ask('clear', { project })).value,
    clearable: async (project: string) => (await now.link.ask('clearable', { project })).value.bytes,
    close: (project: string) => now.link.ask('stop_project', { project }),
    there: (project: string) => existsSync(join(home(project), 'app/node_modules')),
    /** An app with a package. */
    async app(project: string) {
      const made = await now.sh(
        project,
        `mkdir -p app && cd app && echo '{"name":"apps","private":true}' > package.json && pnpm add large filler`,
      )
      expect([made.code, made.out]).toEqual([0, expect.any(String)])
      expect(existsSync(join(home(project), 'ran-script'))).toBe(false)
    },
  }
  return t
}
const use = `cd ~/app && ${mac ? 'bun' : 'node'} -e "console.log(require('large'))"`
const waitFor = async (what: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 400; i++) {
    if (await what()) return
    await Bun.sleep(25)
  }
  throw new Error(`never: ${what}`)
}

describe.skipIf(!able)('packages of a project', () => {
  test('are cleared when asked, and the next command finds them again', async () => {
    const t = await started()
    await t.app(A)
    const size = async () => (await t.on.link.ask('folder_size', { project: A })).value.bytes
    const [before, clearable] = [await size(), await t.clearable(A)]
    expect(clearable).toBeGreaterThan(3 * mb)
    expect(await t.clear(A)).toEqual({ bytes: clearable, busy: false })
    expect(t.there(A)).toBe(false)
    expect(await size()).toBeLessThan(before - 3 * mb)
    expect(await t.clearable(A)).toBe(0)

    // A file is read without them.
    const read = await t.on.link.ask('read_file', { project: A, path: 'app/package.json', offset: 0, max: 999 })
    expect(read.body.toString()).toContain('large')
    expect(t.there(A)).toBe(false)

    const first = await t.sh(A, `${use}; exit 7`)
    expect([first.code, first.out]).toEqual([7, `[Aina] ${words.installing}\nfound`])
    expect(await t.sh(A, use)).toMatchObject({ code: 0, out: 'found' })
  })

  test('stay while anything runs or is on its way, and it is said', async () => {
    const t = await started()
    await t.app(A)
    const busy = async () => expect(await t.clear(A)).toEqual({ bytes: 0, busy: true })
    const long = await t.on.begin(A, 'echo up; sleep 60')
    await t.on.until(A, long, 'up')
    await busy()
    await t.on.link.ask('stop', { project: A, id: long })

    const at = { project: A, ...someone, cols: 80, rows: 24, rules: none, rulesAt: 0 }
    const shell = (await t.on.link.ask('shell', at)).value.id
    await busy()
    await t.on.link.ask('stop', { project: A, id: shell })

    const { transfer } = (await t.on.link.ask('put_start', { project: A, path: 'f', size: 5 })).value
    await busy()
    await t.on.link.ask('put_piece', { transfer }, Buffer.from('12345'))
    await t.on.link.ask('put_end', { transfer })

    expect(t.there(A)).toBe(true)
    await waitFor(async () => !(await t.clear(A)).busy)
    expect(t.there(A)).toBe(false)
  })

  test('are all there for whoever comes in the middle of it', async () => {
    const t = await started()
    await t.app(A)
    for (const wait of [0, 40, 80, 120, 160, 200, 300, 400]) {
      const cleared = t.clear(A)
      await Bun.sleep(wait)
      const [one, two] = await Promise.all([t.sh(A, use), t.sh(A, use)])
      expect([one.code, one.out.split('\n').at(-1), two.code, two.out.split('\n').at(-1)]).toEqual([
        ...[0, 'found'],
        ...[0, 'found'],
      ])
      await cleared
      // Else the next round would find nothing to do.
      expect(await t.clearable(A)).toBeGreaterThan(3 * mb)
    }
  })

  test('stay when it was not noted that they go, as after a look in which pnpm did not start', async () => {
    let looks = 0
    const t = await started(undefined, (sandbox) => ({
      ...sandbox,
      within: (project, argv) =>
        sandbox.within(project, (home) => {
          const all = argv(home)
          return all.at(-1) === 'look' && !looks++ ? ['/usr/bin/env', 'PATH=/nowhere', ...all] : all
        }),
    }))
    await t.app(A)
    // So that there is something to clear beside them.
    await t.sh(A, `mkdir ~/.tmp/aina-cleared && head -c ${3 * mb} /dev/zero > ~/.tmp/aina-cleared/left`)
    expect((await t.clear(A)).bytes).toBeGreaterThan(2 * mb)
    expect(looks).toBe(1)
    expect(await t.sh(A, use)).toMatchObject({ code: 0, out: 'found' })
  })

  test('are looked through once for each time the project was used, however often someone asks', async () => {
    let looks = 0
    const t = await started(undefined, (sandbox) => ({
      ...sandbox,
      within: (project, argv) => {
        looks++
        return sandbox.within(project, argv)
      },
    }))
    await t.app(A)
    await t.close(A)
    const first = await t.clearable(A)
    expect(first).toBeGreaterThan(3 * mb)
    expect([await t.clearable(A), looks]).toEqual([first, 1])
    await t.sh(A, 'rm -rf ~/app/node_modules ~/.local/share/pnpm/store')
    await t.close(A)
    expect([await t.clearable(A), looks]).toEqual([0, 2])
    await t.app(A)
    await t.close(A)
    expect(await t.clearable(A)).toBeGreaterThan(3 * mb)
    await t.clear(A)
    expect(await t.clearable(A)).toBe(0)
  })

  test('do not keep a command from running where ~/app leads nowhere', async () => {
    const t = await started()
    await t.app(A)
    await t.clear(A)
    await t.sh(A, 'cd ~ && mv app app2 && ln -s app app')
    expect(await t.sh(A, 'echo ran')).toMatchObject({ code: 0, out: 'ran' })
    await t.sh(A, 'cd ~ && rm app && echo mine > app')
    expect(await t.sh(A, 'cat ~/app')).toMatchObject({ code: 0, out: 'mine' })
    await t.sh(A, 'cd ~ && rm app && mv app2 app')
    expect((await t.sh(A, use)).out).toBe('found')
  })

  test('are cleared also while someone asks how much there is', async () => {
    const t = await started()
    await t.app(A)
    const asked = t.clearable(A)
    await Bun.sleep(50)
    const cleared = await t.clear(A)
    expect(cleared).toEqual({ bytes: await asked, busy: false })
    expect(cleared.bytes).toBeGreaterThan(3 * mb)
  })

  test('are said to be going still when that takes longer than an answer may, and to be gone when they are', async () => {
    const t = await started({ unusedMs: day, sweepMs: day, answerMs: 1 })
    await t.app(A)
    expect(await t.clear(A)).toEqual({ bytes: null, busy: false })
    // They are moved aside at once and deleted after that. Stopped in between, the next time has the rest to clear.
    await waitFor(() => !t.there(A) && !existsSync(join(t.home(A), '.tmp/aina-cleared')))
    await t.restart({ unusedMs: day, sweepMs: day })
    expect(await t.clear(A)).toEqual({ bytes: 0, busy: false })
  })

  test('come back after a crash in the middle of it', async () => {
    const t = await started()
    await t.app(A)
    await t.close(A)
    // As it is left: noted, the first folder moved aside, and half of that deleted.
    writeFileSync(t.note(A), JSON.stringify({ usedAt: Date.now(), cleared: true }))
    const aside = join(t.home(A), '.tmp/aina-cleared')
    Bun.spawnSync(['mkdir', aside])
    Bun.spawnSync(['mv', join(t.home(A), 'app/node_modules'), join(aside, '0')])
    rmSync(join(aside, '0/.pnpm'), { recursive: true })
    const { uid } = statSync(t.home(A))
    if (!mac) Bun.spawnSync(['chown', '-R', `${uid}:${uid}`, aside])
    await t.restart({ unusedMs: day, sweepMs: day })
    expect((await t.sh(A, use)).out).toEndWith('found')
    await t.clear(A)
    expect(existsSync(aside)).toBe(false)
  })

  test('are installed with no script of theirs, no hook of the repo and no npm but this one', async () => {
    const t = await started()
    await t.app(A)
    await t.clear(A)
    const repo = join(t.home(A), 'app')
    const files = {
      '.npmrc': 'registry=http://127.0.0.1:1/\nignore-scripts=false\nignore-pnpmfile=false\n',
      '.pnpmfile.cjs': "require('node:fs').writeFileSync(process.env.HOME + '/ran-hook', '')\nmodule.exports = {}\n",
      'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds: true\nignoreScripts: false\n',
    }
    for (const [name, content] of Object.entries(files)) {
      await t.on.link.ask('write_file', { project: A, path: `app/${name}` }, Buffer.from(content))
    }
    // One of the project's own is not taken for the machine's either.
    const fake = '#!/bin/sh\ntouch ~/ran-fake\n'
    await t.on.link.ask('write_file', { project: A, path: '.local/bin/pnpm' }, Buffer.from(fake))
    await t.on.link.ask('write_file', { project: A, path: '.local/bin/perl' }, Buffer.from(fake))
    const { out } = await t.sh(A, `chmod +x ~/.local/bin/*; ${use}; ls ~ | grep ran- || echo nothing`)
    expect(out).toBe(`[Aina] ${words.installing}\nfound\nnothing`)
    expect(readdirSync(repo)).toContain('.pnpmfile.cjs')
  })

  test('that cannot be installed do not keep a command from running, and it says what to do', async () => {
    const t = await started()
    await t.app(A)
    await t.clear(A)
    t.npm.state.down = true
    const failed = await t.sh(A, 'echo ran')
    expect(failed.code).toBe(0)
    expect(failed.out).toStartWith(`[Aina] ${words.installing}\n`)
    expect(failed.out).toEndWith(`[Aina] ${words.notInstalled}\nran`)
    // With the reason between the two.
    expect(failed.out).toContain('ERR_PNPM')
    // Not tried with every command.
    const asked = t.npm.asked.length
    const again = (await t.sh(A, 'echo ran')).out
    expect(again).toBe(failed.out.slice(failed.out.indexOf('\n') + 1))
    expect(t.npm.asked.length).toBe(asked)
    t.npm.state.down = false
    expect((await t.sh(A, `cd ~/app && pnpm install >/dev/null && ${use}`)).code).toBe(0)
    expect((await t.sh(A, use)).out).toBe('found')
  })

  test('are tried again after the command that installed them was stopped', async () => {
    const t = await started()
    await t.app(A)
    await t.clear(A)
    const answer = Promise.withResolvers<void>()
    t.npm.state.hold = answer.promise
    const id = await t.on.begin(A, use)
    await waitFor(() => readdirSync(join(t.home(A), '.tmp')).includes('aina-install.log'))
    await t.on.link.ask('stop', { project: A, id })
    answer.resolve()
    expect((await t.sh(A, use)).out).toBe(`[Aina] ${words.installing}\nfound`)
  })

  test('may take longer to come back than the command was given', async () => {
    const t = await started()
    await t.app(A)
    await t.clear(A)
    t.npm.state.hold = Bun.sleep(4_000)
    const id = await t.on.begin(A, use, none, 0.03)
    // Meanwhile it is a command like any other.
    expect((await t.on.link.ask('list', { project: A })).value.commands.at(-1)).toMatchObject({ id, end: null })
    await t.on.until(A, id, words.installing)
    expect((await t.on.ended(A, id)).end).toMatchObject({ code: 0, why: 'exited' })
    expect(await t.on.outputOf(A, id)).toEndWith('found\n')
  })

  test('are installed before a shell asks for its first command', async () => {
    const t = await started()
    await t.app(A)
    await t.clear(A)
    const at = { project: A, ...someone, cols: 80, rows: 24, rules: none, rulesAt: 0 }
    const { id } = (await t.on.link.ask('shell', at)).value
    const said = await t.on.until(A, id, '$ ')
    expect(said).toContain(words.installing.slice(0, 10))
    await t.on.link.ask('input', { project: A, id }, Buffer.from(`${use}\n`))
    await t.on.until(A, id, 'found')
  })

  test('go by themselves once nobody has used the project for long enough, and not before', async () => {
    const t = await started({ unusedMs: 1_500, sweepMs: 50 })
    await t.app(A)
    const [id] = [await t.on.begin(A, 'sleep 3')]
    await Bun.sleep(2_500)
    expect(t.there(A)).toBe(true)
    await t.on.ended(A, id)
    // Open, as it stays for a while after a command.
    await Bun.sleep(2_000)
    expect(t.there(A)).toBe(true)
    await t.close(A)
    await waitFor(() => !t.there(A))
    await waitFor(() => t.on.logged.some((m) => m.includes(A) && m.includes('cleared')))
    expect((await t.sh(A, use)).out).toEndWith('found')
  })

  test('go by when the project was last used, also before the program was started, and the project has no say', async () => {
    const t = await started()
    await t.app(A)
    await t.app(B)
    const mine = `../.${A}.json`
    const tried = await t.sh(A, `cat ${mine} || echo no; echo '{}' > ${mine} || echo no; rm -f ${mine} || echo no`)
    expect(tried.out.split('\n').filter((l) => l === 'no').length).toBe(3)
    await Promise.all([t.close(A), t.close(B)])
    expect(JSON.parse(readFileSync(t.note(A), 'utf8')).usedAt).toBeGreaterThan(Date.now() - 60_000)
    expect(statSync(t.note(A)).mode & 0o777).toBe(0o600)

    const ago = (project: string, ms: number) =>
      writeFileSync(t.note(project), JSON.stringify({ usedAt: Date.now() - ms, cleared: false }))
    ago(A, day - 60_000)
    // A clock that was ahead keeps nothing for ever, and clears nothing at once.
    ago(B, -365 * day)
    await t.restart({ unusedMs: day, sweepMs: 50 })
    await Bun.sleep(1_000)
    expect([t.there(A), t.there(B)]).toEqual([true, true])
    ago(A, day + 1)
    await waitFor(() => !t.there(A))
    expect(t.there(B)).toBe(true)
    // One nobody wrote anything down about counts from now.
    rmSync(t.note(B))
    await waitFor(() => existsSync(t.note(B)))
    expect(t.there(B)).toBe(true)
  })

  test('of another project are not in reach through a link', async () => {
    const t = await started()
    await t.app(A)
    await t.app(B)
    const { out } = await t.sh(
      A,
      `rm -rf app/node_modules .local/share/pnpm/store
      ln -s '${t.home(B)}/app/node_modules' app/node_modules; ln -s '${t.home(B)}/.local/share/pnpm/store' .local/share/pnpm/store
      ln -s '${t.home(B)}' .tmp/aina-cleared; echo linked`,
    )
    expect(out).toBe('linked')
    await t.clear(A)
    expect((await t.sh(B, use)).out).toBe('found')
    expect(existsSync(join(t.home(B), '.local/share/pnpm/store'))).toBe(true)
  })

  test.skipIf(mac)('are cleared as the project’s own user: what is somebody else’s stops it', async () => {
    const t = await started()
    await t.app(A)
    const other = join(t.home(A), 'app/node_modules/.pnpm/other')
    mkdirSync(other, { mode: 0o700 })
    writeFileSync(join(other, 'f'), 'not the project’s')
    expect(await t.clearable(A)).toBe(0)
    expect(await t.clear(A)).toEqual({ bytes: 0, busy: false })
    expect(readFileSync(join(other, 'f'), 'utf8')).toBe('not the project’s')
    rmSync(other, { recursive: true })
    expect((await t.clear(A)).bytes).toBeGreaterThan(3 * mb)
  })

  test('and what is noted about them go with the project', async () => {
    const t = await started()
    for (const project of [A, B]) await t.sh(project, 'true')
    await t.on.link.ask('keep', { projects: [B] })
    expect(
      readdirSync(t.workspaces)
        .filter((n) => n.startsWith('.prj'))
        .sort(),
    ).toEqual([`.${B}.json`])
  })

  test('of a project nobody ever opened are no reason to make anything', async () => {
    const t = await started()
    expect(await t.clearable(A)).toBe(0)
    expect(await t.clear(A)).toEqual({ bytes: 0, busy: false })
    mkdirSync(t.home(B), { recursive: true })
    expect(await t.clear(B)).toEqual({ bytes: 0, busy: false })
    expect(existsSync(t.home(A))).toBe(false)
    expect(readdirSync(t.home(B))).toEqual([])
  })
})
