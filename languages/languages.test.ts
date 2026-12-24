import { expect, test } from 'bun:test'
import { allProblems } from './check'
import { behind, caughtUp } from './lock'
import { strange } from './words'

/** Each line begins with the file to change. `bun run languages` says the same, and does what a program can. */
test('every language says what the original says now', async () => {
  expect(await allProblems()).toEqual([])
})

test('a sentence changed after it was translated is behind until its translation changes too', () => {
  const locked = { sidebar: 'aaaa.1111' }
  const changed = new Map([['sidebar', { original: 'bbbb', translation: '1111' }]])
  expect(behind(locked, changed)).toEqual(['sidebar'])
  expect(caughtUp(locked, changed, () => false)).toEqual(locked)
  expect(caughtUp(locked, changed, () => true)).toEqual({ sidebar: 'bbbb.1111' })
  const translated = new Map([['sidebar', { original: 'bbbb', translation: '2222' }]])
  expect(caughtUp(locked, translated, () => false)).toEqual({ sidebar: 'bbbb.2222' })
})

test('words of another language are found', () => {
  expect(strange('en', 'Save 檔案', undefined)).not.toBeNull()
  expect(strange('ja', 'この檔案を保存', undefined)).not.toBeNull()
  expect(strange('ja', 'このファイルを保存', undefined)).toBeNull()
})
