/**
 * Starts the real images with the rights compose.yaml gives them and looks at what came of it.
 * `bun run --cwd server test:isolation` builds the images and runs this; without it these tests are skipped.
 * AINA_TEST_CONTAINERS is what their names start with: `<name>:aina`, `:browser`, `:terminal`, `:single`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { nothingTold, type Told } from '../programs/config'
import { filledIn, guideRuns, serviceOf, volumesOf } from './compose'
import { docker, rightsOf } from './docker'

const images = process.env.AINA_TEST_CONTAINERS
const platform = process.env.AINA_TEST_PLATFORM ? ['--platform', process.env.AINA_TEST_PLATFORM] : []
const imageOf = (name: string) => `${images}:${name}`
const id = `aina-isolation-${process.pid}`
/** Unraid's, so that nothing here works only because an image happens to use 1000. */
const owner = { PUID: '99', PGID: '100' }
const origin = 'http://aina.test:3000'

const envFlags = (env: Readonly<Record<string, string>>) => Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`])
/** What compose.yaml tells a service, once the person set who owns the files and where Aina is. */
const told = (name: string, more: Readonly<Record<string, string>> = {}) => {
  const set = { ...owner, AINA_ORIGIN: origin }
  const env = Object.entries(serviceOf(name).environment ?? {}).map(([k, v]) => [k, filledIn(v, set)] as const)
  return envFlags({ ...Object.fromEntries(env), ...more })
}
const rights = (name: string, without: string | null = null) => {
  const service = serviceOf(name)
  return rightsOf({
    ...service,
    ...(service.user ? { user: filledIn(service.user, owner) } : {}),
    ...(without ? { cap_add: (service.cap_add ?? []).filter((c) => c !== without) } : {}),
  })
}

const [containers, volumes, networks] = [new Set<string>(), new Set<string>(), new Set<string>()]
async function must(...args: string[]): Promise<string> {
  const { code, out } = await docker(args)
  if (code !== 0) throw new Error(`docker ${args.slice(0, 2).join(' ')}: ${out}`)
  return out
}
async function volume(name: string, ...flags: string[]) {
  volumes.add(`${id}-${name}`)
  await must('volume', 'create', ...flags, `${id}-${name}`)
  return `${id}-${name}`
}
/** As compose.yaml makes them: in memory, and nobody's until aina has started with them. */
const emptySocketVolume = (name: string) => {
  const { driver_opts } = volumesOf()['browser-socket'] as { driver_opts: Record<string, string> }
  return volume(name, ...Object.entries(driver_opts).flatMap(([k, v]) => ['--opt', `${k}=${v}`]))
}
async function start(name: string, image: string, ...given: (string | { command: string[] })[]) {
  const full = `${id}-${name}`
  containers.add(full)
  const flags = given.filter((f) => typeof f === 'string')
  const command = given.flatMap((f) => (typeof f === 'string' ? [] : f.command))
  await must('run', '-d', ...platform, '--name', full, ...flags, imageOf(image), ...command)
  return full
}
/**
 * One that aina's container has given to its owner and still holds: what is in memory goes with the last
 * container. The server itself is not in it, because a program answers only one aina.
 */
async function socketVolume(name: string, program: 'browser' | 'terminal') {
  const made = await emptySocketVolume(name)
  const holder = await start(`${name}-holder`, 'aina', '-v', `${made}:/run/aina-${program}`, ...told('aina'), {
    command: ['sh', '-c', 'echo holding; sleep 3600'],
  })
  await saysReady(holder, 'holding')
  return made
}
const drop = async (name: string) => {
  await docker(['rm', '-f', '-v', name])
  containers.delete(name)
}
const exec = (name: string, ...argv: string[]) => docker(['exec', name, ...argv])
const sh = (name: string, script: string) => exec(name, 'sh', '-c', script)

/** 'healthy', or how it ended. */
async function healthy(name: string): Promise<string> {
  for (const until = Date.now() + 120_000; Date.now() < until; await Bun.sleep(500)) {
    if ((await must('inspect', '-f', '{{.State.Running}}', name)) !== 'true')
      return `ended: ${await must('logs', name)}`
    const asked = await exec(name, 'bun', '-e', `process.exit((await fetch('http://127.0.0.1:3000/healthz')).ok?0:1)`)
    if (asked.code === 0) return 'healthy'
  }
  return `never: ${await must('logs', name)}`
}
async function saysReady(name: string, what: string): Promise<string> {
  for (const until = Date.now() + 60_000; Date.now() < until; await Bun.sleep(250)) {
    const said = await must('logs', name)
    if (said.includes(what)) return said
  }
  throw new Error(`${name} never said ${what}: ${await must('logs', name)}`)
}

/** Every process of a container that is not one of `docker exec`: who it is and what it may do. */
async function processes(name: string) {
  const script = `for p in /proc/[0-9]*; do [ -r $p/status ] && echo "$(tr '\\0' ' ' < $p/cmdline)|$(awk '/^(Uid|Gid|CapPrm|CapEff|NoNewPrivs|Seccomp):/{printf "%s%s ", $1, $2}' $p/status)"; done`
  const { out } = await sh(name, script)
  return out
    .split('\n')
    .map((line) => {
      const [command = '', status = ''] = line.split('|')
      const of = Object.fromEntries(
        status
          .trim()
          .split(' ')
          .map((s) => s.split(':')),
      )
      return {
        command,
        user: `${of.Uid}:${of.Gid}`,
        permitted: of.CapPrm,
        effective: of.CapEff,
        locked: of.NoNewPrivs,
        filter: of.Seccomp,
      }
    })
    .filter((p) => /(^|[ /])bun \S+\.(ts|js)/.test(p.command))
}
const noRights = {
  user: `${owner.PUID}:${owner.PGID}`,
  permitted: '0000000000000000',
  effective: '0000000000000000',
  locked: '1',
  filter: '2',
}
/** What is mounted besides the image itself and what every container has. */
const mounts = async (name: string) =>
  (await sh(name, `awk '{print $5}' /proc/self/mountinfo`)).out
    .split('\n')
    .filter(
      (at) => !/^\/(proc|sys|dev|etc\/(resolv\.conf|hostname|hosts))?(\/|$)/.test(at) && !at.endsWith('/docker-init'),
    )
    .sort()
const writable = async (name: string, places: readonly string[]) =>
  (await sh(name, places.map((p) => `(: > ${p}/.try) 2>/dev/null && rm ${p}/.try && echo ${p}`).join('; '))).out
    .split('\n')
    .filter(Boolean)

/** A folder as someone has it: another owner, closed folders, and a project's work folder of its own, with a link out. */
async function oldFolder(name: string) {
  const data = await volume(name)
  const before = await start(`${name}-before`, 'aina', '-v', `${data}:/data`, ...envFlags({ PUID: '500', PGID: '500' }))
  expect(await healthy(before)).toBe('healthy')
  const made = await sh(
    before,
    `mkdir -p /data/users/u_one && echo kept > /data/users/u_one/kept && chown -R 500:500 /data/users && chmod -R go= /data/users
     mkdir -p /data/workspaces/prj_x/in && ln -s /app/package.json /data/workspaces/prj_x/link && echo hi > /data/workspaces/prj_x/in/a
     chown -Rh 20000:20000 /data/workspaces/prj_x && chmod 0700 /data/workspaces /data/workspaces/prj_x /data/workspaces/prj_x/in`,
  )
  expect(made).toEqual({ code: 0, out: '' })
  await must('stop', before)
  await drop(before)
  return data
}

/** Asks a program for things from a container of its own, over the socket aina uses. */
async function asks(program: 'browser' | 'terminal', socket: string, script: string, says: Told = nothingTold) {
  const code = `
    const { createLink } = await import('/app/server/src/${program}/link.ts')
    const link = createLink({ socket: '/run/s/${program === 'browser' ? 'b' : 't'}.sock', ownSocket: '', users: '', workspaces: '', told: () => (${JSON.stringify(says)}), env: {} }, () => undefined)
    const failure = (p) => p.then(() => 'ok', (e) => e.code)
    const at = { profile: 'u_one/p_one', lane: 'a_one', tab: null, person: false }
    const project = 'prj_00000000000000000000000001'
    const author = { name: 'Rakazo', email: 'agt@localhost' }
    const sh = async (text) => {
      const rules = { sites: ['example.com', 'aina.test'], opened: [] }
      const { id } = (await link.ask('run', { project, text, tag: '', author, minutes: null, rules, rulesAt: 0 })).value
      await link.ask('wait', { project, id, ms: 30000 })
      return (await link.ask('output', { project, id, from: 0, max: 100000 })).body.toString().trim()
    }
    console.log(JSON.stringify(await (async () => { ${script} })()))
    await link.stop()
    process.exit(0)`
  const user = `${owner.PUID}:${owner.PGID}`
  const args = [
    'run',
    '--rm',
    ...platform,
    '--user',
    user,
    '-v',
    `${socket}:/run/s`,
    '--entrypoint',
    'bun',
    imageOf('aina'),
    '-e',
    code,
  ]
  const { code: ended, out } = await docker(args)
  if (ended !== 0) throw new Error(out)
  return JSON.parse(out.split('\n').at(-1) ?? 'null')
}

/**
 * What holds a process that shows pages, as the kernel tells it. Chromium's sandbox gives it a process
 * list of its own, which shows as a second number in NSpid. The brackets keep the script from finding itself.
 */
async function sandboxed(name: string) {
  const script = `for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline | grep -q -- "--type=rendere[r]" && echo "$(grep NSpid $p/status | wc -w) $(awk '/^Seccomp:/{print $2}' $p/status)"; done 2>/dev/null; grep -lz -- "--no-sandbo[x]" /proc/[0-9]*/cmdline 2>/dev/null | sed 's/^/without /'`
  for (const until = Date.now() + 60_000; Date.now() < until; await Bun.sleep(250)) {
    const lines = (await sh(name, script)).out.split('\n').filter(Boolean)
    const [ids = '', filter = ''] = (lines.find((l) => /^\d/.test(l)) ?? '').split(' ')
    if (ids) {
      return { ownProcesses: Number(ids) > 2, filter, unsandboxed: lines.some((l) => l.startsWith('without')) }
    }
  }
  return null
}

afterAll(async () => {
  for (const c of containers) await docker(['rm', '-f', '-v', c])
  for (const v of volumes) await docker(['volume', 'rm', '-f', v])
  for (const n of networks) await docker(['network', 'rm', n])
})

describe.skipIf(!images)('containers with the rights of compose.yaml', () => {
  let data = ''
  let aina = ''
  let ainaAddress = ''
  /** One for all that never start with it. */
  let untouched: Promise<string> | null = null
  /** Of everything in /data but what is in the projects' own folders. */
  const owners = async (name: string) =>
    (
      await sh(name, `find /data -path '/data/workspaces/*' -prune -o -exec stat -c '%u:%g' {} \\; | sort -u`)
    ).out.split('\n')
  const network = async (name: string) => {
    const full = `${id}-${name}`
    networks.add(full)
    await must('network', 'create', full)
    return full
  }

  beforeAll(async () => {
    data = await oldFolder('data')
    const flags = [
      ...['--network', await network('aina'), '-v', `${data}:/data`],
      ...['-v', `${await emptySocketVolume('aina-b')}:/run/aina-browser`],
      ...['-v', `${await emptySocketVolume('aina-t')}:/run/aina-terminal`],
      ...told('aina'),
    ]
    aina = await start('aina', 'aina', ...rights('aina'), ...flags)
    expect(await healthy(aina)).toBe('healthy')
    ainaAddress = await must('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', aina)
  }, 300_000)

  describe('aina', () => {
    test('serves as the owner of the files, with no rights left and none to be had', async () => {
      const own = await processes(aina)
      expect(own.length).toBeGreaterThan(0)
      for (const p of own) expect(p).toMatchObject(noRights)
    })

    test('can write in its data and in memory, and nowhere else, not even as root', async () => {
      const places = ['/data', '/tmp', '/app', '/app/server/src', '/etc', '/usr/local/bin', '/root', '/run', '/var']
      expect(await writable(aina, places)).toEqual(['/data', '/tmp'])
      expect(await mounts(aina)).toEqual(['/data', '/run/aina-browser', '/run/aina-terminal', '/tmp'])
    })

    test('took over a folder from before, whoever owned it and however closed it was, and no link led it out', async () => {
      expect(await owners(aina)).toEqual([`${owner.PUID}:${owner.PGID}`])
      expect((await sh(aina, 'cat /data/users/u_one/kept')).out).toBe('kept')
      // The project's own folder is its own user's, and only the terminal program changes that.
      expect((await sh(aina, "stat -c '%u:%g' /data/workspaces/prj_x /data/workspaces/prj_x/in/a")).out).toBe(
        '20000:20000\n20000:20000',
      )
      expect((await sh(aina, 'stat -c %u /app/package.json')).out).not.toBe(owner.PUID)
    })

    test('says first who it runs as, whose the folder was and what it changed', async () => {
      const said = await must('logs', aina)
      expect(said).toContain('以使用者 99、群組 100 執行（PUID、PGID），UMASK 是 022。')
      expect(said).toMatch(/\/data 目前屬於 500:500，裡面有 \d+ 個檔案或資料夾要改成 99:100，正在處理/)
      expect(said).toContain('擁有者改好了。')
    })

    test('the folders of both sockets are its own, though the volumes name nobody', async () => {
      const seen = await sh(aina, "stat -c '%u:%g %a' /run/aina-browser /run/aina-terminal")
      expect(seen.out).toBe('99:100 700\n99:100 700')
    })

    test.each([
      ['PUID', '0', {}],
      ['PUID', '20000', {}],
      ['PUID', '19998', {}],
      ['PUID', '59999', {}],
      ['PUID', 'gnehs', {}],
      ['PUID', '99 ', {}],
      ['PUID', '-1', {}],
      ['PUID', '99999999999', {}],
      ['PGID', '0', {}],
      ['PGID', '39999', {}],
      ['UMASK', '9', {}],
      ['UMASK', '722', {}],
      ['--user', '20000:100', { user: true }],
      ['--user', '99:20000', { user: true }],
    ] as [string, string, { user?: boolean }][])(
      'a number that cannot be aina’s stops it before anything is touched, and says which and why: %s=%s',
      async (what, value, { user }) => {
        untouched ??= oldFolder('untouched')
        const data = await untouched
        const env = { ...owner, AINA_ORIGIN: origin, ...(user ? {} : { [what]: value }) }
        const flags = [...rights('aina'), '-v', `${data}:/data`, ...envFlags(env), ...(user ? ['--user', value] : [])]
        const name = await start('refused', 'aina', ...flags)
        const ended = await healthy(name)
        expect(ended).toStartWith('ended')
        // One line, in words of the person who set it.
        const said = ended.replace('ended: ', '').split('\n')
        expect(said).toHaveLength(1)
        expect(said[0]).toContain(what)
        expect(said[0]).toContain(user ? '20000' : value.trim())
        expect(said[0]).toMatch(/請|要填|id 使用者名稱|太大/)
        await drop(name)
        const look = await docker([
          'run',
          '--rm',
          '-v',
          `${data}:/data`,
          '--entrypoint',
          'stat',
          imageOf('aina'),
          '-c',
          '%u',
          '/data',
        ])
        expect(look.out).toBe('500')
      },
      180_000,
    )

    test('what was left halfway is found at the next start, and what cannot be given away stops it with a reason', async () => {
      const old = await oldFolder('halfway')
      const flags = ['-v', `${old}:/data`, ...envFlags({ ...owner, AINA_ORIGIN: origin })]
      const stuck = await start('stuck', 'aina', ...rights('aina', 'CHOWN'), ...flags)
      const ended = await healthy(stuck)
      expect(ended).toStartWith('ended')
      expect(ended).toMatch(/還有 \d+ 個改不了，例如：/)
      expect(ended).toContain('--user')
      expect(ended).toContain('本機磁碟')
      // Not a line for each file.
      expect(ended.split('\n').length).toBeLessThan(8)
      await drop(stuck)

      // The folder itself was given away, what is in it was not.
      const half = ['--entrypoint', 'chown', imageOf('aina'), '99:100', '/data']
      await must('run', '--rm', '-v', `${old}:/data`, ...half)
      const again = await start('again', 'aina', ...rights('aina'), ...flags)
      expect(await healthy(again)).toBe('healthy')
      expect(await owners(again)).toEqual(['99:100'])
      await drop(again)
    }, 180_000)

    test('another PUID takes effect with the next start: the files and the sockets go along, and nothing has to be deleted', async () => {
      const old = await oldFolder('moved')
      const sockets = await socketVolume('moved', 'browser')
      const flags = [...rights('aina'), '-v', `${old}:/data`, '-v', `${sockets}:/run/aina-browser`]
      const first = await start('first', 'aina', ...flags, ...told('aina'))
      expect(await healthy(first)).toBe('healthy')
      // As the browser's program leaves it, when only aina is started again.
      await must('exec', '--user', '99:100', first, 'touch', '/run/aina-browser/b.sock')
      await must('stop', first)
      const second = await start(
        'second',
        'aina',
        ...flags,
        ...told('aina', { PUID: '1026', PGID: '101', UMASK: '027' }),
      )
      expect(await healthy(second)).toBe('healthy')
      expect(await owners(second)).toEqual(['1026:101'])
      const seen = await sh(
        second,
        "stat -c '%u:%g' /run/aina-browser /run/aina-browser/b.sock; grep Umask /proc/1/status",
      )
      expect(seen.out).toBe('1026:101\n1026:101\nUmask:\t0027')
      expect((await sh(second, 'stat -c %a /data/aina.db /data/master.key')).out).toBe('600\n600')
      await drop(first)
      await drop(second)
    }, 180_000)

    test('the server commands of the guide still write in the database', async () => {
      const link = await exec(aina, 'bun', 'server/src/cli.ts', 'login-link', 'nobody-here')
      expect(link.out).not.toMatch(/SQLITE|readonly|permission|EACCES|unable to open/i)
      expect(link.out).toContain('nobody-here')
    })

    test.each(serviceOf('aina').cap_add ?? [])(
      'cannot take over that folder without %s',
      async (right) => {
        const old = await oldFolder(`without-${right.toLowerCase()}`)
        const flags = ['-v', `${old}:/data`, ...envFlags({ ...owner, AINA_ORIGIN: origin })]
        const name = await start(`without-${right.toLowerCase()}`, 'aina', ...rights('aina', right), ...flags)
        expect(await healthy(name)).toStartWith('ended')
        await drop(name)
      },
      180_000,
    )

    test('needs none of them when it is started as the owner of the folder', async () => {
      await must('stop', aina)
      const none = [...rights('aina').filter((f, i, all) => f !== '--cap-add' && all[i - 1] !== '--cap-add')]
      const user = `${owner.PUID}:${owner.PGID}`
      const name = await start('as-owner', 'aina', ...none, '--user', user, '-v', `${data}:/data`)
      expect(await healthy(name)).toBe('healthy')
      expect(await must('logs', name)).toContain('以使用者 99、群組 100 執行（來自 --user 或 user:')
      await must('stop', name)
      await drop(name)
      await must('start', aina)
      expect(await healthy(aina)).toBe('healthy')
    }, 180_000)
  })

  describe('the browser', () => {
    let browser = ''
    let socket = ''
    const run = async (name: string, to: string, env: Record<string, string> = {}) =>
      start(
        name,
        'browser',
        ...rights('browser'),
        ...['--network', await network(name), '--mount', `type=volume,src=${data},dst=/profiles,volume-subpath=users`],
        ...['-v', `${to}:/run/aina-browser`],
        ...told('browser', env),
      )
    beforeAll(async () => {
      socket = await socketVolume('browser', 'browser')
      browser = await run('browser', socket)
      await saysReady(browser, 'browser program ready')
    }, 120_000)

    test('runs as the owner of the files, with no rights and none to be had', async () => {
      const own = await processes(browser)
      expect(own.length).toBeGreaterThan(0)
      for (const p of own) expect(p).toMatchObject(noRights)
    })

    test('sees the profiles and its socket, and nothing else of the machine or of /data', async () => {
      expect(await mounts(browser)).toEqual(['/profiles', '/run/aina-browser', '/tmp'])
      expect((await exec(browser, 'ls', '/data')).code).not.toBe(0)
      expect((await sh(browser, 'find / -xdev -name "*.db" 2>/dev/null | grep -v ^/usr/')).out).toBe('')
      const places = [
        '/profiles',
        '/tmp',
        '/opt/aina',
        '/etc/chromium/policies/managed',
        '/usr/lib/chromium',
        '/home/bun',
      ]
      expect(await writable(browser, places)).toEqual(['/profiles', '/tmp'])
    })

    test('has no way to aina but the socket', async () => {
      const get = `try { await fetch('http://${ainaAddress}:3000/healthz', { signal: AbortSignal.timeout(4000) }); console.log('reached') } catch { console.log('no way') }`
      expect((await exec(aina, 'bun', '-e', get)).out).toBe('reached')
      expect((await exec(browser, 'bun', '-e', get)).out).toBe('no way')
    })

    test('starts Chromium inside its own sandbox, and keeps pages from aina and the network inside', async () => {
      const urls = [`${origin}/`, `http://${ainaAddress}:3000/`, 'http://169.254.169.254/', 'file:///etc/passwd']
      const asked = asks(
        'browser',
        socket,
        `const said = []
         for (const url of ${JSON.stringify(urls)}) said.push(await failure(link.ask('navigate', { ...at, url })))
         const { running } = (await link.ask('tabs', at)).value
         // Long enough to be looked at from the outside.
         await Bun.sleep(5000)
         return { ...(await link.ask('hello', {})).value, running, said }`,
      )
      const seen = sandboxed(browser)
      const [said, page] = await Promise.all([asked, seen])
      expect(said).toMatchObject({ version: '/usr/lib/chromium/chromium', problem: null, running: true })
      expect(said.said).toEqual(['refused_address', 'closed_address', 'refused_address', 'bad_url'])
      expect(page).toEqual({ ownProcesses: true, filter: '2', unsandboxed: false })
    }, 120_000)

    test('offers no browser when nobody told it where aina is', async () => {
      const lost = await socketVolume('browser-lost', 'browser')
      const name = await run('browser-lost', lost, { AINA_ORIGIN: '' })
      await saysReady(name, 'not offered, no_address')
      const said = await asks(
        'browser',
        lost,
        `return [(await link.ask('hello', {})).value.problem, await failure(link.ask('navigate', { ...at, url: 'https://example.com' }))]`,
      )
      expect(said).toEqual(['no_address', 'no_address'])
      // As aina does when it connects. Its log does not go on saying that nothing is offered.
      const urls = [`${origin}/`, 'http://169.254.169.254/']
      const after = await asks(
        'browser',
        lost,
        `const said = [(await link.ask('hello', {})).value.problem]
         for (const url of ${JSON.stringify(urls)}) said.push(await failure(link.ask('navigate', { ...at, url })))
         return said`,
        { set: {}, origins: origin },
      )
      expect(after).toEqual([null, 'refused_address', 'refused_address'])
      await saysReady(name, 'browser program ready')
    }, 120_000)
  })

  describe('the terminal', () => {
    let terminal = ''
    let socket = ''
    const run = async (name: string, to: string, env: Record<string, string> = {}) =>
      start(
        name,
        'terminal',
        ...rights('terminal'),
        ...['--network', await network(name)],
        ...['--mount', `type=volume,src=${data},dst=/workspaces,volume-subpath=workspaces`],
        ...['-v', `${to}:/run/aina-terminal`],
        ...told('terminal', env),
      )
    beforeAll(async () => {
      socket = await socketVolume('terminal', 'terminal')
      terminal = await run('terminal', socket)
      await saysReady(terminal, 'terminal program ready')
    }, 120_000)

    test('sees the work folders and its socket, and nothing else of the machine or of /data', async () => {
      const backends = Array.from({ length: 17 }, (_, i) => `/run/aina-backend-tmp/${i + 1}/own`)
      expect(await mounts(terminal)).toEqual(
        ['/run', '/run/aina-backend', ...backends, '/run/aina-terminal', '/tmp', '/workspaces'].sort(),
      )
      expect((await exec(terminal, 'ls', '/data')).code).not.toBe(0)
      expect((await exec(terminal, 'ls', '/var/run/docker.sock')).code).not.toBe(0)
    })

    test('runs a command with no rights, no files of others and no way to aina', async () => {
      const said = await asks(
        'terminal',
        socket,
        `return [
           await sh('umask'),
           await sh('id -u; grep -E "^(CapInh|CapPrm|CapEff|CapAmb|NoNewPrivs)" /proc/self/status | tr -d "[:space:]"'),
           await sh('ls /workspaces/prj_x /workspaces 2>&1 >/dev/null | wc -l'),
           await sh('curl -s -o /dev/null -w "%{http_code}" ${origin}/healthz; curl -s --noproxy "*" -m 4 -o /dev/null -w " %{http_code}" http://${ainaAddress}:3000/healthz'),
         ]`,
      )
      // Not CapBnd: that is what the command's own user namespace could hold, and NoNewPrivs keeps it from that.
      const zero = '0000000000000000'
      // Whatever UMASK aina has: this is what keeps projects apart.
      expect(said[0]).toBe('0077')
      expect(said[1]).toMatch(
        new RegExp(`^2\\d{4}\\nCapInh:${zero}CapPrm:${zero}CapEff:${zero}CapAmb:${zero}NoNewPrivs:1$`),
      )
      expect(said.slice(2)).toEqual(['2', '403 000'])
    }, 120_000)

    test('offers no terminal when nobody told it where aina is', async () => {
      const lost = await socketVolume('terminal-lost', 'terminal')
      const name = await run('terminal-lost', lost, { AINA_ORIGIN: '' })
      await saysReady(name, 'not offered, no_address')
      const said = await asks(
        'terminal',
        lost,
        `return [(await link.ask('hello', {})).value.problem, await failure(sh('true'))]`,
      )
      expect(said).toEqual(['no_address', 'not_ready'])
      const after = await asks(
        'terminal',
        lost,
        `return [(await link.ask('hello', {})).value.problem, await failure(sh('true')), await sh('curl -s ${origin}/healthz')]`,
        { set: {}, origins: origin },
      )
      expect(after.slice(0, 2)).toEqual([null, 'ok'])
      expect(after[2]).toContain('Aina')
      await saysReady(name, 'terminal program ready')
    }, 120_000)
  })

  describe('one container', () => {
    test('started as the guide says, serves with no rights left, and Chromium still has its own sandbox', async () => {
      const line = guideRuns().find((l) => l.endsWith(' aina-single')) ?? ''
      const given = line
        .replace(/^.*docker run/, '')
        .trim()
        .split(/\s+/)
      const flags = given.filter(
        (f, i) =>
          !['-d', '-p', '--name', '-v', '-e', '--restart'].includes(f) &&
          !['-p', '--name', '-v', '-e', '--restart'].includes(given[i - 1] ?? ''),
      )
      expect(flags.pop()).toBe('aina-single')
      const own = await oldFolder('single')
      const name = await start(
        'single',
        'single',
        ...flags,
        '-v',
        `${own}:/data`,
        ...envFlags({ ...owner, AINA_ORIGIN: origin }),
      )
      expect(await healthy(name)).toBe('healthy')
      // What --init puts in front only waits for the others to end. It listens to nobody.
      const server = (await processes(name)).filter((p) => !p.command.includes('docker-init'))
      expect(server.length).toBeGreaterThan(0)
      for (const p of server) expect(p).toMatchObject(noRights)
      expect(await writable(name, ['/data', '/tmp', '/app', '/etc', '/usr/lib/chromium'])).toEqual(['/data', '/tmp'])

      const code = `
        const { createLink } = await import('/app/server/src/browser/link.ts')
        const link = createLink({ socket: null, ownSocket: '/tmp/try/b.sock', users: '/tmp/users', told: () => ({ set: {}, origins: '${origin}' }), env: process.env }, () => undefined)
        const said = await link.ask('navigate', { profile: 'u_one/p_one', lane: 'a', tab: null, person: false, url: 'http://169.254.169.254/' }).catch((e) => e.code)
        await Bun.sleep(5000)
        await link.stop()
        console.log('said ' + said)
        process.exit(0)`
      const asked = docker(['exec', '--user', `${owner.PUID}:${owner.PGID}`, name, 'bun', '-e', code])
      const [{ out }, page] = await Promise.all([asked, sandboxed(name)])
      expect(out.match(/^said (.*)$/m)?.[1]).toBe('refused_address')
      expect(page).toEqual({ ownProcesses: true, filter: '2', unsandboxed: false })
    }, 300_000)
  })
})
