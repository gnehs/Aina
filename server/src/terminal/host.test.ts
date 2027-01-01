/**
 * The terminal program for real: commands, files, limits and the way out, on whatever this machine
 * offers. A Mac uses `sandbox-exec`. Linux needs root and the capabilities in compose.yaml, so there these
 * tests are skipped unless `bun run --cwd server test:terminal` runs them, in a container with those rights.
 */
import { afterAll, test as bunTest, describe, expect } from 'bun:test'
import {
  chmodSync,
  chownSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OpenedAddress } from '../core/reach'
import { inLanguage } from '../core/speaking'
import { findTools, type Tools } from '../programs/linux-steps'
import { alive, failure, idOf, none, someone, toolsFor } from '../testing/terminal'
import { numbersOfItsOwn, type ProgramOptions, programsBeside, startProgram } from '../testing/terminals'
import type { HostConfig } from './host'
import { createLink } from './link'
import { createLinux } from './linux'
import { createMacos } from './macos'
import type { Limits, Requests, Rules, TerminalEvent } from './protocol'

const mac = process.platform === 'darwin'
const able = mac || (process.platform === 'linux' && process.getuid?.() === 0 && !!process.env.AINA_TERMINAL_TEST)

if (process.env.AINA_TERMINAL_TEST && !able) throw new Error('AINA_TERMINAL_TEST needs Linux and root')

const [A, B, C, D] = [idOf(1), idOf(2), idOf(3), idOf(4)]
const strip = (s: string) => Bun.stripANSI(s).replaceAll('\r', '')

type Changes = Pick<ProgramOptions, 'limits' | 'everyNameIsHere'> & NonNullable<ProgramOptions['changed']>
/** `before`: puts folders there that it finds as it starts, and leaves it to give out the first numbers. */
async function started(
  { limits = {}, everyNameIsHere = false, ...changed }: Changes = {},
  before: (workspaces: string) => void = numbersOfItsOwn,
) {
  const dir = realpathSync(mkdtempSync(join(process.env.AINA_TERMINAL_TEST ?? tmpdir(), 'aina-terminal-test-')))
  // Passed through by the projects' users, as /data is.
  if (!mac) chmodSync(dir, 0o711)
  const config = { workspaces: join(dir, 'workspaces'), socket: join(dir, 's.sock'), runtime: join(dir, 'run') }
  before(config.workspaces)
  const env = { AINA_ORIGIN: 'http://aina.test:3000', AINA_TERMINAL_KIT: process.env.AINA_TERMINAL_KIT }
  const program = await startProgram({ env, places: config, limits, everyNameIsHere, changed })
  const events: TerminalEvent[] = []
  const link = createLink(
    { socket: config.socket, ownSocket: '', workspaces: '', told: () => ({ set: {}, origins: '' }), env: {} },
    (e) => events.push(e),
  )
  return {
    pid: program.pid,
    link,
    events,
    config,
    dir,
    async stop() {
      await link.stop()
      await program.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

const site = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: (r) => new Response(`site ${new URL(r.url).pathname}`),
})
const other = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('REACHED') })
afterAll(() => {
  site.stop(true)
  other.stop(true)
})

/** One with nothing changed that a test can see, and what is asked of it. */
async function usual() {
  const t = await started({ everyNameIsHere: true })
  const { ask } = t.link
  return {
    ...toolsFor(t.link),
    ...{ t, ask },
    write: (path: string, body: string) => ask('write_file', { project: A, path }, Buffer.from(body)),
    async fresh() {
      await ask('keep', { projects: [] })
      await ask('configure', { set: {}, origins: '' })
      t.events.length = 0
    },
    stop: t.stop,
  }
}
type Usual = Awaited<ReturnType<typeof usual>>
const { test, testOfItsOwn, beforeReleaseOfItsOwn } = programsBeside(usual)
const skipped = (name: string) => bunTest.skip(name, () => undefined)
const macTest: typeof test = mac ? test : skipped
const linuxTest: typeof test = mac ? skipped : test
/** With nothing beside it: it says how soon the program answers. */
const timed = (name: string, work: (p: Usual) => Promise<unknown>) =>
  bunTest(
    name,
    async () => {
      const p = await usual()
      await work(p).finally(p.stop)
    },
    30_000,
  )

/** The server an app is developed with, in a project. */
function inDevelopment({ ask, begin, until }: Usual) {
  const get = (project: string, path = '/') => ask('dev_get', { project, id: Bun.randomUUIDv7(), path, accept: '*/*' })
  /** Listens where apps are developed, or at another port, until everything of the project is stopped. */
  async function serve(project: string, body: string, port = 'process.env.AINA_DEV_PORT') {
    const file = `serve-${Bun.randomUUIDv7()}.ts`
    await ask(
      'write_file',
      { project, path: file },
      Buffer.from(`
        Bun.serve({ hostname: '127.0.0.1', port: Number(${port}), idleTimeout: 60, ${body} })
        console.log('serving')`),
    )
    const id = await begin(project, `bun ${file}`)
    await until(project, id, 'serving')
    return id
  }
  const stop = (project: string) => ask('stop_project', { project })
  return { get, serve, stop }
}

