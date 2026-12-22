import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Session } from '../../core/actor'
import type { NodeKind } from '../../core/kinds'
import { loadMigrations, migrate, srcRoot } from '../../migrations/migrate'
import { openDb } from '../../store/sqlite'
import { cleanupTempDirs, tempDir } from '../../testing/tmp'
import { createWorld } from '../../testing/world'

afterEach(cleanupTempDirs)

const SECRET = '2026 薪資表'

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project: projectId, role: 'use' }] }))
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const node = async (kind: NodeKind, title: string) =>
    (
      await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
        projectId,
        basis: await basis(),
        parentId: null,
        kind,
        title,
      })
    ).id
  const nodeId = await node('doc', '總覽')
  const target = { projectId, nodeId }
  const call = async (who: Session, action: string, input: object = {}, b?: number) =>
    w.invoke(who, action, {
      ...target,
      ...(action === 'doc.read' || action === 'doc.blocks' ? {} : { basis: b ?? (await basis()), reason: '整理' }),
      ...input,
    })
  const markdown = async (who: Session) => {
    const r = await call(who, 'doc.read')
    if (!r.ok) throw new Error(r.error.code)
    return (r.value as { markdown: string }).markdown
  }
  const insert = async (md: string) => {
    const r = await call(ann.session, 'doc.insert_blocks', { afterBlockId: null, markdown: md })
    if (!r.ok) throw new Error(JSON.stringify(r.error))
    return (r.value as { written: { id: string }[] }).written.map((x) => x.id)
  }
  return { w, ann, agent, projectId, nodeId, basis, node, call, markdown, insert }
}

test('an embed shows the title its node has now, and nothing for one the reader cannot see', async () => {
  const { w, ann, agent, projectId, basis, node, markdown, insert } = await setup()
  const open = await node('sheet', '預算表')
  const secret = await node('sheet', SECRET)
  await insert(`![隨便寫的](aina://sheet/${open})\n\n![${SECRET}](aina://sheet/${secret})\n`)
  w.hide(ann, projectId, secret)

  expect(await markdown(ann.session)).toBe(`![預算表](aina://sheet/${open})\n\n![${SECRET}](aina://sheet/${secret})\n`)
  expect(await markdown(agent)).toBe(`![預算表](aina://sheet/${open})\n\n![](aina://sheet/${secret})\n`)

  await w.ok(ann.session, 'tree.rename_node', { projectId, basis: await basis(), nodeId: open, title: '新預算' })
  expect(await markdown(agent)).toStartWith(`![新預算](aina://sheet/${open})`)
  w.close()
})

test('an embed of a hidden node and of one that never existed read and write exactly alike', async () => {
  const { w, ann, agent, projectId, node, call } = await setup()
  const secret = await node('sheet', SECRET)
  w.hide(ann, projectId, secret)
  const seen: string[] = []
  for (const id of [secret, w.unknownNodeId()]) {
    const wrote = await call(agent, 'doc.insert_blocks', { afterBlockId: null, markdown: `![t](aina://sheet/${id})` })
    const [block] = wrote.ok ? (wrote.value as { written: { id: string }[] }).written : []
    const read = await call(agent, 'doc.read')
    const again = await call(agent, 'doc.replace_block', { blockId: block?.id, markdown: `![猜](aina://sheet/${id})` })
    const gone = await call(agent, 'doc.replace_block', { blockId: block?.id, markdown: '' })
    seen.push(
      JSON.stringify([wrote, read, again, gone])
        .replaceAll(id, '<node>')
        .replaceAll(block?.id ?? '', '<block>')
        .replace(/chg_\w+/g, '<change>')
        .replace(/"(basis|rev)":\d+/g, '"$1":0'),
    )
  }
  expect(seen[0]).toBe(seen[1])
  expect(seen[0]).toContain('![](aina://sheet/<node>)')
  w.close()
})

test('no response gives an agent the title of a hidden node embedded in a doc', async () => {
  const { w, ann, agent, projectId, nodeId, basis, node, call, insert } = await setup()
  const secret = await node('sheet', SECRET)
  const [first] = await insert(`![${SECRET}](aina://sheet/${secret})\n\n旁邊的段落\n`)
  const old = await basis()
  await call(ann.session, 'doc.replace_block', { blockId: first, markdown: `![${SECRET}](aina://database/${secret})` })
  w.hide(ann, projectId, secret)
  await call(agent, 'doc.replace_block', { blockId: first, markdown: `![改](aina://app/${secret})` })
  const { changes } = await w.ok<{ changes: { id: string; action: string }[] }>(agent, 'history.list_changes', {
    projectId,
  })
  const edits = changes.filter((c) => c.action === 'doc.replace_block')
  expect(edits.length).toBe(2)

  const inputs: [string, object][] = [
    ['doc.read', { projectId, nodeId }],
    ['doc.blocks', { projectId, nodeId }],
    ['history.list_changes', { projectId }],
    ['search.query', { query: '薪資' }],
    ['history.undo', { projectId, changeId: edits[1]?.id, reason: '撤銷' }],
    ...['doc.replace_block', 'doc.put_blocks', 'doc.replace_span'].map((action): [string, object] => [
      action,
      {
        projectId,
        nodeId,
        basis: old,
        reason: '用舊版本改',
        ...(action === 'doc.replace_block'
          ? { blockId: first, markdown: '換掉' }
          : action === 'doc.put_blocks'
            ? { puts: [], deletes: [first] }
            : { find: `![](aina://app/${secret})`, replace: '換掉' }),
      },
    ]),
  ]
  const answers: string[] = []
  const mcp = await w.mcp(agent)
  for (const [action, input] of inputs) {
    const { body } = await w.http(agent, action, input)
    answers.push(JSON.parse(body).error?.code ?? 'ok')
    expect(body).not.toContain('薪資')
    const tool = w.aina.registry.byName(action)?.mcp?.tool
    if (tool) expect((await mcp.call(tool, input as Record<string, unknown>)).text).not.toContain('薪資')
  }
  expect(answers).toEqual(['ok', 'ok', 'ok', 'ok', 'undo_conflict', 'conflict', 'conflict', 'conflict'])
  await mcp.close()
  w.close()
})

