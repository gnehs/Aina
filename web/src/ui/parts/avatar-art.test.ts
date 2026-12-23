import { expect, test } from 'bun:test'
import { ARRANGEMENTS, agentArt, firstOf, hash, hueOf, type Leaf } from './avatar-art'

test('an id always gives the same picture, whatever computes it', () => {
  expect(['agt_01', 'usr_01ann', '夥伴', ''].map(hash)).toEqual([1702014533, 104733, 1033217981, 535972289])
  expect(agentArt('agt_01')).toMatchObject({ ground: '#8a6412', turn: 180 })
  expect(hueOf('usr_01ann')).toBe(30)
})

test('every way of standing is drawn inside the circle the picture is cut to', () => {
  // The curves of LEAF, half of it: the other half is its mirror.
  const curve = (p: readonly [number, number, number, number], t: number) =>
    (1 - t) ** 3 * p[0] + 3 * (1 - t) ** 2 * t * p[1] + 3 * (1 - t) * t ** 2 * p[2] + t ** 3 * p[3]
  const reach = ({ x, y, turn, size }: Leaf) => {
    const a = (turn * Math.PI) / 180
    let most = 0
    for (let t = 0; t <= 1; t += 0.05)
      for (const side of [1, -1]) {
        const [px, py] = [side * size * curve([0, 17, 17, 0], t), size * curve([-27, -15, 12, 27], t)]
        most = Math.max(
          most,
          Math.hypot(x - 32 + px * Math.cos(a) - py * Math.sin(a), y - 32 + px * Math.sin(a) + py * Math.cos(a)),
        )
      }
    return most
  }
  for (const a of ARRANGEMENTS) {
    for (const leaf of [...a.first, ...a.second]) expect(reach(leaf)).toBeLessThan(29)
    if (a.dot) expect(Math.hypot(a.dot.x - 32, a.dot.y - 32) + a.dot.r).toBeLessThan(29)
  }
})

test('the letter of a name is its first letter or number', () => {
  const read: Record<string, string> = {
    小安: '小',
    '（林）美玲': '林',
    '3號': '3',
    ' ann': 'A',
    ａｎｎ: 'A',
    '🌱 芽': '芽',
    '👩‍🌾': '?',
    '': '?',
  }
  expect(Object.keys(read).map(firstOf)).toEqual(Object.values(read))
})
