import { afterEach, describe, expect, test } from 'bun:test'
import type { Session } from '../../core/actor'
import type { Outcome } from '../../core/errors'
import { newId } from '../../core/ids'
import { trackedTables } from '../../registry'
import { logInvariantProblems } from '../../testing/invariant'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'
import { docBlocksTable } from './tables'

afterEach(cleanupTempDirs)

type Read = { basis: number; markdown: string; blocks: { id: string; start: number; end: number }[] }
type Write = { changed: boolean; written: { id: string; markdown: string }[]; removed: string[] }
type Change = {
  id: string
  action: string
  actor: { kind: string; name?: string }
  reason: string | null
  rows: { table: string; key: unknown[]; before: { md: string } | null; after: { md: string } | null }[]
}

const source = '# 京都\n\n第一天去伏見稻荷。\n\n第二天去嵐山。\n\n* [ ] 訂 JR Pass\n* [x] 訂飯店\n'

const paragraph = (id: string, words: string) =>
  JSON.stringify({
    id,
    type: 'paragraph',
    props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
    content: [{ type: 'text', text: words, styles: {} }],
    children: [],
  })

/** The same person in every test, for whom Markdown is read in one process. */
const annId = newId.user()

async function setup(markdown = source) {
  const w = createWorld()
  const ann = w.user('小安', { id: annId })
  const bob = w.user('阿寶')
  const projectId = await w.createProject(ann)
  w.grant(bob, projectId, 'use', ann)
  const agentDef = w.agent(ann, 'Rakazo')
  const agent = w.agentSession(agentDef)
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const { id: nodeId } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis: await basis(),
    parentId: null,
    kind: 'doc',
    title: '京都行程',
  })
  const read = (who: Session = ann.session) => w.ok<Read>(who, 'doc.read', { projectId, nodeId })
  const reason = { reason: '整理行程' }
  const insert = async (after: string | null, md: string, who: Session = agent, b?: number) =>
    w.invoke(who, 'doc.insert_blocks', {
      projectId,
      nodeId,
      basis: b ?? (await read(who)).basis,
      afterBlockId: after,
      markdown: md,
      ...reason,
    })
  const edit = async (find: string, replace: string, b?: number, who: Session = agent) =>
    w.invoke(who, 'doc.replace_span', {
      projectId,
      nodeId,
      basis: b ?? (await read(who)).basis,
      find,
      replace,
      ...reason,
    })
  const put = async (who: Session, b: number, puts: unknown[], deletes: string[] = []) =>
    w.invoke(who, 'doc.put_blocks', { projectId, nodeId, basis: b, puts, deletes })
  const ids = async () => (await read()).blocks.map((b) => b.id)
  const changes = async () =>
    (await w.ok<{ changes: Change[] }>(ann.session, 'history.read_changes', { projectId })).changes
  if (markdown) {
    const r = await insert(null, markdown, ann.session)
    if (!r.ok) throw new Error(JSON.stringify(r.error))
  }
  const invariant = () => {
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error(h.error.code)
    return logInvariantProblems(h.value, trackedTables)
  }
  return { w, ann, bob, agent, agentDef, projectId, nodeId, basis, read, insert, edit, put, ids, changes, invariant }
}

const value = <T>(r: Outcome<unknown>): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error))
  return r.value as T
}

