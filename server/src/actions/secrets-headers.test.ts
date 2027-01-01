import { expect, test } from 'bun:test'
import { checkHeaders } from './secrets'

/** The headers a caller may write for a request aina sends with a secret (actions/secrets.ts). */
const check =
  (headers: Record<string, string>, taken: string | null = null) =>
  () =>
    checkHeaders(headers, 'headers', taken)

test('a plain header a caller writes is allowed', () => {
  expect(check({ 'x-trace-id': 'abc', accept: 'application/json' })).not.toThrow()
})

test('a header that would override the method is refused, so a read cannot be turned into a write', () => {
  for (const name of [
    'x-http-method-override',
    'X-HTTP-Method-Override',
    'x-method-override',
    'x-method',
    'x-http-method',
  ]) {
    expect(check({ [name]: 'DELETE' })).toThrow()
  }
})

test('the headers aina writes itself, and ones that sign a request in, are still refused', () => {
  expect(check({ authorization: 'Bearer x' })).toThrow()
  expect(check({ cookie: 'a=b' })).toThrow()
  expect(check({ host: 'elsewhere.example.com' })).toThrow()
  expect(check({ 'x-key': 'v' }, 'x-key')).toThrow() // the header the secret itself owns
})
