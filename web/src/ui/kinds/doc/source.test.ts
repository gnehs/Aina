/** The Markdown editor's text against the doc's blocks, with the server's parser standing in for the page's. */
import { describe, expect, test } from 'bun:test'
import { parseBlock } from '../../../../../server/src/kinds/doc/blocks'
import { type Block, normalize } from './blocks'
import { blockAt, blocksOf, edited, folded, fromBlocks, type Memory, read, remember, startsOf, textOf } from './source'
import { codec } from './testing'

const plain = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }
const block = (id: string, type: string, words: string, props: object = {}): Block => ({
  id,
  type,
  props: { ...plain, ...props },
  content: words ? [{ type: 'text', text: words, styles: {} }] : [],
  children: [],
})
const p = (id: string, words: string) => block(id, 'paragraph', words)

/** Things Markdown cannot write: spaces at the ends, an empty line, a title-less heading. */
const doc: Block[] = [
  p('a', '  開頭有空白  '),
  p('gap', ''),
  block('h', 'heading', '', { level: 2 }),
  p('b', '第二段 <T>'),
  block('one', 'bulletListItem', '一'),
  block('two', 'bulletListItem', '二 '),
  p('c', '最後'),
]

const type = (text: string, from: string, to: string) => {
  expect(text).toContain(from)
  return text.replace(from, to)
}
const byId = (blocks: Block[]) => new Map(blocks.map((b) => [b.id, b]))
const words = (b: Block | undefined) => (b?.content as { text: string }[] | undefined)?.map((c) => c.text).join('')

describe('an existing doc in the Markdown editor', () => {
  const source = fromBlocks(doc, codec)

  test('opened and left alone, it is the very same blocks', () => {
    expect(edited(source, textOf(source), codec)).toEqual(source)
    expect(blocksOf(source)).toEqual(doc)
  })

  test('one character typed changes one block and keeps its id; the others are untouched', () => {
    const now = blocksOf(edited(source, type(textOf(source), '最後', '最後了'), codec))
    expect(now.map((b) => b.id)).toEqual(doc.map((b) => b.id))
    expect(now.filter((b, i) => b !== doc[i]).map((b) => b.id)).toEqual(['c'])
  })

  test('a change inside a list leaves its other items as they were', () => {
    const now = byId(blocksOf(edited(source, type(textOf(source), '一', '壹'), codec)))
    expect(words(now.get('one'))).toBe('壹')
    expect(now.get('two')).toBe(doc[5] as Block)
  })

  test('what cannot be read as Markdown stays as the words it is', () => {
    for (const odd of ['[x](javascript:alert(1))', '[](https://a.b)', '![](data:image/png;base64,AA)']) {
      const now = edited(source, `${textOf(source)}\n\n${odd}`, codec)
      expect(now.pieces.at(-1)?.literal).toBe(odd)
      expect(words(blocksOf(now).at(-1))).toBe(odd)
    }
  })

  test('a fence nobody closed yet does not swallow what follows', () => {
    const open = edited(source, `\`\`\`\n\n${textOf(source)}`, codec)
    expect(blocksOf(open).filter((b) => doc.includes(b)).length).toBeGreaterThanOrEqual(doc.length - 3)
    expect(blocksOf(open)).toContain(doc[6] as Block)
  })

  test('cut out and put back, a block is the same block again', () => {
    const memory: Memory = new Map()
    remember(memory, source)
    const all = textOf(source)
    const cut = edited(source, all.replace('\n\n最後', ''), codec, memory)
    expect(byId(blocksOf(cut)).has('c')).toBe(false)
    expect(words(blocksOf(edited(cut, all, codec, memory)).at(-1))).toBe('最後')
  })

  test('someone else’s change comes in without touching what was typed elsewhere', () => {
    // Typed by hand, with a marker the exporter would write differently.
    const mine = edited(source, `${textOf(source)}\n\n- 我的  清單`, codec)
    const theirs = blocksOf(mine).map((b) => (b.id === 'b' ? p('b', '別人改的') : b))
    const now = folded(mine, theirs, codec).source
    expect(blocksOf(now)).toEqual(theirs)
    expect(textOf(now)).toContain('別人改的')
    expect(textOf(now).endsWith('\n\n- 我的  清單')).toBe(true)
    // And reading it again changes nothing.
    expect(blocksOf(edited(now, textOf(now), codec))).toEqual(theirs)
  })

  test('an item someone else puts in front counts the numbers of a list on, and keeps what was typed', () => {
    const items = Array.from({ length: 9 }, (_, i) => block(`i${i}`, 'numberedListItem', `第${i}`))
    const list = [...items.slice(0, 8), { ...(items[8] as Block), children: [block('kid', 'bulletListItem', '子')] }]
    const typed = edited(fromBlocks(list, codec), textOf(fromBlocks(list, codec)).replace('第3', '第3  '), codec)
    const theirs = [block('new', 'numberedListItem', '新的'), ...blocksOf(typed)]
    const now = folded(typed, theirs, codec).source
    expect(textOf(now).split('\n')).toEqual([
      '1. 新的',
      ...list.map((_, i) => `${i + 2}. 第${i}${i === 3 ? '  ' : ''}`),
      '    * 子',
    ])
    expect(blocksOf(now)).toEqual(theirs)
    // Taken out again, they count back.
    expect(textOf(folded(now, blocksOf(typed), codec).source)).toBe(textOf(typed))
  })

  test('blocks added, removed and moved by someone else are followed', () => {
    const theirs = [p('new', '新的'), doc[6] as Block, doc[0] as Block, doc[4] as Block]
    const now = folded(source, theirs, codec).source
    expect(blocksOf(now)).toEqual(theirs)
    expect(blocksOf(edited(now, `${textOf(now)} `, codec))).toEqual(theirs)
  })
})