describe('agents read and write Markdown', () => {
  test('read_doc gives the Markdown and where each block sits in it', async () => {
    const { w, read } = await setup()
    const r = await read()
    expect(r.markdown).toBe(source.replace(/^- /gm, '* '))
    expect(r.blocks.map((b) => r.markdown.slice(b.start, b.end))).toEqual([
      '# 京都',
      '第一天去伏見稻荷。',
      '第二天去嵐山。',
      '* [ ] 訂 JR Pass',
      '* [x] 訂飯店',
    ])
    w.close()
  })

  test('replacing a span touches only that paragraph and keeps every block id', async () => {
    const { w, read, edit, ids } = await setup()
    const before = await ids()
    const r = value<Write>(await edit('第二天去嵐山。', '第二天去嵐山，搭小火車。'))
    expect(r.written).toEqual([{ id: before[2] ?? '', markdown: '第二天去嵐山，搭小火車。' }])
    expect(await ids()).toEqual(before)
    expect((await read()).markdown).toBe(source.replace('第二天去嵐山。', '第二天去嵐山，搭小火車。'))
    w.close()
  })

  test('inserting a paragraph before another keeps the other one’s id', async () => {
    const { w, edit, ids } = await setup()
    const secondDay = (await ids())[2]
    value(await edit('第二天去嵐山。', '午餐吃湯豆腐。\n\n第二天去嵐山。'))
    const after = await ids()
    expect(after.length).toBe(6)
    expect(after[3]).toBe(secondDay)
    w.close()
  })

  test('insert_doc puts blocks right after the one named, and only writes the new rows', async () => {
    const { w, read, insert, ids } = await setup()
    const [, first] = await ids()
    const r = await insert(first ?? null, '## 午餐\n\n吃湯豆腐。')
    expect(r.ok && r.change?.rows.map((x) => x.op)).toEqual(['insert', 'insert'])
    expect((await read()).markdown).toContain('第一天去伏見稻荷。\n\n## 午餐\n\n吃湯豆腐。\n\n第二天去嵐山。')
    w.close()
  })

  test('writing back exactly what was read changes nothing and leaves no record', async () => {
    const { w, read, edit, changes, projectId, nodeId, agent } = await setup()
    const r = await read()
    const before = (await changes()).length
    const whole = await edit(r.markdown, r.markdown, r.basis)
    expect(whole).toMatchObject({ ok: true, value: { changed: false } })
    expect(whole.ok && whole.change).toBeFalsy()
    for (const b of r.blocks) {
      const one = await w.invoke(agent, 'doc.replace_block', {
        projectId,
        nodeId,
        basis: r.basis,
        blockId: b.id,
        markdown: r.markdown.slice(b.start, b.end),
        reason: '原樣寫回',
      })
      expect(one).toMatchObject({ ok: true, value: { changed: false } })
    }
    expect((await changes()).length).toBe(before)
    expect((await read()).markdown).toBe(r.markdown)
    w.close()
  })

  test('find must match exactly once', async () => {
    const { w, edit } = await setup()
    expect(await edit('天去', 'x')).toMatchObject({ ok: false, error: { code: 'invalid', issues: [{ path: 'find' }] } })
    expect(await edit('大阪', 'x')).toMatchObject({ ok: false, error: { code: 'invalid', issues: [{ path: 'find' }] } })
    w.close()
  })

  test('replace_doc_block with empty Markdown deletes it, delete_doc_blocks deletes several', async () => {
    const { w, read, ids, projectId, nodeId, agent } = await setup()
    const [h = '', a = '', b = '', c = '', d = ''] = await ids()
    const base = (await read()).basis
    value(
      await w.invoke(agent, 'doc.replace_block', {
        projectId,
        nodeId,
        basis: base,
        blockId: a,
        markdown: '',
        reason: 'x',
      }),
    )
    value(
      await w.invoke(agent, 'doc.delete_blocks', {
        projectId,
        nodeId,
        basis: (await read()).basis,
        blockIds: [c, d],
        reason: '已完成',
      }),
    )
    expect(await ids()).toEqual([h, b])
    w.close()
  })

  test('an agent must give a reason, and the record shows which agent changed which paragraph', async () => {
    const { w, edit, changes, projectId, nodeId, agent, read } = await setup()
    const noReason = await w.invoke(agent, 'doc.replace_span', {
      projectId,
      nodeId,
      basis: (await read()).basis,
      find: '嵐山',
      replace: '奈良',
    })
    expect(noReason).toMatchObject({ ok: false, error: { code: 'invalid' } })
    value(await edit('第二天去嵐山。', '第二天去奈良。'))
    const [latest] = await changes()
    expect(latest).toMatchObject({
      action: 'doc.replace_span',
      actor: { kind: 'agent', name: 'Rakazo' },
      reason: '整理行程',
    })
    expect(latest?.rows.map((r) => [r.before?.md, r.after?.md])).toEqual([['第二天去嵐山。', '第二天去奈良。']])
    w.close()
  })

  test('the MCP tools read and edit the same doc', async () => {
    const { w, agent, projectId, nodeId, read } = await setup()
    const mcp = await w.mcp(agent)
    expect(await mcp.tools()).toEqual(
      expect.arrayContaining(['read_doc', 'edit_doc', 'insert_doc', 'replace_doc_block', 'delete_doc_blocks']),
    )
    const r = (JSON.parse((await mcp.call('read_doc', { projectId, nodeId })).text) as { value: Read }).value
    const edited = await mcp.call('edit_doc', {
      projectId,
      nodeId,
      basis: r.basis,
      find: '訂飯店',
      replace: '訂飯店（已付訂金）',
      reason: '使用者說訂金付了',
    })
    expect(edited.isError).toBe(false)
    expect((await read()).markdown).toContain('* [x] 訂飯店（已付訂金）')
    await mcp.close()
    w.close()
  })
})

