/**
 * The round-trip cases from experiments/blocknote-roundtrip (decision 15-1), run through the
 * production serializer and the production block checks.
 */
import { describe, expect, test } from 'bun:test'
import { checkBlock, type DocBlock } from './blocks'
import { blockMarkdown, documentMarkdown, parseMarkdown } from './markdown'

const markdownCases: Record<string, string> = {
  heading: '# H1\n\n## H2\n\n### H3\n\n#### H4\n\n##### H5\n\n###### H6\n',
  bulletNested: '- 一\n  - 一之一\n    - 一之一之一\n- 二\n',
  orderedNested: '1. 第一\n   1. 子一\n   2. 子二\n2. 第二\n',
  orderedStart: '3. 從三開始\n4. 四\n',
  checklist: '- [x] 已完成\n- [ ] 未完成\n  - [x] 巢狀已完成\n',
  codeWithLang: '```ts\nconst a: number = 1;\n\nconsole.log(a);\n```\n',
  codeNoLang: '```\nplain\n```\n',
  imageWithAlt: '![東京鐵塔](https://example.com/tower.png)\n',
  imageWithTitle: '![東京鐵塔](https://example.com/tower.png "夜景")\n',
  table: '| 日期 | 地點 |\n| --- | --- |\n| 1/12 | 京都 |\n| 1/13 | 大阪 |\n',
  tableAligned: '| 左 | 中 | 右 |\n| :-- | :-: | --: |\n| a | b | c |\n',
  tableInline: '| 欄 |\n| --- |\n| **粗** 和 [連結](https://a.b) |\n',
  quote: '> 引言第一行\n',
  quoteMultiPara: '> 第一段\n>\n> 第二段\n',
  link: '看 [Aina](https://example.com/aina) 這裡\n',
  autolink: '<https://example.com>\n',
  inlineMarks: '**粗體** *斜體* ~~刪除~~ `code` ***粗斜***\n',
  hardBreak: '第一行\\\n第二行\n',
  hardBreakSpaces: '第一行  \n第二行\n',
  cjkMixed: '中文English混排，日本語のかなカナ、全形標點。\n',
  cjkBoldInside: '這是**粗體**文字\n',
  cjkBoldPunct: '這是**「引號」**後面\n',
  escapes: '文字裡有 \\* 星號、\\# 井號、\\[括號\\] 和 1\\. 點\n',
  divider: '上\n\n---\n\n下\n',
  emptyParagraphs: '段一\n\n\n\n段二\n',
  paragraphs: '第一段\n\n第二段\n',
}

const nestingCases: Record<string, string> = {
  listItemWithParagraph: '- a\n\n  第二段\n- b\n',
  listItemWithCode: '1. 步驟\n\n   ```sh\n   ls\n   ```\n2. 下一步\n',
  emptyTodo: '- [ ] \n',
  mixedLists: '- a\n- [ ] b\n1. c\n',
  quoteWithList: '> - 引言裡的清單\n',
  entities: 'AT&amp;T &lt;tag&gt;\n',
}

/** What the first pass writes; every case not listed comes back exactly as written. */
const normalizations: Record<string, string> = {
  bulletNested: '* 一\n  * 一之一\n    * 一之一之一\n* 二\n',
  checklist: '* [x] 已完成\n* [ ] 未完成\n  * [x] 巢狀已完成\n',
  codeNoLang: '```text\nplain\n```\n',
  hardBreakSpaces: '第一行\\\n第二行\n',
  quoteMultiPara: '> 第一段\\\n> 第二段\n',
  divider: '上\n\n***\n\n下\n',
  emptyParagraphs: '段一\n\n段二\n',
  autolink: 'https://example.com\n',
  imageWithTitle: '![東京鐵塔](https://example.com/tower.png)\n',
  table:
    '| 日期         | 地點         |\n| ---------- | ---------- |\n| 1/12       | 京都         |\n| 1/13       | 大阪         |\n',
  tableAligned:
    '| 左          | 中          | 右          |\n| ---------- | ---------- | ---------- |\n| a          | b          | c          |\n',
  tableInline: '| 欄                         |\n| ------------------------- |\n| **粗** 和 [連結](https://a.b) |\n',
  escapes: '文字裡有 \\* 星號、# 井號、\\[括號\\] 和 1. 點\n',
}

function stripIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripIds)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => k !== 'id')
        .map(([k, v]) => [k, stripIds(v)]),
    )
  }
  return value
}

function parse(md: string): DocBlock[] {
  const r = parseMarkdown(md)
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r.issues)}`)
  return r.blocks
}

/** The nodes the reader of these cases can see. */
const titles: Record<string, string> = {
  '01JH8XQ2K7': '預算表',
  '01JH8XR0AB': '景點 [清單] `a` <b> *c* _d_ ~~e~~ ](x) \\ ![y](z)',
}

const toMarkdown = (blocks: DocBlock[]) =>
  documentMarkdown(
    blocks.map((block) => ({ block, md: blockMarkdown(block) })),
    (nodeId) => titles[nodeId] ?? null,
  )

function roundTrip(md0: string) {
  const b1 = parse(md0)
  const md1 = toMarkdown(b1).markdown
  const b2 = parse(md1)
  const md2 = toMarkdown(b2).markdown
  return { b1, md1, b2, md2 }
}

const firstText = (b: DocBlock | undefined) =>
  b && 'content' in b && Array.isArray(b.content) ? (b.content[0] as { text?: string } | undefined)?.text : undefined

describe('Markdown -> blocks -> Markdown -> blocks', () => {
  for (const [name, md0] of Object.entries(markdownCases)) {
    test(`${name} reaches a fixed point after one pass`, () => {
      const { b1, b2, md1, md2 } = roundTrip(md0)
      expect(stripIds(b2)).toEqual(stripIds(b1))
      expect(md2).toBe(md1)
      expect(md1).toBe(normalizations[name] ?? md0)
    })
  }
})

describe('what the first parse keeps', () => {
  test('checkbox state and nesting', () => {
    const [done, todo] = parse(markdownCases.checklist ?? '')
    expect(done).toMatchObject({ type: 'checkListItem', props: { checked: true } })
    expect(todo).toMatchObject({ type: 'checkListItem', props: { checked: false } })
    expect(todo).toMatchObject({ children: [{ props: { checked: true } }] })
  })
  test('code language', () => {
    const [code] = parse(markdownCases.codeWithLang ?? '')
    expect(code).toMatchObject({ type: 'codeBlock', props: { language: 'ts' } })
    expect(firstText(code)).toBe('const a: number = 1;\n\nconsole.log(a);')
  })
  test('ordered list start number', () => {
    expect(parse(markdownCases.orderedStart ?? '')[0]).toMatchObject({ props: { start: 3 } })
  })
  test('hard break inside a paragraph', () => {
    expect(firstText(parse(markdownCases.hardBreak ?? '')[0])).toBe('第一行\n第二行')
  })
  test('bold that ends in CJK punctuation followed by CJK text', () => {
    expect(parse(markdownCases.cjkBoldPunct ?? '')[0]).toMatchObject({
      content: [
        { type: 'text', text: '這是', styles: {} },
        { type: 'text', text: '「引號」', styles: { bold: true } },
        { type: 'text', text: '後面', styles: {} },
      ],
    })
  })
  test('LOSS: table column alignment is dropped', () => {
    const [t] = parse(markdownCases.tableAligned ?? '')
    if (t?.type !== 'table') throw new Error('not a table')
    expect(t.content.rows[1]?.cells.map((c) => c.props.textAlignment)).toEqual(['left', 'left', 'left'])
  })
  test('LOSS: image title is dropped (caption stays empty)', () => {
    expect(parse(markdownCases.imageWithTitle ?? '')[0]).toMatchObject({ type: 'image', props: { caption: '' } })
  })
  test('LOSS: a multi-paragraph quote becomes one quote block with a line break', () => {
    const blocks = parse(markdownCases.quoteMultiPara ?? '')
    expect(blocks.length).toBe(1)
    expect(firstText(blocks[0])).toBe('第一段\n第二段')
  })
  test('LOSS: a list inside a quote becomes plain quote text', () => {
    const [q] = parse(nestingCases.quoteWithList ?? '')
    expect(q?.type).toBe('quote')
    expect(firstText(q)).toBe('引言裡的清單')
  })
  test('LOSS: HTML entities are not decoded', () => {
    expect(firstText(parse(nestingCases.entities ?? '')[0])).toBe('AT&amp;T &lt;tag&gt;')
  })
  test('block ids are regenerated on every Markdown parse', () => {
    expect(parse('同一段\n')[0]?.id).not.toBe(parse('同一段\n')[0]?.id)
  })
})

describe('list items with non-list children', () => {
  for (const name of ['listItemWithParagraph', 'listItemWithCode', 'emptyTodo', 'mixedLists'] as const) {
    test(`${name} is stable through the Aina serializer`, () => {
      const { b1, b2, md1, md2 } = roundTrip(nestingCases[name] ?? '')
      expect(stripIds(b2)).toEqual(stripIds(b1))
      expect(md2).toBe(md1)
    })
  }
  test('a numbered item with code under it keeps the list numbered on', () => {
    const { md1, b1 } = roundTrip(nestingCases.listItemWithCode ?? '')
    expect(b1.length).toBe(2)
    expect(md1).toBe('1. 步驟\n\n   ```sh\n   ls\n   ```\n\n2. 下一步\n')
  })
})

describe('what Aina refuses instead of losing (decision 15-1 section 1)', () => {
  test('underline and colour HTML is refused with a reason, not turned into plain text', () => {
    const r = parseMarkdown('<u>底線</u> 和 <span style="color:red">紅</span>\n')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.issues.map((i) => i.message).join('')).toContain('underline')
  })
  test('a javascript: link is refused, where BlockNote would silently keep only its text', () => {
    const r = parseMarkdown('[點我](javascript:alert(1))\n')
    expect(r).toMatchObject({ ok: false, issues: [{ path: '0.content.0.href' }] })
  })
  test('an image at a javascript: address is refused', () => {
    expect(parseMarkdown('![x](javascript:alert(1))\n').ok).toBe(false)
    expect(parseMarkdown('![x](data:image/png;base64,AAAA)\n').ok).toBe(false)
  })
  test('links to the web, mail, phone, this site, a fragment and an embed address are kept', () => {
    const md = '[a](https://a.b) [b](mailto:x@y.z) [c](tel:123) [d](/p/x) [e](#top) [f](aina://sheet/nd_1)\n'
    const r = roundTrip(md)
    expect(r.md1).toBe(md)
  })
})

const p = (content: unknown, props: Record<string, unknown> = {}, children: unknown[] = []) => ({
  id: crypto.randomUUID(),
  type: 'paragraph',
  props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left', ...props },
  content: typeof content === 'string' ? [{ type: 'text', text: content, styles: {} }] : content,
  children,
})
const cellProps = { colspan: 1, rowspan: 1, textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }
const cell = (s: string, props: Record<string, unknown> = {}) => ({
  type: 'tableCell',
  content: [{ type: 'text', text: s, styles: {} }],
  props: { ...cellProps, ...props },
})
const table = (
  extra: Record<string, unknown>,
  rows = [
    [cell('a'), cell('b')],
    [cell('c'), cell('d')],
  ],
) => ({
  id: crypto.randomUUID(),
  type: 'table',
  props: { textColor: 'default' },
  content: {
    type: 'tableContent',
    columnWidths: [null, null],
    headerRows: 1,
    rows: rows.map((cells) => ({ cells })),
    ...extra,
  },
  children: [],
})
const bullet = (s: string, children: unknown[] = []) => ({ ...p(s, {}, children), type: 'bulletListItem' })

/** Shapes BlockNote can hold and Markdown cannot (experiments/blocknote-roundtrip/src/blockCases.ts). */
const refused: Record<string, unknown> = {
  textColor: p([{ type: 'text', text: '紅字', styles: { textColor: 'red' } }]),
  backgroundColorStyle: p([{ type: 'text', text: '黃底', styles: { backgroundColor: 'yellow' } }]),
  blockTextColor: p('整段藍字', { textColor: 'blue' }),
  blockBackground: p('整段灰底', { backgroundColor: 'gray' }),
  alignCenter: p('置中', { textAlignment: 'center' }),
  alignRight: p('靠右', { textAlignment: 'right' }),
  underline: p([{ type: 'text', text: '底線', styles: { underline: true } }]),
  toggleListItem: { ...bullet('摺疊標題', [p('裡面的內容')]), type: 'toggleListItem' },
  toggleHeading: { ...p('可摺疊標題', { level: 2, isToggleable: true }), type: 'heading' },
  paragraphWithChildren: p('父段落', {}, [p('縮排的子段落')]),
  quoteWithChildren: {
    ...p('引言', {}, [p('子段落')]),
    type: 'quote',
    props: { textColor: 'default', backgroundColor: 'default' },
  },
  imageZeroWidth: {
    id: crypto.randomUUID(),
    type: 'image',
    props: {
      textAlignment: 'left',
      backgroundColor: 'default',
      name: 'a.png',
      url: 'https://example.com/a.png',
      caption: '',
      previewWidth: 0,
    },
    children: [],
  },
  video: { id: crypto.randomUUID(), type: 'video', props: { url: 'https://example.com/v.mp4' }, children: [] },
  file: { id: crypto.randomUUID(), type: 'file', props: { url: 'https://example.com/doc.pdf' }, children: [] },
  tableMerged: table({}, [[cell('合併', { colspan: 2 })], [cell('a'), cell('b')]]),
  tableCellColor: table({}, [[cell('紅底', { backgroundColor: 'red' })], [cell('x')]]),
  tableHeaderCol: table({ headerCols: 1 }),
  tableColumnWidths: table({ columnWidths: [120, 300] }),
  javascriptLink: p([
    { type: 'link', href: 'javascript:alert(1)', content: [{ type: 'text', text: 'x', styles: {} }] },
  ]),
  hiddenJavascriptLink: p([
    { type: 'link', href: 'java\nscript:alert(1)', content: [{ type: 'text', text: 'x', styles: {} }] },
  ]),
  controlCharacter: p('a\u0000b'),
  tooDeep: bullet('1', [bullet('2', [bullet('3', [bullet('4', [bullet('5', [bullet('6', [bullet('7')])])])])])]),
  duplicateIds: (() => {
    const child = bullet('子')
    return bullet('父', [child, child])
  })(),
  huge: p('字'.repeat(120_000)),
}

/** Accepted, and kept by a round trip through the serializer. */
const kept: Record<string, unknown> = {
  tableNoHeaderWidths: table({}),
  textLooksLikeHeading: p('# 不是標題'),
  textLooksLikeList: p('1. 不是清單'),
  textLooksLikeBullet: p('- 不是清單'),
  textLooksLikeQuote: p('> 不是引言'),
  textLooksLikeHtml: p('<b>不是粗體</b> & <u>'),
  textWithStars: p('2*3*4 和 a_b_c'),
  textDoubleSpaces: p('中間  兩個空白'),
  inlineCodeBacktick: p([{ type: 'text', text: 'a`b', styles: { code: true } }]),
  linkWithBold: p([
    { type: 'link', href: 'https://a.b', content: [{ type: 'text', text: '粗連結', styles: { bold: true } }] },
  ]),
  listItemHardBreak: bullet('第一行\n第二行'),
  checkInBullet: bullet('外', [{ ...bullet('裡'), type: 'checkListItem', props: { ...p('').props, checked: true } }]),
  emoji: p('旅行 ✈️🏯 開心'),
  embed: {
    id: crypto.randomUUID(),
    type: 'embed',
    props: { kind: 'database', target: '01JH8XR0AB', view: 'calendar' },
    children: [],
  },
}

