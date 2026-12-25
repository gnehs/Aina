import { expect, test } from 'bun:test'
import { createECDH } from 'node:crypto'
import { importJWK, jwtVerify } from 'jose'
import { openPush } from '../testing/push'
import { newVapidKey, sealPush, vapidHeader, vapidPublicKey } from './push-crypto'

const b = (s: string) => Buffer.from(s, 'base64url')

/** RFC 8291, appendix A. */
const example = {
  plain: 'When I grow up, I want to be a watermelon',
  senderPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  receiverPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  sent: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
}

test('a message is sealed as the standard’s own example has it, and the receiver reads it', () => {
  const sealed = sealPush(
    Buffer.from(example.plain),
    { p256dh: b(example.p256dh), auth: b(example.auth) },
    { salt: b(example.salt), privateKey: b(example.senderPrivate) },
  )
  expect(sealed.toString('base64url')).toBe(example.sent)
  const receiver = createECDH('prime256v1')
  receiver.setPrivateKey(b(example.receiverPrivate))
  expect(openPush(sealed, receiver, b(example.auth))).toBe(example.plain)
})

test('the header proves with the server’s key which push service it is for and who it is from', async () => {
  const key = newVapidKey()
  const now = Date.now()
  const header = await vapidHeader(key, 'https://push.example.com', 'https://aina.example.com', now)
  const [, token = '', publicKey] = header.match(/^vapid t=([^,]+), k=(.+)$/) ?? []
  expect(publicKey).toBe(vapidPublicKey(key))
  const { d: _, ...shown } = key
  const { payload, protectedHeader } = await jwtVerify(token, await importJWK(shown, 'ES256'), {
    audience: 'https://push.example.com',
  })
  expect(protectedHeader.alg).toBe('ES256')
  expect(payload.sub).toBe('https://aina.example.com')
  expect((payload.exp ?? 0) - now / 1000).toBeLessThanOrEqual(24 * 60 * 60)
})