describe('versions are per block (decision 03)', () => {
  test('an agent’s stale write to the paragraph a person changed is refused, even when its text is still there', async () => {
    const { w, ann, read, edit, put, ids } = await setup()
    const agentRead = await read()
    const first = (await ids())[1] ?? ''
    value(
      await put(ann.session, await read().then((r) => r.basis), [
        { blockId: first, content: paragraph(first, '第一天去伏見稻荷和清水寺。') },
      ]),
    )
    const r = await edit('第一天去伏見稻荷', '第一天去金閣寺', agentRead.basis)
    expect(r).toMatchObject({ ok: false, error: { code: 'conflict', rows: [{ key: [expect.any(String), first] }] } })
    expect((await read()).markdown).toContain('第一天去伏見稻荷和清水寺。')
    w.close()
  })

  test('the same stale basis still edits a different paragraph', async () => {
    const { w, ann, read, edit, put, ids } = await setup()
    const agentRead = await read()
    const first = (await ids())[1] ?? ''
    value(await put(ann.session, agentRead.basis, [{ blockId: first, content: paragraph(first, '第一天去清水寺。') }]))
    expect((await edit('第二天去嵐山。', '第二天去奈良。', agentRead.basis)).ok).toBe(true)
    w.close()
  })

  test('two people saving different paragraphs on the same basis both succeed; the same paragraph conflicts', async () => {
    const { w, ann, bob, read, put, ids } = await setup()
    const base = (await read()).basis
    const [, a, b] = await ids()
    expect((await put(ann.session, base, [{ blockId: a, content: paragraph(a ?? '', '小安改的') }])).ok).toBe(true)
    expect((await put(bob.session, base, [{ blockId: b, content: paragraph(b ?? '', '阿寶改的') }])).ok).toBe(true)
    const again = await put(bob.session, base, [{ blockId: a, content: paragraph(a ?? '', '阿寶也改') }])
    expect(again).toMatchObject({ ok: false, error: { code: 'conflict', rows: [{ current: { md: '小安改的' } }] } })
    w.close()
  })

  test('after a block is deleted, an insert after it and an edit to it on the old basis are refused', async () => {
    const { w, ann, read, insert, put, ids } = await setup()
    const old = await read()
    const second = (await ids())[2] ?? ''
    value(await put(ann.session, old.basis, [], [second]))
    expect(await insert(second, '新的一段', undefined, old.basis)).toMatchObject({
      ok: false,
      error: { code: 'invalid' },
    })
    const stale = await put(ann.session, old.basis, [{ blockId: second, content: paragraph(second, '復活') }])
    expect(stale).toMatchObject({ ok: false, error: { code: 'conflict' } })
    w.close()
  })

  test('a person who places a block after one deleted since gets a conflict, not a lost paragraph', async () => {
    const { w, ann, bob, read, put, ids } = await setup()
    const old = await read()
    const second = (await ids())[2] ?? ''
    value(await put(bob.session, old.basis, [], [second]))
    const fresh = crypto.randomUUID()
    const r = await put(ann.session, old.basis, [
      { blockId: fresh, after: second, content: paragraph(fresh, '接在後面') },
    ])
    expect(r).toMatchObject({ ok: false, error: { code: 'conflict' } })
    w.close()
  })

  test('an edit located by text whose paragraph changed since is refused (the locator depends on it)', async () => {
    const { w, ann, read, edit, put, ids } = await setup()
    const old = await read()
    const [, , , todo] = await ids()
    value(
      await put(ann.session, old.basis, [
        {
          blockId: todo,
          content: JSON.stringify({
            id: todo,
            type: 'checkListItem',
            props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left', checked: true },
            content: [{ type: 'text', text: '訂 JR Pass', styles: {} }],
            children: [],
          }),
        },
      ]),
    )
    const r = await edit('嵐山。\n\n* [ ] 訂 JR', '嵐山。\n\n* [ ] 訂 JR', old.basis)
    expect(r).toMatchObject({ ok: false, error: { code: 'invalid' } })
    const span = await edit('第二天去嵐山。\n\n* [x] 訂 JR Pass', '第二天去嵐山。\n\n* [ ] 訂 JR Pass（改）', old.basis)
    expect(span).toMatchObject({ ok: false, error: { code: 'conflict' } })
    w.close()
  })
})