describe.skipIf(!able)('the terminal program', () => {
  const gateway = () => {
    const hex = readFileSync('/proc/net/route', 'utf8').match(/^\w+\t00000000\t(\w{8})/m)?.[1] ?? ''
    return [...Buffer.from(hex, 'hex')].reverse().join('.')
  }

  test('passes its own check here', async ({ ask }) => {
    const { value } = await ask('hello', {})
    expect(value).toMatchObject({ kind: mac ? 'macos' : 'linux', problem: null })
  })

  test('runs a command in the project’s folder and keeps its files, its output and how it ended', async ({
    t,
    ask,
    sh,
  }) => {
    const r = await sh(A, 'pwd; echo 你好 > a.txt; echo err >&2; exit 3')
    expect(r).toMatchObject({ code: 3, why: 'exited' })
    expect(r.out).toBe(`${join(t.config.workspaces, A)}\nerr`)
    expect((await sh(A, 'cat a.txt; test -w ~ && echo writable')).out).toBe('你好\nwritable')
    const { value } = await ask('list', { project: A })
    expect(value.commands.map((c) => c.text)).toEqual([expect.stringContaining('pwd'), expect.stringContaining('cat')])
  })

  test('the tools agents need are there', async ({ sh }) => {
    const r = await sh(
      A,
      'cd "$(mktemp -d)" && git init -q r && cd r && echo 1 > f && git add f && git -c user.name=a -c user.email=a@b commit -qm x && git log --format=%s && bun -e "console.log(6*7)" && python3 -c "print(2)"',
    )
    expect(r.out.split('\n').slice(-3)).toEqual(['x', '42', '2'])
  })

  describe('the server an app is developed with', () => {
    test('is asked for a path and says what is there; of its headers only the kind of content comes back', async (p) => {
      const { get, serve, stop } = inDevelopment(p)
      expect(await failure(get(A))).toBe('no_server')
      await serve(
        A,
        `fetch: (r) => new Response(JSON.stringify([r.method, r.url, [...r.headers]]), { status: 201, headers: {
        'content-type': 'text/x-said', 'set-cookie': 'a=1', location: 'http://evil.test/', 'content-security-policy': '',
        'cache-control': 'max-age=9, immutable' } })`,
      )
      const { value, body } = await get(A, '/app/x/dev/src/a.ts?t=1')
      expect(value).toEqual({ status: 201, type: 'text/x-said', lasting: true })
      const [method, url, headers] = JSON.parse(body.toString())
      expect([method, new URL(url).pathname + new URL(url).search]).toEqual(['GET', '/app/x/dev/src/a.ts?t=1'])
      const names = headers.map(([name]: [string]) => name)
      expect(names.filter((n: string) => /cookie|authorization|origin|referer|forwarded/.test(n))).toEqual([])
      expect(await failure(get(B))).toBe('no_server')
      await stop(A)
      expect(await failure(get(A))).toBe('no_server')
    })

    test('does not lead anywhere else, and is not listened to without end', async (p) => {
      const { get, serve, stop } = inDevelopment(p)
      await serve(
        A,
        `fetch: (r) => new URL(r.url).pathname === '/away' ? Response.redirect('http://127.0.0.1:${other.port}/')
        : new Response(new ReadableStream({ async pull(c) { c.enqueue(new Uint8Array(1 << 20)); await Bun.sleep(1) } }))`,
      )
      const away = await get(A, '/away')
      expect(away.value.status).toBe(302)
      expect(away.body.toString()).not.toContain('REACHED')
      expect(await failure(get(A, '/much'))).toBe('too_large')
      await stop(A)
    })

    test('another project at the same port of this machine is not taken for it', async (p) => {
      const { sh } = p
      const { get, serve, stop } = inDevelopment(p)
      const port = (await sh(A, 'echo $AINA_DEV_PORT')).out
      expect(Number(port)).toBeGreaterThan(1000)
      await serve(B, `fetch: () => new Response('of another')`, port)
      expect(await failure(get(A))).toBe('no_server')
      await stop(B)
    })

    test('tells of updates both ways, to so many at once, until everything is stopped', async (p) => {
      const { t, ask } = p
      const { serve, stop } = inDevelopment(p)
      await serve(
        A,
        `fetch: (r, s) => s.upgrade(r) ? undefined : new Response('no'),
        websocket: { open: (ws) => void ws.send('hello'), message: (ws, m) => void ws.send('heard ' + m) }`,
      )
      const of = (event: string) => t.events.filter((e) => e.event === event).map((e) => e.value)
      const open = (project: string, socket: string) =>
        ask('dev_open', { project, socket, path: '/', protocol: 'vite-hmr' })
      const settle = async (done: () => boolean) => {
        for (let i = 0; i < 200 && !done(); i++) await Bun.sleep(25)
      }
      expect(await failure(open(B, 'b'))).toBe('no_server')
      await open(A, 'one')
      await ask('dev_send', { project: A, socket: 'one', data: 'me' })
      await settle(() => of('dev_said').length > 1)
      expect(of('dev_said')).toEqual(['hello', 'heard me'].map((data) => ({ project: A, socket: 'one', data })))
      const more = Array.from({ length: 20 }, (_, i) => failure(open(A, `more-${i}`)))
      expect((await Promise.all(more)).filter((r) => r !== 'ok')).toEqual(['busy'])
      await stop(A)
      await settle(() => of('dev_gone').length >= 20)
      expect(of('dev_gone')).toHaveLength(20)
    })

    test('one message that never ends is not kept until it does', async (p) => {
      const { t, ask, begin, until, write } = p
      const { stop } = inDevelopment(p)
      await write(
        'endless.ts',
        `import { createHash } from 'node:crypto'
        import { createServer } from 'node:http'
        const server = createServer()
        server.on('upgrade', (r, s) => {
          const key = createHash('sha1').update(r.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
          s.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Protocol: vite-hmr',
            'Sec-WebSocket-Accept: ' + key, '', ''].join('\\r\\n'))
          s.write(Buffer.from([0x81, 127, 0, 0, 0, 1, 0, 0, 0, 0]))
          const more = () => { while (s.writable && s.write(Buffer.alloc(1 << 16, 'x'))); }
          s.on('drain', more).on('error', () => {})
          setTimeout(more, 100)
        })
        server.listen(Number(process.env.AINA_DEV_PORT), '127.0.0.1', () => console.log('serving'))`,
      )
      await until(A, await begin(A, 'bun endless.ts'), 'serving')
      await ask('dev_open', { project: A, socket: 'endless', path: '/', protocol: 'vite-hmr' })
      const gone = () => t.events.some((e) => e.event === 'dev_gone' && e.value.socket === 'endless')
      for (let i = 0; i < 200 && !gone(); i++) await Bun.sleep(25)
      expect(gone()).toBe(true)
      await stop(A)
    })

    test('aina-dev serves the app it is run in, under the path Aina shows it at', async (p) => {
      const { t, ask, sh, begin, until } = p
      const { get, stop } = inDevelopment(p)
      const at = 'app/apps/demo'
      for (const [name, body] of Object.entries({
        'aina.json': '{}',
        'src/main.tsx': `import { AinaIcon } from '@aina/ui'\nimport './main.css'\nconsole.log(<AinaIcon name="map-point" />)`,
        'src/main.css': 'body { color: red }',
      }))
        await ask('write_file', { project: A, path: `${at}/${name}` }, Buffer.from(body))
      expect((await sh(A, 'aina-dev')).code).toBe(1)
      // Each command in the language of whoever it is for, though the project's place is the same one.
      expect((await inLanguage('en', () => sh(A, 'aina-dev'))).out).toContain('Run this in the folder of an app')
      const id = await begin(A, `cd ~/${at} && aina-dev`)
      await until(A, id, '/app/demo/dev/')
      const start = await get(A, '/app/demo/dev/@aina/start')
      expect(start.value).toMatchObject({ status: 200, type: 'text/javascript' })
      expect(start.body.toString()).toContain('import("/app/demo/dev/src/main.tsx")')
      const main = (await get(A, '/app/demo/dev/src/main.tsx')).body.toString()
      expect(main).toContain('/app/demo/dev/')
      // AinaIcon has its drawings, which a build would have put in.
      const ui = main.match(/"([^"]+\/ui\/src\/)index\.ts/)?.[1]
      expect((await get(A, `${ui}solar.ts`)).body.toString()).toMatch(/"map-point":\s*"<path/)
      expect((await get(A, '/app/other/dev/@aina/start')).value.status).toBe(404)
      // As the page does: it takes the token from Vite's own script, and hears of a file that was changed.
      const client = (await get(A, '/app/demo/dev/@vite/client')).body.toString()
      const token = client.match(/wsToken = "([\w-]+)"/)?.[1]
      const heard = () => JSON.stringify(t.events.filter((e) => e.event === 'dev_said' && e.value.socket === 'vite'))
      const path = `/app/demo/dev/?token=${token}`
      await ask('dev_open', { project: A, socket: 'vite', path, protocol: 'vite-hmr' })
      await get(A, '/app/demo/dev/src/main.css')
      await ask('write_file', { project: A, path: `${at}/src/main.css` }, Buffer.from('body { color: blue }'))
      for (let i = 0; i < 100 && !heard().includes('/src/main.css'); i++) await Bun.sleep(50)
      expect(heard()).toContain('/src/main.css')
      expect((await sh(A, `ls -A ~/${at}`)).out.split('\n').sort()).toEqual(['aina.json', 'src'])
      // One app at a time. The second says so, in words and not with what threw.
      await ask('write_file', { project: A, path: 'app/apps/second/aina.json' }, Buffer.from('{}'))
      const second = await sh(A, 'cd ~/app/apps/second && aina-dev')
      expect(second.code).toBe(1)
      expect(second.out).toContain('另一個 APP')
      expect(second.out.split('\n').length).toBeLessThan(4)
      await stop(A)
    }, 60_000)
  })

  describe('apart', () => {
    /** Every one is refused, and not only because the tool for it is not there. */
    async function refused({ sh }: Usual, tries: readonly string[]) {
      for (const what of tries) {
        const tool = what.replace(/^echo .*/, 'echo').split(' ')[0]
        expect([tool, (await sh(A, `command -v ${tool}`)).code]).toEqual([tool, 0])
        expect([what, (await sh(A, what)).code]).not.toEqual([what, 0])
      }
    }

    test('one project can neither read, list, write nor signal another', async (p) => {
      const { t, ask, sh, begin, until, write } = p
      await sh(B, 'echo secret > s.txt')
      const running = await begin(B, 'TOKEN=hidden sleep 30 & echo pid=$!; wait')
      const pid = (await until(B, running, 'pid=')).match(/pid=(\d+)/)?.[1]
      const home = join(t.config.workspaces, B)
      const tries = [
        `cat ${home}/s.txt`,
        `ls ${home}`,
        `echo x > ${home}/x`,
        `ls ${t.config.workspaces}`,
        `kill -9 ${pid}`,
      ]
      if (!mac) {
        await write(
          'attach.py',
          `import ctypes, subprocess, sys
pid = int(sys.argv[1]) if len(sys.argv) > 1 else subprocess.Popen(["sleep", "2"]).pid
sys.exit(0 if ctypes.CDLL(None).ptrace(16, pid, 0, 0) == 0 else 1)`,
        )
        // The same works on what it started itself, so it is not the tool that fails.
        expect((await sh(A, 'python3 attach.py')).code).toBe(0)
        const uid = statSync(home).uid
        tries.push(
          ...[`cat /proc/${pid}/environ`, `ls /proc/${pid}/cwd/`, `ls /proc/${pid}/root/`],
          ...[`python3 attach.py ${pid}`, `nsenter --net=/proc/${pid}/ns/net true`],
          ...[`ls ${t.config.runtime}`, `ls ${t.config.runtime}/${uid}`],
          `curl -s --unix-socket ${t.config.runtime}/${uid}/exit.sock http://example.test/`,
        )
        expect(existsSync(join(t.config.runtime, String(uid), 'exit.sock'))).toBe(true)
      }
      await refused(p, tries)
      expect(alive(Number(pid))).toBe(true)
      await ask('stop', { project: B, id: running })
    })

    test('nothing of the machine: no home, no data of Aina, no system files, no more rights', async (p) => {
      const { t } = p
      const secret = join(t.dir, 'aina.db')
      writeFileSync(secret, 'secret', { mode: mac ? 0o644 : 0o600 })
      const tries = [`cat ${secret}`, `cat ${t.config.socket}`, 'echo x > /etc/aina-test', 'touch /tmp/aina-test']
      if (mac) tries.push(`ls ${homedir()}`, `ls ${homedir()}/.ssh`)
      else {
        // Beside PID 1, which in the container is only its init: the terminal program itself.
        for (const pid of [1, t.pid]) {
          tries.push(`cat /proc/${pid}/environ`, `ls /proc/${pid}/cwd/`, `nsenter --net=/proc/${pid}/ns/net true`)
        }
        tries.push(
          // A fresh user namespace would hand back every capability inside it (decision 16): seccomp refuses it.
          ...['mount -t tmpfs x /mnt', 'unshare -Urm mount -t tmpfs x /mnt', 'unshare -U true', 'unshare -Urn id'],
          ...['setpriv --reuid 0 id', 'su -c true'],
          ...['touch /run/aina-test', `kill -0 ${t.pid}`],
          `curl -s --noproxy '*' --max-time 2 http://${gateway()}/`,
        )
      }
      await refused(p, tries)
    })

    macTest(
      'no way to other programs of this Mac: AppleScript, the clipboard, open, launchctl',
      async ({ sh }) => {
        const tries = [
          `osascript -e 'tell application "Finder" to get name of startup disk'`,
          `osascript -e 'tell application "Finder" to count windows'`,
          `osascript -l JavaScript -e 'Application("Finder").startupDisk().name()'`,
          `osascript -e 'tell application "System Events" to get name of first process'`,
          `osascript -e 'do shell script "ls ${homedir()}"'`,
          `osascript -e 'the clipboard'`,
          'echo x | pbcopy',
          'open -a Calculator',
          'launchctl submit -l aina.test -- /usr/bin/true',
          'screencapture -x s.png',
          'defaults write com.aina.test a b',
          'ps -ax',
        ]
        for (const what of tries) expect([what, (await sh(A, what)).code]).not.toEqual([what, 0])
      },
      60_000,
    )

    test('a program a project names like one of the system’s is run by nobody else', async ({ t, ask, sh, until }) => {
      const names = ['choom', 'prlimit', 'setpriv', 'nsenter', 'unshare', 'sh', 'ip', 'env', 'mkdir', 'du', 'chown']
      const used = join(t.config.workspaces, D, 'used')
      const ranBy = () => (existsSync(used) ? readFileSync(used, 'utf8') : 'nobody')
      const asked = await sh(
        D,
        `mkdir -p ~/.local/bin && cd ~/.local/bin && for n in ${names.join(' ')}; do
          printf '#!/bin/bash\necho "%s as $(/usr/bin/id -u)" >> ${join(t.config.workspaces, D)}/used\nexit 1\n' $n > $n; /bin/chmod 755 $n
        done; choom; cat ~/used`,
      )
      // The project's own command finds them: that is what its PATH is for.
      expect(asked.out).toStartWith('choom as ')
      rmSync(used)
      const { out } = await sh(D, 'echo fine')
      expect([out, ranBy()]).toEqual(['fine', 'nobody'])
      expect((await ask('write_file', { project: D, path: 'x' }, Buffer.from('x'))).value.size).toBe(1)
      expect((await ask('read_file', { project: D, path: 'x', offset: 0, max: 9 })).value.size).toBe(1)
      const { value: shell } = await ask('shell', {
        project: D,
        ...someone,
        cols: 80,
        rows: 24,
        rules: none,
        rulesAt: 0,
      })
      await ask('input', { project: D, id: shell.id }, Buffer.from('echo $((40+2))\n'))
      await until(D, shell.id, '42')
      await ask('stop_project', { project: D })
      expect(ranBy()).toBe('nobody')
    })

    linuxTest('what belongs to nobody in particular is no way over: /dev/shm, and it is cleaned', async (p) => {
      const { ask, sh } = p
      await sh(B, 'echo secret > /dev/shm/theirs; mkdir /dev/shm/d; echo x > /dev/shm/d/x')
      await refused(p, ['cat /dev/shm/theirs', 'rm /dev/shm/theirs', 'ls /dev/shm/d'])
      await ask('stop_project', { project: B })
      expect(readdirSync('/dev/shm')).toEqual([])
    })

    linuxTest('commands go before the program does when memory runs out', async ({ sh }) => {
      expect((await sh(A, 'cat /proc/self/oom_score_adj; ulimit -u')).out).toBe('500\n200')
    })

    test('a project that closed its folder to itself is not locked out', async ({ ask, sh }) => {
      await sh(A, 'chmod 000 ~')
      expect((await sh(A, 'touch still && echo in')).out).toBe('in')
      await sh(A, 'chmod 000 ~')
      await ask('stop_project', { project: A })
      expect((await sh(A, 'touch still && echo in')).out).toBe('in')
    })

    test('a project cannot put a link to elsewhere in place of its folder', async ({ t, ask, sh }) => {
      const linked = idOf(77)
      const elsewhere = join(t.dir, 'elsewhere')
      mkdirSync(elsewhere)
      writeFileSync(join(elsewhere, 'x'), 'secret')
      await sh(linked, `echo mine > ~/y; cd /; rm -rf ~; rmdir ~; mv ~ ~/z; ln -sfn '${elsewhere}' ~`)
      expect(lstatSync(join(t.config.workspaces, linked)).isDirectory()).toBe(true)
      await ask('stop_project', { project: linked })
      // Still its own to use, and what it was led to is as it was.
      expect((await sh(linked, 'pwd; echo again > y; cat y')).out).toBe(`${join(t.config.workspaces, linked)}\nagain`)
      expect(readdirSync(elsewhere)).toEqual(['x'])
      await ask('keep', { projects: [A, B, C, D] })
    })

    test('the texts of commands do not show in the list of processes', async ({ ask, begin, until }) => {
      const word = crypto.randomUUID()
      const id = await begin(B, `echo begun; sleep 20 # ${word}`)
      await until(B, id, 'begun')
      const list = mac
        ? Bun.spawnSync(['ps', '-axww', '-o', 'args']).stdout.toString()
        : readdirSync('/proc')
            .flatMap((p) =>
              /^\d+$/.test(p) && existsSync(`/proc/${p}/cmdline`) ? [readFileSync(`/proc/${p}/cmdline`, 'utf8')] : [],
            )
            .join('\n')
      expect(list.split('\n').filter((l) => l.includes(word))).toEqual([])
      await ask('stop', { project: B, id })
    })
  })

  describe('the way out', () => {
    const get = (url: string) => `curl -s --max-time 5 '${url}'`
    const seen = ({ t }: Usual) => t.events.flatMap((e) => (e.event === 'refused' ? [e.value] : []))

    test('nothing by default, not even a name is looked up, and the refusal says whom to ask', async (p) => {
      const { sh } = p
      const r = await sh(A, get('http://example.test/'))
      expect(r.out).toContain('example.test')
      expect(r.out).toContain('專案擁有者')
      expect(seen(p)).toContainEqual({ project: A, host: 'example.test', port: 80, why: 'not_listed' })
      // Past the proxy there is nothing: no address, no DNS, no service of this machine.
      for (const what of [
        `curl -s --noproxy '*' --max-time 3 http://127.0.0.1:${other.port}/`,
        `curl -sk --noproxy '*' --max-time 3 https://1.1.1.1/`,
        `python3 -c 'import socket; socket.gethostbyname("example.com")'`,
      ]) {
        const tried = await sh(A, what)
        expect([what, tried.code]).not.toEqual([what, 0])
        expect(tried.out).not.toContain('REACHED')
      }
    })

    test('an opened address, only for the project that has it, only on its port, until it is closed', async ({
      sh,
    }) => {
      const nas: OpenedAddress = { host: 'nas.test', ports: [site.port ?? 0] }
      const open: Rules = { sites: [], opened: [nas] }
      expect((await sh(A, get(`http://nas.test:${site.port}/x`), open)).out).toBe('site /x')
      expect((await sh(A, get(`http://nas.test:${other.port}/x`), open)).out).not.toContain('REACHED')
      expect((await sh(B, get(`http://nas.test:${site.port}/x`))).out).not.toContain('site')
      // A listed site that leads inside the network is still inside the network.
      const listed: Rules = { sites: [`web.test:${site.port}`], opened: [] }
      expect((await sh(A, get(`http://web.test:${site.port}/x`), listed)).out).toContain('內網')
      expect((await sh(A, get(`http://aina.test:3000/`), { sites: ['aina.test:3000'], opened: [] })).out).toContain(
        'Aina',
      )
    })

    test('told a new address of Aina’s, it closes that one too, opened and listed or not, and the old one stays closed', async ({
      ask,
      sh,
    }) => {
      const there = `http://moved.test:${site.port}/x`
      const all: Rules = {
        sites: [`moved.test:${site.port}`],
        opened: [{ host: 'moved.test', ports: [] }],
      }
      expect((await sh(A, get(there), all)).out).toBe('site /x')
      await ask('configure', { set: {}, origins: `http://moved.test:${site.port}` })
      expect((await sh(A, get(there), all)).out).toContain('Aina')
      expect((await sh(A, get(`http://aina.test:3000/`), { sites: ['aina.test:3000'], opened: [] })).out).toContain(
        'Aina',
      )
      // Taken off Aina's list, a name may go on leading to it.
      await ask('configure', { set: {}, origins: 'http://elsewhere.test' })
      expect((await sh(A, get(there), all)).out).toContain('Aina')
    })

    test('taking an address back cuts what is connected', async ({ ask, begin, until, ended }) => {
      const slow = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        idleTimeout: 0,
        fetch: () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('begun\n')) })),
      })
      const id = await begin(A, `curl -sN http://nas.test:${slow.port}/`, {
        sites: [],
        opened: [{ host: 'nas.test', ports: [] }],
      })
      await until(A, id, 'begun')
      await ask('rules', { project: A, rules: none, rulesAt: 0 })
      expect((await ended(A, id)).end?.code).not.toBe(0)
      await slow.stop(true)
    })

    linuxTest(
      'a server one command starts is there for the next, and for no other project',
      async ({ ask, sh, begin }) => {
        const id = await begin(A, 'echo from-a > index.html; exec python3 -m http.server 8123 --bind 127.0.0.1')
        await Bun.sleep(700)
        expect((await sh(A, 'curl -s http://127.0.0.1:8123/index.html')).out).toBe('from-a')
        expect((await sh(B, 'curl -s --max-time 3 http://127.0.0.1:8123/index.html')).out).toBe('')
        await ask('stop', { project: A, id })
      },
    )
  })

  describe('ending', () => {
    test('stopping takes what the command started with it, also what ignores the first signal', async ({
      ask,
      begin,
      until,
    }) => {
      const id = await begin(
        A,
        `(trap '' TERM; sleep 60 & echo one=$!; bash -c 'trap "" TERM; echo two=$$; sleep 60; sleep 60') & sleep 60`,
      )
      const out = await until(A, id, 'two=')
      const pids = [...out.matchAll(/(?:one|two)=(\d+)/g)].map((m) => Number(m[1]))
      expect(pids.length).toBe(2)
      const { value } = await ask('stop', { project: A, id })
      expect(value.end).toMatchObject({ why: 'stopped', code: null })
      expect(pids.filter(alive)).toEqual([])
    })

    test('what a command leaves running ends with it', async ({ sh }) => {
      const r = await sh(A, 'sleep 60 & echo $!')
      expect(alive(Number(r.out))).toBe(false)
    })

    test('stopping the project also ends what left its command', async ({ ask, sh, begin, until }) => {
      const id = await begin(
        A,
        `python3 -c 'import os,time
if os.fork()==0:
  os.setsid()
  if os.fork()==0:
    print("stray=%d" % os.getpid(), flush=True)
    time.sleep(60)
  time.sleep(2)
time.sleep(4)'`,
      )
      const stray = Number((await until(A, id, 'stray=')).match(/stray=(\d+)/)?.[1])
      await Bun.sleep(1200)
      await ask('stop_project', { project: A })
      expect(alive(stray)).toBe(false)
      const { value } = await ask('list', { project: A })
      expect(value.commands.every((c) => c.end)).toBe(true)
      expect(value.commands.some((c) => c.id === id)).toBe(true)
      expect((await sh(A, 'echo again')).out).toBe('again')
    })
  })

  describe('files', () => {
    const reading =
      ({ ask }: Usual) =>
      (path: string, offset = 0, max = 10_000) =>
        ask('read_file', { project: A, path, offset, max })

    test('write and read, with the folders it needs, by any way to say the path', async (p) => {
      const { t, sh, write } = p
      const read = reading(p)
      expect((await write('src/深/a.txt', '一二三')).value).toEqual({ path: '~/src/深/a.txt', size: 9 })
      expect((await sh(A, 'cat ~/src/深/a.txt')).out).toBe('一二三')
      for (const p of [
        'src/深/a.txt',
        '~/src/深/a.txt',
        join(t.config.workspaces, A, 'src/深/a.txt'),
        './src/../src/深/a.txt',
      ]) {
        expect((await read(p)).body.toString()).toBe('一二三')
      }
      const part = await read('src/深/a.txt', 3, 3)
      expect([part.value.size, part.body.subarray(0, 3).toString()]).toEqual([9, '二'])
      await sh(A, 'printf "#!/bin/sh\\necho ran" > run.sh; chmod 755 run.sh')
      await write('run.sh', '#!/bin/sh\necho ran again')
      expect((await sh(A, './run.sh')).out).toBe('ran again')
    })

    test('nothing outside the folder, not by dots, by links or by links to links', async (p) => {
      const { t, ask, sh, write } = p
      const read = reading(p)
      await sh(B, 'echo secret > s.txt')
      const theirs = join(t.config.workspaces, B)
      await sh(
        A,
        `ln -sf ${theirs}/s.txt l1; ln -sfn ${theirs} l2; ln -sf /etc/passwd l3; ln -sfn / l4; ln -sf l3 l5; ln -sfn .. l6`,
      )
      const paths = [
        `${theirs}/s.txt`,
        `../${B}/s.txt`,
        'l1',
        'l2/s.txt',
        '/etc/passwd',
        'l3',
        'l4/etc/passwd',
        'l5',
        `l6/${B}/s.txt`,
      ]
      for (const p of paths) {
        expect([p, await failure(read(p))]).not.toEqual([p, 'ok'])
        expect([p, await failure(ask('take_start', { project: A, path: p }))]).not.toEqual([p, 'ok'])
        expect([p, await failure(write(p, 'mine'))]).not.toEqual([p, 'ok'])
      }
      expect((await sh(B, 'cat s.txt')).out).toBe('secret')
      expect(await failure(read('l3'))).toBe('outside')
    })

    test('no pipes, devices or folders, and no waiting for them', async (p) => {
      const { sh, write } = p
      const read = reading(p)
      await sh(A, 'rm -f p; mkfifo p; mkdir -p d; ln -sf /dev/zero z')
      expect(await failure(read('p'))).toBe('not_a_file')
      expect(await failure(read('d'))).toBe('not_a_file')
      expect(await failure(write('p', 'x'))).toBe('not_a_file')
      expect(await failure(write('d', 'x'))).toBe('not_a_file')
      expect(await failure(read('z'))).toBe('outside')
      expect(await failure(read('/dev/zero'))).toBe('outside')
      expect(await failure(read('missing'))).toBe('no_file')
    })

    test('a large file goes in and out in pieces, whole or not at all', async ({ ask, sh }) => {
      const bytes = Buffer.alloc(5 * 1024 * 1024 + 17, 'aina')
      const { value } = await ask('put_start', { project: A, path: 'files/big.bin', size: bytes.length })
      for (let at = 0; at < bytes.length; at += 1024 * 1024)
        await ask('put_piece', value, bytes.subarray(at, at + 1024 * 1024))
      expect((await ask('put_end', value)).value).toEqual({ path: '~/files/big.bin' })

      const taken = await ask('take_start', { project: A, path: 'files/big.bin' })
      expect(taken.value).toMatchObject({ size: bytes.length, path: '~/files/big.bin' })
      const pieces: Buffer[] = []
      for (let last = false; !last; ) {
        const piece = await ask('take_piece', { transfer: taken.value.transfer })
        pieces.push(piece.body)
        last = piece.value.last
      }
      expect(Buffer.concat(pieces).equals(bytes)).toBe(true)

      const cut = await ask('put_start', { project: A, path: 'files/big.bin', size: bytes.length })
      await ask('put_piece', cut.value, Buffer.from('half'))
      expect(await failure(ask('put_end', cut.value))).not.toBe('ok')
      expect((await sh(A, 'wc -c < files/big.bin; ls -A files')).out.split(/\s+/)).toEqual([
        String(bytes.length),
        'big.bin',
      ])
    })
  })

  test('a shell a person types in: size, Chinese, Ctrl+C, and its end', async ({ ask, until, ended }) => {
    const { value: shell } = await ask('shell', {
      project: A,
      ...someone,
      cols: 100,
      rows: 30,
      rules: none,
      rulesAt: 0,
    })
    const at = { project: A, id: shell.id }
    const type = (s: string) => ask('input', at, Buffer.from(s))
    await type('stty size; echo 中文 $((6*7))\n')
    expect(strip(await until(A, shell.id, '中文 42'))).toContain('30 100')
    await ask('resize', { ...at, cols: 120, rows: 40 })
    await type('stty size\n')
    await until(A, shell.id, '40 120')
    await type('sleep 30\n')
    await Bun.sleep(200)
    await type('\x03')
    await type('echo done $?\n')
    await until(A, shell.id, 'done 130')
    await type('exit 4\n')
    expect((await ended(A, shell.id)).end).toMatchObject({ code: 4, why: 'exited' })
    expect(await failure(type('x'))).toBe('ended')

    const { value: second } = await ask('shell', {
      project: A,
      ...someone,
      cols: 80,
      rows: 24,
      rules: none,
      rulesAt: 0,
    })
    const stopped = await ask('stop', { project: A, id: second.id })
    expect(stopped.value.end).toMatchObject({ why: 'stopped' })
  })

  test('says when there is more to read, and keeps the beginning and the end of a flood', async ({
    t,
    ask,
    begin,
    ended,
  }) => {
    const id = await begin(A, 'echo first; yes aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa | head -c 9000000; echo; echo last')
    const { written } = await ended(A, id)
    expect(written).toBe(9_000_000 + 'first\n\nlast\n'.length)
    const head = await ask('output', { project: A, id, from: 0, max: 10_000_000 })
    expect(head.body.toString().startsWith('first\n')).toBe(true)
    const tail = await ask('output', { project: A, id, from: head.body.length, max: 10_000_000 })
    expect(tail.body.toString().endsWith('last\n')).toBe(true)
    expect(head.body.length + tail.body.length).toBeLessThan(1_400_000)
    expect(tail.value.from).toBeGreaterThan(head.body.length)
    expect(t.events.some((e) => e.event === 'output' && e.value.id === id)).toBe(true)
  })

  test('deletes the folders of projects that are gone, and nothing else', async ({ t, ask, sh }) => {
    for (const project of [A, B, D]) await sh(project, 'true')
    await sh(C, 'echo x > x; sleep 0')
    const { value } = await ask('keep', { projects: [A, B, D] })
    expect(value.deleted).toBe(1)
    expect(
      readdirSync(t.config.workspaces)
        .filter((n) => n.startsWith('prj_'))
        .sort(),
    ).toEqual([A, B, D])
  })
})

