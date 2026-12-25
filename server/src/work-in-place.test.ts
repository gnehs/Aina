/**
 * git from inside the terminal against the real aina: a real git, through the real proxy and door, with
 * only the program that keeps commands apart played by a stand-in. What that program does is tested where
 * it runs (terminal/door.test.ts), and all of it together in web/scripts/verify-work-in-place.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { askLimits } from './apps/limits'
import type { NodeId } from './core/ids'
import { text } from './core/text'
import { startProxy } from './programs/proxy'
import { insideName } from './programs/reach'
import { gitSettings, npmUrl, openDoor, repoUrl } from './terminal/door'
import { TerminalFailure } from './terminal/protocol'
import { createNode, overview, publish, runGit } from './testing/apps'
import { codeOf, desk, messageOf, valueIn } from './testing/fake-terminal'
import { fakeNpm } from './testing/npm'
import { cleanupTempDirs, tempDir } from './testing/tmp'
import { createWorld } from './testing/world'

const open: (() => unknown)[] = []
afterEach(async () => {
  for (const close of open.splice(0)) await close()
  await cleanupTempDirs()
})

/** A desk with an app, and a git that comes in as a command's does. */
async function inside(npm?: string) {
  const d = await desk({ in: (program) => createWorld(undefined, { terminalLink: program.connect, npm }) })
  const { w, program, project, session } = d
  const app = (await createNode(w, session, project, 'app', '記帳')) as NodeId
  const dir = tempDir('aina-in')
  const socket = join(dir, 's.sock')
  const keys = new Map<string, string>()
  const from: { project: string; tag?: string } = { project }
  /** Each piece of what git sends, before aina gets it. */
  const during = { take: null as (() => unknown) | null }
  program.meanwhile = async (name) => {
    if (name !== 'door_take' || !during.take) return
    const now = during.take
    during.take = null
    await now()
  }
  const door = openDoor({
    socket,
    tagOf: (key) => keys.get(key) ?? null,
    git: (request) => program.tell({ event: 'git', value: { ...request, ...from } }),
    npm: (request) => program.tell({ event: 'npm', value: { ...request, ...from } }),
    say: () => undefined,
    expired: 'ended\n',
    onlyPackages: 'only packages',
  })
  program.door = door
  const closed = { byName: () => 'aina' as const, byAddress: async () => 'aina' as const, trusts: () => false }
  const proxy = await startProxy({ policy: closed, inner: { host: insideName, socket } })
  open.push(
    () => door.close(),
    () => proxy.stop(),
    () => w.close(),
  )
  const clone = join(dir, 'app')
  mkdirSync(clone)
  /** git as command or shell `id` runs it, at ~/app. */
  const gitOf = (id: string) => {
    const started = program.calls.filter((c) => c.name === 'run' || c.name === 'shell')[Number(id) - 1]
    const key = crypto.randomUUID()
    keys.set(key, String(started?.input.tag))
    const settings = join(dir, key)
    writeFileSync(settings, gitSettings(key, `http://127.0.0.1:${proxy.port}`))
    const env = { GIT_CONFIG_SYSTEM: settings, GIT_CONFIG_NOSYSTEM: '0' }
    return (...args: string[]) => runGit(clone, args, undefined, env)
  }
  const command = async () => gitOf(valueIn(await d.run('sleep 60')).id)
  /** What pnpm gets for `path`, asked with the key of the last command. */
  const packages = async (path: string) => {
    const as = Buffer.from(`command:${[...keys.keys()].at(-1)}`).toString('base64')
    const res = await fetch(`${npmUrl}${path}`, {
      proxy: { url: `http://127.0.0.1:${proxy.port}`, headers: { 'proxy-authorization': `Basic ${as}` } },
    })
    return { status: res.status, body: Buffer.from(await res.arrayBuffer()) }
  }
  const git = await command()
  expect(await git('clone', '-q', repoUrl, '.')).toMatchObject({ code: 0 })
  const main = `apps/${readdirSync(join(clone, 'apps'))[0]}/src/main.tsx`
  const commit = async (source: string, message = '改畫面') => {
    writeFileSync(join(clone, main), source)
    expect(await git('commit', '-qam', message)).toMatchObject({ code: 0 })
  }
  /** What the program was given to show in the command's output. */
  const said = () => program.calls.flatMap((c) => (c.name === 'door_answer' && c.input.note ? [c.input.note] : []))
  const appNow = () => overview(w, session, project, app)
  const spent = () => door.expire([...keys.keys()].at(-1) ?? '')
  const more = { app, clone, main, git, gitOf, command, commit, appNow, during, from, spent, packages, said }
  return { ...d, ...more, closed: () => open.splice(0) }
}
type Inside = Awaited<ReturnType<typeof inside>>