describe('two people delete the same paragraph', () => {
  test('the second delete succeeds and the rest of that save is kept', async () => {
    const { w, ann, bob, read, put, ids, changes } = await setup()
    const old = (await read()).basis
    const [, a = '', b = ''] = await ids()
    value(await put(bob.session, old, [], [a]))
    const r = await put(ann.session, old, [{ blockId: b, content: paragraph(b, '第二天改去奈良。') }], [a])
    expect(r.ok && r.change?.rows.map((x) => [x.key[1], x.op])).toEqual([[b, 'update']])
    expect((await read()).markdown).toContain('第二天改去奈良。')
    const before = (await changes()).length
    expect(await put(ann.session, old, [], [a])).toMatchObject({ ok: true })
    expect((await changes()).length).toBe(before)
    w.close()
  })

  test('deleting a paragraph someone changed since is still a conflict', async () => {
    const { w, ann, bob, read, put, ids } = await setup()
    const old = (await read()).basis
    const [, a = ''] = await ids()
    value(await put(bob.session, old, [{ blockId: a, content: paragraph(a, '阿寶剛改的') }]))
    expect(await put(ann.session, old, [], [a])).toMatchObject({ ok: false, error: { code: 'conflict' } })
    w.close()
  })

  test('moving a paragraph someone deleted since is a conflict, and changes nothing by itself', async () => {
    const { w, ann, bob, read, put, ids } = await setup()
    const old = (await read()).basis
    const [first = '', a = '', b = ''] = await ids()
    value(await put(bob.session, old, [], [a]))
    const { markdown } = await read()
    const move = { blockId: a, after: b }
    expect(await put(ann.session, old, [move])).toEqual({ ok: true, value: { saved: 1, deleted: 0 } })
    for (const also of [
      { blockId: first, content: paragraph(first, '一起存的') },
      { blockId: 'new', after: a, content: paragraph('new', '接在後面') },
    ])
      expect(await put(ann.session, old, [move, also])).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect((await read()).markdown).toBe(markdown)
    w.close()
  })

  test('delete_doc_blocks deletes what is there and names what was not', async () => {
    const { w, ann, agent, read, put, ids, projectId, nodeId } = await setup()
    const old = (await read()).basis
    const [, a = '', b = ''] = await ids()
    value(await put(ann.session, old, [], [a]))
    const r = await w.ok(agent, 'doc.delete_blocks', {
      projectId,
      nodeId,
      basis: old,
      blockIds: [a, b],
      reason: '整理',
    })
    expect(r).toMatchObject({ changed: true, removed: [b], missing: [a] })
    w.close()
  })
})

