import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Avatar } from './Avatar'
import { sized } from './sized'

const file = '/app/album/_aina/file/pg_1/1900000000000/mac-_1/fl_01ABC/0'

test('only an address fileUrl() made asks for a size, and only if it says nothing of its own', () => {
  expect(sized(file, 'small')).toBe(`${file}?size=small`)
  expect(sized(`https://aina.test${file}`, 'large')).toBe(`https://aina.test${file}?size=large`)
  expect(sized(`${file}?v=2`, 'large')).toBe(`${file}?v=2&size=large`)
  for (const left of [
    `${file}?download`,
    `${file}?size=large`,
    'https://example.com/photo.jpg',
    'data:image/png;base64,AAAA',
    '/app/album/_aina/map/pg_1/1900000000000/mac/district',
  ]) {
    expect(sized(left, 'small')).toBe(left)
  }
})

test('an avatar asks for the small one of a file', () => {
  expect(renderToStaticMarkup(createElement(Avatar, { name: '小安', src: file }))).toContain(`src="${file}?size=small"`)
})
