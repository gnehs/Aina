/**
 * The toolbar's commands. `⟦` and `⟧` around the selection, `‸` for a bare cursor, written by hand from
 * decision 47; and what each makes is read back by the parser a doc is saved with.
 */
import { describe, expect, test } from 'bun:test'
import { type FormatName, formats, together } from './format'
import { read } from './source'
import { codec } from './testing'

const words = {
  bold: '粗體',
  italic: '斜體',
  strike: '刪除線',
  code: '行內程式碼',
  link: '連結',
  url: 'https://網址',
  column: (n: number) => `欄 ${n}`,
}

/** `⟦` and `⟧` around the selection, or `‸` for a bare cursor. */
function box(shown: string) {
  const caret = shown.indexOf('‸')
  if (caret >= 0) return { text: shown.replace('‸', ''), start: caret, end: caret }
  const start = shown.indexOf('⟦')
  const end = shown.indexOf('⟧') - 1
  return { text: shown.replace('⟦', '').replace('⟧', ''), start, end }
}

function run(name: FormatName, shown: string) {
  const before = box(shown)
  const { edits, selection } = formats[name](before, words)
  const one = together(before.text, edits)
  const text = one ? before.text.slice(0, one.start) + one.put + before.text.slice(one.end) : before.text
  const [a, b] = selection
  return a === b ? `${text.slice(0, a)}‸${text.slice(a)}` : `${text.slice(0, a)}⟦${text.slice(a, b)}⟧${text.slice(b)}`
}

/** What a command makes must be stored as these blocks, with nothing kept as mere words. */
function stored(shown: string) {
  const { blocks, literal } = read(shown.replace(/[⟦⟧‸]/g, ''), codec)
  expect(literal).toBeNull()
  return blocks.map((b) => b.type)
}

/** Each case: the command, the box, what it becomes, and the kinds of block that is. */
type Case = [FormatName, string, string, string[]]
const cases = (all: Case[]) => {
  for (const [name, from, to, blocks] of all) {
    test(`${name} ${JSON.stringify(from)}`, () => {
      expect(run(name, from)).toBe(to)
      expect(stored(to)).toEqual(blocks)
    })
  }
}

const P = ['paragraph']

describe('marks around words', () => {
  cases([
    ['bold', '去⟦嵐山⟧走', '去**⟦嵐山⟧**走', P],
    ['bold', '去**⟦嵐山⟧**走', '去⟦嵐山⟧走', P],
    ['bold', '去⟦**嵐山**⟧走', '去⟦嵐山⟧走', P],
    ['bold', 'a⟦ b ⟧c', 'a **⟦b⟧** c', P],
    ['italic', '**⟦字⟧**', '***⟦字⟧***', P],
    ['italic', '***⟦字⟧***', '**⟦字⟧**', P],
    ['bold', '***⟦字⟧***', '*⟦字⟧*', P],
    ['italic', '*⟦字⟧*', '⟦字⟧', P],
    ['strike', '⟦字⟧', '~~⟦字⟧~~', P],
    ['strike', '~~⟦字⟧~~', '⟦字⟧', P],
    ['code', '⟦a`b⟧', '``⟦a`b⟧``', P],
    ['code', '``⟦a`b⟧``', '⟦a`b⟧', P],
    ['code', '⟦`a⟧', '`` ⟦`a⟧ ``', P],
    ['code', '`⟦x⟧`', '⟦x⟧', P],
    ['bold', '⟦一\n\n二⟧', '**⟦一**\n\n**二⟧**', ['paragraph', 'paragraph']],
    ['bold', '**⟦一**\n\n**二⟧**', '⟦一\n\n二⟧', ['paragraph', 'paragraph']],
    ['bold', '⟦* 一\n* 二⟧', '* **⟦一**\n* **二⟧**', ['bulletListItem', 'bulletListItem']],
  ])

  const empty: [FormatName, string, string][] = [
    ['bold', '**⟦粗體⟧**', '一**⟦粗體⟧**二'],
    ['italic', '*⟦斜體⟧*', '一*⟦斜體⟧*二'],
    ['strike', '~~⟦刪除線⟧~~', '一~~⟦刪除線⟧~~二'],
    ['code', '`⟦行內程式碼⟧`', '一`⟦行內程式碼⟧`二'],
  ]
  for (const [name, onEmptyLine, inWords] of empty) {
    test(`${name} with nothing selected puts words to type over, and pressed again takes them back`, () => {
      for (const [from, to] of [
        ['‸', onEmptyLine],
        ['一‸二', inWords],
      ] as const) {
        expect(run(name, from)).toBe(to)
        expect(stored(to)).toEqual(P)
        expect(run(name, to)).toBe(from)
      }
    })
  }

  cases([
    // The words put in are only taken away with their own mark right around them.
    ['bold', '⟦粗體⟧', '**⟦粗體⟧**', P],
    ['bold', '**⟦嵐山⟧**', '⟦嵐山⟧', P],
    ['italic', '**⟦斜體⟧**', '***⟦斜體⟧***', P],
    ['bold', '***⟦粗體⟧***', '*⟦粗體⟧*', P],
  ])

  test('pressed in an empty pair that was left behind, it goes', () => {
    expect(run('bold', '一**‸**二')).toBe('一‸二')
    expect(run('italic', '一*‸*二')).toBe('一‸二')
    expect(run('code', '一`‸`二')).toBe('一‸二')
    expect(run('strike', '一~~‸~~二')).toBe('一‸二')
  })
})

