/** What an agent may read of the developer tools, without a browser. */
import { describe, expect, test } from 'bun:test'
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
  test('where a script line is stays readable', () => {
    expect(mask.place('https://a.example/app.js?v=9:12:3')).toBe('https://a.example/app.js?v=***:12:3')
    expect(
      mask.text('TypeError: no\n    at go (https://a.example/app.js?v=9:12:3)\n    at https://a.example/:4:5'),
    ).toBe('TypeError: no\n    at go (https://a.example/app.js?v=***:12:3)\n    at https://a.example/:4:5')
  })
})