/** The blocks a Markdown text is, one string each: its type and its own Markdown. */
const said = (md: string) => {
  const { blocks, literal } = read(md, codec)
  return { blocks: blocks.map((b) => `${b.type}: ${codec.markdownOf(b)}`), literal }
}

describe('what a doc already holds stays when something else is typed', () => {
  const held: Record<string, unknown[]> = {
    'an address before a break': [
      { type: 'text', text: '重點', styles: { bold: true } },
      { type: 'text', text: ' 看 ', styles: {} },
      { type: 'link', href: 'https://a.b/x', content: [{ type: 'text', text: 'https://a.b/x', styles: {} }] },
      { type: 'text', text: '\n第二行 ', styles: {} },
      { type: 'text', text: '斜', styles: { italic: true } },
    ],
    'an address before a comma': [
      { type: 'link', href: 'https://a.b/x', content: [{ type: 'text', text: 'https://a.b/x', styles: {} }] },
      { type: 'text', text: '，說明', styles: {} },
    ],
    'a line break as a tag': [{ type: 'text', text: '一<br>二', styles: {} }],
    'other tags': [{ type: 'text', text: '<figure>圖</figure> 和 <u>底線</u>', styles: {} }],
    'a comparison': [{ type: 'text', text: '1 < 2，List<int>，a<b', styles: {} }],
    'HTML in code': [{ type: 'text', text: '<b>x</b>', styles: { code: true } }],
    'a backtick, then code': [
      { type: 'text', text: '`', styles: {} },
      { type: 'text', text: '<b>', styles: { code: true } },
    ],
  }
  for (const [name, content] of Object.entries(held)) {
    test(name, () => {
      const blocks = [normalize({ ...p('x', ''), content }), p('y', '另一段')]
      const source = fromBlocks(blocks, codec)
      expect(edited(source, textOf(source), codec)).toEqual(source)
      // Another paragraph, then this one: the word typed is all that is new.
      expect(blocksOf(edited(source, type(textOf(source), '另一段', '另外一段'), codec))[0]).toBe(blocks[0] as Block)
      let now = edited(source, `字${textOf(source)}`, codec)
      expect(now.pieces[0]?.literal).toBeNull()
      const text = (b: Block | undefined) => JSON.stringify(b?.content)
      expect(text(blocksOf(now)[0]).replace(/字|\{"type":"text","text":"字","styles":\{\}\},/, '')).toBe(
        text(blocks[0]),
      )
      // Opened and changed again and again, no backslash is added.
      const once = textOf(now)
      for (let i = 0; i < 3; i++) now = edited(fromBlocks(blocksOf(now), codec), once, codec)
      expect(textOf(fromBlocks(blocksOf(now), codec))).toBe(once)
    })
  }

  test('a tag in a code block, with signs that end none', () => {
    const code = ['```ts', 'List<int>', '- ```', '> ```', '```js', '```'].join('\n')
    expect(said(code)).toEqual({ blocks: [`codeBlock: ${code.replace(/^```|```$/g, '````')}`], literal: null })
    expect(said('```a``` List<int>').blocks).toEqual(['paragraph: `a` List\\<int>'])
  })

  test('an address in one item of a list, another item changed', () => {
    const link = {
      type: 'link',
      href: 'https://a.b/x_乙',
      content: [{ type: 'text', text: 'https://a.b/x_乙', styles: {} }],
    }
    const list = [{ ...block('i', 'bulletListItem', ''), content: [link] }, block('j', 'bulletListItem', '乙')]
    const source = fromBlocks(list, codec)
    const now = blocksOf(edited(source, `${textOf(source)}改`, codec))
    expect(now[0]).toBe(list[0] as Block)
    expect(words(now[1])).toBe('乙改')
  })
})

