/**
 * git from inside a project's place, with real commands (see host.test.ts for where these run). aina's part
 * is played by a bare repo and git's own programs; who may do what is tested with the real aina elsewhere
 * (kinds/terminal/terminal.test.ts, work-in-place.test.ts).
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { templateFor } from '../apps/template'
import { failure, idOf, limited, none, someone, toolsFor } from '../testing/terminal'
import { hostConfig } from './config'
import { repoUrl } from './door'
import { startHost } from './host'
import { createLink } from './link'
import { createLinux } from './linux'
import { createMacos } from './macos'
import type { Events } from './protocol'

// Each command is several processes, and the machine may be busy.
setDefaultTimeout(60_000)

const mac = process.platform === 'darwin'
const able = mac || (process.platform === 'linux' && process.getuid?.() === 0 && !!process.env.AINA_TERMINAL_TEST)
const [A, B, C] = [idOf(1), idOf(2), idOf(3)]
type Ask = Events['git']

const git = (cwd: string, ...args: string[]) => {
  const env = { PATH: process.env.PATH ?? '', HOME: '/nonexistent', GIT_CONFIG_GLOBAL: '/dev/null' }
  const r = Bun.spawnSync(['git', '-c', 'user.name=外面', '-c', 'user.email=out@localhost', ...args], { cwd, env })
  if (!r.success) throw new Error(`git ${args[0]}: ${r.stderr}`)
  return r.stdout.toString().trim()
}

async function started() {
  const dir = realpathSync(mkdtempSync(join(process.env.AINA_TERMINAL_TEST ?? tmpdir(), 'aina-door-')))
  if (!mac) chmodSync(dir, 0o711)
  const socket = join(dir, 's.sock')
  /** Aina itself, as a server on this machine, and who came to it. */
  const visits: string[] = []
  const site = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(r) {
      visits.push(r.url)
      return new Response('aina')
    },
  })
  const aina = { port: site.port ?? 0, visits }
  const self = [process.execPath, join(import.meta.dir, 'main.ts')]
  const config = {
    ...limited(
      hostConfig(
        {
          AINA_TERMINAL_KIT: process.env.AINA_TERMINAL_KIT,
          AINA_ORIGIN: `http://localhost:${aina.port},http://aina.test`,
        },
        { workspaces: join(dir, 'workspaces'), socket, self },
      ),
    ),
    runtime: join(dir, 'run'),
  }
  const places = { ...config, log: console.error }
  const host = await startHost(config, mac ? createMacos(places) : createLinux(places))

  const bare = join(dir, 'app.git')
  const outside = join(dir, 'outside')
  mkdirSync(outside, { mode: 0o700 })
  git(dir, 'init', '-q', '--bare', '-b', 'main', bare)
  git(outside, 'init', '-q', '-b', 'main')
  /** Someone else pushes from their own computer. */
  const commit = async (files: Record<string, string>, message: string) => {
    if (existsSync(join(bare, 'refs/heads/main'))) git(outside, 'pull', '-q', '--rebase', bare, 'main')
    for (const [name, content] of Object.entries(files)) await Bun.write(join(outside, name), content)
    git(outside, 'add', '-A')
    git(outside, 'commit', '-qm', message)
    git(outside, 'push', '-q', bare, 'main')
    return git(outside, 'rev-parse', 'HEAD')
  }
  const template = Object.fromEntries(templateFor(['trip'], true).map((f) => [f.path, f.content]))
  await commit({ ...template, 'a.txt': 'one\n', 'b.txt': 'one\n' }, 'first')

  const asks: Ask[] = []
  /** Set to leave git without an answer. */
  const hold = { answers: false }
  const link = createLink(
    { socket, ownSocket: '', workspaces: '', told: () => ({ set: {}, origins: '' }), env: {} },
    (e) => {
      if (e.event === 'git') void serve(e.value)
    },
  )
  /** As aina does, with git's own programs in place of its checks. */
  async function serve(e: Ask) {
    asks.push(e)
    if (hold.answers) return
    const at = { project: e.project, exchange: e.exchange }
    const sent: Buffer[] = []
    if (e.method === 'POST') {
      for (;;) {
        const { value, body } = await link.ask('git_take', at)
        if (value.last) break
        sent.push(body)
      }
    }
    const asked = new URLSearchParams(e.search).get('service') ?? e.path
    const args = [asked.slice(4), '--stateless-rpc', ...(e.method === 'GET' ? ['--advertise-refs'] : []), bare]
    let body = Buffer.concat(sent)
    if (e.headers['content-encoding'] === 'gzip') body = Buffer.from(Bun.gunzipSync(body))
    const env = { PATH: process.env.PATH ?? '', GIT_PROTOCOL: e.headers['git-protocol'] ?? '' }
    const out = Bun.spawnSync(['git', '-c', 'safe.directory=*', ...args], { stdin: body, env }).stdout
    const intro = `# service=${asked}\n`
    const head = e.method === 'GET' ? `${(intro.length + 4).toString(16).padStart(4, '0')}${intro}0000` : ''
    const type = `application/x-${asked}-${e.method === 'GET' ? 'advertisement' : 'result'}`
    await link.ask('git_answer', { ...at, status: 200, type })
    // In pieces: an answer may be of any length.
    const all = Buffer.concat([Buffer.from(head), out])
    for (let i = 0; i < all.length; i += 60_000) {
      await link.ask('git_give', { ...at, last: false }, all.subarray(i, i + 60_000))
    }
    await link.ask('git_give', { ...at, last: true })
  }
  const look = async (project: string, head: string | null) =>
    (await link.ask('checkout', { project, ...someone, head, rules: none, rulesAt: 0 })).value
  const checkout = async (project: string, head: string | null) => (await look(project, head)).state
  return {
    ...toolsFor(link),
    ...{ link, asks, aina, hold, commit, look, checkout, dir },
    head: () => git(bare, 'rev-parse', 'main'),
    log: (format: string) => git(bare, 'log', `--format=${format}`, 'main'),
    async stop() {
      await link.stop()
      await host.stop()
      await site.stop(true)
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

describe.skipIf(!able)('git from inside', () => {
  let t: Awaited<ReturnType<typeof started>>
  beforeAll(async () => {
    t = await started()
  })
  afterAll(() => t?.stop())

  const curl = "curl -s -o /dev/null -w '%{http_code}'"
  const ownKey = 'KEY="$(git config --system --get-regexp extraheader | cut -d" " -f2-)"'
  const refs = `${repoUrl}/info/refs?service=git-upload-pack`

  test('the repo is at ~/app, and pull and push work without a login', async () => {
    expect(await t.checkout(A, t.head())).toBe('ready')
    const made = await t.sh(A, 'cd app && git remote -v && echo two > a.txt && git commit -qam 改了 && git push')
    expect([made.out, made.code]).toEqual([expect.stringContaining(`origin\t${repoUrl}`), 0])
    expect(t.log('%an|%ae|%cn|%s').split('\n')[0]).toBe('Rakazo|agt@localhost|Rakazo|改了')
    await t.commit({ 'c.txt': 'new\n' }, '外面推的')
    const pulled = await t.sh(A, 'cd app && echo mine > b.txt && git commit -qam 我的 && git pull -q && git push && ls')
    expect([pulled.out, pulled.code]).toEqual([expect.stringContaining('c.txt'), 0])
    expect(t.log('%s').split('\n').slice(0, 3)).toEqual(['我的', '外面推的', '改了'])
  })

  test('what others pushed comes in by itself, and never over what is not committed or not pushed', async () => {
    const read = async () => (await t.sh(A, 'cd app && cat a.txt b.txt; git status --porcelain')).out
    const hook = 'touch ~/hooked\n'
    await t.sh(A, `cd app && echo '${hook}' > .git/hooks/post-merge && chmod +x .git/hooks/post-merge`)
    expect(await t.checkout(A, await t.commit({ 'a.txt': 'theirs 1\n' }, 'x'))).toBe('ready')
    expect((await t.sh(A, 'ls ~/hooked 2>/dev/null; rm app/.git/hooks/post-merge')).out).toBe('')
    expect(await read()).toBe('theirs 1\nmine')
    for (const [mine, undo, state] of [
      ['echo draft > b.txt', 'git checkout -q b.txt', 'behind'],
      ['echo draft > notes.txt', 'rm notes.txt', 'behind'],
      ['echo draft > b.txt && git commit -qam draft', 'git reset -q --hard HEAD~1', 'behind'],
      ['git switch -qc try', 'git switch -q main', 'branch'],
      ['git rebase -q --exec false HEAD~1', 'git rebase --abort', 'rebasing'],
    ] as const) {
      await t.sh(A, `cd app && ${mine}`)
      const before = await read()
      const head = await t.commit({ 'a.txt': `theirs ${mine}\n` }, 'x')
      expect([mine, await t.checkout(A, head), await t.checkout(A, head)]).toEqual([mine, state, state])
      expect([mine, await read()]).toEqual([mine, before])
      await t.sh(A, `cd app && ${undo}`)
      expect([mine, await t.checkout(A, head)]).toEqual([mine, 'ready'])
      expect(await read()).toStartWith(`theirs ${mine}`)
    }
    // What git ignores is in no version and in no list of changes. Lost, it is lost for good.
    await t.sh(A, 'cd app && echo keys.txt >> .git/info/exclude && echo secret > keys.txt')
    const head = await t.commit({ 'a.txt': 'with keys\n', 'keys.txt': 'theirs\n' }, 'x')
    expect([await t.checkout(A, head), await t.checkout(A, head)]).toEqual(['ignored', 'ignored'])
    // Also with work of their own: told to commit and pull, they would lose it to git's own pull.
    await t.sh(A, 'cd app && echo draft > b.txt')
    expect(await t.checkout(A, head)).toBe('ignored')
    await t.sh(A, 'cd app && git checkout -q b.txt')
    expect((await t.sh(A, 'cd app && cat keys.txt a.txt && mv keys.txt ../')).out).toStartWith('secret\ntheirs')
    expect(await t.checkout(A, head)).toBe('ready')
    expect((await t.sh(A, 'cd app && cat keys.txt ../keys.txt')).out).toBe('theirs\nsecret')
  })

  test('read, changed by others, written and pushed: both changes are there', async () => {
    const lines = (first: string, last: string) => `${first}\n2\n3\n4\n5\n6\n7\n${last}\n`
    const before = await t.look(A, await t.commit({ 'both.txt': lines('1', '8') }, 'x'))
    expect([before.state, before.movedAt > 0]).toEqual(['ready', true])
    const head = await t.commit({ 'both.txt': lines('theirs', '8') }, '外面推的')
    // Whoever writes only needs it there. Moved now, their old copy would undo what came in.
    expect(await t.look(A, null)).toEqual(before)
    await t.link.ask('write_file', { project: A, path: 'app/both.txt' }, Buffer.from(lines('1', 'mine')))
    expect(await t.look(A, head)).toEqual({ ...before, state: 'behind' })
    const pushed = await t.sh(A, 'cd app && git commit -qam 我的 && (git push || (git pull -q && git push))')
    expect([pushed.out, pushed.code]).toEqual([expect.stringContaining('[rejected]'), 0])
    expect((await t.sh(A, 'cat app/both.txt')).out).toBe(lines('theirs', 'mine').trim())
    expect(await t.look(A, t.head())).toEqual(before)
    // Two who come at once are both told, and so is whoever only finds it moved.
    const next = await t.commit({ 'both.txt': lines('theirs', 'again') }, 'x')
    const [one, two] = await Promise.all([t.look(A, next), t.look(A, next)])
    expect(one.movedAt).toBeGreaterThan(before.movedAt)
    expect([two, await t.look(A, null), await t.look(A, next)]).toEqual([one, one, one])
  })

  test('someone who writes while it goes forward does not keep it from the next one who wants it', async () => {
    const head = await t.commit({ 'a.txt': 'after a write\n' }, 'x')
    const [there, latest] = await Promise.all([t.look(A, null), t.look(A, head)])
    expect([there.state, latest.state]).toEqual(['ready', 'ready'])
    expect((await t.sh(A, 'cat app/a.txt')).out).toBe('after a write')
  })

  test('"stop everything" also stops the making of ~/app, and what waits for it', async () => {
    t.hold.answers = true
    const asked = t.asks.length
    const waiting = [t.checkout(C, t.head()), t.checkout(C, t.head()), t.checkout(C, null)].map(failure)
    for (let i = 0; i < 400 && t.asks.length === asked; i++) await Bun.sleep(20)
    await t.link.ask('stop_project', { project: C })
    t.hold.answers = false
    expect(await Promise.all(waiting)).toEqual(['stopped', 'stopped', 'stopped'])
    expect((await t.sh(C, 'ls -A; ls -A .tmp')).out).not.toContain('app')
    expect(await t.checkout(C, t.head())).toBe('ready')
  })

  test('stopped halfway through going forward, git leaves no lock behind', async () => {
    const slow = "git config filter.slow.smudge 'touch ~/halfway; sleep 30; cat'"
    await t.sh(C, `cd app && ${slow} && echo 'a.txt filter=slow' > .git/info/attributes`)
    const waiting = failure(t.checkout(C, await t.commit({ 'a.txt': 'slow\n' }, 'x')))
    const file = () => t.sh(C, 'ls ~/halfway ~/app/.git/index.lock 2>/dev/null | wc -l')
    for (let i = 0; i < 100 && (await file()).out.trim() !== '2'; i++) await Bun.sleep(50)
    expect((await file()).out.trim()).toBe('2')
    await t.link.ask('stop_project', { project: C })
    expect(await waiting).toBe('stopped')
    const after = await t.sh(C, 'cd app && rm .git/info/attributes; ls .git/*.lock; git restore . && git status -s')
    expect([after.out, after.code]).toEqual([expect.stringMatching(/^ls: [^\n]*$/), 0])
    for (const project of [C, A]) expect(await t.checkout(project, t.head())).toBe('ready')
  })

  test('something else at ~/app is left alone; without one it is put back', async () => {
    await t.sh(B, 'mkdir app && echo mine > app/a.txt')
    expect(await t.checkout(B, t.head())).toBe('other')
    expect((await t.sh(B, 'cat app/a.txt && rm -r app && ln -s /nowhere app')).out).toBe('mine')
    expect(await t.checkout(B, t.head())).toBe('other')
    await t.sh(B, 'rm app')
    expect(await Promise.all([t.checkout(B, t.head()), t.checkout(B, t.head())])).toEqual(['ready', 'ready'])
    expect((await t.sh(B, 'cd app && git status -sb; ls -A ~/.tmp')).out).toBe('## main...origin/main')
    await t.sh(B, 'rm -rf app')
    expect(await t.checkout(B, t.head())).toBe('ready')
  })

  test('a key opens the repo only while its own command runs, and only from its own project', async () => {
    const id = await t.begin(A, `${ownKey}; echo "$KEY"; ${curl} -H "$KEY" '${refs}'; echo; sleep 30`)
    const [key = '', status] = (await t.until(A, id, '\n200')).trim().split('\n')
    expect([key, status]).toEqual([expect.stringMatching(/^x-aina-command: [0-9a-f-]{36}$/), '200'])
    const use = async (project: string, header: string) => (await t.sh(project, `${curl} -H '${header}' '${refs}'`)).out
    // Lent within a project while it is good: they are one user. That is written down in decision 30.
    expect(await use(A, key)).toBe('200')
    expect(await use(B, key)).toBe('403')
    await t.link.ask('stop', { project: A, id })
    expect(await use(A, key)).toBe('403')
    expect(await use(A, 'x-aina-command: ')).toBe('403')
    expect(await use(A, 'x-other: 1')).toBe('403')
    const said = await t.sh(
      A,
      'git -c http.extraHeader= ls-remote origin; GIT_CONFIG_SYSTEM=/dev/null git -C app ls-remote',
    )
    expect(said.out).toContain('這個指令已經結束')
  })

  test('what leaves its command loses the repo with it', async () => {
    const left = `import os, time, subprocess
if os.fork() == 0:
    os.setsid()
    if os.fork() == 0:
        time.sleep(1.5)
        r = subprocess.run(["git", "-C", "app", "ls-remote"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        open("left.txt", "wb").write(b"%d" % r.returncode)
    os._exit(0)
time.sleep(0.5)`
    expect((await t.sh(A, `python3 -c '${left}'`)).code).toBe(0)
    const asked = t.asks.length
    expect(
      (await t.sh(A, 'for i in 1 2 3 4 5 6 7 8 9 10; do [ -s left.txt ] && break; sleep 0.5; done; cat left.txt')).out,
    ).toBe('128')
    expect(t.asks.length).toBe(asked)
  })

  test('what left its command and is still being answered is cut off when the command ends', async () => {
    const left = `import os, subprocess
if os.fork() == 0:
    os.setsid()
    if os.fork() == 0:
        r = subprocess.run(["git", "-C", "app", "ls-remote"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        open("cut.txt", "wb").write(b"%d" % r.returncode)
    os._exit(0)`
    t.hold.answers = true
    const asked = t.asks.length
    const id = await t.begin(A, `python3 -c '${left}'; until [ -e go ]; do sleep 0.05; done`)
    for (let i = 0; i < 200 && t.asks.length === asked; i++) await Bun.sleep(20)
    t.hold.answers = false
    await t.sh(A, 'touch go')
    await t.ended(A, id)
    const said = await t.sh(A, 'for i in 1 2 3 4 5 6; do [ -s cut.txt ] && break; sleep 0.5; done; cat cut.txt')
    expect([t.asks.length, said.out]).toEqual([asked + 1, '128'])
  })

  test('the key stands in no argument, no variable, no settings of the repo and no output', async () => {
    const r = await t.sh(
      A,
      `${ownKey}; cd app; echo "\${KEY#*: }" > ~/key; (env | grep -v ^KEY=; git config --list --local; git remote -v; ps -A -o args= 2>/dev/null) | grep -cFf ~/key`,
    )
    expect(r.out).toBe('0')
  })

  test('nothing else is behind that name, and nothing else is told to aina', async () => {
    const asked = t.asks.length
    for (const url of [
      ...['/', '/api/actions/apps.publish', '/mcp', '/healthz', '/auth/login/x', '/app.git', '/app.git/HEAD'],
      ...[
        `/git/${B}.git/info/refs?service=git-upload-pack`,
        '/app.git/../api/actions/apps.publish',
        '/app.git//info/refs',
      ],
      ...['/app.git/info/refs/../../../mcp', '/app.git/info%2frefs', '/x/app.git/info/refs'],
    ]) {
      const { out } = await t.sh(
        A,
        `${ownKey}; ${curl} --path-as-is -X POST -d '{}' -H "$KEY" 'http://aina.internal${url}'`,
      )
      expect([url, out]).toEqual([url, '404'])
    }
    for (const base of ['https://aina.internal', 'http://aina.internal:3000', 'http://x.aina.internal']) {
      const { out } = await t.sh(A, `${ownKey}; ${curl} -H "$KEY" '${base}/app.git/info/refs?service=git-upload-pack'`)
      expect([base, out]).toEqual([base, expect.stringMatching(/^(000|403)$/)])
    }
    expect(t.asks.length).toBe(asked)
  })

  test('git goes through from the very command that cannot reach Aina itself', async () => {
    const at = `http://127.0.0.1:${t.aina.port}/healthz`
    expect(await (await fetch(at)).text()).toBe('aina')
    const visits = t.aina.visits.length
    const tries = [at, at.replace('127.0.0.1', 'localhost'), 'http://aina.test/healthz'].flatMap((url) => [
      `curl -s -m 3 -o /dev/null -w '%{http_code} ' '${url}'`,
      `curl -s -m 3 --noproxy '*' -o /dev/null -w '%{http_code} ' '${url}'`,
    ])
    const r = await t.sh(
      A,
      `cd app && git ls-remote -q origin main && git fetch && echo fetched; ${tries.join('; ')}; true`,
    )
    expect(r.out).toMatch(/refs\/heads\/main\nfetched\n((000|403) ?){6}$/)
    expect(t.aina.visits.length).toBe(visits)
  })

  test('each command asks in the name of whoever started it', async () => {
    const as = (name: string) => ({ tag: `tag of ${name}`, author: { name, email: `${name}@localhost` } })
    const run = async (name: string, text: string) => {
      const input = { project: A, text, ...as(name), minutes: null, rules: none, rulesAt: 0 }
      return t.ended(A, (await t.link.ask('run', input)).value.id)
    }
    const from = t.asks.length
    await run("小安's; $(touch no) `x`", 'cd app && git commit -q --allow-empty -m a && git push')
    await run('Kiwi', 'cd app && git commit -q --allow-empty -m b && git push')
    expect(t.log('%an').split('\n').slice(0, 2)).toEqual(['Kiwi', "小安's; $(touch no) `x`"])
    expect(new Set(t.asks.slice(from).map((a) => a.tag))).toEqual(
      new Set(["tag of 小安's; $(touch no) `x`", 'tag of Kiwi']),
    )
    const { value: shell } = await t.link.ask('shell', {
      project: A,
      ...as('小安'),
      cols: 80,
      rows: 24,
      rules: none,
      rulesAt: 0,
    })
    await t.link.ask('input', { project: A, id: shell.id }, Buffer.from('cd app && git ls-remote && echo en""d\r'))
    await t.until(A, shell.id, 'end')
    expect(t.asks.at(-1)?.tag).toBe('tag of 小安')
    await t.link.ask('stop', { project: A, id: shell.id })
  })

  test('a push and a clone of many megabytes come through whole', async () => {
    const r = await t.sh(
      A,
      'cd app && head -c 9000000 /dev/urandom > big.bin && git add . && git commit -qm big && git push && cd ~ && git clone -q http://aina.internal/app.git again && cmp app/big.bin again/big.bin && rm -rf again && echo same',
    )
    expect(r.out).toEndWith('same')
  })

  test('stopped while it waits for an answer, git and what aina was asked end together', async () => {
    t.hold.answers = true
    const asked = t.asks.length
    const id = await t.begin(A, 'cd app && git fetch')
    for (let i = 0; i < 200 && t.asks.length === asked; i++) await Bun.sleep(20)
    t.hold.answers = false
    const last = t.asks.at(-1)
    await t.link.ask('stop', { project: A, id })
    await Bun.sleep(100)
    const late = t.link.ask('git_give', { project: A, exchange: last?.exchange ?? '', last: true })
    expect(await failure(late)).toBe('unknown_transfer')
    expect((await t.sh(A, 'cd app && git fetch')).code).toBe(0)
  })

  test('what apps are written with is there without a network, once for all projects, and nobody can change it', async () => {
    await t.sh(B, 'rm -rf app')
    expect(await t.checkout(B, t.head())).toBe('ready')
    const main = 'app/apps/trip/src/main.tsx'
    const source = (await t.sh(B, `cat ${main}`)).out
    const put = (path: string, body: string) => t.link.ask('write_file', { project: B, path }, Buffer.from(body))
    const check = () => t.sh(B, 'cd app && bun run typecheck')
    expect(await check()).toMatchObject({ code: 0 })
    await put(main, source.replace('person.name', 'person.nmae'))
    expect((await check()).out).toMatch(/apps\/trip\/src\/main\.tsx\(\d+,\d+\): error TS\d+: .*nmae/)
    await put(main, source)
    // Without the declarations each repo starts with, the package has its own.
    const bare = `mv types ~/kept; echo "declare module '*.css'" > apps/css.d.ts; bun run typecheck; c=$?`
    expect(await t.sh(B, `cd app; ${bare}; rm apps/css.d.ts; mv ~/kept types; exit $c`)).toMatchObject({ code: 0 })
    await put('app/apps/trip/index.html', '<div id="root"></div><script type="module" src="/src/main.tsx"></script>')
    const built = await t.sh(B, 'cd app/apps/trip && vite build && ls dist/assets')
    expect([built.out, built.code]).toEqual([expect.stringMatching(/index-.*\.js/), 0])
    // The components bring their own styles, so they were built in and not left out.
    expect((await t.sh(B, 'cat app/apps/trip/dist/assets/*.css')).out).toContain('aina-')
    await put(
      'app/apps/trip/vite.config.ts',
      "import react from '@vitejs/plugin-react'\nexport default { plugins: [react()] }\n",
    )
    const served = await t.sh(
      B,
      'cd app/apps/trip && (vite --port 5199 > vite.log 2>&1 &) ; for i in $(seq 40); do grep -q ready vite.log && break; sleep 0.25; done; cat vite.log',
    )
    expect(served.out).toContain('ready')
    // What a project installs stands beside it: its own come first, the rest is still found.
    await put('app/node_modules/react/package.json', '{"name":"react","version":"0.0.1","main":"index.js"}')
    await put('app/node_modules/react/index.js', 'module.exports = { version: "its own" }')
    await put(
      'app/both.cjs',
      'console.log(require("react").version, typeof require("typescript/package.json").version)',
    )
    for (const runtime of ['bun', 'node']) {
      expect([runtime, (await t.sh(B, `cd app && ${runtime} both.cjs`)).out]).toEqual([runtime, 'its own string'])
    }
    await t.sh(B, 'cd app && rm -r node_modules both.cjs')
    for (const change of ['echo x > new', 'echo x >> react/index.js', 'rm react/index.js', 'rm ../node_modules']) {
      expect([change, (await t.sh(B, `cd ~/../node_modules && ${change}`)).code]).toEqual([change, 1])
    }
    expect((await t.sh(B, 'ls -d ~/node_modules ~/app/node_modules 2>/dev/null')).out).toBe('')
    const elsewhere = await t.sh(A, 'echo \'import { version } from "react"; console.log(version)\' > v.ts && bun v.ts')
    expect(elsewhere.out).toMatch(/^19\.\d+\.\d+$/)
  })
})