/** Accepted, but Markdown has no way to say them, so an agent reading the doc does not see them. */
const acceptedButLossy: Record<string, unknown> = {
  textLeadingSpaces: p('   前面三個空白'),
  emptyParagraph: p([]),
  boldEndsWithSpace: p([
    { type: 'text', text: '粗體 ', styles: { bold: true } },
    { type: 'text', text: '後', styles: {} },
  ]),
}

describe('block checks', () => {
  for (const [name, raw] of Object.entries(refused)) {
    test(`refused: ${name}`, () => {
      expect(checkBlock(raw).ok).toBe(false)
    })
  }
  for (const [name, raw] of Object.entries(kept)) {
    test(`kept: ${name}`, () => {
      const r = checkBlock(raw)
      if (!r.ok) throw new Error(JSON.stringify(r.issues))
      const md = toMarkdown([r.block]).markdown
      expect(stripIds(parse(md))).toEqual(stripIds([r.block]))
    })
  }
  for (const [name, raw] of Object.entries(acceptedButLossy)) {
    test(`accepted, lossy in Markdown: ${name}`, () => {
      const r = checkBlock(raw)
      if (!r.ok) throw new Error(JSON.stringify(r.issues))
      const md = toMarkdown([r.block]).markdown
      expect(md === '' ? [] : stripIds(parse(md))).not.toEqual(stripIds([r.block]))
    })
  }
  test('a refusal says where and why in words', () => {
    const r = checkBlock(refused.alignCenter)
    expect(r).toMatchObject({ ok: false, issues: [{ path: 'props.textAlignment' }] })
  })
})