describe('whole lines', () => {
  cases([
    ['bullet', '⟦一\n\n二⟧', '* ⟦一\n\n* 二⟧', ['bulletListItem', 'bulletListItem']],
    ['bullet', '* ⟦一\n\n* 二⟧', '⟦一\n\n二⟧', ['paragraph', 'paragraph']],
    ['bullet', '1. 一‸', '* 一‸', ['bulletListItem']],
    [
      'numbered',
      '⟦* 一\n* 二\n  * 裡\n* 三⟧',
      '1. ⟦一\n2. 二\n  1. 裡\n3. 三⟧',
      ['numberedListItem', 'numberedListItem', 'numberedListItem'],
    ],
    ['numbered', '1. ⟦一\n2. 二⟧', '⟦一\n二⟧', ['paragraph']],
    ['check', '## 標‸題', '* [ ] 標‸題', ['checkListItem']],
    ['check', '* [x] 好‸', '好‸', P],
    ['bullet', '* [ ] 好‸', '* 好‸', ['bulletListItem']],
    ['quote', '* ⟦話⟧', '> ⟦話⟧', ['quote']],
    ['quote', '> ⟦話⟧', '⟦話⟧', P],
    ['heading', '標‸題', '## 標‸題', ['heading']],
    ['heading', '## 標‸題', '### 標‸題', ['heading']],
    ['heading', '### 標‸題', '# 標‸題', ['heading']],
    ['heading', '# 標‸題', '標‸題', P],
    ['heading', '* 標‸題', '## 標‸題', ['heading']],
    // A selection that ends at the start of a line does not take that line.
    ['bullet', '⟦一\n⟧\n二', '* ⟦一\n⟧\n二', ['bulletListItem', 'paragraph']],
  ])
})

describe('links and blocks', () => {
  cases([
    ['link', '看⟦地圖⟧吧', '看[地圖](⟦https://網址⟧)吧', P],
    ['link', '⟦https://a.b/x⟧', '[⟦連結⟧](https://a.b/x)', P],
    ['link', '看‸吧', '看[⟦連結⟧](https://網址)吧', P],
    [
      'table',
      '一‸二\n三',
      '一二\n\n| ⟦欄 1⟧ | 欄 2 |\n| --- | --- |\n|  |  |\n\n三',
      ['paragraph', 'table', 'paragraph'],
    ],
    [
      'table',
      '一\n\n‸\n\n二',
      '一\n\n| ⟦欄 1⟧ | 欄 2 |\n| --- | --- |\n|  |  |\n\n二',
      ['paragraph', 'table', 'paragraph'],
    ],
    ['divider', '一‸\n\n\n\n二', '一\n\n---\n\n‸二', ['paragraph', 'divider', 'paragraph']],
    ['divider', '一‸', '一\n\n---\n\n‸', ['paragraph', 'divider']],
    ['codeBlock', '一‸', '一\n\n```\n‸\n```', ['paragraph', 'codeBlock']],
    ['codeBlock', '一\n⟦二\n三⟧\n四', '一\n\n```\n⟦二\n三⟧\n```\n\n四', ['paragraph', 'codeBlock', 'paragraph']],
    ['codeBlock', '⟦```\nx\n```⟧', '````\n⟦```\nx\n```⟧\n````', ['codeBlock']],
  ])

  test('a table put in is read back with its header row', () => {
    const { blocks } = read('| 欄 1 | 欄 2 |\n| --- | --- |\n|  |  |', codec)
    expect(blocks[0]?.content).toMatchObject({ headerRows: 1 })
  })
})
