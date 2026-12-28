import { expect, test } from 'bun:test'
import { isUntouched } from './template'

/**
 * What git calls the folder `apps/trip` that Aina made before an app's aina.json had a look. Those are in
 * people's repos, so this never changes.
 */
const beforeLooks = 'd7b28a3e87fd379147c9e78a04d644433c6b21ad'

test('a folder Aina made before there were looks is still known for one nobody wrote in', () => {
  expect(isUntouched(beforeLooks, 'trip')).toBe(true)
  expect(isUntouched(beforeLooks, 'other')).toBe(false)
  expect(isUntouched(beforeLooks.replace(/^./, 'z'), 'trip')).toBe(false)
})
