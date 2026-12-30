import { afterEach, expect, test } from 'bun:test'
import type { Session } from '../../core/actor'
import type { NodeKind } from '../../core/kinds'
import { cleanupTempDirs } from '../../testing/tmp'
import { createWorld } from '../../testing/world'

afterEach(cleanupTempDirs)

const SECRET = '2026 薪資表'

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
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
  const open = await node('database', '預算表')
  const secret = await node('database', SECRET)
  await insert(`![隨便寫的](aina://database/${open})\n\n![${SECRET}](aina://database/${secret})\n`)
  w.hide(ann, projectId, secret)

  expect(await markdown(ann.session)).toBe(
    `![預算表](aina://database/${open})\n\n![${SECRET}](aina://database/${secret})\n`,
  )
  expect(await markdown(agent)).toBe(`![預算表](aina://database/${open})\n\n![](aina://database/${secret})\n`)

  await w.ok(ann.session, 'tree.rename_node', { projectId, basis: await basis(), nodeId: open, title: '新預算' })
  expect(await markdown(agent)).toStartWith(`![新預算](aina://database/${open})`)
  w.close()
})

test('an embed of a hidden node and of one that never existed read and write exactly alike', async () => {
  const { w, ann, agent, projectId, node, call } = await setup()
  const secret = await node('database', SECRET)
  w.hide(ann, projectId, secret)
  const seen: string[] = []
  for (const id of [secret, w.unknownNodeId()]) {
    const wrote = await call(agent, 'doc.insert_blocks', {
      afterBlockId: null,
      markdown: `![t](aina://database/${id})`,
    })
    const [block] = wrote.ok ? (wrote.value as { written: { id: string }[] }).written : []
    const read = await call(agent, 'doc.read')
    const again = await call(agent, 'doc.replace_block', {
      blockId: block?.id,
      markdown: `![猜](aina://database/${id})`,
    })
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
  expect(seen[0]).toContain('![](aina://database/<node>)')
  w.close()
})

test('no response gives an agent the title of a hidden node embedded in a doc', async () => {
  const { w, ann, agent, projectId, nodeId, basis, node, call, insert } = await setup()
  const secret = await node('database', SECRET)
  const [first] = await insert(`![${SECRET}](aina://database/${secret})\n\n旁邊的段落\n`)
  const old = await basis()
  await call(ann.session, 'doc.replace_block', { blockId: first, markdown: `![${SECRET}](aina://dashboard/${secret})` })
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
  const open = await node('database', '預算 [草稿] `x`')
  const secret = await node('database', SECRET)
  await insert(`前\n\n![](aina://database/${open})\n\n![](aina://database/${secret}?view=a)\n\n後\n`)
  w.hide(ann, projectId, secret)
  for (const who of [ann.session, agent]) {
    const md = await markdown(who)
    const whole = await call(who, 'doc.replace_span', { find: md.trimEnd(), replace: `${md.trimEnd()}\n` })
    expect(whole).toMatchObject({ ok: true, value: { changed: false } })
    expect(whole.ok && whole.change).toBeFalsy()
  }
  w.close()
})
