import { expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { hmac } from './sign'

test('it signs as the server does, whatever the length', () => {
  const key = Buffer.from(new Uint8Array(32).fill(7)).toString('base64url')
  for (let n = 0; n < 200; n++) {
    const message = `file_${'檔x'.repeat(n)}/${n}`
    expect(hmac(key, message)).toBe(createHmac('sha256', key).update(message).digest('base64url'))
  }
})
