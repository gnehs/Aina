/**
 * Tests that take seconds each and say nothing new while the code beside them is being written: a wait that
 * has to run out, the same guard tried in one more place. `bun run test`, `test:terminal` and `test:confined`
 * run them, so they are run before every release and by CI. `bun test <file>` leaves them out and says how many.
 * Working on what one of them guards: `AINA_ALL_TESTS=1 bun test <file>`.
 */
import { describe, test } from 'bun:test'

export const allTests = 'AINA_ALL_TESTS'
const all = !!process.env[allTests]

export const beforeRelease = test.skipIf(!all)
export const describeBeforeRelease = describe.skipIf(!all)