test('a push from a command is one from outside: same record, same build, and still nothing is live', async () => {
  const d = await inside()
  const { git, commit, appNow, history, bob, main } = d
  await commit('export const x: number = \n', '故意寫錯')
  const wrong = await git('push')
  expect(wrong.code).toBe(0)
  expect(wrong.out).toContain('remote: ')
  expect(wrong.out).toContain(`${main}:`)
  await commit("document.body.textContent = 'ok'\n", '修好')
  const right = await git('push')
  expect(right.out).toContain('remote: ')
  expect(right.out).not.toContain(`${main}:`)
  const { latest, live, howTo } = await appNow()
  expect(latest).toMatchObject({ ok: true, message: '修好' })
  expect(live).toBeNull()
  expect(howTo).toContain('~/app')
  d.program.problem = 'system'
  d.program.restart()
  const { howTo: elsewhere } = await appNow()
  expect([elsewhere.includes('git clone'), elsewhere.includes('~/app')]).toEqual([true, false])
  const [last] = (await history(bob)).changes.filter((c) => c.action === 'apps.push')
  expect(last).toMatchObject({ reason: '修好', actor: { kind: 'agent', name: 'Rakazo' } })
  // Publishing stays a person's.
  expect(codeOf(await publish(d.w, { ...bob, session: d.session }, d.project, d.app, latest?.buildId ?? ''))).toBe(
    'not_found',
  )
}, 30_000)

test('a push says how it went in the language of the person the agent works for', async () => {
  const d = await inside()
  await d.w.ok(d.bob.session, 'account.update_profile', { displayName: 'Bob', timezone: 'UTC', language: 'en' })
  await d.commit("document.body.textContent = 'ok'\n", 'Fix')
  expect((await d.git('push')).out).toContain('built')
  await d.w.ok(d.bob.session, 'account.update_profile', { displayName: 'Bob', timezone: 'UTC', language: 'ja' })
  await d.commit("document.body.textContent = 'yes'\n", 'Again')
  expect((await d.git('push')).out).toContain('バージョン')
}, 30_000)

test('a command leaves no sign-in in the keychain of whoever runs Aina', async () => {
  const { git } = await inside()
  // An empty helper last: git asks and tells none of those named before it.
  expect((await git('config', '--get-all', 'credential.helper')).out).toMatch(/^(.+\n)*\n$/)
}, 30_000)

test('what someone pushed meanwhile is refused, pulled and kept', async () => {
  const { git, command, commit, gitOf, as, bob, clone } = await inside()
  const shell = gitOf((valueIn(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })) as { id: string }).id)
  await shell('commit', '-q', '--allow-empty', '-m', '人推的')
  expect((await shell('push')).code).toBe(0)
  await git('reset', '-q', '--hard', 'HEAD~1')
  await commit('// mine\n', '我的')
  const again = await command()
  expect((await again('push')).out).toContain('[rejected]')
  expect(await again('pull', '-q')).toMatchObject({ code: 0 })
  expect(await again('push')).toMatchObject({ code: 0 })
  expect((await runGit(clone, ['log', '--format=%s', '-2'])).out).toBe('我的\n人推的\n')
}, 30_000)

test('what a command asked ends with its key, and aina stops answering it', async () => {
  const { git, command, commit, program, spent, clone: folder } = await inside()
  // More than fits on its way, so git would wait for a reader until somebody says there is none.
  writeFileSync(join(folder, 'big.bin'), randomBytes(4_000_000))
  await git('add', '-A')
  await commit('// with it\n')
  expect((await git('push')).code).toBe(0)
  const clone = async (to: string) => (await command())('clone', '-q', repoUrl, to)
  let answers = 0
  program.meanwhile = (name) => {
    // What there is, which branches, and then the commits themselves.
    if (name === 'door_answer' && ++answers === 3) spent()
  }
  // More often than aina runs git at once.
  for (let i = 0; i < 9; i++) {
    answers = 0
    expect(await clone(`no${i}`)).toMatchObject({ code: 128 })
    expect(answers).toBe(3)
  }
  program.meanwhile = null
  expect(await clone('yes')).toMatchObject({ code: 0 })
}, 60_000)

