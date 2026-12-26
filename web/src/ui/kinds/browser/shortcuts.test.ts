import { expect, test } from 'bun:test'
import { shortcutOf } from './shortcuts'

const press = (key: string, held = '', code = '') => ({
  key,
  code,
  metaKey: held.includes('⌘'),
  ctrlKey: held.includes('⌃'),
  altKey: held.includes('⌥'),
  shiftKey: held.includes('⇧'),
})
const mac = (...k: Parameters<typeof press>) => shortcutOf(press(...k), true)
const pc = (...k: Parameters<typeof press>) => shortcutOf(press(...k), false)

test('a Mac uses Cmd, everything else Ctrl', () => {
  for (const [key, does] of [
    ['l', 'address'],
    ['r', 'reload'],
    ['f', 'find'],
    ['0', 'zoom_reset'],
    ['-', 'zoom_out'],
  ] as const) {
    expect([mac(key, '⌘'), pc(key, '⌃')]).toEqual([does, does])
    expect([mac(key, '⌃'), pc(key, '⌘'), mac(key), pc(key)]).toEqual([null, null, null, null])
  }
})

test('the ones that differ between them', () => {
  expect(mac('[', '⌘', 'BracketLeft')).toBe('back')
  expect(mac('「', '⌘', 'BracketLeft')).toBe('back')
  expect(pc('ArrowLeft', '⌥')).toBe('back')
  // Moves by a word on a Mac.
  expect(mac('ArrowLeft', '⌥')).toBeNull()
  expect(pc('d', '⌥')).toBe('address')
})

test('Shift makes another one, or none', () => {
  expect(mac('R', '⌘⇧')).toBe('reload_fresh')
  expect(pc('G', '⌃⇧')).toBe('find_previous')
  expect(pc('+', '⌃⇧')).toBe('zoom_in')
  expect(mac('l', '⌘⇧')).toBeNull()
})

test('what the person’s own browser keeps is left to it', () => {
  for (const key of ['t', 'w', 'n', '1', '9', 'c', 'v', 'a', 'z']) expect(mac(key, '⌘')).toBeNull()
})

test('history is where Chrome has it on each', () => {
  expect([mac('y', '⌘'), pc('h', '⌃')]).toEqual(['history', 'history'])
  expect([mac('h', '⌘'), pc('y', '⌃')]).toEqual([null, null])
})
