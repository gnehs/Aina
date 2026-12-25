import { expect, test } from 'bun:test'
import type { NodeId, ProjectId } from '../../domain'
import {
  type Change,
  choicesOf,
  countOff,
  type Hidden,
  isProjectTicked,
  isShown,
  projectChanges,
  withChange,
} from './choices'
import { createHidden } from './hidden'

const trip = 'prj_1' as ProjectId
const work = 'prj_2' as ProjectId
const node = (id: string) => id as NodeId
const sources = [
  { projectId: trip, nodeId: node('plans'), title: '行程' },
  { projectId: trip, nodeId: node('stays'), title: '住宿' },
  { projectId: trip, nodeId: node('stays'), title: '住宿' },
  { projectId: work, nodeId: node('todo'), title: '待辦' },
]
const shownOf = (hidden: readonly Hidden[]) => sources.filter((s) => isShown(s, hidden)).map((s) => s.title)
/** The line of one project, by its place in the panel. */
const line = (hidden: readonly Hidden[], at: number) => {
  const found = choicesOf(sources, hidden)[at]
  if (!found) throw new Error('no such line')
  return found
}
const after = (hidden: readonly Hidden[], changes: readonly Change[]) => changes.reduce(withChange, hidden)

test('a database with two tables is one choice, and a project turned off keeps what was chosen under it', () => {
  let hidden: readonly Hidden[] = [{ projectId: trip, nodeId: node('stays') }]
  const first = line(hidden, 0)
  expect(first.databases.map((d) => [d.title, d.on])).toEqual([
    ['行程', true],
    ['住宿', false],
  ])
  expect(isProjectTicked(first)).toBe(true)

  hidden = after(hidden, projectChanges(first, false))
  expect(shownOf(hidden)).toEqual(['待辦'])
  const off = line(hidden, 0)
  expect(off.databases.map((d) => d.on)).toEqual([true, false])

  hidden = after(hidden, projectChanges(off, true))
  expect(shownOf(hidden)).toEqual(['行程', '待辦'])
})

test('the one line of a project with one database turns on both', () => {
  // Turned off on its own while the project still had a second database.
  const hidden: Hidden[] = [{ projectId: work, nodeId: node('todo') }]
  const only = line(hidden, 1)
  expect(isProjectTicked(only)).toBe(false)
  expect(shownOf(after(hidden, projectChanges(only, true)))).toContain('待辦')
})

test('what is counted as off is the lines that are unticked', () => {
  const stays = { projectId: trip, nodeId: node('stays') }
  expect(countOff(choicesOf(sources, []))).toBe(0)
  expect(countOff(choicesOf(sources, [stays]))).toBe(1)
  expect(countOff(choicesOf(sources, [stays, { projectId: trip, nodeId: null }]))).toBe(1)
  // What has no source any more is nothing to count.
  expect(countOff(choicesOf(sources, [{ projectId: trip, nodeId: node('gone') }]))).toBe(0)
})

function held() {
  const sent: { change: Change; answer: (saved: boolean) => void }[] = []
  const said: ('failed' | 'arrived')[] = []
  const store = createHidden({
    send: (_, change) =>
      new Promise((ok, no) => sent.push({ change, answer: (saved) => (saved ? ok(undefined) : no(new Error())) })),
    failed: () => said.push('failed'),
    arrived: () => said.push('arrived'),
  })
  /** Answers what has been sent, one after another, as each goes out. */
  const answer = async (...saved: boolean[]) => {
    for (const one of saved) {
      const next = sent.shift()
      if (!next) throw new Error('nothing was sent')
      next.answer(one)
      await new Promise((r) => setTimeout(r))
    }
  }
  /** What a read says that is asked for now and answered at once. */
  const read = (hidden: readonly Hidden[]) => store.heard(null, hidden, store.mark(null))
  return { store, sent, answer, read, said }
}
const plans = { projectId: trip, nodeId: node('plans') }
const stays = { projectId: trip, nodeId: node('stays') }
const todo = { projectId: work, nodeId: node('todo') }

test('a tick shows at once, on its own calendar only, and the last one asked is what stays', async () => {
  const { store, sent, answer } = held()
  store.set(null, [{ ...plans, shown: false }])
  store.set(null, [{ ...plans, shown: true }])
  store.set(null, [{ ...plans, shown: false }])
  expect(store.of(null)).toEqual([plans])
  expect(store.of(trip)).toEqual([])
  // Never two on their way for the same thing, or the one that comes in last would be what stays.
  expect(sent).toHaveLength(1)
  await answer(true, true)
  expect(sent).toHaveLength(0)
  expect(store.of(null)).toEqual([plans])
  expect(store.unsaved()).toBe(false)
})

test('ticks of different things do not wait for each other', () => {
  const { store, sent } = held()
  store.set(null, [{ ...plans, shown: false }])
  store.set(null, [{ ...stays, shown: false }])
  store.set(null, [{ ...todo, shown: false }])
  expect(sent.map((s) => s.change.nodeId)).toEqual([plans.nodeId, stays.nodeId, todo.nodeId])
})

test('a page that is about to go sends how everything not answered yet is to be, and says that something is', () => {
  const { store, sent } = held()
  store.set(null, [{ ...plans, shown: false }])
  store.set(null, [{ ...plans, shown: true }])
  store.set(null, [{ ...stays, shown: false }])
  sent.length = 0
  store.sendAll()
  expect(store.unsaved()).toBe(true)
  expect(sent.map((s) => s.change)).toEqual([
    { ...plans, shown: true },
    { ...stays, shown: false },
  ])
})

test('what is not saved goes back, and is said', async () => {
  const { store, answer, read, said } = held()
  store.set(null, [{ ...plans, shown: false }])
  await answer(false)
  expect(store.of(null)).toEqual([])
  expect(store.unsure(null)).toBe(true)
  expect(read([])).toBe(true)
  expect(store.unsure(null)).toBe(false)
  expect(said).toEqual(['failed'])
})

test('what was saved though its answer never came shows as saved once it is read, and nothing says otherwise', async () => {
  const { store, answer, read, said } = held()
  store.set(null, [{ ...plans, shown: false }])
  await answer(false)
  expect(read([plans])).toBe(true)
  expect(store.of(null)).toEqual([plans])
  expect(said).toEqual(['failed', 'arrived'])
})

test('of what got no answer only the last one asked for counts', async () => {
  const { store, answer, said } = held()
  store.set(null, [{ ...plans, shown: false }])
  store.set(null, [{ ...plans, shown: true }])
  await answer(false, true)
  expect(store.of(null)).toEqual([])
  expect(store.unsure(null)).toBe(false)
  expect(said).toEqual([])
})

test('an answer asked for before a write was done is not taken, and has to be asked for again', async () => {
  const { store, answer, read } = held()
  for (const saved of [true, false]) {
    const before = store.mark(null)
    store.set(null, [{ ...plans, shown: false }])
    await answer(saved)
    // Another device turned something off meanwhile, and what it says of this one may be from before.
    expect(store.heard(null, [stays], before)).toBe(false)
    expect(store.of(null)).toEqual([plans])
  }
  // One asked for afterwards is what the server has, wherever it was changed.
  expect(read([stays, plans])).toBe(true)
  expect(store.of(null)).toEqual([stays, plans])
  expect(read([])).toBe(true)
  expect(store.of(null)).toEqual([])
})
