import { afterEach, describe, expect, jest, test } from 'bun:test'
import { frameMessage, linkDelay, linkGate, outsideLink } from './app-frame'

const own = ['aina.example.com', 'nas.local', '[fd00::5]']

describe('an address an app wants opened', () => {
  test('is asked about as the browser would open it, with the host it really goes to', () => {
    expect(outsideLink('https://music.apple.com/tw/album/1?i=2#x', own)).toEqual({
      url: 'https://music.apple.com/tw/album/1?i=2#x',
      host: 'music.apple.com',
    })
    expect(outsideLink('HTTP://Example.COM', own)).toEqual({ url: 'http://example.com/', host: 'example.com' })
    // A look-alike name is shown encoded, and what is sent along cannot turn the text around.
    expect(outsideLink('https://аpple.com/\u202Egnp', own)).toEqual({
      url: 'https://xn--pple-43d.com/%E2%80%AEgnp',
      host: 'xn--pple-43d.com',
    })
    expect(outsideLink('https://google.com.evil.example\\@google.com', own)).toMatchObject({
      host: 'google.com.evil.example',
    })
  })

  test('is Aina’s when Aina is at an IP address, however that is written, and not when it is another device', () => {
    const at = ['192.0.2.5', '[2001:db8::5]']
    for (const address of [
      ...[
        'http://192.0.2.5:8096/',
        'http://192.0.2.5./',
        'http://192.0.517/',
        'http://0xc0000205/',
        'http://3221225989/',
      ],
      ...['http://[2001:db8:0:0::5]:3000/', 'http://[2001:DB8::0.0.0.5]/'],
    ]) {
      expect([address, outsideLink(address, at)]).toEqual([address, 'own'])
    }
    expect(outsideLink('http://192.0.2.50:8096/', at)).toMatchObject({ host: '192.0.2.50' })
  })

  test('is not asked about when it is no web address, hides who it goes to, or is Aina’s', () => {
    const refused: Record<string, readonly unknown[]> = {
      address: [undefined, null, 3, { href: 'https://example.com' }, '', '/settings', '//example.com/x', 'example.com'],
      protocol: [
        'javascript:alert(1)',
        'data:text/html,x',
        'file:///etc/passwd',
        'mailto:a@example.com',
        'ftp://x.test',
      ],
      login: ['https://google.com@evil.example/', 'https://google.com:443@evil.example/', 'http://:pw@evil.example/'],
      own: [
        ...['https://aina.example.com/', 'http://AINA.example.com:8080/x', 'https://aina.example.com./'],
        ...['http://nas.local:8096/', 'http://[fd00::5]/', 'http://localhost:3000/', 'http://a.localhost/'],
        ...['http://127.0.0.1/', 'http://127.1/', 'http://0x7f000001/', 'http://0.0.0.0/', 'http://[::1]/'],
        ...['http://[::ffff:127.0.0.1]/', 'http://ａｉｎａ.example.com/'],
      ],
      long: [`https://example.com/${'x'.repeat(2000)}`, `https://example.com/${'中'.repeat(400)}`],
    }
    for (const [why, addresses] of Object.entries(refused)) {
      for (const address of addresses) expect([address, outsideLink(address, own)]).toEqual([address, why])
    }
  })
})

describe('when the person is asked', () => {
  const url = 'https://example.com/'
  const asked = { url, host: 'example.com' }

  test('one question at a time, and only just after they pressed something', () => {
    const gate = linkGate(own)
    expect(gate.ask(url, false, 0)).toBe('unpressed')
    expect(gate.ask('https://aina.example.com/', true, 0)).toBe('own')
    expect(gate.ask(url, true, 0)).toEqual(asked)
    expect(gate.ask(url, true, 1)).toBe('asking')
  })

  test('not as long as the press on the answer may count as one in the app, and they are told so once', () => {
    const gate = linkGate(own)
    let now = 100_000
    for (let i = 0; i < 3; i++) {
      expect(gate.ask(url, true, now)).toEqual(asked)
      gate.answer(now)
      expect(gate.ask(url, true, now + 1000)).toBe('quiet')
      expect(gate.wait(now + 1000)).toBe(4500)
      // Enter answers as it goes down, so in its five thousandth millisecond a browser still counts it.
      expect(gate.ask(url, true, now + 5000)).toBe('quiet')
      expect(gate.wait(now + 5000)).toBe(0)
      now += 5500
    }
    expect(gate.ask(url, true, now)).toEqual(asked)
  })
})

describe('「開啟」', () => {
  afterEach(() => jest.useRealTimers())

  test('works after half a second without a press, and each press too early starts that anew', () => {
    jest.useFakeTimers()
    const shown: boolean[] = []
    const delay = linkDelay((works) => shown.push(works))
    for (let i = 0; i < 10; i++) {
      jest.advanceTimersByTime(499)
      expect(delay.press()).toBe(false)
    }
    expect(shown).not.toContain(true)
    jest.advanceTimersByTime(500)
    expect(shown.at(-1)).toBe(true)
    expect(delay.press()).toBe(true)
  })
})

test('a frame asks for a document by an id and nothing else', () => {
  const read = (data: unknown) => frameMessage(data, '/app/x/', 'https://aina.test/p/1')
  expect(read({ aina: 'doc', id: 'nd_1' })).toEqual({ aina: 'doc', id: 'nd_1' })
  for (const id of [undefined, 1, '', '../p', 'a?b', 'x'.repeat(101)]) expect(read({ aina: 'doc', id })).toBeNull()
})
