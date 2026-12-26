import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Input, Textarea } from './Field'
import { SearchSelect } from './SearchSelect'

const keepsOut = 'data-1p-ignore'

test('a field whose autoComplete is off keeps password managers out too', () => {
  expect(renderToStaticMarkup(createElement(Input, { autoComplete: 'off' }))).toContain(keepsOut)
  expect(renderToStaticMarkup(createElement(Textarea, { autoComplete: 'off' }))).toContain(keepsOut)
  expect(renderToStaticMarkup(createElement(SearchSelect, { options: [] }))).toContain(keepsOut)
})

test('a field that says nothing, or names what goes in it, can be filled in', () => {
  expect(renderToStaticMarkup(createElement(Input, {}))).not.toContain(keepsOut)
  expect(renderToStaticMarkup(createElement(Input, { autoComplete: 'username' }))).not.toContain(keepsOut)
})