describe('typed Markdown', () => {
  test('half-typed, a list stays a list and a table a table', () => {
    for (const half of [
      '- 一\n- [二\n- 三',
      '- 一\n- [二](\n- 三',
      '- 一\n- <b\n- 三',
      '- 一\n- [x](javascript:1)\n- 三',
    ]) {
      expect(read(half, codec).blocks.map((b) => b.type)).toEqual(Array(3).fill('bulletListItem'))
    }
    const { blocks } = said('| a | b |\n| - | - |\n| [x](javascript:1) | **粗** |')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toContain('\\[x\\](javascript:1) | **粗**')
  })

  test('another site’s picture is one however its address is written', () => {
    for (const address of ['a.b/圖.png', '例え.jp/a.png', 'a.b/a.png#片段', 'a.b/x/../a.png', 'a.b:443/a.png']) {
      const { blocks, literal } = read(`![圖](https://${address})`, codec)
      expect([literal, blocks.map((b) => b.type)]).toEqual([null, ['image']])
    }
  })

  test('a row with a cell too many keeps what is in it', () => {
    for (const sign of ['✓', '—', '👍', '多']) {
      const { blocks, literal } = said(`| a | b |\n| - | - |\n| 1 | 2 | ${sign} |`)
      expect(blocks[0]).toContain(`2 \\| ${sign}`)
      expect(literal).toBe(sign)
    }
  })

  test('a link that says its address is one, and code as its words is named', () => {
    expect(said('[https://a.b/x](https://a.b/x)')).toEqual({ blocks: ['paragraph: https://a.b/x'], literal: null })
    const { blocks, literal } = said('見 [`foo()`](https://a.b/x) **粗**')
    expect(literal).toBe('[`foo()`](https://a.b/x)')
    expect(blocks).toEqual(['paragraph: 見 \\[\\`foo()\\`\\](https://a.b/x) **粗**'])
  })

  test('what the server would refuse never reaches it', () => {
    const long = `![${'說'.repeat(501)}](https://a.b/i.png)`
    for (const typed of ['20261224. 聖誕夜', '一\n20261225. 聖誕節', '響\u0007鈴', long]) {
      const { blocks } = read(typed, codec)
      for (const b of blocks) expect(parseBlock(JSON.stringify(b)).ok).toBe(true)
      expect(blocks.map(words).join('')).toBe(typed.replace('\u0007', ''))
    }
  })
})

