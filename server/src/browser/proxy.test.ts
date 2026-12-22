import { afterEach, describe, expect, test } from 'bun:test'
import { connect, isIP } from 'node:net'
import { isPublicAddress, range } from './address'
import { hostsOf } from './config'
import { type ProxyRules, startProxy } from './proxy'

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
  const proxy = async (rules: Partial<ProxyRules>) => {
    const p = await startProxy({ allowPrivate: [], denyHosts: [], ...rules })
    stops.push(() => p.stop())
    return p.port
  }
  /** Sends exact bytes and answers with everything that came back. */
  const raw = (port: number, bytes: string) =>
    new Promise<string>((resolve) => {
      let got = ''
      const s = connect(port, '127.0.0.1', () => s.write(bytes))
      s.on('data', (d) => {
        got += d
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

  test('looks past a stand-in address to the real one, and judges that', async () => {
    const o = origin()
    const real: Record<string, string[]> = {
      'inside.test': ['127.0.0.1'],
      'outside.test': ['192.0.2.1'],
      'gone.test': [],
    }
    const refused: [string, boolean][] = []
    const rules = {
      resolve: async (host: string) => [isIP(host) ? host : '198.18.0.7'],
      onRefused: (t: string, standIn: boolean) => refused.push([t, standIn]),
    }
    const unset = await proxy(rules)
    expect(await raw(unset, tunnel(`outside.test:${o.port}`))).toStartWith('HTTP/1.1 403')
    expect(refused.splice(0)).toEqual([[`outside.test:${o.port}`, true]])

    const port = await proxy({ ...rules, resolveReal: async (host) => real[host] ?? [] })
    expect(await raw(port, tunnel(`inside.test:${o.port}`))).toStartWith('HTTP/1.1 403')
    expect(await raw(port, tunnel(`198.18.0.7:${o.port}`))).toStartWith('HTTP/1.1 403')
    expect(await raw(port, tunnel(`gone.test:${o.port}`))).toStartWith('HTTP/1.1 502')
    expect(refused).toEqual([
      [`inside.test:${o.port}`, false],
      [`198.18.0.7:${o.port}`, false],
    ])
    expect(o.seen).toEqual([])
  })

  test('refuses Aina’s own name wherever it points, with or without the final dot', async () => {
    const port = await proxy({ denyHosts: ['aina.test'], resolve: async () => ['1.1.1.1'] })
    for (const host of ['aina.test:443', 'AINA.test:443', 'aina.test.:443']) {
      expect(await raw(port, tunnel(host))).toStartWith('HTTP/1.1 403')
    }
  })

  test('refuses the addresses of agent-made pages, and only those', async () => {
    const denyHosts = hostsOf('https://aina.test, https://second.test', 'https://{app}-app.home.test')
    expect(denyHosts).toEqual(['aina.test', 'second.test', '*-app.home.test'])
    const asked: string[] = []
    const port = await proxy({
      denyHosts,
      resolve: async (host) => {
        asked.push(host)
        return ['127.0.0.1']
      },
    })
    for (const host of ['trip-app.home.test', 'trip-preview-app.home.test', 'second.test', 'home.test']) {
      expect(await raw(port, tunnel(`${host}:443`))).toStartWith('HTTP/1.1 403')
    }
    // Refused by name before anything was looked up; the last one only for where it leads.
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