describe('an id names one block in the whole doc', () => {
  const item = (id: string, words: string, children: string[] = []) =>
    JSON.stringify({
      ...JSON.parse(paragraph(id, words)),
      type: 'bulletListItem',
      children: children.map((c) => JSON.parse(c)),
    })

  test('a block inside a list item cannot take the id of another block, wherever that one is', async () => {
    const { w, ann, basis, put, ids } = await setup('')
    value(
      await put(ann.session, await basis(), [
        { blockId: 'a', after: null, content: item('a', '甲', [item('a1', '甲之一')]) },
        { blockId: 'b', after: 'a', content: item('b', '乙') },
      ]),
    )
    const taken = [
      [{ blockId: 'b', content: item('b', '乙', [item('a1', '撞到別人的子區塊')]) }],
      [{ blockId: 'b', content: item('b', '乙', [item('a', '撞到頂層區塊')]) }],
      [{ blockId: 'a1', after: 'b', content: paragraph('a1', '頂層撞到子區塊') }],
      ['c', 'd'].map((id) => ({ blockId: id, after: 'b', content: item(id, '同一次的兩塊', [item('x', '同號')]) })),
    ]
    for (const puts of taken) {
      expect(await put(ann.session, await basis(), puts)).toMatchObject({
        ok: false,
        error: { code: 'not_allowed', message: expect.stringContaining('區塊編號') },
      })
    }
    expect(await ids()).toEqual(['a', 'b'])
    w.close()
  })

  test('a block may move in and out of a list item in one save', async () => {
    const { w, ann, basis, put, ids } = await setup('')
    const nested = [{ blockId: 'a', after: null, content: item('a', '甲', [item('a1', '甲之一')]) }]
    const flat = [
      { blockId: 'a', content: item('a', '甲') },
      { blockId: 'a1', after: 'a', content: item('a1', '甲之一') },
    ]
    value(await put(ann.session, await basis(), nested))
    value(await put(ann.session, await basis(), flat))
    expect(await ids()).toEqual(['a', 'a1'])
    value(await put(ann.session, await basis(), nested, ['a1']))
    expect(await ids()).toEqual(['a'])
    w.close()
  })

  test('undoing cannot bring back an id that is used elsewhere now', async () => {
    const { w, ann, projectId, basis, put, ids } = await setup('')
    value(await put(ann.session, await basis(), [{ blockId: 'a', after: null, content: item('a', '甲') }]))
    value(await put(ann.session, await basis(), [{ blockId: 'x', after: 'a', content: item('x', '原本在外面') }]))
    const gone = await put(ann.session, await basis(), [], ['x'])
    value(
      await put(ann.session, await basis(), [{ blockId: 'a', content: item('a', '甲', [item('x', '現在在裡面')]) }]),
    )
    const r = await w.invoke(ann.session, 'history.undo', { projectId, changeId: gone.ok && gone.change?.changeId })
    expect(r).toMatchObject({ ok: false, error: { code: 'undo_conflict' } })
    expect(await ids()).toEqual(['a'])
    w.close()
  })
})

