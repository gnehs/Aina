import { afterEach, describe, expect, test } from 'bun:test'
import type { Session } from '../../core/actor'
import { beforeRelease } from '../../testing/before-release'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'
import { MAX_BLOCKS, MAX_LINES, MAX_MARKDOWN, MAX_NESTING, MAX_SAVE, MAX_TABLE_ROWS, tooMuch } from './limits'

afterEach(cleanupTempDirs)

type Read = { basis: number; markdown: string; blocks: { id: string; start: number; end: number }[] }

const paragraph = (id: string, words: string) =>
  JSON.stringify({
    id,
    type: 'paragraph',
    props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
    content: words ? [{ type: 'text', text: words, styles: {} }] : [],
    children: [],
  })

async function setup(words: readonly string[]) {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶')
  const projectId = await w.createProject(ann)
  w.grant(bob, projectId, 'use', ann)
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
  const read = () => w.ok<Read>(ann.session, 'doc.read', target)
  const put = async (who: Session, puts: object[], deletes: string[] = []) =>
    w.invoke(who, 'doc.put_blocks', { ...target, basis: (await read()).basis, puts, deletes })
  await put(
    ann.session,
    words.map((t, i) => ({ blockId: `p${i}`, after: i ? `p${i - 1}` : null, content: paragraph(`p${i}`, t) })),
  )
  const now = (await read()).basis
  /** An agent's write on the basis it read before anything below happened. */
  const write = (action: string, input: object) =>
    w.invoke(agent, action, { ...target, basis: now, reason: '整理', ...input })
  return { w, ann, bob, agent, target, read, put, write }
}

/** Runs `job` and gives the longest the server's own thread was held meanwhile. */
async function longestHold<T>(job: () => Promise<T>): Promise<{ value: T; ms: number }> {
  let ms = 0
  let last = performance.now()
  const timer = setInterval(() => {
    const t = performance.now()
    ms = Math.max(ms, t - last)
    last = t
  }, 5)
  const value = await job()
  clearInterval(timer)
  return { value, ms }
}

describe('Markdown that is too much', () => {
  test.each([
    ['nested quotes', `${'>'.repeat(5001)} a`, '最多疊'],
    ['lists nested on one line', `${'- '.repeat(5000)}a`, '最多疊'],
    ['a table of 2000 rows', `| a |\n|---|\n${'| x |\n'.repeat(2000)}`, '一個表格最多'],
    ['9000 paragraphs', 'a\n\n'.repeat(9000), '最多寫入'],
    ['50000 lines', 'a\n'.repeat(50000), '行'],
  ])('%s is refused before it is parsed', async (_, markdown, says) => {
    const { w, write, read } = await setup(['甲'])
    const started = performance.now()
    for (const [action, input] of [
      ['doc.insert_blocks', { afterBlockId: 'p0', markdown }],
      ['doc.replace_block', { blockId: 'p0', markdown }],
      ['doc.replace_span', { find: '甲', replace: markdown }],
    ] as const) {
      const r = await write(action, input)
      expect(r).toMatchObject({
        ok: false,
        error: { code: 'invalid', issues: [{ message: expect.stringContaining(says) }] },
      })
    }
    expect(performance.now() - started).toBeLessThan(1000)
    expect((await read()).markdown).toBe('甲\n')
    w.close()
  })

  // All the time a parse may take has to run out. That it is away from the server the tests below say too.
  beforeRelease(
    'what gets past the limits and is still slow is stopped, and the server answers all along',
    async () => {
      const { w, ann, write, read, put } = await setup(['甲'])
      const slow = longestHold(() => write('doc.insert_blocks', { afterBlockId: 'p0', markdown: '*a '.repeat(40_000) }))
      // Someone else's work in the same doc goes on while the parser is stuck.
      expect(await put(ann.session, [{ blockId: 'p0', content: paragraph('p0', '照常存檔') }])).toMatchObject({
        ok: true,
      })
      const { value, ms } = await slow
      expect(value).toMatchObject({
        ok: false,
        error: { code: 'invalid', issues: [{ path: 'markdown', message: expect.stringContaining('太複雜') }] },
      })
      expect(ms).toBeLessThan(1000)
      expect((await read()).markdown).toBe('照常存檔\n')
      // The next edit gets a new child.
      expect(await write('doc.insert_blocks', { afterBlockId: 'p0', markdown: '乙' })).toMatchObject({ ok: true })
      w.close()
    },
    20_000,
  )

  test('limits do not count what only looks nested, and let ordinary long documents through', () => {
    const prose = `${'第二天去嵐山，搭小火車。'.repeat(4)}\n\n`
    for (const fine of [
      prose.repeat(Math.floor(MAX_MARKDOWN / prose.length)),
      '* 項目\n'.repeat(MAX_BLOCKS),
      '- - - - - - - - - - - - - - - - - - - - - - - - - - - - -',
      `\`\`\`\n${'> '.repeat(100)}\n${'| x |\n'.repeat(2 * MAX_TABLE_ROWS)}\`\`\``,
      `${'>'.repeat(MAX_NESTING)} a`,
      `| a |\n|---|\n${'| x |\n'.repeat(MAX_TABLE_ROWS - 2)}`,
      'a\n'.repeat(MAX_LINES - 1),
    ])
      expect(tooMuch(fine)).toBeNull()
  })

  test('a save too big for one write says so', async () => {
    const { w, ann, put } = await setup([])
    const big = '字'.repeat(90_000)
    const puts = Array.from({ length: Math.ceil(MAX_SAVE / 90_000) }, (_, i) => ({
      blockId: `b${i}`,
      after: i ? `b${i - 1}` : null,
      content: paragraph(`b${i}`, big),
    }))
    expect(await put(ann.session, puts)).toMatchObject({ ok: false, error: { code: 'invalid' } })
    // Under the limit and large: rendered away from the server, with the same Markdown.
    const { value, ms } = await longestHold(() => put(ann.session, puts.slice(0, 10)))
    expect(value).toMatchObject({ ok: true })
    expect(ms).toBeLessThan(1000)
    w.close()
  })
})

