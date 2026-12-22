import { expect, test } from 'bun:test'
import { parseBlock } from '../../../../../server/src/kinds/doc/blocks'
import { type Block, imageBlockFor, insertedAfter, linkedExternal } from './blocks'

const plain = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }
const line = (id: string, words: string): Block => ({
  id,
  type: 'paragraph',
  props: plain,
  content: words ? [{ type: 'text', text: words, styles: {} }] : [],
  children: [],
})
const picture = imageBlockFor('p', 'fl_01JEXAMPLE0000000000000000', 2, { naturalWidth: 40, naturalHeight: 30 })
const web = (url: string, name = ''): Block => ({ ...picture, props: { ...(picture.props as object), url, name } })
const ids = (doc: readonly Block[]) => doc.map((b) => b.id)

test('a new picture goes after its place, takes an empty line, and stays ahead of the trailing one', () => {
  const doc = [line('a', '一'), line('b', ''), line('c', '二'), line('end', '')]
  expect(ids(insertedAfter(doc, 'a', picture))).toEqual(['a', 'p', 'b', 'c', 'end'])
  expect(ids(insertedAfter(doc, 'b', picture))).toEqual(['a', 'p', 'c', 'end'])
  expect(ids(insertedAfter(doc, null, picture))).toEqual(['a', 'b', 'c', 'p', 'end'])
  expect(ids(insertedAfter(doc, 'gone', picture))).toEqual(['a', 'b', 'c', 'p', 'end'])
})

test('a picture from another site becomes a link the server takes; one already held there stays', () => {
  const doc = [picture, web('https://example.com/a.png', '外面'), web('data:image/png;base64,AAAA'), web('')]
  const [kept, link, dropped, empty] = linkedExternal(doc, new Set())
  expect(kept).toBe(picture)
  expect(link).toMatchObject({ type: 'paragraph', content: [{ type: 'link', href: 'https://example.com/a.png' }] })
  expect([dropped?.content, empty?.content]).toEqual([[], []])
  for (const b of [kept, link, dropped, empty]) expect(parseBlock(JSON.stringify(b)).ok).toBe(true)
  const held = [web('https://example.com/a.png')]
  expect(linkedExternal(held, new Set(['https://example.com/a.png']))).toBe(held)
})