test('reading a doc with embeds and writing it back leaves no record, whoever does it', async () => {
  const { w, ann, agent, projectId, node, call, markdown, insert } = await setup()
  const open = await node('sheet', '預算 [草稿] `x`')
  const secret = await node('sheet', SECRET)
  await insert(`前\n\n![](aina://sheet/${open})\n\n![](aina://sheet/${secret}?view=a)\n\n後\n`)
  w.hide(ann, projectId, secret)
  for (const who of [ann.session, agent]) {
    const md = await markdown(who)
    const whole = await call(who, 'doc.replace_span', { find: md.trimEnd(), replace: `${md.trimEnd()}\n` })
    expect(whole).toMatchObject({ ok: true, value: { changed: false } })
    expect(whole.ok && whole.change).toBeFalsy()
  }
  w.close()
})

test('upgrading takes the titles out of stored embeds, their search entries and the change log', () => {
  const dir = tempDir()
  const upgradeOf = (kind: 'project' | 'log', set: string) => {
    const all = loadMigrations(srcRoot, kind)
    return { before: all.filter((m) => m.set !== set || m.version === 1), all }
  }
  const content = (title?: string) =>
    JSON.stringify({
      id: 'e1',
      type: 'embed',
      props: { kind: 'sheet', target: 'nd_1', view: 'v', ...(title === undefined ? {} : { title }) },
      children: [],
    })
  const paragraph = JSON.stringify({ id: 'p1', type: 'paragraph', content: [{ type: 'text', text: SECRET }] })
  const md = `![${SECRET}](aina://sheet/nd_1?view=v)`

  const data = openDb(join(dir, 'data.db'))
  const project = upgradeOf('project', 'project.doc')
  migrate(data, project.before, () => 'unused')
  const put = 'INSERT INTO _aina_doc_blocks (node_id, block_id, pos, content, md, _rev) VALUES (?, ?, ?, ?, ?, 7)'
  data.run(put, ['nd_d', 'e1', 'a', content(SECRET), md])
  data.run(put, ['nd_d', 'p1', 'b', paragraph, SECRET])
  for (const id of ['e1', 'p1'])
    data.run('INSERT INTO _aina_fts (body, tbl, row_key, node_id) VALUES (?, ?, ?, ?)', [
      SECRET,
      '_aina_doc_blocks',
      JSON.stringify(['nd_d', id]),
      'nd_d',
    ])
  migrate(data, project.all, () => 'copy')
  expect(data.all('SELECT block_id, content, md, _rev FROM _aina_doc_blocks ORDER BY block_id')).toEqual([
    { block_id: 'e1', content: content(), md: '![](aina://sheet/nd_1?view=v)', _rev: 7 },
    { block_id: 'p1', content: paragraph, md: SECRET, _rev: 7 },
  ])
  expect(data.all('SELECT row_key FROM _aina_fts')).toEqual([{ row_key: '["nd_d","p1"]' }])
  data.close()

  const log = openDb(join(dir, 'log.db'))
  const logs = upgradeOf('log', 'log')
  migrate(log, logs.before, () => 'unused')
  log.run(
    `INSERT INTO changes (id, kind, rev, at, actor, actor_key, via, action, reason_is_claim, group_id)
     VALUES ('chg_1', 'content', 7, '2026-12-01', '{}', 'user:u', '{}', 'doc.put_blocks', 0, 'g')`,
  )
  const row = (c: string, m: string) => JSON.stringify({ node_id: 'nd_d', block_id: 'e1', pos: 'a', content: c, md: m })
  const add = 'INSERT INTO change_rows (change_id, seq, tbl, row_key, node_id, rev, before, after) VALUES '
  log.run(`${add} ('chg_1', 0, '_aina_doc_blocks', '["nd_d","e1"]', 'nd_d', 7, NULL, ?)`, [row(content(SECRET), md)])
  log.run(`${add} ('chg_1', 1, '_aina_doc_blocks', '["nd_d","e1"]', 'nd_d', 7, ?, ?)`, [
    row(content(SECRET), md),
    row(paragraph, SECRET),
  ])
  log.run(`${add} ('chg_1', 2, '_aina_nodes', '["nd_1"]', 'nd_1', 7, ?, NULL)`, [JSON.stringify({ title: SECRET })])
  migrate(log, logs.all, () => 'copy')
  const clean = row(content(), '![](aina://sheet/nd_1?view=v)')
  expect(log.all('SELECT before, after FROM change_rows ORDER BY seq')).toEqual([
    { before: null, after: clean },
    { before: clean, after: row(paragraph, SECRET) },
    { before: JSON.stringify({ title: SECRET }), after: null },
  ])
  log.close()
})