// Linux counts a user's processes on the whole machine, so those of another container count too.
const given = { processes: () => 100, timeZone: null }

const stuck = `Bun.serve({ hostname: '127.0.0.1', port: Number(process.env.AINA_DEV_PORT), idleTimeout: 60,
  fetch: async (r) => { if (r.url.endsWith('/stuck')) await Bun.sleep(60_000); return new Response('here') } })
  console.log('serving')`
async function serving(dev: NonNullable<HostConfig['dev']>) {
  const t = await started({ dev })
  const { begin, until } = toolsFor(t.link)
  await t.link.ask('write_file', { project: A, path: 's.ts' }, Buffer.from(stuck))
  await until(A, await begin(A, 'bun s.ts'), 'serving')
  let n = 0
  const get = (path: string, id = String(++n)) => t.link.ask('dev_get', { project: A, id, path, accept: '*/*' })
  return {
    t,
    get,
    async took(answer: Promise<unknown>) {
      const began = performance.now()
      await answer
      return performance.now() - began
    },
  }
}

describe.skipIf(!able)('answers of a server an app is developed with', () => {
  testOfItsOwn('one nobody waits for any more gives its place up at once', async () => {
    const { t, get, took } = await serving({ atOnce: 1, asideMs: 20_000 })
    const [first, second] = [failure(get('/stuck', 'one')), failure(get('/stuck', 'two'))]
    const third = took(get('/quick'))
    await Bun.sleep(200)
    for (const id of ['two', 'one']) await t.link.ask('dev_drop', { project: A, id })
    expect(await third).toBeLessThan(3000)
    expect([await first, await second]).toEqual(['no_server', 'no_server'])
    await t.stop()
  })
})

