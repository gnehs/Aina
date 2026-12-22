import { expect, test } from 'bun:test'
import { footprintKb } from './footprint'

test.if(process.platform === 'darwin')('reads what macOS charges a process for', () => {
  const before = footprintKb(process.pid) ?? 0
  const held = new Uint8Array(200 * 1024 * 1024).fill(1)
  const grown = (footprintKb(process.pid) ?? 0) - before
  expect(held[held.length - 1]).toBe(1)
  expect(grown).toBeGreaterThan(150 * 1024)
  expect(grown).toBeLessThan(400 * 1024)
  expect(footprintKb(2_000_000_000)).toBeNull()
})
