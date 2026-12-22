/** What an agent may read of the developer tools, without a browser. */
import { describe, expect, test } from 'bun:test'
import { randomSecret } from '../auth/logins'
import { maskFor } from './devtools-mask'

const secret = 'pa&ss "horse" 7'
const mask = maskFor([secret, 'pa&ss'], '〔藏〕')

describe('what is hidden from an agent', () => {
  test('a password, however the page wrote it', () => {
    const forms = [
      secret,
      encodeURIComponent(secret),
      JSON.stringify({ secret }),
      new URLSearchParams([['p', secret]]).toString(),
    ]
    for (const form of forms) {
      const shown = mask.text(`before ${form} after`)
      expect(shown).not.toContain('horse')
      expect(shown).toStartWith('before ')
      expect(shown).toEndWith(' after')
    }
  })
  test('the part of a password that shortening left', () => {
    expect(mask.text(`token pa&ss "ho…`)).toBe('token 〔藏〕…')
    expect(mask.text(`{a: 'x…rse" 7'}`)).toBe(`{a: 'x…〔藏〕'}`)
  })
  test('the values in an address, but not their names', () => {
    expect(mask.url('https://u:p@a.example/x/y?token=1&next=/z?a=b&bare#access_token=2')).toBe(
      'https://a.example/x/y?token=***&next=***&***#***',
    )
    expect(mask.url('https://a.example/x')).toBe('https://a.example/x')
    expect(mask.text('GET https://a.example/x?token=abc 404, then /y?key=def&n=1')).toBe(
      'GET https://a.example/x?token=*** 404, then /y?key=***&n=***',
    )
  })
  test('what a request says who it is with, on any page', () => {
    expect(mask.text('authorization: Bearer abc.DEF-123_x= was sent')).toBe('authorization: Bearer *** was sent')
    expect(mask.text('the bearer of news')).toBe('the bearer of news')
  })
  test('the keys Aina gives the page of an app, wherever the page puts them', () => {
    const app = maskFor([], '〔藏〕', true)
    for (let i = 0; i < 200; i++) {
      const key = randomSecret()
      const said = [
        app.text(JSON.stringify({ token: key })),
        app.text(encodeURIComponent(`"${key}"`)),
        app.text(`{token: '${key.slice(0, 30)}…'} …${key.slice(-14)}'`),
        app.url(`https://a.example/_aina/p/${key}/main.js`),
        app.place(`https://a.example/_aina/p/${key}/main.js:1:2`),
      ].join()
      expect(said).not.toContain(key.slice(0, 12))
      expect(said).not.toContain(key.slice(-12))
    }
    expect(app.place(`https://a.example/_aina/p/${randomSecret()}/main.js:1:2`)).toBe(
      'https://a.example/_aina/p/***/main.js:1:2',
    )
    expect(app.text('a-rather-long-name-with-hyphens 01MAEWE0PWECFTY4WJE0F85CDA')).toContain('hyphens 01MAEW')
  })
  test('where a script line is stays readable', () => {
    expect(mask.place('https://a.example/app.js?v=9:12:3')).toBe('https://a.example/app.js?v=***:12:3')
    expect(
      mask.text('TypeError: no\n    at go (https://a.example/app.js?v=9:12:3)\n    at https://a.example/:4:5'),
    ).toBe('TypeError: no\n    at go (https://a.example/app.js?v=***:12:3)\n    at https://a.example/:4:5')
  })
})
