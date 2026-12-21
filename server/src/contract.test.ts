import { expect, test } from 'bun:test'
import { actions, contracted } from './registry'

test('the web contract lists every registered action under its own name', () => {
  expect(Object.entries(contracted).map(([name, def]) => [name, def.name])).toEqual(
    Object.entries(contracted).map(([, def]) => [def.name, def.name]),
  )
  expect(new Set<unknown>(Object.values(contracted))).toEqual(new Set<unknown>(actions))
})
