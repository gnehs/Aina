import { describe, expect, test } from 'bun:test'
import { linkGate, outsideLink } from './app-frame'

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
    gate.answer(true, 2)
    expect(gate.ask(url, true, 3)).toEqual(asked)
  })

  test('not for a while after they said no, longer each time in a row', () => {
    const gate = linkGate(own)
    let now = 100_000
    for (const wait of [1000, 2000, 4000, 8000]) {
      expect(gate.ask(url, true, now)).toEqual(asked)
      gate.answer(false, now)
      expect(gate.ask(url, true, now + wait - 1)).toBe('quiet')
      now += wait
    }
    // Opening one, or a while of nothing, starts over.
    for (const [went, later] of [
      [true, 0],
      [false, 60_000],
    ] as const) {
      expect(gate.ask(url, true, now)).toEqual(asked)
      gate.answer(went, now)
      now += later
    }
    expect(gate.ask(url, true, now)).toEqual(asked)
    gate.answer(false, now)
    expect(gate.ask(url, true, now + 1000)).toEqual(asked)
  })
})
