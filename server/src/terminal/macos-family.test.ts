/** Whose a process is as numbers are given again, from lists written here: nothing is started or ended. */
import { expect, test } from 'bun:test'
import { createFamily, type Seen } from './macos-family'

const program = process.pid
/** One line of the list: number, parent, group, and when it began. */
type Line = readonly [pid: number, parent: number, group: number, born: string]

function watched() {
  let all: Seen[] = []
  const family = createFamily(() => all)
  return {
    started: family.started,
    look(...lines: Line[]) {
      all = lines.map(([pid, parent, session, born]) => ({ pid, parent, session, born, memoryKb: 1 }))
      return family.members().map((p) => p.pid)
    },
  }
}
/** A command that has started 800 as its first process, and how to end that. */
function command() {
  const w = watched()
  const { promise, resolve } = Promise.withResolvers<void>()
  w.started({ pid: 800, exited: promise })
  return {
    ...w,
    async end() {
      resolve()
      await promise.finally(() => undefined)
    },
  }
}

test('a command, what it started and what that left to launchd are the project’s', async () => {
  const c = command()
  expect(c.look([800, program, 800, '1'], [801, 800, 800, '1'], [900, 1, 900, '1'])).toEqual([800, 801])
  await c.end()
  // 802 began after the last look and lost its parent before this one.
  expect(c.look([801, 1, 800, '1'], [802, 1, 800, '2'], [900, 1, 900, '1'])).toEqual([801, 802])
  expect(c.look([802, 1, 800, '2'], [803, 1, 800, '3'])).toEqual([802, 803])
})

test('what leaves its parent and its group is still known, until another has its number', async () => {
  const c = command()
  c.look([800, program, 800, '1'], [801, 800, 801, '1'])
  await c.end()
  expect(c.look([801, 1, 801, '1'], [802, 801, 802, '2'])).toEqual([801, 802])
  expect(c.look([801, 1, 801, '9'], [802, 1, 802, '2'], [803, 801, 801, '9'])).toEqual([802])
})

test('who gets the number of a command that ended is not the project’s, nor what they start', async () => {
  const c = command()
  c.look([800, program, 800, '1'])
  await c.end()
  expect(c.look([800, 1, 800, '9'], [801, 800, 800, '9'], [802, 801, 802, '9'])).toEqual([])
  // Also once they are gone and only their group still goes by that number.
  expect(c.look([801, 1, 800, '9'], [802, 801, 802, '9'])).toEqual([])
})

test('a group that was empty at a look has ended', async () => {
  const c = command()
  c.look([800, program, 800, '1'])
  await c.end()
  expect(c.look([900, 1, 900, '1'])).toEqual([])
  expect(c.look([801, 1, 800, '9'])).toEqual([])
})

test('a new command with the number of an old one is the project’s again', async () => {
  const c = command()
  c.look([800, program, 800, '1'])
  await c.end()
  expect(c.look([800, 70, 70, '9'])).toEqual([])
  // This program is given the same number once more.
  c.started({ pid: 800, exited: new Promise(() => undefined) })
  expect(c.look([800, program, 800, '10'], [801, 800, 800, '10'])).toEqual([800, 801])
})