describe('the repo at ~/app', () => {
  const asked = (d: Awaited<ReturnType<typeof desk>>) => d.program.calls.filter((c) => c.name === 'checkout')

  test('is there before anything reads, writes or runs, in the name of whoever does', async () => {
    const d = await desk()
    const { w, act, run, as, bob, project, session, agent, program } = d
    expect(codeOf(await run('ls'))).toBe('ok')
    expect(asked(d)).toEqual([])
    await createNode(w, session, project, 'app', '記帳')
    program.files.set('~/a', Buffer.from('x'))
    await act('terminal.read_file', { path: 'a' })
    await act('terminal.write_file', { path: 'a', content: 'x', reason: '測試' })
    await act('terminal.edit_file', { path: 'a', oldText: 'x', newText: 'y', reason: '測試' })
    await act('terminal.copy_file', { to: 'library', path: 'a', reason: '測試' })
    await run('ls')
    await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })
    const names = program.calls
      .map((c) => c.name)
      .filter((n) => !['hello', 'list', 'wait', 'output', 'rules'].includes(n))
    for (const next of ['read_file', 'write_file', 'take_start', 'run', 'shell'] as const) {
      expect([next, names[names.lastIndexOf(next) - 1]]).toEqual([
        next,
        next === 'write_file' ? 'read_file' : 'checkout',
      ])
    }
    expect(asked(d).map((c) => c.input.author)).toEqual([
      ...Array(5).fill({ name: 'Rakazo', email: `${agent.id}@localhost` }),
      { name: '阿寶', email: `${bob.id}@localhost` },
    ])
    // Brought up to date only for who reads or runs. Whoever writes would put back what they knew.
    const head = expect.stringMatching(/^[0-9a-f]{40}$/)
    expect(asked(d).map((c) => c.input.head)).toEqual([head, null, null, null, head, head])
    w.close()
  })

  test('an app this agent cannot see brings none, and a new one brings its folder', async () => {
    const d = await desk()
    const { w, run, project, ann, session } = d
    const hidden = await createNode(w, ann.session, project, 'app', '機密')
    w.hide(ann, project, hidden)
    await run('ls')
    expect(asked(d)).toEqual([])
    await createNode(w, session, project, 'app', '一')
    await run('ls')
    await createNode(w, session, project, 'app', '二')
    await run('ls')
    const [one, two] = asked(d).map((c) => c.input.head)
    expect(one).not.toBe(two)
    w.close()
  })

  test('says when it is not what it should be, and the command runs all the same', async () => {
    const { w, run, project, session, program } = await desk()
    await createNode(w, session, project, 'app', '記帳')
    expect(valueIn(await run('ls'))).not.toHaveProperty('repo')
    for (const [state, says] of [
      ['behind', '先 commit，再 git pull'],
      ['branch', 'git switch main'],
      ['rebasing', 'git rebase --continue'],
      ['ignored', '.gitignore'],
      ['other', '不是這個專案的 repo'],
      ['failed', 'git clone'],
    ] as const) {
      program.repo = state
      expect(valueIn(await run('ls'))).toMatchObject({ exitCode: 0, repo: expect.stringContaining(says) })
    }
    w.close()
  })

  test('that it went forward is said once to each agent, with what it reads or runs next', async () => {
    const { w, act, run, bob, project, session, program } = await desk()
    await createNode(w, session, project, 'app', '記帳')
    program.files.set('~/a', Buffer.from('x'))
    const other = w.agentSession(w.agent(bob, 'Kiwi'))
    const says = expect.stringContaining('請重讀')
    const read = (path = 'a') => act('terminal.read_file', { path })
    expect(valueIn(await read())).not.toHaveProperty('repo')
    program.movedAt = 1000
    // A write has no place for it, and a refused read did not say it.
    expect(valueIn(await act('terminal.write_file', { path: 'a', content: 'x', reason: '測試' }))).not.toHaveProperty(
      'repo',
    )
    expect(codeOf(await read('none'))).toBe('not_allowed')
    expect(valueIn(await read())).toMatchObject({ repo: says })
    expect(valueIn(await run('ls'))).not.toHaveProperty('repo')
    const input = { projectId: project, command: 'ls', waitSeconds: 0, reason: '測試' }
    expect(valueIn(await w.invoke(other, 'terminal.run', input))).toMatchObject({ repo: says })
    program.movedAt = 2000
    program.repo = 'behind'
    expect(valueIn(await run('ls'))).toMatchObject({ repo: expect.stringMatching(/請重讀\n.*git pull/) })
    w.close()
  })

  test('making it ready counts as part of the wait', async () => {
    const { w, run, project, session, program } = await desk()
    await createNode(w, session, project, 'app', '記帳')
    program.meanwhile = (name) => (name === 'checkout' ? Bun.sleep(600) : undefined)
    const waited = async (waitSeconds: number) => {
      await run('ls', { waitSeconds })
      return Number(program.calls.findLast((c) => c.name === 'wait')?.input.ms)
    }
    expect(await waited(0)).toBe(0)
    const left = await waited(2)
    expect([left > 0, left <= 1_400]).toEqual([true, true])
    w.close()
  })

  test('stopped while it is made ready, neither a command nor a shell starts', async () => {
    const { w, run, as, bob, project, session, program } = await desk()
    await createNode(w, session, project, 'app', '記帳')
    program.meanwhile = (name) => {
      if (name === 'checkout') throw new TerminalFailure('stopped')
    }
    expect(messageOf(await run('ls'))).toContain('全部停止')
    expect(messageOf(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 }))).toContain('全部停止')
    expect(program.calls.filter((c) => c.name === 'run' || c.name === 'shell')).toEqual([])
    // Anything else that is wrong with the repo, a person sees best from inside.
    program.meanwhile = (name) => {
      if (name === 'checkout') throw new TerminalFailure('timeout')
    }
    expect(codeOf(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 }))).toBe('ok')
    w.close()
  })
})