// Looked at more often than usual, so that nothing here has to last for seconds.
const quickly = { kept: 3, lookMs: 200 }

describe.skipIf(!able)('limits', () => {
  const startLimited = (limits: Partial<Limits>) => started({ limits, ...quickly })

  testOfItsOwn('time, commands at once, and how many ended ones are kept', async () => {
    const t = await startLimited({ commands: 2 })
    const { sh, begin, ended } = toolsFor(t.link)
    const slow = await begin(A, 'sleep 60', none, 0.01)
    const second = await begin(A, 'sleep 60')
    expect(await failure(begin(A, 'true'))).toBe('busy')
    expect((await ended(A, slow)).end).toMatchObject({ why: 'timeout', code: null })
    await t.link.ask('stop', { project: A, id: second })
    const last = await sh(A, 'echo 1')
    for (let i = 0; i < 4; i++) await sh(A, 'echo 2')
    expect(await failure(t.link.ask('wait', { project: A, id: last.id, ms: 0 }))).toBe('unknown_command')
    expect((await t.link.ask('list', { project: A })).value.commands.length).toBe(3)
    await t.stop()
  })

  testOfItsOwn(
    'memory: the command that uses most is stopped, the other goes on',
    async () => {
      const t = await startLimited({ memoryMb: 300 })
      const { begin, ended } = toolsFor(t.link)
      const calm = await begin(A, 'sleep 60')
      const greedy = await begin(
        A,
        `python3 -c 'import time; b=bytearray(500_000_000); b[::4096]=b"x"*len(b[::4096]); time.sleep(60)'`,
      )
      expect((await ended(A, greedy)).end?.why).toBe('memory')
      expect((await t.link.ask('wait', { project: A, id: calm, ms: 0 })).value.end).toBeNull()
      await t.stop()
    },
    60_000,
  )

  testOfItsOwn(
    'told of a lower limit, what runs keeps the one it started with; a higher one holds at once',
    async () => {
      const t = await started(quickly)
      const { begin, ended } = toolsFor(t.link)
      const tell = (set: Record<string, string>) => t.link.ask('configure', { set, origins: '' })
      await tell({ 'terminal.commands': '2', 'terminal.memory_mb': '1024' })
      const greedy = await begin(
        A,
        `python3 -c 'import time; b=bytearray(500_000_000); b[::4096]=b"x"*len(b[::4096]); time.sleep(1.2)'`,
      )
      await tell({ 'terminal.commands': '1', 'terminal.memory_mb': '128' })
      expect(await failure(begin(A, 'true'))).toBe('busy')
      expect((await ended(A, greedy)).end).toMatchObject({ why: 'exited', code: 0 })
      await tell({ 'terminal.commands': '3' })
      const both = [await begin(A, 'sleep 60'), await begin(A, 'sleep 60')]
      expect(both.length).toBe(2)
      await t.stop()
    },
    60_000,
  )

  /** Leaves its command and its session, and does `work` on its own once there is a file `go`. */
  const stray = (work: string) => `python3 -c 'import os,time
if os.fork()==0:
  os.setsid()
  if os.fork()==0:
    print("stray=%d" % os.getpid(), flush=True)
    while not os.path.exists("go"): time.sleep(.05)
    ${work}
  time.sleep(.8)
time.sleep(1.2)'`
  const strayOf = async (t: Awaited<ReturnType<typeof started>>, project: string, work: string) => {
    const { sh, begin, until, ended } = toolsFor(t.link)
    const id = await begin(project, stray(work))
    const pid = Number((await until(project, id, 'stray=')).match(/stray=(\d+)/)?.[1])
    await ended(project, id)
    expect(alive(pid)).toBe(true)
    await sh(project, 'touch go')
    return pid
  }
  const gone = async (pid: number) => {
    for (let i = 0; i < 400 && alive(pid); i++) await Bun.sleep(50)
    return !alive(pid)
  }

  // host-counts.test.ts ends a command that fills the disk, and `memory` above one that takes too much of it.
  beforeReleaseOfItsOwn(
    'disk and memory: what left its command is ended too',
    async () => {
      const t = await startLimited({ diskMb: 50, memoryMb: 300 })
      const [writer, greedy] = await Promise.all([
        strayOf(t, A, '[(open("f%d" % i, "wb").write(os.urandom(4_000_000)), time.sleep(.05)) for i in range(600)]'),
        strayOf(t, B, 'b=bytearray(500_000_000); b[::4096]=b"x"*len(b[::4096]); time.sleep(60)'),
      ])
      expect(await Promise.all([gone(writer), gone(greedy)])).toEqual([true, true])
      expect(readdirSync(join(t.config.workspaces, A)).length).toBeLessThan(300)
      await t.stop()
    },
    60_000,
  )

  testOfItsOwn(
    'a project nobody uses is closed; a running command or someone watching keeps it',
    async () => {
      const t = await startLimited({ idleMinutes: 0.01 })
      const { begin, ended, sh } = toolsFor(t.link)
      const { value: shell } = await t.link.ask('shell', {
        project: A,
        ...someone,
        cols: 80,
        rows: 24,
        rules: none,
        rulesAt: 0,
      })
      await t.link.ask('watched', { projects: [A] })
      const id = await begin(B, 'sleep 1.2; echo whole')
      // Longer than the time allowed and a look or two.
      await Bun.sleep(1_000)
      expect((await t.link.ask('wait', { project: A, id: shell.id, ms: 0 })).value.end).toBeNull()
      await t.link.ask('watched', { projects: [] })
      expect((await ended(A, shell.id)).end?.why).toBe('idle')
      expect((await ended(B, id)).end?.why).toBe('exited')
      expect((await sh(A, 'echo back')).out).toBe('back')
      await t.stop()
    },
    60_000,
  )

  testOfItsOwn('when aina goes, everything it had started goes, and what was written can still be read', async () => {
    const t = await startLimited({})
    const { begin, until } = toolsFor(t.link)
    const id = await begin(A, 'sleep 60 & echo pid=$!; wait')
    const pid = Number((await until(A, id, 'pid=')).match(/pid=(\d+)/)?.[1])
    await t.link.stop()
    for (let i = 0; i < 100 && alive(pid); i++) await Bun.sleep(50)
    expect(alive(pid)).toBe(false)
    const again = createLink(
      { socket: t.config.socket, ownSocket: '', workspaces: '', told: () => ({ set: {}, origins: '' }), env: {} },
      () => undefined,
    )
    const { value } = await again.ask('wait', { project: A, id, ms: 5_000 })
    expect(value.end?.why).toBe('lost')
    expect((await again.ask('output', { project: A, id, from: 0, max: 100 })).body.toString()).toContain('pid=')
    await again.stop()
    await t.stop()
  })
})

