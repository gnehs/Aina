import { expect, test } from 'bun:test'
import type { Project, ProjectId, SectionId } from '../../domain'
import { endOf, placeIn } from '../../state/sections'
import { type Area, landingAt } from './section-drop'

const block = (id: string, top: number, bottom: number) => ({ id, top, bottom, key: `p:${id}`, last: `p:${id}` })
const areas: Area[] = [
  { section: 'trips', top: 0, bottom: 100, blocks: [block('a', 30, 60), { ...block('b', 60, 100), last: 'n:page' }] },
  { section: 'empty', top: 110, bottom: 160, blocks: [] },
  { section: 'mine', top: 170, bottom: 230, blocks: [block('m', 200, 230)] },
  { section: 'shared', top: 240, bottom: 300, blocks: [block('s', 270, 300)] },
]
const at = (y: number, from = 'mine') => landingAt(areas, from, new Set(['trips', 'empty', 'mine']), y, 10)

test('the upper half of a row goes in front of it, the lower half after it', () => {
  expect(at(40)).toEqual({ section: 'trips', before: 'a', line: { key: 'p:a', edge: 'before' } })
  expect(at(55)).toEqual({ section: 'trips', before: 'b', line: { key: 'p:b', edge: 'before' } })
})

test('the heading and the end mean the end, with the line under the lowest row shown', () => {
  const end = { section: 'trips', before: null, line: { key: 'n:page', edge: 'after' as const } }
  expect(at(10)).toEqual(end)
  expect(at(95)).toEqual(end)
})

test('an empty or folded section takes it, with no row to draw a line at', () => {
  expect(at(130)).toEqual({ section: 'empty', before: null, line: null })
  expect(at(105)).toEqual({ section: 'empty', before: null, line: null })
})

test('its own section and what is off the list change nothing, and a section it cannot go to takes nothing', () => {
  expect(at(215)).toBeNull()
  expect(at(500)).toBeNull()
  expect(at(280)).toEqual({ section: null, before: null, line: null })
})

const project = (id: string, sectionId: string | null = null, role = 'owner') =>
  ({ id: id as ProjectId, sectionId: sectionId as SectionId | null, role }) as Project

test('a project is said to go after the one that is in front of where it lands', () => {
  const all = [project('a', 's'), project('x'), project('b', 's'), project('y')]
  const members = ['a', 'b'] as ProjectId[]
  const y = 'y' as ProjectId
  expect(placeIn(all, y, members, 'b' as ProjectId)).toBe('x' as ProjectId)
  expect(placeIn(all, y, members, 'a' as ProjectId)).toBeNull()
  expect(placeIn(all, y, members, null)).toBe('b' as ProjectId)
  // Nothing to stand beside: it keeps its place.
  expect(placeIn(all, y, [], null)).toBe('b' as ProjectId)
})

test('taken out of a section, it goes to the end of its own kind of those in none', () => {
  const all = [project('a', 's'), project('x'), project('theirs', null, 'view'), project('y')]
  expect(endOf(all, 'a' as ProjectId, null)).toBe('y' as ProjectId)
  expect(endOf([...all, project('other', null, 'view')], 'a' as ProjectId, null)).toBe('y' as ProjectId)
})