describe('people save blocks', () => {
  test('any mix of new, moved, changed and deleted blocks ends in the order and content sent', async () => {
    const { w, ann, read, put, ids } = await setup('')
    let seed = 7
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return (seed >> 8) % n
    }
    const model: { id: string; words: string }[] = []
    let made = 0
    for (let round = 0; round < 60; round++) {
      const deletes = model.filter(() => random(8) === 0).map((b) => b.id)
      for (const id of deletes)
        model.splice(
          model.findIndex((b) => b.id === id),
          1,
        )
      const puts: { blockId: string; content?: string; after?: string | null }[] = []
      for (let i = random(12); i >= 0; i--) {
        const kind = random(3)
        const at = random(model.length)
        const was = kind === 0 ? undefined : model[at]
        const block = was ?? { id: `b${made++}`, words: '' }
        if (kind < 2 || !was) block.words = `${round}-${i}`
        if (was && kind === 2) model.splice(at, 1)
        const to = was && kind === 1 ? null : random(model.length + 1)
        if (to !== null) model.splice(to, 0, block)
        puts.push({
          blockId: block.id,
          ...(kind < 2 || !was ? { content: paragraph(block.id, block.words) } : {}),
          ...(to === null ? {} : { after: model[to - 1]?.id ?? null }),
        })
      }
      value(await put(ann.session, (await read()).basis, puts, deletes))
      expect(await ids()).toEqual(model.map((b) => b.id))
      expect((await read()).markdown).toBe(model.length ? `${model.map((b) => b.words).join('\n\n')}\n` : '')
    }
    w.close()
  })

  test('changing every paragraph of a long doc in one save costs its rows, not their square', async () => {
    const { w, ann, read, put } = await setup('')
    const all = Array.from({ length: 2000 }, (_, i) => `p${i}`)
    value(
      await put(
        ann.session,
        (await read()).basis,
        all.map((id, i) => ({ blockId: id, after: all[i - 1] ?? null, content: paragraph(id, `第 ${i} 段`) })),
      ),
    )
    const { basis } = await read()
    const t = performance.now()
    value(
      await put(
        ann.session,
        basis,
        all.map((id, i) => ({ blockId: id, content: paragraph(id, `改 ${i}`) })),
      ),
    )
    // About 0.2 s on a laptop; reading the doc once per paragraph took 16 s.
    expect(performance.now() - t).toBeLessThan(3000)
    w.close()
  })

  test('new, moved, changed and deleted blocks in one save; only the sent rows change', async () => {
    const { w, ann, read, put, ids } = await setup()
    const [h = '', a = '', b = '', c = '', d = ''] = await ids()
    const fresh = crypto.randomUUID()
    const r = await put(
      ann.session,
      (await read()).basis,
      [
        { blockId: fresh, after: h, content: paragraph(fresh, '新的第一段') },
        { blockId: d, after: fresh },
        { blockId: b, content: paragraph(b ?? '', '第二天改去奈良。') },
      ],
      [c ?? ''],
    )
    expect(r.ok && r.change?.rows.map((x) => x.op).sort()).toEqual(['delete', 'insert', 'update', 'update'])
    expect(await ids()).toEqual([h, fresh, d, a, b])
    w.close()
  })

  test('a pasted run of 300 paragraphs gets short, ordered positions', async () => {
    const { w, ann, read, put, ids, projectId } = await setup('')
    const puts = Array.from({ length: 300 }, () => crypto.randomUUID()).map((id, i, all) => ({
      blockId: id,
      after: i === 0 ? null : all[i - 1],
      content: paragraph(id, `第 ${i} 段`),
    }))
    value(await put(ann.session, (await read()).basis, puts))
    expect(await ids()).toEqual(puts.map((p) => p.blockId))
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error('gate')
    const longest = Math.max(
      ...h.value
        .view()
        .list(docBlocksTable)
        .map((r) => r.pos.length),
    )
    expect(longest).toBeLessThanOrEqual(4)
    w.close()
  })

  test('blocks Markdown cannot hold, unsafe links and huge blocks are refused with where and why', async () => {
    const { w, ann, read, put, ids } = await setup()
    const base = (await read()).basis
    const [, a] = await ids()
    const id = a ?? ''
    const attempts = [
      JSON.stringify({ id, type: 'video', props: { url: 'https://x/v.mp4' }, children: [] }),
      paragraph(id, 'x').replace('"left"', '"center"'),
      JSON.stringify({
        id,
        type: 'paragraph',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: [{ type: 'link', href: 'javascript:alert(1)', content: [{ type: 'text', text: '點', styles: {} }] }],
        children: [],
      }),
      paragraph(id, '長'.repeat(200_000)),
      '{not json',
      paragraph('another-id', '編號不同'),
    ]
    for (const content of attempts) {
      const r = await put(ann.session, base, [{ blockId: id, content }])
      expect(r).toMatchObject({ ok: false, error: { code: 'invalid' } })
    }
    w.close()
  })

  test('a doc write to a node that is not a doc is refused', async () => {
    const { w, ann, projectId, basis } = await setup()
    const sheet = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
      projectId,
      basis: await basis(),
      parentId: null,
      kind: 'sheet',
      title: '預算',
    })
    const r = await w.invoke(ann.session, 'doc.read', { projectId, nodeId: sheet.id })
    expect(r).toMatchObject({ ok: false, error: { code: 'invalid' } })
    w.close()
  })

  test('doc.blocks sends only what changed since a basis, and nothing when the clock has not moved', async () => {
    const { w, ann, read, put, ids, projectId, nodeId } = await setup()
    type Blocks = { basis: number; unchanged: boolean; ids?: string[]; revs?: number[]; blocks?: { id: string }[] }
    const all = await w.ok<Blocks>(ann.session, 'doc.blocks', { projectId, nodeId })
    expect(all.blocks?.length).toBe(5)
    expect(await w.ok<Blocks>(ann.session, 'doc.blocks', { projectId, nodeId, since: all.basis })).toEqual({
      basis: all.basis,
      unchanged: true,
    })
    const [, a = ''] = await ids()
    value(await put(ann.session, (await read()).basis, [{ blockId: a, content: paragraph(a, '改了') }]))
    const delta = await w.ok<Blocks>(ann.session, 'doc.blocks', { projectId, nodeId, since: all.basis })
    expect(delta.blocks?.map((b) => b.id)).toEqual([a])
    expect(delta.ids).toEqual(all.ids)
    w.close()
  })
})

