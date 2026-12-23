import { afterEach, describe, expect, test } from 'bun:test'
import { dataPaths } from '../../store/paths'
import { openDb } from '../../store/sqlite'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'
import type { DocBlock } from './blocks'
import { blockMarkdown, documentMarkdown, parseMarkdown, renumbered } from './markdown'

afterEach(cleanupTempDirs)

type Read = { basis: number; markdown: string; blocks: { id: string; start: number; end: number }[] }

const textProps = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' } as const
const say = (words: string, styles: object = {}) => (words ? [{ type: 'text', text: words, styles }] : [])
const block = (id: string, type: string, words: string, more: object = {}, children: unknown[] = []) =>
  ({ id, type, props: { ...textProps, ...more }, content: say(words), children }) as DocBlock
const p = (id: string, words: string) => block(id, 'paragraph', words)
const li = (id: string, words: string, children: unknown[] = []) => block(id, 'bulletListItem', words, {}, children)
const n = (id: string, words: string, start?: number, children: unknown[] = []) =>
  block(id, 'numberedListItem', words, start === undefined ? {} : { start }, children)

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })
  const { id: nodeId } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis,
    parentId: null,
    kind: 'doc',
    title: '文件',
  })
  const target = { projectId, nodeId }
  const read = () => w.ok<Read>(agent, 'doc.read', target)
  const blocks = async () => {
    const r = await w.ok<{ blocks: { content: string }[] }>(ann.session, 'doc.blocks', target)
    return r.blocks.map((b) => JSON.parse(b.content) as DocBlock)
  }
  /** Makes the doc hold exactly these blocks. */
  const fill = async (next: readonly DocBlock[]) => {
    const { basis: b, blocks: old } = await read()
    await w.ok(ann.session, 'doc.put_blocks', {
      ...target,
      basis: b,
      deletes: old.map((x) => x.id),
      puts: next.map((x, i) => ({ blockId: x.id, after: next[i - 1]?.id ?? null, content: JSON.stringify(x) })),
    })
  }
  const call = async (action: string, input: object) =>
    w.invoke(agent, action, { ...target, basis: (await read()).basis, reason: '整理', ...input })
  const edit = async (find: string, replace: string) => {
    const r = await call('doc.replace_span', { find, replace })
    if (!r.ok) throw new Error(JSON.stringify(r.error))
    return r
  }
  return { w, target, read, blocks, fill, call, edit }
}

const untouched = (r: { ok: boolean; value?: unknown; change?: unknown }) => {
  expect(r).toMatchObject({ ok: true, value: { changed: false } })
  expect(r.change).toBeUndefined()
}