const losses: Record<string, (d: Inside) => unknown> = {
  'its person made the project read-only': ({ w, project, bob }) => w.letAgents(bob, project, 'read'),
  'its person made the project private': ({ w, project, bob }) => w.letAgents(bob, project, 'private'),
  'the owner made the project private': ({ w, project, ann }) => w.letAgents(ann, project, 'private'),
  'out of the project': ({ w, bob, project }) => w.ok(bob.session, 'members.leave', { projectId: project }),
  'no token': ({ w, bob, agent }) => w.ok(bob.session, 'agents.revoke', { agentId: agent.id }),
  paused: ({ as, bob, agent }) => as(bob, 'terminal.pause', { agentId: agent.id, paused: true }),
  'no terminal': ({ node }) => node('delete'),
}

describe('git from inside is refused at once, and says nothing of why', () => {
  for (const [how, lose] of Object.entries(losses)) {
    test(`${how}: before it asks, and while a push is on its way`, async () => {
      for (const late of [false, true]) {
        const d = await inside()
        const { git, commit, during } = d
        const repo = d.w.aina.paths.project(d.project).appRepo
        const head = async () => (await runGit(repo, ['rev-parse', 'main'])).out
        await commit('// late\n')
        const before = await head()
        if (late) during.take = () => lose(d)
        else await lose(d)
        const pushed = await git('push')
        expect(during.take).toBeNull()
        expect([late, pushed.code]).not.toEqual([late, 0])
        if (!late && how !== 'paused') expect(pushed.out).toContain('找不到這個 repo，或你沒有權限')
        expect(pushed.out).not.toContain('記帳')
        expect(await git('fetch')).toMatchObject({ code: 128 })
        expect(await head()).toBe(before)
        for (const close of d.closed()) await close()
      }
    }, 30_000)
  }
})

test('an archived project takes no push, as from outside', async () => {
  const { w, git, commit, ann, project } = await inside()
  await commit('// late\n')
  await w.ok(ann.session, 'projects.retire', { projectId: project })
  expect((await git('push')).out).toContain('403')
})

test('a command of one project asks nothing of another’s repo, whatever the program says', async () => {
  const { w, git, from, ann, program, project } = await inside()
  const other = await w.createProject(ann, '別的')
  await createNode(w, ann.session, other, 'terminal', '終端機')
  await createNode(w, ann.session, other, 'app', '機密')
  from.project = other
  const refused = await git('ls-remote')
  expect(refused).toMatchObject({ code: 128, out: expect.stringContaining('找不到這個 repo') })
  // Nor with a note it wrote itself, for someone who may: it knows who that is, and not aina's seal.
  const shell = await w.invoke(ann.session, 'terminal.open_shell', { projectId: other, cols: 80, rows: 24 })
  const { id } = valueIn(shell) as { id: string }
  const hers = String(program.calls.findLast((c) => c.name === 'shell')?.input.tag)
  from.tag = hers
  expect(await git('ls-remote')).toMatchObject({ code: 0 })
  from.tag = JSON.stringify({ ...JSON.parse(hers), change: id })
  expect(await git('ls-remote')).toEqual(refused)
  from.tag = hers
  from.project = project
  expect(await git('ls-remote')).toEqual(refused)
  from.project = w.unknownProjectId()
  expect(await git('ls-remote')).toEqual(refused)
})

