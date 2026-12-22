import { describe, expect, test } from 'bun:test'
import { parseBlock } from '../../../../../server/src/kinds/doc/blocks'
import { type Block, droppedPictures, imageBlockFor, insertedAfter, linkedExternal, normalize, stable } from './blocks'
import { opened } from './testing'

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

test('a picture the library does not have is left as its alt text', () => {
  const url = 'aina://file/fl_00000000000000000000000000/1'
  const image = { id: 'a', type: 'image', props: { url, name: '地圖' }, children: [] }
  const doc = [image]
  expect(droppedPictures(doc, new Set())).toBe(doc)
  expect(droppedPictures(doc, new Set([url]))).toMatchObject([
    { id: 'a', type: 'paragraph', content: [{ type: 'text', text: '地圖' }] },
  ])
})

const props = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }
const paragraph = (content: unknown[]): Block => ({ id: 'a', type: 'paragraph', props, content, children: [] })
const words = (text: string, styles = {}) => ({ type: 'text', text, styles })
const link = (href: string, ...content: unknown[]) => ({ type: 'link', href, content })

describe('a stored block reads the same as the editor gives it back', () => {
  test('neighbours that look the same are one, in text, in a link, in a cell and in what is nested', () => {
    const cut = [words('one '), words('two'), link('https://a.example/', words('x'), words('y'))]
    const whole = [words('one two'), link('https://a.example/', words('xy'))]
    expect(normalize(paragraph(cut)).content).toEqual(whole)
    expect(normalize({ ...paragraph([]), type: 'bulletListItem', children: [paragraph(cut)] }).children).toEqual([
      paragraph(whole),
    ])
    const table = (content: unknown[]): Block => ({
      ...{ id: 't', type: 'table', props: { textColor: 'default' }, children: [] },
      content: {
        type: 'tableContent',
        columnWidths: [null],
        rows: [{ cells: [{ type: 'tableCell', content, props: { ...props, colspan: 1, rowspan: 1 } }] }],
      },
    })
    expect(normalize(table(cut))).toEqual(table(whole))
    expect(stable(normalize(opened(table(cut))))).toBe(stable(normalize(table(cut))))
  })

  test('however the text is cut, styled, linked and broken into lines', () => {
    let seed = 7
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % n
    }
    const run = () =>
      words(
        ['', 'a', 'b ', '\n', '\nc', 'd\n', 'e\n\nf'][random(7)] ?? '',
        [{}, {}, { bold: true }, { code: true }][random(4)],
      )
    const some = (n: number) => Array.from({ length: random(n) }, run)
    for (let i = 0; i < 3000; i++) {
      const content = Array.from({ length: random(6) }, () =>
        random(3) ? run() : link(`https://${random(2)}.example/`, ...some(4)),
      )
      const b = paragraph(content)
      const back = opened(b)
      const said = JSON.stringify(content)
      expect(stable(normalize(b)), said).toBe(stable(normalize(back)))
      expect(stable((normalize(back) as Block).content), said).toBe(stable((back as Block).content))
    }
  })
})
