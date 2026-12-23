import { expect, test } from 'bun:test'
import { moveAsks, movedFrom, needOf } from './connections-need'
import type { Connection } from './store'

const [from, to] = ['https://photos.example.com', 'https://pictures.example.com']
const changed: Connection = {
  name: 'immich',
  url: to,
  write: false,
  key: { of: 'each', header: 'x-api-key', prefix: '' },
  detail: '',
  agreed: false,
  agreedBefore: { url: from, write: false, key: { of: 'each', header: 'x-api-key', prefix: '' } },
  live: null,
  yourKey: 'stale',
  sharedKey: null,
  keyWasFor: from,
  closed: false,
}

test('only someone who has to paste again is told to, and everybody sees both addresses', () => {
  const said = (c: Connection, owner = false) => [movedFrom(c), moveAsks(c, owner)]
  expect(said(changed)).toEqual([from, 'paste'])
  expect(said(changed, true)).toEqual([from, 'agree'])
  // The owner's key, no key, and someone who never pasted one.
  const shared: Connection = {
    ...changed,
    key: { of: 'project', header: 'x-api-key', prefix: '' },
    yourKey: null,
    sharedKey: 'stale',
  }
  expect(said(shared)).toEqual([from, null])
  expect(said({ ...changed, key: null, yourKey: null, keyWasFor: null })).toEqual([from, null])
  expect(said({ ...changed, yourKey: 'none', keyWasFor: null })).toEqual([from, null])
  // Back at the address the key was pasted for, after the owner had agreed to the other one.
  expect(
    said({
      ...changed,
      url: from,
      agreedBefore: { url: to, write: false, key: changed.key },
      yourKey: 'set',
      keyWasFor: null,
    }),
  ).toEqual([to, null])
})

test('an owner who is asked to put a version live is not asked a second time to agree, and is still told of a key', () => {
  const said = (c: Connection, atPublish: boolean) =>
    needOf({ manages: true, kept: [], connections: [c] }, true, atPublish)?.press ?? null
  expect([said(changed, false), said(changed, true)]).toEqual(['看看', null])
  const agreed: Connection = { ...changed, agreed: true, agreedBefore: null, yourKey: 'none', keyWasFor: null }
  expect([said(agreed, false), said(agreed, true)]).toEqual(['連接', '連接'])
})