describe('history, undo and rewind on docs', () => {
  test('undoing an agent’s edit puts the paragraph back', async () => {
    const { w, ann, edit, read, changes, projectId } = await setup()
    value(await edit('第二天去嵐山。', '第二天去奈良。'))
    const [latest] = await changes()
    value(await w.invoke(ann.session, 'history.undo', { projectId, changeId: latest?.id }))
    expect((await read()).markdown).toContain('第二天去嵐山。')
    w.close()
  })

  test('undoing an edit someone changed again since is a conflict to choose on', async () => {
    const { w, ann, bob, edit, read, put, changes, projectId, ids, nodeId } = await setup()
    value(await edit('第二天去嵐山。', '第二天去奈良。'))
    const [agentChange] = await changes()
    const b = (await ids())[2] ?? ''
    value(await put(bob.session, (await read()).basis, [{ blockId: b, content: paragraph(b, '第二天去大阪。') }]))
    const r = await w.invoke(ann.session, 'history.undo', { projectId, changeId: agentChange?.id })
    expect(r).toMatchObject({
      ok: false,
      error: {
        code: 'undo_conflict',
        conflicts: [{ expected: { md: '第二天去奈良。' }, current: { md: '第二天去大阪。' } }],
      },
    })
    value(
      await w.invoke(ann.session, 'history.undo', {
        projectId,
        changeId: agentChange?.id,
        resolutions: [
          {
            table: '_aina_doc_blocks',
            key: [nodeId, b],
            choice: 'revert',
          },
        ],
      }),
    )
    expect((await read()).markdown).toContain('第二天去嵐山。')
    w.close()
  })

  test('undoing a deleted paragraph puts it back where it was', async () => {
    const { w, ann, read, put, ids, changes, projectId } = await setup()
    const order = await ids()
    value(await put(ann.session, (await read()).basis, [], [order[2] ?? '']))
    const [del] = await changes()
    value(await w.invoke(ann.session, 'history.undo', { projectId, changeId: del?.id }))
    expect(await ids()).toEqual(order)
    w.close()
  })

  test('rewinding the project brings the doc back to the point, and the agent’s stale basis is refused after', async () => {
    const { w, ann, read, edit, invariant, projectId } = await setup()
    const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId, name: '前' })
    const before = await read()
    value(await edit('第二天去嵐山。', '第二天亂改。'))
    value(await edit('# 京都', '# 亂改'))
    const agentBasis = (await read()).basis
    await w.ok(ann.session, 'timemachine.rewind', { projectId, pointId: point.id })
    expect((await read()).markdown).toBe(before.markdown)
    expect(await edit('第一天去伏見稻荷。', '改', agentBasis)).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(invariant()).toEqual([])
    w.close()
  })
})

describe('visibility', () => {
  test('an agent cannot read, edit or find a doc hidden from agents', async () => {
    const { w, ann, agent, projectId, nodeId, read } = await setup()
    w.hide(ann, projectId, nodeId)
    const base = (await read()).basis
    expect(await w.invoke(agent, 'doc.read', { projectId, nodeId })).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    })
    const r = await w.invoke(agent, 'doc.insert_blocks', {
      projectId,
      nodeId,
      basis: base,
      afterBlockId: null,
      markdown: 'x',
      reason: '探測',
    })
    expect(r).toMatchObject({ ok: false, error: { code: 'not_found' } })
    const hits = await w.ok<{ hits: unknown[] }>(agent, 'search.query', { query: '伏見稻荷' })
    expect(hits.hits).toEqual([])
    expect((await w.ok<{ hits: unknown[] }>(ann.session, 'search.query', { query: '伏見稻荷' })).hits.length).toBe(1)
    w.close()
  })
})

