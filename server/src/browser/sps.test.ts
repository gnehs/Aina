/**
 * Heads as encoders write them, without the word that nothing comes out of order. ffmpeg's `trace_headers`
 * read what is expected here: `max_num_reorder_frames` 0, and as many pictures to keep as the head refers to.
 */
import { expect, test } from 'bun:test'
import { shownInOrder } from './sps'

const picture = '0000000168ebec b22c 00000165888400 1234'.replaceAll(' ', '')
const said = (head: string) =>
  shownInOrder(Buffer.from(`00000001${head}${picture}`, 'hex'))
    .toString('hex')
    .slice(8, -picture.length)

test.each([
  [
    'as NVIDIA leaves it out',
    '6764002aacb402d035f27370202064000003000400000301e210',
    '6764002aacb402d035f27370202064000003000400000301e23c2010a8',
  ],
  [
    'with its rate described',
    '6764001eacb201405ff2e02d40408090000003001000000303c626000f424001e84a4c3002',
    '6764001eacb201405ff2e02d40408090000003001000000303c626000f424001e84a4c300784021240',
  ],
  ['with nothing on showing it', '6764002aacb402d035f268', '6764002aacb402d035f2700f08042a'],
])('a decoder is told that pictures come in order: %s', (_, head, told) => {
  expect(said(head)).toBe(told)
  expect(said(told)).toBe(told)
})

test('what is no head it knows stays as it is', () => {
  for (const other of ['', 'ffd8ffe0', '0000000167', '000000016764002aacb4', picture]) {
    expect(shownInOrder(Buffer.from(other, 'hex')).toString('hex')).toBe(other)
  }
})