describe('the doc changes while an agent’s Markdown is being parsed', () => {
  const words = ['甲', '乙', '丙', '丁']
  const span = { find: '乙\n\n丙', replace: '乙改\n\n丙改' }
  const cases: [string, (s: Awaited<ReturnType<typeof setup>>) => Promise<unknown>, 'conflict' | 'kept'][] = [
    [
      'one of its blocks is edited',
      (s) => s.put(s.bob.session, [{ blockId: 'p2', content: paragraph('p2', '阿寶') }]),
      'conflict',
    ],
    ['one of its blocks is deleted', (s) => s.put(s.bob.session, [], ['p1']), 'conflict'],
    ['all of its blocks are deleted', (s) => s.put(s.bob.session, [], ['p1', 'p2']), 'conflict'],
    [
      'a block is added in between',
      (s) => s.put(s.bob.session, [{ blockId: 'new', after: 'p1', content: paragraph('new', '夾') }]),
      'conflict',
    ],
    ['one of its blocks is moved away', (s) => s.put(s.bob.session, [{ blockId: 'p2', after: 'p3' }]), 'conflict'],
    [
      'blocks around it change',
      (s) => s.put(s.bob.session, [{ blockId: 'p0', content: paragraph('p0', '阿寶') }], ['p3']),
      'kept',
    ],
    [
      'a block is added before it',
      (s) => s.put(s.bob.session, [{ blockId: 'new', after: null, content: paragraph('new', '前') }]),
      'kept',
    ],
  ]
  test.each(cases)('%s', async (_, meanwhile, result) => {
    const s = await setup(words)
    let finished = false
    const edit = s.write('doc.replace_span', span).finally(() => {
      finished = true
    })
    expect(await meanwhile(s)).toMatchObject({ ok: true })
    expect(finished).toBe(false)
    const others = (await s.read()).markdown
    const r = await edit
    if (result === 'conflict') {
      expect(r).toMatchObject({ ok: false, error: { code: 'conflict' } })
      expect((await s.read()).markdown).toBe(others)
    } else {
      expect(r).toMatchObject({ ok: true, value: { changed: true } })
      expect((await s.read()).markdown).toBe(others.replace('乙\n\n丙', '乙改\n\n丙改'))
    }
    s.w.close()
  })

  test('the block an insert follows is deleted', async () => {
    const s = await setup(words)
    const insert = s.write('doc.insert_blocks', { afterBlockId: 'p1', markdown: '新' })
    await s.put(s.bob.session, [], ['p1'])
    expect(await insert).toMatchObject({ ok: false, error: { code: 'invalid', issues: [{ path: 'afterBlockId' }] } })
    expect((await s.read()).markdown).toBe('甲\n\n丙\n\n丁\n')
    s.w.close()
  })

  test('the doc is hidden from the agent', async () => {
    const s = await setup(words)
    const edit = s.write('doc.replace_span', span)
    s.w.hide(s.ann, s.target.projectId, s.target.nodeId)
    expect(await edit).toMatchObject({ ok: false, error: { code: 'not_found' } })
    s.w.close()
  })
})
