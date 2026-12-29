import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { type AddressInfo, connect, createServer, isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { range } from '../core/ip'
import type { OpenedAddress, Refusal, Target } from '../core/reach'
import { isPublicAddress, mayBeOpened, readGateways } from './address'
import { everyOwnName } from './config'
import type { Lookup, Unreachable } from './dial'
import { type ProxyServer, startProxy } from './proxy'
import { createReach, type OwnName, ownNames } from './reach'

describe('isPublicAddress', () => {
  test.each([
    ...['127.0.0.1', '127.9.9.9', '0.0.0.0', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1'],
    ...['169.254.169.254', '100.64.0.1', '192.0.0.8', '192.0.2.1', '198.18.0.1', '203.0.113.9', '224.0.0.1'],
    ...['240.0.0.1', '255.255.255.255', '::', '::1', 'fe80::1', 'fe80::1%en0', 'fc00::1', 'fd12:3456::1', 'ff02::1'],
    ...['::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', '64:ff9b:1::1', '2001:db8::1'],
    ...['2002:7f00:1::', '2001::1', '::127.0.0.1', '', 'localhost', '1.2.3', '1.2.3.4.5', '::1::'],
  ])('%s is not', (a) => expect(isPublicAddress(a, [])).toBe(false))
  test.each(['1.1.1.1', '93.184.216.34', '172.32.0.1', '2606:4700::1111', '::ffff:1.1.1.1', '64:ff9b::101:101'])(
    '%s is',
    (a) => expect(isPublicAddress(a, [])).toBe(true),
  )
  test('nothing on this machine’s own network, even with public addresses', () => {
    const own = [range('2606:4700:1:2::10/64')]
    expect(isPublicAddress('2606:4700:1:2::99', own)).toBe(false)
    expect(isPublicAddress('2606:4700:1:3::99', own)).toBe(true)
  })
})

describe('what an admin may open', () => {
  const at = (address: string, container: boolean) => mayBeOpened(address, [range('192.168.1.10/24')], container)
  test.each([
    ...[
      '127.0.0.1',
      '0.0.0.0',
      '169.254.169.254',
      '169.254.1.1',
      '224.0.0.1',
      '::1',
      '::',
      'fe80::1',
      '100.100.100.200',
    ],
    ...['fd00:ec2::254', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '8.8.8.8', '198.18.0.1', 'nas.lan', ''],
  ])('never %s', (a) => {
    expect(at(a, false)).toBe(false)
    expect(at(a, true)).toBe(false)
  })
  test.each(['192.168.2.5', '10.1.2.3', '172.20.0.1', '100.64.3.4', 'fd12::5', '::ffff:192.168.2.5'])('%s', (a) => {
    expect(at(a, false)).toBe(true)
    expect(at(a, true)).toBe(true)
  })
  test('this machine never, and in a container nothing on its own network', () => {
    expect(at('192.168.1.10', false)).toBe(false)
    expect(at('192.168.1.20', false)).toBe(true)
    expect(at('192.168.1.20', true)).toBe(false)
  })
})

test('the gateways are read as the kernel writes them, and refused like the rest of the container’s network', () => {
  const v4 = `Iface\tDestination\tGateway \tFlags
eth0\t00000000\t010015AC\t0003
eth0\t000015AC\t00000000\t0001\n`
  const v6 = `fd120000000000000000000000000000 40 00000000000000000000000000000000 00 00000000000000000000000000000000 00000100 1 0 1 eth0
00000000000000000000000000000000 00 00000000000000000000000000000000 00 fd120000000000000000000000000001 00000400 1 0 3 eth0\n`
  const found = readGateways(v4, v6)
  expect(found).toEqual([range('172.21.0.1'), range('fd12::1')])
  expect(['172.21.0.1', '::ffff:172.21.0.1', 'fd12::1'].map((a) => mayBeOpened(a, found, true))).toEqual([
    ...[false, false, false],
  ])
  expect(mayBeOpened('172.21.0.2', found, true)).toBe(true)
  expect(readGateways('', '')).toEqual([])
})

describe('proxy', () => {
  const stops: (() => unknown)[] = []
  afterEach(async () => {
    for (const stop of stops.splice(0)) await stop()
  })
  const origin = () => {
    const seen: string[] = []
    const s = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        seen.push(`${req.method} ${new URL(req.url).pathname} ${await req.text()}`)
        return new Response('inside')
      },
    })
    stops.push(() => s.stop(true))
    return { port: s.port ?? 0, seen }
  }
  /** Where Aina is when the test is not about that. */
  const elsewhere: OwnName = { host: '192.0.2.77', port: 1 }
  type Rules = Lookup & {
    allowPrivate?: string[]
    own?: readonly OwnName[]
    sites?: () => string[] | null
    opened?: () => OpenedAddress[]
    onRefused?: (target: string, why: Refusal) => void
    onUnreachable?: (target: string, why: Unreachable) => void
    mayOpen?: (address: string) => boolean
    inner?: { host: string; socket: string }
  }
  const start = async (rules: Rules): Promise<ProxyServer> => {
    const reach = createReach({ allowPrivate: [], own: [elsewhere], ...rules })
    const p = await startProxy({
      ...reach.lookup,
      policy: reach.policy({ sites: rules.sites ?? (() => null), opened: rules.opened ?? (() => []) }),
      ...(rules.inner ? { inner: rules.inner } : {}),
      onRefused: ({ host, port }: Target, why) => rules.onRefused?.(`${host}:${port}`, why),
      onUnreachable: ({ host, port }, why) => rules.onUnreachable?.(`${host}:${port}`, why),
    })
    stops.push(() => p.stop())
    return p
  }
  const proxy = async (rules: Rules) => (await start(rules)).port
  /** Whether all of the answer is there, for a request after which nothing else is asked. */
  const isWhole = (request: string, got: string) => {
    const end = got.indexOf('\r\n\r\n') + 4
    if (end < 4) return false
    if (request.startsWith('CONNECT')) return got.startsWith('HTTP/1.1 200')
    const length = got.slice(0, end).match(/\r\ncontent-length: (\d+)/i)?.[1]
    return request.startsWith('GET') && length !== undefined && got.length - end >= Number(length)
  }
  /** Sends exact bytes and answers with everything that came back. `hold`: until the other side ends it. */
  const raw = (port: number, bytes: string, { hold = false } = {}) =>
    new Promise<string>((resolve) => {
      let got = ''
      const s = connect(port, '127.0.0.1', () => s.write(bytes))
      s.on('data', (d) => {
        got += d
        if (!hold && isWhole(bytes, got)) s.destroy()
      })
      s.on('error', () => undefined)
      s.once('close', () => resolve(got))
      setTimeout(() => s.destroy(), 1500)
    })
  const tunnel = (host: string) => `CONNECT ${host} HTTP/1.1\r\nHost: ${host}\r\n\r\n`

  test('connects to the address it checked, not to what the name says next', async () => {
    const o = origin()
    let asked = 0
    // Public the first time it is asked, inside the network ever after.
    const resolve = async () => (asked++ === 0 ? ['192.0.2.1'] : ['127.0.0.1'])
    const refused: string[] = []
    const port = await proxy({ resolve, onRefused: (t) => refused.push(t) })
    expect(await raw(port, tunnel(`rebind.test:${o.port}`))).toStartWith('HTTP/1.1 403')
    expect(await raw(port, tunnel(`rebind.test:${o.port}`))).toStartWith('HTTP/1.1 403')
    expect(asked).toBe(2)
    expect(refused).toEqual([`rebind.test:${o.port}`, `rebind.test:${o.port}`])
    expect(o.seen).toEqual([])
  })

  test('refuses a name when any of its addresses is private', async () => {
    const o = origin()
    const port = await proxy({ resolve: async () => ['1.1.1.1', '127.0.0.1'] })
    expect(await raw(port, `GET http://mixed.test:${o.port}/ HTTP/1.1\r\nHost: mixed.test\r\n\r\n`)).toStartWith(
      'HTTP/1.1 403',
    )
    expect(o.seen).toEqual([])
  })

  test('passes over a 6to4 address when the name has another, and still refuses it alone or beside a private one', async () => {
    const real: Record<string, string[]> = {
      'both.test': ['93.184.216.34', '2002::5db8:d822'],
      'only.test': ['2002::5db8:d822'],
      'inside.test': ['127.0.0.1', '2002::5db8:d822'],
    }
    const tried: string[] = []
    const refused: [string, Refusal][] = []
    const port = await proxy({
      resolve: async (host) => real[host] ?? [],
      connect: async (where) => {
        tried.push('host' in where ? where.host : where.path)
        throw new Error('nobody there')
      },
      onRefused: (t, why) => refused.push([t, why]),
    })
    expect(await raw(port, tunnel('both.test:443'))).toStartWith('HTTP/1.1 502')
    expect(tried).toEqual(['93.184.216.34'])
    expect(await raw(port, tunnel('only.test:443'))).toStartWith('HTTP/1.1 403')
    expect(await raw(port, tunnel('inside.test:443'))).toStartWith('HTTP/1.1 403')
    expect(refused).toEqual([
      ['only.test:443', 'never'],
      ['inside.test:443', 'never'],
    ])
    expect(tried).toHaveLength(1)
  })

  test('looks past a stand-in address to the real one, and judges that', async () => {
    const o = origin()
    const real: Record<string, string[]> = {
      'inside.test': ['127.0.0.1'],
      'outside.test': ['192.0.2.1'],
      'gone.test': [],
    }
    const refused: [string, Refusal][] = []
    const rules = {
      resolve: async (host: string) => [isIP(host) ? host : '198.18.0.7'],
      onRefused: (t: string, why: Refusal) => refused.push([t, why]),
    }
    const unset = await proxy(rules)
    expect(await raw(unset, tunnel(`outside.test:${o.port}`))).toStartWith('HTTP/1.1 403')
    expect(refused.splice(0)).toEqual([[`outside.test:${o.port}`, 'stand_in']])

    const port = await proxy({ ...rules, resolveReal: async (host) => real[host] ?? [] })
    expect(await raw(port, tunnel(`inside.test:${o.port}`))).toStartWith('HTTP/1.1 403')
    expect(await raw(port, tunnel(`198.18.0.7:${o.port}`))).toStartWith('HTTP/1.1 403')
    expect(await raw(port, tunnel(`gone.test:${o.port}`))).toStartWith('HTTP/1.1 502')
    expect(refused).toEqual([
      [`inside.test:${o.port}`, 'never'],
      [`198.18.0.7:${o.port}`, 'never'],
    ])
    expect(o.seen).toEqual([])
  })

  test('refuses Aina’s own name wherever it points, with or without the final dot', async () => {
    const port = await proxy({ own: ownNames('https://aina.test'), resolve: async () => ['1.1.1.1'] })
    for (const host of ['aina.test:443', 'AINA.test:443', 'aina.test.:443']) {
      expect(await raw(port, tunnel(host))).toStartWith('HTTP/1.1 403')
    }
  })

  test('the name for Aina inside a work folder is closed, except where a proxy is told it leads', async () => {
    const o = origin()
    const asked: string[] = []
    const refused: string[] = []
    // Even where the network's DNS has such a name, and with every site and this address open.
    const rules: Rules = {
      resolve: async (host) => {
        asked.push(host)
        return ['127.0.0.1']
      },
      allowPrivate: [`127.0.0.1:${o.port}`],
      sites: () => [`http://aina.internal:${o.port}`, 'aina.internal'],
      onRefused: (t, why) => refused.push(`${t} ${why}`),
    }
    const get = (host: string) => `GET http://${host}/app.git HTTP/1.1\r\nHost: ${host}\r\n\r\n`
    const usual = await proxy(rules)
    for (const host of ['aina.internal', 'AINA.internal.', `aina.internal:${o.port}`]) {
      expect(await raw(usual, get(host))).toStartWith('HTTP/1.1 403')
      expect(await raw(usual, tunnel(host))).toStartWith('HTTP/1.1 403')
    }
    expect(refused.every((r) => r.endsWith(' aina'))).toBe(true)

    const socket = join(mkdtempSync(join(tmpdir(), 'aina-inner-')), 's')
    const door = Bun.serve({ unix: socket, fetch: () => new Response('the door') })
    const reach = createReach({ allowPrivate: [], own: [], resolve: async () => ['127.0.0.1'] })
    const policy = reach.policy({ sites: () => null, opened: () => [] })
    const told = await startProxy({ ...reach.lookup, policy, inner: { host: 'aina.internal', socket } })
    stops.push(
      () => told.stop(),
      () => door.stop(true),
      () => rmSync(dirname(socket), { recursive: true }),
    )
    expect(await raw(told.port, get('aina.internal'))).toMatch(/\r\nconnection: close\r\n[\s\S]*the door$/)
    // Only that name, on its usual port, and never as a tunnel.
    for (const bytes of [get(`aina.internal:${o.port}`), tunnel('aina.internal:80'), tunnel('aina.internal')]) {
      expect(await raw(told.port, bytes)).toStartWith('HTTP/1.1 403')
    }
    expect(asked).toEqual([])
    expect(o.seen).toEqual([])
  })

  test('no address of Aina’s, or one that cannot be read, counts as knowing none', () => {
    const known = (AINA_ORIGIN?: string) =>
      createReach({ allowPrivate: [], own: everyOwnName({ AINA_ORIGIN, AINA_PORT: '3000' }, '') }).knowsAina()
    expect(known('https://aina.test, http://10.0.0.5:3000')).toBe(true)
    for (const unclear of [undefined, '', ' , ', 'aina.test', 'aina.test:3000', 'https://aina.test,nas:3000']) {
      expect([unclear, known(unclear)]).toEqual([unclear, false])
    }
  })

  test('refuses every name Aina is opened at before looking it up, and no other', async () => {
    const own = ownNames('https://aina.test, http://second.test:3000')
    expect(own).toEqual([
      { host: 'aina.test', port: 443 },
      { host: 'second.test', port: 3000 },
    ])
    const asked: string[] = []
    const port = await proxy({
      own,
      resolve: async (host) => {
        asked.push(host)
        return ['127.0.0.1']
      },
    })
    for (const host of ['aina.test', 'second.test', 'home.test']) {
      expect(await raw(port, tunnel(`${host}:443`))).toStartWith('HTTP/1.1 403')
    }
    // The last one only for where it leads.
    expect(asked).toEqual(['home.test'])
  })

  test('an exception opens one host and port and nothing beside it', async () => {
    const [a, b] = [origin(), origin()]
    const port = await proxy({ allowPrivate: [`127.0.0.1:${a.port}`] })
    const get = (p: number) => raw(port, `GET http://127.0.0.1:${p}/x HTTP/1.1\r\nHost: 127.0.0.1:${p}\r\n\r\n`)
    expect(await get(a.port)).toContain('inside')
    expect(await get(b.port)).toStartWith('HTTP/1.1 403')
    // A second request down the same connection would go to the first host whatever it names.
    await raw(
      port,
      `POST http://127.0.0.1:${a.port}/one HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\nhiGET http://127.0.0.1:${b.port}/two HTTP/1.1\r\nHost: x\r\n\r\n`,
    )
    expect(a.seen.some((s) => s.includes('/two'))).toBe(false)
    expect(b.seen).toEqual([])
  })

  describe('addresses inside the network', () => {
    const loopback = async () => ['127.0.0.1']
    const anyway = { resolve: loopback, mayOpen: () => true }

    test('stay closed until an admin opens them, by name, address or network, and only on the ports named', async () => {
      const [a, b] = [origin(), origin()]
      let opened: OpenedAddress[] = []
      const refused: [string, Refusal][] = []
      const port = await proxy({ ...anyway, opened: () => opened, onRefused: (...r) => refused.push(r) })
      const get = (host: string) => raw(port, `GET http://${host}/ HTTP/1.1\r\nHost: x\r\n\r\n`)
      expect(await get(`nas.test:${a.port}`)).toStartWith('HTTP/1.1 403')
      expect(refused).toEqual([[`nas.test:${a.port}`, 'not_opened']])
      for (const host of ['nas.test', '127.0.0.1', '127.0.0.0/24']) {
        opened = [{ host, ports: [a.port] }]
        expect(await get(`nas.test:${a.port}`)).toContain('inside')
        expect(await get(`nas.test:${b.port}`)).toStartWith('HTTP/1.1 403')
      }
      opened = [{ host: 'nas.test', ports: [] }]
      expect(await get(`nas.test:${b.port}`)).toContain('inside')
      expect(await get(`other.test:${b.port}`)).toStartWith('HTTP/1.1 403')
    })

    test('never this machine, whatever an admin wrote and whatever a name says', async () => {
      const o = origin()
      const refused: Refusal[] = []
      const port = await proxy({
        resolve: loopback,
        opened: () => ['nas.test', '127.0.0.1', '127.0.0.0/8', '0.0.0.0/0'].map((host) => ({ host, ports: [] })),
        onRefused: (_, why) => refused.push(why),
      })
      expect(await raw(port, tunnel(`nas.test:${o.port}`))).toStartWith('HTTP/1.1 403')
      expect(await raw(port, tunnel(`127.0.0.1:${o.port}`))).toStartWith('HTTP/1.1 403')
      expect(refused).toEqual(['never', 'never'])
    })

    test('never where Aina answers, under any other name for it', async () => {
      const [aina, nas] = [origin(), origin()]
      const port = await proxy({
        ...anyway,
        own: ownNames(`http://aina.test:${aina.port}`),
        opened: () => [{ host: '127.0.0.0/8', ports: [] }],
      })
      expect(await raw(port, tunnel(`nas.test:${aina.port}`))).toStartWith('HTTP/1.1 403')
      expect(await raw(port, tunnel(`nas.test:${nas.port}`))).toStartWith('HTTP/1.1 200')
      expect(aina.seen).toEqual([])
    })

    test('nothing at all while nobody said where Aina is', async () => {
      const a = origin()
      const at = `nas.test:${a.port}`
      const refused: unknown[] = []
      const rules: Rules = { ...anyway, opened: () => [{ host: 'nas.test', ports: [a.port] }] }
      const get = `GET http://${at}/ HTTP/1.1\r\nHost: x\r\n\r\n`
      expect(await raw(await proxy(rules), get)).toContain('inside')
      const untold = await proxy({ ...rules, own: [], onRefused: (...r) => refused.push(r) })
      expect(await raw(untold, get)).toStartWith('HTTP/1.1 403')
      expect(refused).toEqual([[at, 'aina']])
    })

    test('never where Aina answers, however the address is written, nor when its name cannot be looked up', async () => {
      let where: () => string[] = () => ['10.1.2.3']
      const own = ownNames('http://aina.test:3000', 'http://[fd12:0::5]:3000')
      const reach = createReach({
        own,
        allowPrivate: [],
        mayOpen: () => true,
        resolve: async (host) => (host === 'aina.test' ? where() : [host]),
      })
      const policy = reach.policy({
        sites: () => null,
        opened: () => [
          { host: '10.0.0.0/8', ports: [] },
          { host: 'fd12::/16', ports: [] },
        ],
      })
      const at = (address: string, port = 3000) => policy.byAddress({ host: 'nas.test', port }, address)
      for (const a of [
        '10.1.2.3',
        '::ffff:10.1.2.3',
        '::ffff:0a01:0203',
        '64:ff9b::a01:203',
        'fd12::5',
        'fd12:0:0::0:5',
      ]) {
        expect([a, await at(a)]).toEqual([a, 'aina'])
        expect([a, await at(a, 8080)]).toEqual([a, null])
      }
      expect(policy.byName({ host: 'fd12::5', port: 3000 })).toBe('aina')

      const now = Date.now()
      for (const [minutes, answer] of [
        [2, () => []],
        [4, () => ['198.18.0.7']],
        [
          6,
          () => {
            throw new Error('no DNS')
          },
        ],
      ] as const) {
        where = answer
        setSystemTime(now + minutes * 60_000)
        expect([minutes, await at('10.1.2.3')]).toEqual([minutes, 'aina'])
      }
      // It moved. Known as soon as names can be looked up again, not a minute later.
      where = () => ['10.9.9.9']
      setSystemTime(now + 6 * 60_000 + 6_000)
      expect([await at('10.9.9.9'), await at('10.1.2.3')]).toEqual(['aina', null])
      setSystemTime()
    })

    test('told a new address of Aina’s while it runs, it refuses that one too, and goes on refusing the old', async () => {
      const [before, after, nas] = [origin(), origin(), origin()]
      const old = ownNames(`http://old.test:${before.port}`)
      const reach = createReach({ ...anyway, allowPrivate: [], own: old })
      const opened = () => [{ host: '127.0.0.0/8', ports: [] }]
      const p = await startProxy({ ...reach.lookup, policy: reach.policy({ sites: () => null, opened }) })
      stops.push(() => p.stop())
      const status = async (host: string) => (await raw(p.port, tunnel(host))).slice(9, 12)
      const places = [`old.test:${before.port}`, `nas.test:${before.port}`, `new.test:${after.port}`]
      const all = () => Promise.all([...places, `nas.test:${after.port}`, `nas.test:${nas.port}`].map(status))
      expect(await all()).toEqual(['403', '403', '200', '200', '200'])

      let cut = false
      const held = connect(p.port, '127.0.0.1', () => held.write(tunnel(places[2] ?? '')))
      held.once('close', () => {
        cut = true
      })
      await new Promise((r) => held.once('data', r))
      reach.learn(ownNames(`http://new.test:${after.port}`))
      await p.recheck()
      for (let i = 0; i < 100 && !cut; i++) await Bun.sleep(10)
      expect(cut).toBe(true)
      expect(await all()).toEqual(['403', '403', '403', '403', '200'])
    })

    test('closing one ends the connections it had opened, and no others', async () => {
      const held: { closed: boolean; end: () => unknown }[] = []
      const server = createServer((s) => {
        const h = { closed: false, end: () => s.destroy() }
        held.push(h)
        s.on('error', () => undefined)
        s.once('close', () => {
          h.closed = true
        })
      })
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
      stops.push(() => server.close())
      const at = (server.address() as AddressInfo).port
      let opened: OpenedAddress[] = ['a.test', 'b.test'].map((host) => ({ host, ports: [at] }))
      const p = await start({ ...anyway, opened: () => opened })
      const [a, b] = ['a.test', 'b.test'].map((host) => raw(p.port, tunnel(`${host}:${at}`), { hold: true }))
      while (held.length < 2) await Bun.sleep(5)
      opened = [{ host: 'b.test', ports: [at] }]
      await p.recheck()
      expect(await a).toStartWith('HTTP/1.1 200')
      // The site hears of it a moment after the one who asked.
      for (let i = 0; i < 100 && !held.some((h) => h.closed); i++) await Bun.sleep(10)
      expect(held.filter((h) => h.closed).length).toBe(1)
      for (const h of held) h.end()
      await b
    })
  })

  describe('a project’s own list of sites', () => {
    test('nothing outside it is reached, and its name is not even looked up', async () => {
      const o = origin()
      const asked: string[] = []
      const refused: [string, Refusal][] = []
      const port = await proxy({
        resolve: async (host) => {
          asked.push(host)
          return ['127.0.0.1']
        },
        mayOpen: () => true,
        sites: () => ['github.test', '*.pypi.test', `odd.test:${o.port}`],
        opened: () => [{ host: '10.0.0.0/8', ports: [] }],
        onRefused: (...r) => refused.push(r),
      })
      for (const host of [
        'secret.evil.test:443',
        'pypi.test:443',
        'github.test:22',
        'xgithub.test:443',
        '10.0.0.5.evil.test:80',
      ]) {
        expect(await raw(port, tunnel(host))).toStartWith('HTTP/1.1 403')
        expect(refused.pop()).toEqual([host, 'not_listed'])
      }
      expect(asked).toEqual([])
      // Listed, so looked up; and a listed name that leads inside the network is still refused.
      for (const host of ['github.test:443', 'files.pypi.test:443', `odd.test:${o.port}`]) {
        expect(await raw(port, tunnel(host))).toStartWith('HTTP/1.1 403')
        expect(refused.pop()).toEqual([host, 'not_opened'])
      }
      expect(asked.filter((h) => h !== elsewhere.host)).toEqual(['github.test', 'files.pypi.test', 'odd.test'])
    })
  })

  test('the other side reads the host that was checked, not the one the request claims', async () => {
    let host = ''
    const s = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(r) {
        host = r.headers.get('host') ?? ''
        return new Response()
      },
    })
    stops.push(() => s.stop(true))
    const port = await proxy({ allowPrivate: [`a.test:${s.port}`], resolve: async () => ['127.0.0.1'] })
    await raw(port, `GET http://a.test:${s.port}/ HTTP/1.1\r\nHost: hidden.test\r\n\r\n`)
    expect(host).toBe(`a.test:${s.port}`)
  })

  test('says which of the allowed it could not reach, and why', async () => {
    const o = origin()
    stops.pop()?.()
    const said: string[] = []
    const port = await proxy({
      allowPrivate: [`gone.test:${o.port}`],
      resolve: async (name) => {
        if (name === 'nowhere.test') throw new Error('ENOTFOUND')
        return ['127.0.0.1']
      },
      onRefused: (target) => said.push(`refused ${target}`),
      onUnreachable: (target, why) => said.push(`${why} ${target}`),
    })
    expect(await raw(port, tunnel('nowhere.test:443'))).toStartWith('HTTP/1.1 502')
    expect(await raw(port, tunnel(`gone.test:${o.port}`))).toStartWith('HTTP/1.1 502')
    expect(said).toEqual(['no_name nowhere.test:443', `no_answer gone.test:${o.port}`])
  })

  test('passes on all of an answer, also to one who reads slower than the other side sends and leaves', async () => {
    const size = 8_000_000
    const server = createServer((socket) => {
      socket.on('error', () => undefined)
      socket.once('data', () => socket.end(Buffer.alloc(size, 'x')))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    stops.push(() => server.close())
    const to = (server.address() as AddressInfo).port
    const port = await proxy({ allowPrivate: [`big.test:${to}`], resolve: async () => ['127.0.0.1'] })
    const received = (first: string, then: string) =>
      new Promise<number>((resolve) => {
        let got = 0
        const socket = connect(port, '127.0.0.1', () => socket.write(first))
        socket.on('error', () => undefined)
        socket.on('data', (chunk: Buffer) => {
          if (got === 0 && then && chunk.toString('latin1') === 'HTTP/1.1 200 OK\r\n\r\n')
            return void socket.write(then)
          got += chunk.length
          socket.pause()
          setTimeout(() => socket.resume(), 1)
        })
        socket.once('close', () => resolve(got))
      })
    for (let i = 0; i < 5; i++) {
      expect(await received(`GET http://big.test:${to}/ HTTP/1.1\r\n\r\n`, '')).toBe(size)
      expect(await received(tunnel(`big.test:${to}`), 'hello')).toBe(size)
    }
  })

  test('what a command tells the proxy of itself reaches the inner server, and no site', async () => {
    const socket = join(mkdtempSync(join(tmpdir(), 'aina-inner-')), 's')
    const heard: unknown[] = []
    const hearing = (who: string) => (req: Request) => {
      heard.push([who, req.headers.get('proxy-authorization')])
      return new Response('')
    }
    const door = Bun.serve({ unix: socket, fetch: hearing('door') })
    const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: hearing('site') })
    stops.push(
      () => door.stop(true),
      () => site.stop(true),
      () => rmSync(dirname(socket), { recursive: true }),
    )
    const at = `127.0.0.1:${site.port}`
    const port = await proxy({ allowPrivate: [at], inner: { host: 'aina.internal', socket } })
    for (const host of ['aina.internal', at]) {
      await raw(port, `GET http://${host}/ HTTP/1.1\r\nHost: ${host}\r\nProxy-Authorization: Basic a2V5\r\n\r\n`)
    }
    expect(heard).toEqual([
      ['door', 'Basic a2V5'],
      ['site', null],
    ])
  })

  test('passes on all of an answer of the inner server too, where the reader is the one to close', async () => {
    const size = 8_000_000
    const socket = join(mkdtempSync(join(tmpdir(), 'aina-inner-')), 's')
    const door = Bun.serve({ unix: socket, fetch: () => new Response(new Uint8Array(size).fill(120)) })
    stops.push(
      () => door.stop(true),
      () => rmSync(dirname(socket), { recursive: true }),
    )
    const port = await proxy({ inner: { host: 'aina.internal', socket } })
    const got = await new Promise<number>((resolve) => {
      let count = 0
      const s = connect(port, '127.0.0.1', () => s.write('GET http://aina.internal/ HTTP/1.1\r\n\r\n'))
      s.on('data', (d: Buffer) => {
        count += d.toString('latin1').split('x').length - 1
        if (count === size) return s.destroy()
        s.pause()
        setTimeout(() => s.resume(), 1)
      })
      s.on('error', () => undefined)
      s.once('close', () => resolve(count))
    })
    expect(got).toBe(size)
  })

  test('answers nonsense with an error', async () => {
    const port = await proxy({})
    for (const line of [
      'GET / HTTP/1.1',
      'CONNECT a:0 HTTP/1.1',
      'CONNECT a:99999 HTTP/1.1',
      'GET ftp://a/ HTTP/1.1',
      'x',
    ]) {
      expect(await raw(port, `${line}\r\n\r\n`)).toStartWith('HTTP/1.1 400')
    }
  })
})
