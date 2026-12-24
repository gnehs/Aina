import { expect, test } from 'bun:test'
import { initials } from './initials'

test('a Chinese name is read by its given name, any other by its first letter', () => {
  expect(['王小明', '小美', '陳', '歐陽小華（爸爸）', '🌸 阿明', 'amy chen', '  ', '🌸'].map(initials)).toEqual([
    '小明',
    '小美',
    '陳',
    '小華',
    '阿明',
    'A',
    '?',
    '?',
  ])
})
