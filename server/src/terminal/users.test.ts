import { expect, test } from 'bun:test'
import { firstUser, lastUser, userFor } from './users'

const none = { own: undefined, others: [], aina: [1000, 1000], last: 0 }

test('a project keeps the number of its folder, and a new one gets the next that was never given out', () => {
  expect(userFor({ ...none, own: 20_005 })).toBe(20_005)
  expect(userFor(none)).toBe(firstUser)
  expect(userFor({ ...none, others: [20_005], last: 20_002 })).toBe(20_006)
  expect(userFor({ ...none, others: [20_005], last: 20_009 })).toBe(20_010)
})

test('a number that is another project’s, aina’s or nobody’s to have is not kept', () => {
  expect(userFor({ ...none, own: 20_005, others: [20_005] })).toBe(20_006)
  expect(userFor({ ...none, own: firstUser, aina: [firstUser, 100] })).toBe(firstUser + 1)
  // A project's group has its user's number, so aina's group is taken too.
  expect(userFor({ ...none, own: firstUser, aina: [99, firstUser] })).toBe(firstUser + 1)
  for (const own of [0, 99, 1000, firstUser - 1, lastUser + 1, 1_000_000]) {
    expect(userFor({ ...none, own })).toBe(firstUser)
  }
})

test('aina’s own number is passed over when a new one is given out, also as the very first', () => {
  expect(userFor({ ...none, aina: [firstUser, firstUser + 1] })).toBe(firstUser + 2)
  expect(userFor({ ...none, others: [20_005], aina: [20_006, 20_006] })).toBe(20_007)
})

test('a number from elsewhere does not push the next one out of the range, and at its end there is none', () => {
  expect(userFor({ ...none, others: [1_000_000], last: 1_000_000 })).toBe(firstUser)
  expect(userFor({ ...none, others: [lastUser] })).toBeNull()
  expect(userFor({ ...none, own: lastUser })).toBe(lastUser)
})