describe('the cursor when someone else saves', () => {
  /** Types `typed` where `at` ends, lets `change` happen, types `more` where the cursor is then. */
  function meanwhile(blocks: Block[], text: (before: string) => string, at: string, change: (b: Block[]) => Block[]) {
    const source = fromBlocks(blocks, codec)
    const mine = edited(source, text(textOf(source)), codec)
    const offset = textOf(mine).lastIndexOf(at) + at.length
    const next = change(blocksOf(mine))
    const { source: now, moved } = folded(mine, next, codec)
    const [to, all] = [moved(offset), textOf(now)]
    return { before: all.slice(0, to), after: all.slice(to), now, to, next }
  }
  const change = (id: string, words: string) => (blocks: Block[]) =>
    blocks.map((b) => (b.id === id ? { ...b, content: [{ type: 'text', text: words, styles: {} }] } : b))
  const list = ['one', 'two', 'three'].map((id) => block(id, 'bulletListItem', id))

  test('in the third item, the first one changed', () => {
    const r = meanwhile(list, (t) => `${t} 正在打`, '正在', change('one', '別人改得比較長'))
    expect(r.before).toBe('* 別人改得比較長\n* two\n* three 正在')
    expect(r.after).toBe('打')
    expect(blockAt(r.now, r.to, codec)).toBe('three')
  })

  test('on a new line at the end, the first paragraph changed', () => {
    const r = meanwhile([p('a', '一'), p('b', '二')], (t) => `${t}\n\n`, '\n\n', change('a', '別人改了'))
    expect(r.before).toBe('別人改了\n\n二\n\n')
    expect(r.after).toBe('')
  })

  test('on a new line between two paragraphs, the first and then the second changed', () => {
    for (const [id, before, after] of [
      ['a', '別人改了\n\n', '\n\n二'],
      ['b', '一\n\n', '\n\n別人改了'],
    ] as const) {
      const r = meanwhile(
        [p('a', '一'), p('b', '二')],
        (t) => t.replace('一', '一\n\n'),
        '一\n\n',
        change(id, '別人改了'),
      )
      expect([r.before, r.after]).toEqual([before, after])
    }
  })

  test('after a space the save does not keep', () => {
    const r = meanwhile(list, (t) => t.replace('* two', '* pack the '), 'pack the ', change('three', '別人'))
    expect(r.before).toBe('* one\n* pack the ')
    expect(r.after).toBe('\n* 別人')
    // Nor when the server says again what was saved.
    const again = meanwhile(
      list,
      (t) => t.replace('* two', '* pack the '),
      'pack the ',
      (b) => b,
    )
    expect(again.before).toBe('* one\n* pack the ')
  })

  test('its own block changed, moved, or gone', () => {
    const doc = [p('a', '一二三四'), p('b', '五六'), p('c', '七八')]
    const same = (t: string) => t
    expect(meanwhile(doc, same, '五', change('b', '前面多了五六')).before).toBe('一二三四\n\n前面多了五')
    expect(meanwhile(doc, same, '五', ([a, b, c]) => [b, c, a] as Block[]).before).toBe('五')
    expect(meanwhile(doc, same, '五', ([a, , c]) => [a, c] as Block[]).before).toBe('一二三四')
  })

  test('only the item they changed is written anew', () => {
    const r = meanwhile(list, () => '- one  \n- two\n- three', 'two', change('three', '別人'))
    expect(textOf(r.now)).toBe('- one  \n- two\n* 別人')
    expect(blocksOf(r.now)).toEqual(r.next)
  })
})

test('each block begins where it is in the text, the items of a list one by one', () => {
  const typed = '## 標題\n緊接著的一段\n\n\n\n* 一\n  * 裡面\n* 二\n\n```\n程式\n\n還是程式\n```'
  const source = edited({ pieces: [], tail: '' }, typed, codec)
  const starts = startsOf(source, codec)
  // The line right under the heading is not told apart from it: only a list is cut further.
  expect(starts.map((s) => s.id)).toEqual(
    blocksOf(source)
      .toSpliced(1, 1)
      .map((b) => b.id),
  )
  expect(starts.map((s) => typed.slice(s.start).split('\n')[0])).toEqual(['## 標題', '* 一', '* 二', '```'])
})