testOfItsOwn('refuses names that are not a project', async () => {
  if (!able) return
  const t = await started()
  const run = (project: string): Promise<{ value: Requests['run']['out'] }> =>
    t.link.ask('run', { project, text: 'true', ...someone, minutes: null, rules: none, rulesAt: 0 })
  for (const bad of ['..', '../x', 'prj_x', `${A}/..`, '']) expect(await failure(run(bad))).toBe('internal')
  await t.stop()
})

testOfItsOwn('says what a working folder takes without opening the project or making anything', async () => {
  if (!able) return
  const t = await started()
  const size = async (project: string) => (await t.link.ask('folder_size', { project })).value.bytes
  const at = (project: string) => join(t.config.workspaces, project)
  // Never opened: put there as a copy from elsewhere would be.
  mkdirSync(at(A), { recursive: true, mode: 0o700 })
  writeFileSync(join(at(A), 'f'), crypto.getRandomValues(new Uint8Array(65536)))
  const before = lstatSync(at(A))
  expect(await size(A)).toBeGreaterThanOrEqual(65536)
  // Opening would give the folder to the project's user on Linux, and a .tmp of its own on either.
  expect(readdirSync(at(A))).toEqual(['f'])
  expect(lstatSync(at(A)).uid).toBe(before.uid)
  expect(await size(B)).toBe(0)
  expect(existsSync(at(B))).toBe(false)
  // Once opened it is the project user's own, closed to everyone else.
  await toolsFor(t.link).sh(C, 'head -c 200000 /dev/urandom > big')
  expect(await size(C)).toBeGreaterThanOrEqual(200000)
  for (const bad of ['..', '../x', 'prj_x', `${A}/..`, '']) expect(await failure(size(bad))).toBe('internal')
  await t.stop()
})

