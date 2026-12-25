import { expect, test } from 'bun:test'
import { readSaid } from './pipe'

const read = (id: unknown, version: unknown) =>
  readSaid({ t: 'env', run: 'r', call: 1, asked: { kind: 'file', id, version, path: '/etc/passwd' } })

test('of a file a program names an id of bounded length and a version, and nothing else gets in', () => {
  expect(read('fil_1', null)).toEqual({
    t: 'env',
    run: 'r',
    call: 1,
    asked: { kind: 'file', id: 'fil_1', version: null },
  })
  expect(read('', 3)).toMatchObject({ asked: { id: '', version: 3 } })
  for (const id of ['x'.repeat(101), 5, null, undefined, ['fil_1']]) expect(read(id, null)).toBeNull()
  for (const version of [0, -1, 1.5, 2 ** 53, '1', undefined, Number.NaN]) expect(read('fil_1', version)).toBeNull()
})
