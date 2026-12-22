import { expect, test } from 'bun:test'
import { packageChanges } from './app-packages'

const p = (name: string, version: string, bytes = 1) => ({ name, version, bytes })

test('what a version adds, drops, moves to another version and keeps', () => {
  expect(
    packageChanges(
      [p('dayjs', '1.0.0'), p('leaflet', '1.9.3', 10), p('old', '1.0.0')],
      [p('new', '1.0.0'), p('dayjs', '1.0.0', 2), p('leaflet', '1.9.4', 12)],
    ),
  ).toEqual({
    added: [p('new', '1.0.0')],
    removed: [p('old', '1.0.0')],
    changed: [{ name: 'leaflet', from: '1.9.3', to: '1.9.4', bytes: 12 }],
    same: 1,
  })
})

test('a second version of a package is one more, not another version of the first', () => {
  const both = [p('d3', '1.0.0'), p('d3', '2.0.0')]
  expect(packageChanges([p('d3', '1.0.0')], both)).toMatchObject({ added: [p('d3', '2.0.0')], changed: [], same: 1 })
  expect(packageChanges(both, [p('d3', '3.0.0')])).toMatchObject({
    added: [p('d3', '3.0.0')],
    removed: both,
    changed: [],
  })
})
