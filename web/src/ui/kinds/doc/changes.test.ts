import { expect, test } from 'bun:test'
import { type Change, changesIn } from './changes'

const applied = (was: string, changes: readonly Change[]) =>
  changes.toReversed().reduce((s, { start, end, put }) => s.slice(0, start) + put + s.slice(end), was)

test('two places far apart are two changes, and what is between them is left alone', () => {
  const middle = Array.from({ length: 500 }, (_, i) => `第 ${i} 段`).join('\n\n')
  const was = `開頭\n\n${middle}\n\n結尾👍`
  const now = `開頭改過\n\n${middle}\n\n結尾👎`
  expect(changesIn(was, now)).toEqual([
    { start: 2, end: 2, put: '改過' },
    { start: was.length - 2, end: was.length, put: '👎' },
  ])
})

test('whatever changed, the changes make the new text of the old one', () => {
  let seed = 47
  const below = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return Math.floor((seed / 2147483648) * n)
  }
  const line = () => ['', '', '* 一', '甲👍', '甲👎', `第 ${below(30)} 段`][below(6)] as string
  for (let i = 0; i < 2000; i++) {
    const lines = Array.from({ length: below(12) }, line)
    const changed = [...lines]
    for (let n = below(4); n > 0; n--)
      changed.splice(below(changed.length + 1), below(3), ...Array.from({ length: below(3) }, line))
    if (below(5) === 0) changed.push(...changed.splice(0, below(4)))
    const [was, now] = [lines.join('\n'), changed.join('\n')]
    expect(applied(was, changesIn(was, now))).toBe(now)
  }
})