describe('npm from inside', () => {
  async function withNpm() {
    const npm = fakeNpm()
    open.push(() => npm.stop())
    npm.add({ name: 'left', version: '1.0.0' }, { 'index.js': 'module.exports = 1' })
    const d = await inside(npm.url)
    return { ...d, npm }
  }
  const file = 'left/-/left-1.0.0.tgz'

  test('a list and its file, whole, for a command of whoever may develop', async () => {
    const { npm, packages, said } = await withNpm()
    const list = await packages('left')
    expect([list.status, list.body.toString()]).toEqual([200, expect.stringContaining(`${npmUrl}${file}`)])
    const { status, body } = await packages(file)
    expect([status, `sha512-${createHash('sha512').update(body).digest('base64')}`]).toEqual([
      200,
      npm.integrity('left'),
    ])
    expect(said()).toEqual([])
  })

  test('a package’s file bigger than a project may have waiting goes through all the same', async () => {
    const { npm, packages } = await withNpm()
    const data = randomBytes(100 * 1024 * 1024)
    npm.add({ name: 'huge', version: '1.0.0' }, { 'data.bin': data })
    const { status, body } = await packages('huge/-/huge-1.0.0.tgz')
    expect([status, `sha512-${createHash('sha512').update(body).digest('base64')}`]).toEqual([
      200,
      npm.integrity('huge'),
    ])
  })

  const all: typeof losses = {
    ...losses,
    archived: ({ w, ann, project }) => w.ok(ann.session, 'projects.retire', { projectId: project }),
  }
  for (const [how, lose] of Object.entries(all)) {
    test(`${how}: refused at once, and also what npm was already asked for`, async () => {
      for (const late of [false, true]) {
        const d = await withNpm()
        expect((await d.packages('left')).status).toBe(200)
        const asked = d.npm.asked.length
        const held = Promise.withResolvers<void>()
        if (late) d.npm.state.hold = held.promise
        else await lose(d)
        const answer = d.packages(file)
        if (late) {
          while (d.npm.asked.length === asked) await Bun.sleep(5)
          await lose(d)
          held.resolve()
        }
        const { status, body } = await answer
        expect([late, status, body.toString()]).toEqual([
          late,
          ...(how === 'paused' ? [403, `${text.terminal.rules.paused}\n`] : [404, text.terminal.npm.notAllowed]),
        ])
        expect(d.npm.asked.length).toBe(asked + (late ? 1 : 0))
        for (const close of d.closed()) await close()
      }
    }, 30_000)
  }

  test('a person who logs out takes their shell’s packages along', async () => {
    const { packages, gitOf, as, bob, w } = await withNpm()
    gitOf((valueIn(await as(bob, 'terminal.open_shell', { cols: 80, rows: 24 })) as { id: string }).id)
    expect((await packages('left')).status).toBe(200)
    await w.ok(bob.session, 'account.logout', {})
    expect((await packages('left')).status).toBe(404)
  })

  test('names npm does not know count together with those of pushes, and the command is told why', async () => {
    const { npm, packages, said, git, clone, commit, command } = await withNpm()
    for (let i = 0; i < askLimits.unknown - 1; i++) expect((await packages(`made-up-${i}`)).status).toBe(404)
    expect(said()[0]).toBe(text.terminal.npm.notThere('made-up-0'))
    // One more, by a push whose lockfile names what nobody published.
    npm.add({ name: 'gone', version: '1.0.0' }, { 'index.js': '' })
    for (const [name, content] of Object.entries(npm.repo({ gone: '1.0.0' }))) writeFileSync(join(clone, name), content)
    npm.remove('gone')
    await git('add', '-A')
    await commit("import 'gone'\n", '用一個不存在的套件')
    expect((await git('push')).out).toContain('gone')
    await command()
    const { status, body } = await packages('left')
    expect([status, body.toString()]).toEqual([403, expect.stringContaining('推送後的建置也算在同一份額度裡')])
    expect(said().at(-1)).toBe(body.toString())
  }, 30_000)

  test('npm out of reach is said as that', async () => {
    const { npm, packages, said } = await withNpm()
    npm.state.down = true
    expect((await packages('left')).status).toBe(502)
    expect(said()).toEqual([text.terminal.npm.unreachable])
  })
})