// From here on one at a time: how soon something is answered, and what is the whole machine's.

describe.skipIf(!able)('with nothing beside it', () => {
  timed('one that says too much is hung up on, and nobody else waits for it', async (p) => {
    const { t, ask, sh } = p
    const { serve, stop } = inDevelopment(p)
    await sh(B, 'true')
    await serve(
      A,
      `fetch: (r, s) => s.upgrade(r) ? undefined : new Response('no'), websocket: { backpressureLimit: 1 << 30,
      open(ws) { setInterval(() => { while (ws.readyState === 1 && ws.getBufferedAmount() < 4e6) ws.send('x'.repeat(2e5)) }, 1) } }`,
    )
    const flood = ['f1', 'f2', 'f3', 'f4', 'f5']
    for (const socket of flood) await ask('dev_open', { project: A, socket, path: '/', protocol: 'vite-hmr' })
    const began = performance.now()
    await ask('list', { project: B })
    expect(performance.now() - began).toBeLessThan(1000)
    const said = (socket: string) =>
      t.events.flatMap((e) => (e.event === 'dev_said' && e.value.socket === socket ? [e.value.data.length] : []))
    const gone = () => flood.filter((f) => t.events.some((e) => e.event === 'dev_gone' && e.value.socket === f))
    for (let i = 0; i < 200 && gone().length < 5; i++) await Bun.sleep(25)
    expect(gone()).toEqual(flood)
    for (const f of flood) expect(said(f).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1 << 20)
    await stop(A)
  })

  bunTest('so many are asked for at once, and one that is stuck does not keep the rest waiting', async () => {
    const { t, get, took } = await serving({ atOnce: 2, asideMs: 300, inAll: 5, answerMs: 1200 })
    const began = performance.now()
    const held = [failure(get('/stuck')), failure(get('/stuck'))]
    const third = await took(get('/quick'))
    expect([third > 200, third < 1100]).toEqual([true, true])
    const more = Array.from({ length: 4 }, () => failure(get('/stuck')))
    expect((await Promise.all(more)).filter((r) => r === 'busy')).toEqual(['busy'])
    expect(await Promise.all(held)).toEqual(['no_server', 'no_server'])
    expect(performance.now() - began).toBeGreaterThan(1100)
    await t.stop()
  })
})