describe('what an agent reads and writes back unchanged changes nothing', () => {
  const doc = [
    p('a', '開頭'),
    p('gap', ''),
    n('n1', '第一項'),
    n('n2', '第二項', undefined, [block('code', 'codeBlock', 'a\n\n  b', {}), li('sub', '子項目')]),
    n('n3', '第三項'),
    p('trail', '結尾有空白  '),
    p('gap2', ''),
    p('gap3', ' '),
    { ...p('bold', ''), content: say('粗體 ', { bold: true }) } as DocBlock,
    n('five', '從五開始', 5),
    n('six', '第六項'),
    p('end', ''),
  ].map(
    (b) =>
      JSON.parse(
        JSON.stringify(b).replace(
          /"props":\{[^}]*\}(?=,"content":\[\{"type":"text","text":"a\\n)/,
          '"props":{"language":"text"}',
        ),
      ) as DocBlock,
  )

  test('block by block, empty paragraphs and later list items included', async () => {
    const { w, read, fill, call, blocks } = await setup()
    await fill(doc)
    const { markdown, blocks: spans } = await read()
    expect(markdown).toContain('2. 第二項')
    for (const s of spans) {
      const markdownOfBlock = markdown.slice(s.start, s.end)
      untouched(await call('doc.replace_block', { blockId: s.id, markdown: markdownOfBlock }))
      if (markdownOfBlock)
        untouched(await call('doc.replace_block', { blockId: s.id, markdown: `${markdownOfBlock}\n` }))
    }
    expect(await blocks()).toEqual(doc)
    w.close()
  })

  test('as a whole, with only the line break at the end different', async () => {
    const { w, read, fill, edit, blocks } = await setup()
    await fill(doc)
    const { markdown } = await read()
    untouched(await edit(markdown, markdown.trimEnd()))
    untouched(await edit(markdown.trimEnd(), `${markdown}\n`))
    expect(await blocks()).toEqual(doc)
    w.close()
  })

  test('and rewriting one paragraph leaves the others as they are, unseen spaces and empty paragraphs too', async () => {
    const { w, read, fill, edit, blocks } = await setup()
    for (const [find, id] of [
      ['開頭', 'a'],
      ['第三項', 'n3'],
      ['從五開始', 'five'],
    ] as const) {
      await fill(doc)
      const { markdown } = await read()
      const r = await edit(markdown, markdown.replace(find, `${find}，改過`))
      expect(r.change?.rows.map((x) => [x.key[1], x.op])).toEqual([[id, 'update']])
      expect((await blocks()).filter((b) => b.id !== id)).toEqual(doc.filter((b) => b.id !== id))
      expect((await read()).markdown).toBe(markdown.replace(find, `${find}，改過`))
    }
    w.close()
  })
})

describe('numbers in a numbered list', () => {
  test('a later item keeps no number of its own when it is edited, moved or added', async () => {
    const { w, fill, call, blocks, read, edit } = await setup()
    await fill([n('a', '甲'), n('b', '乙'), n('c', '丙')])
    await call('doc.replace_block', { blockId: 'b', markdown: '2. 乙改' })
    await call('doc.insert_blocks', { afterBlockId: 'c', markdown: '4. 丁\n5. 戊' })
    expect((await blocks()).map((b) => 'start' in b.props)).toEqual([false, false, false, false, false])
    await edit('1. 甲\n', '')
    // The rest now says "2." first, and that is what the agent left there.
    expect((await read()).markdown).toBe('2. 乙改\n3. 丙\n4. 丁\n5. 戊\n')
    await edit('2. 乙改', '1. 乙改')
    expect((await read()).markdown).toBe('1. 乙改\n2. 丙\n3. 丁\n4. 戊\n')
    w.close()
  })

  test('an item follows the one before it, whatever start it carries, as in the editor', () => {
    const blocks = [n('a', '甲'), n('b', '乙', 7), p('x', '段落'), n('c', '丙', 7), n('d', '丁')]
    const { markdown } = documentMarkdown(
      blocks.map((b) => ({ block: b, md: blockMarkdown(b) })),
      () => null,
    )
    expect(markdown).toBe('1. 甲\n2. 乙\n\n段落\n\n7. 丙\n8. 丁\n')
  })

  test('a number that gets wider or narrower takes the item’s insides with it', () => {
    const item = n('a', '甲', 9, [
      { ...block('c', 'codeBlock', 'x\n\n  y'), props: { language: 'text' } },
      li('s', '子'),
    ])
    for (const to of [1, 10, 1000]) {
      const wide = { ...item, props: { ...item.props, start: to } } as DocBlock
      expect(renumbered(blockMarkdown(item), to)).toBe(blockMarkdown(wide))
      expect(renumbered(renumbered(blockMarkdown(item), to), 9)).toBe(blockMarkdown(item))
    }
  })
})

describe('an edit that reaches into the space between blocks', () => {
  const doc = [p('a', '甲'), p('gap', ''), p('b', '乙'), p('c', '丙')]
  const cases: [name: string, find: string, replace: string, markdown: string, ids: string[]][] = [
    ['takes the space away and joins two paragraphs', '甲\n\n乙', '甲乙', '甲乙\n\n丙\n', ['a', 'gap', 'c']],
    ['joins with only the space named', '乙\n\n', '乙、', '甲\n\n乙、丙\n', ['a', 'gap', 'b']],
    ['puts the same space back', '甲\n\n', '甲改\n\n', '甲改\n\n乙\n\n丙\n', ['a', 'gap', 'b', 'c']],
    ['puts the same space back in front', '\n\n丙', '\n\n丙改', '甲\n\n乙\n\n丙改\n', ['a', 'gap', 'b', 'c']],
    ['takes a paragraph with the space before it', '\n\n丙', '', '甲\n\n乙\n', ['a', 'gap', 'b']],
    [
      'finds the last line break of the doc',
      '丙\n',
      '丙\n\n丁\n',
      '甲\n\n乙\n\n丙\n\n丁\n',
      ['a', 'gap', 'b', 'c', '*'],
    ],
  ]
  test.each(cases)('%s', async (_, find, replace, markdown, ids) => {
    const { w, fill, edit, read } = await setup()
    await fill(doc)
    await edit(find, replace)
    const after = await read()
    expect(after.markdown).toBe(markdown)
    expect(after.blocks.map((b) => (doc.some((d) => d.id === b.id) ? b.id : '*'))).toEqual(ids)
    w.close()
  })

  test('the line break that ends a one-paragraph doc is the end, not the beginning', async () => {
    const { w, fill, edit, read } = await setup()
    await fill([p('a', '唯一一段')])
    await edit('\n', '\n\n新的一段\n')
    expect((await read()).markdown).toBe('唯一一段\n\n新的一段\n')
    w.close()
  })

  test('empty paragraphs go when everything around them goes', async () => {
    const { w, fill, edit, read } = await setup()
    await fill(doc)
    await edit('甲\n\n乙\n\n丙', '全部換掉')
    expect((await read()).blocks.length).toBe(2)
    await edit('全部換掉', '')
    expect((await read()).markdown).toBe('')
    w.close()
  })

  test('an empty paragraph can be written into, and deleted by name', async () => {
    const { w, fill, call, read } = await setup()
    await fill(doc)
    await call('doc.replace_block', { blockId: 'gap', markdown: '填上' })
    expect(await read()).toMatchObject({ markdown: '甲\n\n填上\n\n乙\n\n丙\n', blocks: [{}, { id: 'gap' }, {}, {}] })
    await fill(doc)
    await call('doc.delete_blocks', { blockIds: ['gap'] })
    expect((await read()).blocks.map((b) => b.id)).toEqual(['a', 'b', 'c'])
    w.close()
  })
})

test('a doc saved before addresses stood in angle brackets is read and edited the same', async () => {
  const { w, target, read, blocks, fill, call, edit } = await setup()
  const link = { type: 'link', href: 'https://a.b/x_y', content: say('https://a.b/x_y') }
  const doc = [
    { ...p('a', ''), content: [...say('重點', { bold: true }), ...say(' 看 '), link, ...say('，說明')] } as DocBlock,
    li('b', '別項'),
    { ...li('c', ''), content: [link] } as DocBlock,
  ]
  await fill(doc)
  const { markdown } = await read()
  const db = openDb(dataPaths(w.dir).project(target.projectId).dataDb)
  db.run("UPDATE _aina_doc_blocks SET md = replace(replace(md, '<https', 'https'), 'x_y>', 'x_y')")
  expect(db.get<{ n: number }>("SELECT count(*) AS n FROM _aina_doc_blocks WHERE md LIKE '%<%'")).toEqual({ n: 0 })
  db.close()
  expect((await read()).markdown).toBe(markdown)
  untouched(await call('doc.replace_block', { blockId: 'a', markdown: '**重點** 看 <https://a.b/x_y>，說明' }))
  await edit('說明', '說明文字')
  await edit('別項', '另一項')
  const now = await blocks()
  expect(now[0]).toEqual({
    ...doc[0],
    content: [...say('重點', { bold: true }), ...say(' 看 '), link, ...say('，說明文字')],
  } as DocBlock)
  expect(now[2]).toEqual(doc[2] as DocBlock)
})

test('an agent finds the sentence it just wrote, its bare address included', async () => {
  const { w, blocks, fill, call, edit } = await setup()
  await fill([p('a', '開頭')])
  const wrote = ['票價看 https://a.b/票價_2026?a=1&b=2 這一頁', '地圖 https://a.b/map', '**記得** https://a.b/x 先訂']
  await call('doc.insert_blocks', {
    afterBlockId: 'a',
    markdown: `${wrote[0]}\n\n- ${wrote[1]}\n\n| 欄 |\n| --- |\n| ${wrote[2]} |`,
  })
  for (const sentence of wrote) await edit(sentence, `${sentence} 改過`)
  expect(JSON.stringify(await blocks()).match(/改過/g)).toHaveLength(3)
  w.close()
})

test('random docs: writing back is no change, and an edit changes only the block it names', async () => {
  let seed = 20261222
  const random = (k: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return (seed >> 8) % k
  }
  const words = ['', ' ', '甲乙', '尾巴 ', '* 星號', '1. 不是清單', 'a_b*c', '> 引', '# 標', '兩行\n文字']
  const pick = () => words[random(words.length)] ?? ''
  let made = 0
  const make = (depth: number): DocBlock => {
    const id = `r${made++}`
    const kids = depth < 3 && random(3) === 0 ? Array.from({ length: 1 + random(2) }, () => make(depth + 1)) : []
    const kind = random(depth ? 4 : 7)
    const text = pick()
    // Markdown has no list item without text that holds a paragraph (15-1, known limits).
    const inList = kids.filter((k) => text.trim() || k.type !== 'paragraph')
    if (kind === 0) return li(id, text, inList)
    if (kind < 3) return n(id, text, random(4) === 0 ? 1 + random(12) : undefined, inList)
    if (kind === 4) return { ...block(id, 'heading', text, { level: 2 }) }
    if (kind === 5)
      return {
        id,
        type: 'quote',
        props: { textColor: 'default', backgroundColor: 'default' },
        content: say(text),
        children: [],
      } as unknown as DocBlock
    return p(id, text)
  }
  const { w, fill, read, edit, call, blocks } = await setup()
  for (let round = 0; round < 300; round++) {
    const doc = Array.from({ length: 1 + random(8) }, () => make(0))
    await fill(doc)
    const { markdown, blocks: spans } = await read()
    for (const s of spans)
      untouched(await call('doc.replace_block', { blockId: s.id, markdown: markdown.slice(s.start, s.end) }))
    if (!markdown) continue
    // Around a new paragraph, so the edit goes through the parser instead of comparing equal.
    await edit(markdown, `${markdown}\n新的一段\n`)
    expect((await blocks()).filter((b) => doc.some((d) => d.id === b.id))).toEqual(doc)
    expect((await read()).markdown).toBe(`${markdown}\n新的一段\n`)
    expect(parseMarkdown(markdown).ok).toBe(true)
  }
  w.close()
}, 30_000)