describe('search reads doc content', () => {
  type Hit = { nodeId: string; title: string; match: { key: string[]; snippet: string } | null }
  test('a word in a paragraph finds the doc, with the paragraph’s block and a snippet; titles come first', async () => {
    const { w, ann, ids, nodeId, projectId, basis } = await setup()
    await w.ok(ann.session, 'tree.create_node', {
      projectId,
      basis: await basis(),
      parentId: null,
      kind: 'doc',
      title: '嵐山的竹林',
    })
    const { hits } = await w.ok<{ hits: Hit[] }>(ann.session, 'search.query', { query: '嵐山' })
    expect(hits.map((h) => [h.title, h.match?.snippet ?? null])).toEqual([
      ['嵐山的竹林', null],
      ['京都行程', '第二天去嵐山。'],
    ])
    expect(hits[1]?.match?.key).toEqual([nodeId, (await ids())[2] ?? ''])
    w.close()
  })

  test('a sheet in the same project is found by its title only, and does not break the search', async () => {
    const { w, ann, projectId, basis } = await setup()
    const { id: sheetId } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
      projectId,
      basis: await basis(),
      parentId: null,
      kind: 'sheet',
      title: '嵐山的花費',
    })
    await w.ok(ann.session, 'sheet.edit_range', {
      projectId,
      nodeId: sheetId,
      basis: await basis(),
      range: 'A1:A2',
      values: [['伏見稻荷'], ['=LEN(A1)']],
    })
    const { hits } = await w.ok<{ hits: Hit[] }>(ann.session, 'search.query', { query: '嵐山' })
    expect(hits.map((h) => [h.title, h.match?.snippet ?? null])).toEqual([
      ['嵐山的花費', null],
      ['京都行程', '第二天去嵐山。'],
    ])
    const inCells = await w.ok<{ hits: Hit[] }>(ann.session, 'search.query', { query: '伏見稻荷' })
    expect(inCells.hits.map((h) => h.title)).toEqual(['京都行程'])
    w.close()
  })

  test('a deleted paragraph and a deleted doc are no longer found', async () => {
    const { w, ann, read, put, ids, nodeId, projectId } = await setup()
    value(await put(ann.session, (await read()).basis, [], [(await ids())[2] ?? '']))
    expect((await w.ok<{ hits: Hit[] }>(ann.session, 'search.query', { query: '嵐山' })).hits).toEqual([])
    await w.ok(ann.session, 'tree.delete_node', { projectId, basis: (await read()).basis, nodeId })
    expect((await w.ok<{ hits: Hit[] }>(ann.session, 'search.query', { query: '伏見' })).hits).toEqual([])
    w.close()
  })
})

describe('a member with view', () => {
  test('reads the doc, but cannot write it or read its history', async () => {
    const { w, ann, projectId, nodeId, read, ids, insert, edit, put } = await setup()
    const vic = w.user('小維')
    w.grant(vic, projectId, 'view', ann)
    expect((await read(vic.session)).markdown).toBe((await read()).markdown)
    expect((await w.invoke(vic.session, 'doc.blocks', { projectId, nodeId })).ok).toBe(true)
    const first = (await ids())[1] ?? ''
    const b = (await read()).basis
    const denied = { ok: false, error: { code: 'forbidden', need: 'use' } }
    expect(await insert(null, '偷偷加一段', vic.session, b)).toMatchObject(denied)
    expect(await edit('第一天', '第零天', b, vic.session)).toMatchObject(denied)
    expect(await put(vic.session, b, [{ blockId: first, content: paragraph(first, '改掉') }])).toMatchObject(denied)
    for (const [action, input] of [
      ['doc.replace_block', { blockId: first, markdown: '改掉' }],
      ['doc.delete_blocks', { blockIds: [first] }],
    ] as const) {
      expect(await w.invoke(vic.session, action, { projectId, nodeId, basis: b, ...input })).toMatchObject(denied)
    }
    expect(await w.invoke(vic.session, 'history.read_changes', { projectId })).toMatchObject(denied)
    expect((await read()).basis).toBe(b)
    w.close()
  })
})