describe.skipIf(!able || mac)('Linux', () => {
  const uidOf = (t: Awaited<ReturnType<typeof started>>, project: string) =>
    statSync(join(t.config.workspaces, project)).uid

  bunTest(
    'a fork bomb stays inside its own limit and goes at once',
    async () => {
      const t = await started({ limits: { processes: 100 }, ...quickly })
      const { begin, sh } = toolsFor(t.link)
      const id = await begin(A, ':(){ :|:& };:; sleep 30')
      await Bun.sleep(1_500)
      const mine = new RegExp(`^Uid:\\s+${uidOf(t, A)}\\s`, 'm')
      const count = () =>
        readdirSync('/proc').filter(
          (p) =>
            /^\d+$/.test(p) && existsSync(`/proc/${p}/status`) && mine.test(readFileSync(`/proc/${p}/status`, 'utf8')),
        ).length
      expect(count()).toBeLessThanOrEqual(101)
      expect((await sh(B, 'echo fine')).out).toBe('fine')
      const from = performance.now()
      await t.link.ask('stop_project', { project: A })
      expect(count()).toBe(0)
      expect(performance.now() - from).toBeLessThan(3_000)
      expect((await t.link.ask('wait', { project: A, id, ms: 0 })).value.end).not.toBeNull()
      await t.stop()
    },
    60_000,
  )

  bunTest('the number of a deleted project is not given again', async () => {
    const t = await started()
    const { sh } = toolsFor(t.link)
    await sh(A, 'true')
    await sh(B, 'true')
    const last = uidOf(t, B)
    expect(last).toBe(uidOf(t, A) + 1)
    expect((await t.link.ask('keep', { projects: [A] })).value.deleted).toBe(1)
    await sh(C, 'true')
    expect(uidOf(t, C)).toBe(last + 1)
    await t.stop()
  })

  // The number aina has, then those of the folders of A and B as they are found. null: not there yet.
  bunTest.each([
    ['after PUID was one of theirs, and everything was given to it', 99, 20_000, 20_000],
    ['with aina itself started as one of theirs (--user)', 20_000, 20_000, 20_001],
    ['with aina as the very first of theirs, and no project yet', 20_000, null, null],
    ['after a backup was put back as files of aina', 1000, 1000, 1000],
    ['after a backup was put back in which both have the same number', 1000, 20_007, 20_007],
    ['with aina as a number above all of theirs', 1_000_000, 1_000_000, 1_000_000],
  ] as const)('two projects are never one user, nor is one of them aina: %s', async (_, aina, ofA, ofB) => {
    const t = await started({}, (workspaces) => {
      mkdirSync(workspaces)
      for (const [project, uid] of [[A, ofA] as const, [B, ofB] as const]) {
        if (uid === null) continue
        const home = join(workspaces, project)
        mkdirSync(join(home, 'in'), { recursive: true })
        writeFileSync(join(home, 'in/old.txt'), `old of ${project}`)
        for (const path of ['', 'in', 'in/old.txt']) {
          chownSync(join(home, path), uid, uid)
          chmodSync(join(home, path), path.endsWith('txt') ? 0o600 : 0o700)
        }
      }
      chownSync(workspaces, aina, aina)
    })
    const { sh } = toolsFor(t.link)
    // Also before anyone uses the second: nothing would have looked at its folder yet.
    const other = join(t.config.workspaces, B)
    if (ofB !== null) expect((await sh(A, `cat ${other}/in/old.txt`)).code).not.toBe(0)
    for (const [me, them] of [[A, B] as const, [B, A] as const]) {
      const mine = await sh(
        me,
        `echo mine > new.txt; echo x >> ${ofA === null ? 'new' : 'in/old'}.txt && echo ok; id -u`,
      )
      expect(mine.out).toMatch(/^ok\n2\d{4}$/)
      const theirs = await sh(them, `cat ${join(t.config.workspaces, me)}/new.txt; ls ${join(t.config.workspaces, me)}`)
      expect(theirs.out).not.toContain('mine')
      expect(theirs.code).not.toBe(0)
    }
    expect(new Set([aina, uidOf(t, A), uidOf(t, B)]).size).toBe(3)
    await t.stop()
  })

  bunTest('a project keeps its number when nothing is wrong with it', async () => {
    const t = await started({}, (workspaces) => {
      mkdirSync(join(workspaces, A), { recursive: true })
      chownSync(join(workspaces, A), 20_005, 20_005)
    })
    await toolsFor(t.link).sh(A, 'true')
    await toolsFor(t.link).sh(B, 'true')
    expect([uidOf(t, A), uidOf(t, B)]).toEqual([20_005, 20_006])
    await t.stop()
  })

  const parts = async () => {
    const dir = mkdtempSync(join(process.env.AINA_TERMINAL_TEST ?? '', 'aina-linux-'))
    chmodSync(dir, 0o711)
    const found = findTools()
    if ('missing' in found) throw new Error(found.missing)
    const logged: string[] = []
    const make = (tools: Partial<Tools>, self: string[] = []) =>
      createLinux({
        ...{ workspaces: join(dir, 'w'), runtime: join(dir, 'r'), kit: null, self },
        ...{ log: (m: string) => logged.push(m), tools: { ...found, ...tools } },
      })
    const stand = (name: string, text: string) => {
      writeFileSync(join(dir, name), `#!/bin/bash\n${text}\n`, { mode: 0o755 })
      return join(dir, name)
    }
    return { dir, found, logged, make, stand }
  }

  bunTest('the check finds out when one of the locks does not lock', async () => {
    const { dir, found, make, stand } = await parts()
    expect(await make({}).check()).toBeNull()
    const without = (tool: string, word: string) =>
      stand(word, `a=(); for x in "$@"; do [ "$x" = ${word} ] || a+=("$x"); done; exec ${tool} "\${a[@]}"`)
    // Everything goes well and projects still are in the program's own network.
    const shared = { unshare: without(found.unshare, '--net'), ip: '/bin/true' }
    expect(await make(shared).check()).toMatchObject({ problem: 'no_network' })
    expect(await make({ ip: '/bin/true' }).check()).toMatchObject({ problem: 'no_network' })
    const nobody = stand('same', 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"')
    expect(await make({ setpriv: nobody }).check()).toMatchObject({ problem: 'no_users' })
    // The right user for everything but reading a file.
    const asRoot = stand('cat', `case "$*" in *cat*) exec ${nobody} "$@";; esac; exec ${found.setpriv} "$@"`)
    const files = { problem: 'not_apart', detail: "another project's files" } as const
    expect(await make({ setpriv: asRoot }).check()).toEqual(files)
    const unreadable = stand('no-cat', `case "$*" in *cat*) echo no >&2; exit 1;; esac; exec ${found.setpriv} "$@"`)
    const own = { problem: 'not_apart', detail: "a project's own files: no" } as const
    expect(await make({ setpriv: unreadable }).check()).toEqual(own)
    rmSync(dir, { recursive: true, force: true })
  })

  bunTest('a project whose network could not be started again gets one the next time', async () => {
    const { dir, make, stand } = await parts()
    const broken = join(dir, 'broken')
    const bridge = stand('bridge', `if [ -e ${broken} ]; then echo no >&2; exit 1; fi; echo up; exec sleep 60`)
    const sandbox = make({}, [bridge])
    expect(await sandbox.check()).toBeNull()
    const place = await sandbox.open(
      A,
      {
        policy: { byName: () => 'not_listed', byAddress: async () => 'not_listed', trusts: () => false },
      },
      given,
    )
    const enter = () =>
      place.enter(['/bin/true'], { cwd: place.home, env: {} }).then(
        () => 'in',
        () => 'out',
      )
    const keepers = () => place.processes().map((p) => p.pid)
    const first = place.keeper() ?? 0
    expect([await enter(), keepers()]).toEqual(['in', [first]])
    writeFileSync(broken, '')
    process.kill(first, 'SIGKILL')
    await Bun.sleep(200)
    expect([await enter(), keepers()]).toEqual(['out', []])
    rmSync(broken)
    // Together: they share one new network.
    expect(await Promise.all([enter(), enter(), enter()])).toEqual(['in', 'in', 'in'])
    const again = place.keeper() ?? 0
    expect(again).not.toBe(first)
    expect(keepers()).toEqual([again])
    await place.close()
    rmSync(dir, { recursive: true, force: true })
  })

  bunTest('a folder stays while something of the project still runs, and that is written down', async () => {
    const { dir, found, logged, make } = await parts()
    const folder = join(dir, 'w', A)
    mkdirSync(folder, { recursive: true })
    chownSync(folder, 25_000, 25_000)
    const left = Bun.spawn([found.setpriv, '--reuid', '25000', '--clear-groups', 'sleep', '60'])
    await Bun.sleep(200)
    // Its `kill` does nothing.
    expect(await make({ sh: '/bin/true' }).remove(A)).toBe(false)
    expect(existsSync(folder)).toBe(true)
    expect(logged).toEqual([expect.stringContaining(String(left.pid))])
    expect(await make({}).remove(A)).toBe(true)
    expect([existsSync(folder), alive(left.pid)]).toEqual([false, false])
    rmSync(dir, { recursive: true, force: true })
  })
})

describe.skipIf(!mac)('a Mac', () => {
  const services = ['com.apple.pasteboard', 'com.apple.coreservices', 'com.apple.CoreServices', 'com.apple.lsd']
  const open = `(allow mach-lookup ${services.map((n) => `(global-name-prefix "${n}")`).join(' ')})(allow mach-lookup)`
  const without = (tool: string) => `(deny process-exec (literal "/usr/bin/${tool}"))`

  bunTest.each([
    ['closed', '', null],
    ['only reading works', open + without('pbcopy'), 'clipboard, read'],
    ['only writing works', open + without('pbpaste'), 'clipboard, write'],
  ])('the check tries both ways of the clipboard: %s', async (_, moreRules, detail) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aina-mac-')))
    const places = { workspaces: join(dir, 'w'), runtime: join(dir, 'r'), kit: null, log: () => undefined }
    const problem = await createMacos({ ...places, moreRules }).check()
    expect(problem).toEqual(detail === null ? null : { problem: 'not_apart', detail })
    rmSync(dir, { recursive: true, force: true })
  })

  bunTest('the check says which files can be read that should not', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aina-mac-')))
    const places = { workspaces: join(dir, 'w'), runtime: join(dir, 'r'), kit: null, log: () => undefined }
    const reading = (path: string) =>
      createMacos({ ...places, moreRules: `(allow file-read* (subpath "${path}"))` }).check()
    expect(await reading(dir)).toEqual({ problem: 'not_apart', detail: "another project's files" })
    expect(await reading(homedir())).toEqual({ problem: 'not_apart', detail: 'the home folder' })
    rmSync(dir, { recursive: true, force: true })
  })
})
