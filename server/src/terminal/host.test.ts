/**
 * The terminal program for real: commands, files, limits and the way out, on whatever this machine
 * offers. A Mac uses `sandbox-exec`. Linux needs root and the capabilities in compose.yaml, so there it
 * runs in the container (see decision 16); as anyone else these tests are skipped.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OpenedAddress } from '../core/reach'
import { ProgramFailure } from '../programs/wire'
import { hostConfig } from './config'
import { type HostConfig, startHost } from './host'
import { createLink, type Link } from './link'
import { createLinux } from './linux'
import { createMacos } from './macos'
import type { CommandInfo, Requests, Rules, TerminalEvent } from './protocol'

const mac = process.platform === 'darwin'
const able = mac || (process.platform === 'linux' && process.getuid?.() === 0 && !!process.env.AINA_TERMINAL_TEST)

const idOf = (n: number) => `prj_${String(n).padStart(26, '0')}`
const [A, B, C] = [idOf(1), idOf(2), idOf(3)]
const none: Rules = { sites: [], opened: [] }
const strip = (s: string) => Bun.stripANSI(s).replaceAll('\r', '')

async function started(over: Partial<HostConfig> = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aina-terminal-test-')))
  // Passed through by the projects' users, as /data is.
  if (!mac) chmodSync(dir, 0o711)
  const config: HostConfig = {
    ...hostConfig(
      { AINA_ORIGIN: 'http://aina.test:3000' },
      {
        workspaces: join(dir, 'workspaces'),
        socket: join(dir, 's.sock'),
        self: [process.execPath, join(import.meta.dir, 'main.ts')],
      },
    ),
    runtime: join(dir, 'run'),
    minFreeMb: 1,
    ...over,
  }
  const places = { ...config, processes: config.limits.processes, log: console.error }
  const host = await startHost(config, mac ? createMacos(places) : createLinux(places))
  const events: TerminalEvent[] = []
  const link = createLink({ socket: config.socket, ownSocket: '', workspaces: '', origins: '', env: {} }, (e) =>
    events.push(e),
  )
  return {
    host,
    link,
    events,
    config,
    dir,
    async stop() {
      await link.stop()
      await host.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

const failure = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof ProgramFailure ? e.code : String(e)),
  )

function toolsFor(link: Link) {
  const outputOf = async (project: string, id: string, from = 0) =>
    (await link.ask('output', { project, id, from, max: 2_000_000 })).body.toString()
  const ended = async (project: string, id: string): Promise<CommandInfo> => {
    const { value } = await link.ask('wait', { project, id, ms: 30_000 })
    return value
  }
  const begin = async (project: string, text: string, rules = none, minutes: number | null = null) =>
    (await link.ask('run', { project, text, tag: '', minutes, rules })).value.id
  /** Runs it to its end. */
  const sh = async (project: string, text: string, rules = none) => {
    const id = await begin(project, text, rules)
    const { end } = await ended(project, id)
    return { out: (await outputOf(project, id)).trim(), code: end?.code, why: end?.why, id }
  }
  const until = async (project: string, id: string, what: string) => {
    for (let i = 0; i < 200; i++) {
      const out = await outputOf(project, id)
      if (out.includes(what)) return out
      await Bun.sleep(25)
    }
    throw new Error(`never said ${what}: ${await outputOf(project, id)}`)
  }
  return { outputOf, ended, begin, sh, until }
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe.skipIf(!able)('the terminal program', () => {
  let t: Awaited<ReturnType<typeof started>>
  let ask: Link['ask']
  let sh: ReturnType<typeof toolsFor>['sh']
  let begin: ReturnType<typeof toolsFor>['begin']
  let until: ReturnType<typeof toolsFor>['until']
  let ended: ReturnType<typeof toolsFor>['ended']
  const site = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (r) => new Response(`site ${new URL(r.url).pathname}`),
  })
  const other = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('REACHED') })

  beforeAll(async () => {
    t = await started({ resolve: async (h) => (h.endsWith('.nowhere') ? [] : ['127.0.0.1']), mayOpen: () => true })
    ask = t.link.ask
    ;({ sh, begin, until, ended } = toolsFor(t.link))
  })
  afterAll(async () => {
    await t?.stop()
    site.stop(true)
    other.stop(true)
  })

  test('passes its own check here', async () => {
    const { value } = await ask('hello', {})
    expect(value).toMatchObject({ kind: mac ? 'macos' : 'linux', problem: null })
  })

  test('runs a command in the project’s folder and keeps its files, its output and how it ended', async () => {
    const r = await sh(A, 'pwd; echo 你好 > a.txt; echo err >&2; exit 3')
    expect(r).toMatchObject({ code: 3, why: 'exited' })
    expect(r.out).toBe(`${join(t.config.workspaces, A)}\nerr`)
    expect((await sh(A, 'cat a.txt; test -w ~ && echo writable')).out).toBe('你好\nwritable')
    const { value } = await ask('list', { project: A })
    expect(value.commands.map((c) => c.text)).toEqual([expect.stringContaining('pwd'), expect.stringContaining('cat')])
  })

  test('the tools agents need are there', async () => {
    const r = await sh(
      A,
      'cd "$(mktemp -d)" && git init -q r && cd r && echo 1 > f && git add f && git -c user.name=a -c user.email=a@b commit -qm x && git log --format=%s && bun -e "console.log(6*7)" && python3 -c "print(2)"',
    )
    expect(r.out.split('\n').slice(-3)).toEqual(['x', '42', '2'])
  })

  describe('apart', () => {
    test('one project can neither read, list, write nor signal another', async () => {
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
      if (!mac) tries.push(`cat /proc/${pid}/environ`, `ls /proc/${pid}/cwd/`, `ls /proc/${pid}/root/`)
      for (const what of tries) expect([what, (await sh(A, what)).code]).not.toEqual([what, 0])
      expect(alive(Number(pid))).toBe(true)
      await ask('stop', { project: B, id: running })
    })

    test('nothing of the machine: no home, no data of Aina, no system files, no more rights', async () => {
      const secret = join(t.dir, 'aina.db')
      writeFileSync(secret, 'secret', { mode: mac ? 0o644 : 0o600 })
      const tries = [
        `cat ${secret}`,
        `cat ${t.config.socket}`,
        'echo x > /etc/aina-test',
        'touch /tmp/aina-test',
        'sudo -n true',
      ]
      if (mac) tries.push(`ls ${homedir()}`, `ls ${homedir()}/.ssh`)
      else
        tries.push(
          'mount -t tmpfs x /mnt',
          'unshare -Urm mount -t tmpfs x /mnt',
          'setpriv --reuid 0 id',
          'cat /proc/1/environ',
          'nsenter --net=/proc/1/ns/net true',
        )
      for (const what of tries) expect([what, (await sh(A, what)).code]).not.toEqual([what, 0])
    })

    test.if(mac)(
      'no way to other programs of this Mac: AppleScript, the clipboard, open, launchctl',
      async () => {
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

    test('the texts of commands do not show in the list of processes', async () => {
      const word = crypto.randomUUID()
      const id = await begin(B, `sleep 20 # ${word}`)
      await Bun.sleep(300)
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
    const seen = () => t.events.flatMap((e) => (e.event === 'refused' ? [e.value] : []))

    test('nothing by default, not even a name is looked up, and the refusal says whom to ask', async () => {
      const r = await sh(A, get('http://example.test/'))
      expect(r.out).toContain('example.test')
      expect(r.out).toContain('專案擁有者')
      expect(seen()).toContainEqual({ project: A, host: 'example.test', port: 80, why: 'not_listed' })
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

    test('an opened address, only for the project that has it, only on its port, until it is closed', async () => {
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

    test('taking an address back cuts what is connected', async () => {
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
      await ask('rules', { project: A, rules: none })
      expect((await ended(A, id)).end?.code).not.toBe(0)
      await slow.stop(true)
    })

    test.if(!mac)('a server one command starts is there for the next, and for no other project', async () => {
      const id = await begin(A, 'echo from-a > index.html; exec python3 -m http.server 8123 --bind 127.0.0.1')
      await Bun.sleep(700)
      expect((await sh(A, 'curl -s http://127.0.0.1:8123/index.html')).out).toBe('from-a')
      expect((await sh(B, 'curl -s --max-time 3 http://127.0.0.1:8123/index.html')).out).toBe('')
      await ask('stop', { project: A, id })
    })
  })

  describe('ending', () => {
    test('stopping takes what the command started with it, also what ignores the first signal', async () => {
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

    test('what a command leaves running ends with it', async () => {
      const r = await sh(A, 'sleep 60 & echo $!')
      expect(alive(Number(r.out))).toBe(false)
    })

    test('stopping the project also ends what left its command', async () => {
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
    const read = (path: string, offset = 0, max = 10_000) => ask('read_file', { project: A, path, offset, max })
    const write = (path: string, body: string) => ask('write_file', { project: A, path }, Buffer.from(body))

    test('write and read, with the folders it needs, by any way to say the path', async () => {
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

    test('nothing outside the folder, not by dots, by links or by links to links', async () => {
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

    test('no pipes, devices or folders, and no waiting for them', async () => {
      await sh(A, 'rm -f p; mkfifo p; mkdir -p d; ln -sf /dev/zero z')
      expect(await failure(read('p'))).toBe('not_a_file')
      expect(await failure(read('d'))).toBe('not_a_file')
      expect(await failure(write('p', 'x'))).toBe('not_a_file')
      expect(await failure(write('d', 'x'))).toBe('not_a_file')
      expect(await failure(read('z'))).toBe('outside')
      expect(await failure(read('/dev/zero'))).toBe('outside')
      expect(await failure(read('missing'))).toBe('no_file')
    })

    test('a large file goes in and out in pieces, whole or not at all', async () => {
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

  test('a shell a person types in: size, Chinese, Ctrl+C, and its end', async () => {
    const { value: shell } = await ask('shell', { project: A, tag: 'x', cols: 100, rows: 30, rules: none })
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

    const { value: second } = await ask('shell', { project: A, tag: 'x', cols: 80, rows: 24, rules: none })
    const stopped = await ask('stop', { project: A, id: second.id })
    expect(stopped.value.end).toMatchObject({ why: 'stopped' })
  })

  test('says when there is more to read, and keeps the beginning and the end of a flood', async () => {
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

  test('deletes the folders of projects that are gone, and nothing else', async () => {
    await sh(C, 'echo x > x; sleep 0')
    const { value } = await ask('keep', { projects: [A, B] })
    expect(value.deleted).toBe(1)
    expect(
      readdirSync(t.config.workspaces)
        .filter((n) => n.startsWith('prj_'))
        .sort(),
    ).toEqual([A, B])
  })
})

describe.skipIf(!able)('limits', () => {
  const limited = (limits: Partial<HostConfig['limits']>, over: Partial<HostConfig> = {}) =>
    started({
      ...over,
      limits: { ...hostConfig({}, { workspaces: '', socket: '', self: [] }).limits, ...limits },
      kept: 3,
    })

  test('time, commands at once, and how many ended ones are kept', async () => {
    const t = await limited({ commands: 2 })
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

  test('memory: the command that uses most is stopped, the other goes on', async () => {
    const t = await limited({ memoryMb: 300 })
    const { begin, ended } = toolsFor(t.link)
    const calm = await begin(A, 'sleep 60')
    const greedy = await begin(
      A,
      `python3 -c 'import time; b=bytearray(500_000_000); b[::4096]=b"x"*len(b[::4096]); time.sleep(60)'`,
    )
    expect((await ended(A, greedy)).end?.why).toBe('memory')
    expect((await t.link.ask('wait', { project: A, id: calm, ms: 0 })).value.end).toBeNull()
    await t.stop()
  }, 60_000)

  test('disk: what makes the folder grow past its limit is stopped, and cleaning up still works', async () => {
    const t = await limited({ diskMb: 50 })
    const { sh, begin, ended } = toolsFor(t.link)
    await sh(A, 'true')
    await Bun.sleep(2_500)
    const id = await begin(
      A,
      'for i in $(seq 1 600); do dd if=/dev/urandom of=f$i bs=1048576 count=4 2>/dev/null; sleep .02; done',
    )
    expect((await ended(A, id)).end?.why).toBe('disk')
    expect((await sh(A, 'rm -f f*; echo cleaned')).out).toBe('cleaned')
    await t.stop()
  }, 60_000)

  test('a project nobody uses is closed; a running command or someone watching keeps it', async () => {
    const t = await limited({ idleMinutes: 0.03 })
    const { begin, ended, sh } = toolsFor(t.link)
    const { value: shell } = await t.link.ask('shell', { project: A, tag: '', cols: 80, rows: 24, rules: none })
    await t.link.ask('watched', { projects: [A] })
    await Bun.sleep(3_500)
    expect((await t.link.ask('wait', { project: A, id: shell.id, ms: 0 })).value.end).toBeNull()
    await t.link.ask('watched', { projects: [] })
    expect((await ended(A, shell.id)).end?.why).toBe('idle')
    const id = await begin(B, 'sleep 5; echo whole')
    expect((await ended(B, id)).end?.why).toBe('exited')
    expect((await sh(A, 'echo back')).out).toBe('back')
    await t.stop()
  }, 60_000)

  test.if(!mac)(
    'a fork bomb stays inside its own limit and goes at once',
    async () => {
      const t = await limited({ processes: 100 })
      const { begin, sh } = toolsFor(t.link)
      const id = await begin(A, ':(){ :|:& };:; sleep 30')
      await Bun.sleep(1_500)
      const count = () =>
        readdirSync('/proc').filter(
          (p) =>
            /^\d+$/.test(p) &&
            existsSync(`/proc/${p}/status`) &&
            /^Uid:\s+20000\s/m.test(readFileSync(`/proc/${p}/status`, 'utf8')),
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

  test('when aina goes, everything it had started goes, and what was written can still be read', async () => {
    const t = await limited({})
    const { begin, until } = toolsFor(t.link)
    const id = await begin(A, 'sleep 60 & echo pid=$!; wait')
    const pid = Number((await until(A, id, 'pid=')).match(/pid=(\d+)/)?.[1])
    await t.link.stop()
    for (let i = 0; i < 100 && alive(pid); i++) await Bun.sleep(50)
    expect(alive(pid)).toBe(false)
    const again = createLink(
      { socket: t.config.socket, ownSocket: '', workspaces: '', origins: '', env: {} },
      () => undefined,
    )
    const { value } = await again.ask('wait', { project: A, id, ms: 5_000 })
    expect(value.end?.why).toBe('lost')
    expect((await again.ask('output', { project: A, id, from: 0, max: 100 })).body.toString()).toContain('pid=')
    await again.stop()
    await t.stop()
  })
})

test('refuses names that are not a project', async () => {
  if (!able) return
  const t = await started()
  const run = (project: string): Promise<{ value: Requests['run']['out'] }> =>
    t.link.ask('run', { project, text: 'true', tag: '', minutes: null, rules: none })
  for (const bad of ['..', '../x', 'prj_x', `${A}/..`, '']) expect(await failure(run(bad))).toBe('internal')
  await t.stop()
})