describe('embeds (decision 15-1 section 3)', () => {
  const doc = `${[
    '旅行計畫',
    '![預算表](aina://sheet/01JH8XQ2K7)',
    '![](aina://database/nd_unseen?view=calendar)',
    '![](aina://dashboard/dash_42)',
    '![](aina://app/ledger)',
    '![照片](https://example.com/a.png)',
    '[只是連結](aina://sheet/01JH8XQ2K7)',
  ].join('\n\n')}\n`

  test('the embed line round-trips unchanged, titled only with what the reader can see', () => {
    const b1 = parse(doc)
    expect(b1.map((b) => b.type)).toEqual(['paragraph', 'embed', 'embed', 'embed', 'embed', 'image', 'paragraph'])
    expect(b1[2]?.props).toEqual({ kind: 'database', target: 'nd_unseen', view: 'calendar' })
    const { markdown } = toMarkdown(b1)
    expect(markdown).toBe(doc)
    expect(stripIds(parse(markdown))).toEqual(stripIds(b1))
  })
  test('the title an agent writes is not kept: the node says what it is called', () => {
    const [b] = parse('![2026 薪資表](aina://sheet/nd_unseen)\n')
    expect(JSON.stringify(b)).not.toContain('薪資')
    expect(toMarkdown(b ? [b] : []).markdown).toBe('![](aina://sheet/nd_unseen)\n')
  })
  test('a title in the block itself is refused, not stored', () => {
    const props = { kind: 'sheet', target: 'nd_1', view: '', title: '薪資' }
    expect(checkBlock({ id: 'e', type: 'embed', props, children: [] }).ok).toBe(false)
  })
  test('an aina: image of an unknown kind is refused rather than stored as an image', () => {
    expect(parseMarkdown('![未知種類](aina://video/x)\n').ok).toBe(false)
  })
})

describe('document assembly', () => {
  test('spans point at each block in the Markdown', () => {
    const blocks = parse('# 京都\n\n第一天\n\n* a\n* b\n')
    const { markdown, spans } = toMarkdown(blocks)
    expect(spans.map((s) => markdown.slice(s.start, s.end))).toEqual(['# 京都', '第一天', '* a', '* b'])
    expect(spans.map((s) => s.id)).toEqual(blocks.map((b) => b.id))
  })
  test('numbered items are numbered by their neighbours, not by what each stored on its own', () => {
    const blocks = parse('1. a\n2. b\n   * x\n3. c\n')
    expect(blocks.map(blockMarkdown)).toEqual(['1. a', '1. b\n   * x', '1. c'])
    expect(toMarkdown(blocks).markdown).toBe('1. a\n2. b\n   * x\n3. c\n')
  })
  test('ten items widen the indent of the tenth item’s children', () => {
    const md = `${Array.from({ length: 9 }, (_, i) => `${i + 1}. n`).join('\n')}\n10. ten\n    * child\n`
    expect(toMarkdown(parse(md)).markdown).toBe(md)
  })
})
