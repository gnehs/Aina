/**
 * The terminal and the browser every project has (docs/decisions/84): who decides whether AI agents may use
 * them, and what happens to a project from when they were nodes of its tree.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { automationSession } from '../auth/automation'
import { mintSession } from '../core/actor'
import { scopeOf } from '../core/apps'
import type { BuiltInTool } from '../core/built-in-tools'
import type { NodeId, ProjectId, TriggerId } from '../core/ids'
import { text } from '../core/text'
import { openDb } from '../store/sqlite'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, everyChange, type TestUser, type World } from '../testing/world'

afterEach(cleanupTempDirs)

type Node = { id: NodeId; parentId: NodeId | null; kind: string; title: string }
type Tools = Record<BuiltInTool, boolean>

function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const agent = w.agent(ann, 'Rakazo')
  const session = w.agentSession(agent)

  const project = (name: string) => w.createProject(ann, name)
  const add = (projectId: ProjectId, title: string, parent?: NodeId) => child(w, ann, projectId, title, parent ?? null)
  const tree = async (projectId: ProjectId, who = ann.session) =>
    (await w.ok<{ tree: Node[] }>(who, 'projects.get', { projectId })).tree
  const basis = async (projectId: ProjectId) =>
    (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const remove = async (projectId: ProjectId, nodeId: NodeId) =>
    w.ok<{ changeId: string }>(ann.session, 'tree.delete_node', {
      ...{ projectId, nodeId, basis: await basis(projectId) },
    })
  const tools = async (projectId: ProjectId) =>
    (await w.ok<{ agentTools: Tools }>(ann.session, 'members.list', { projectId })).agentTools
  const turn = (projectId: ProjectId, tool: BuiltInTool, allowed: boolean, who = ann.session) =>
    w.invoke(who, 'members.set_agent_tool', { projectId, tool, allowed })

  return { w, ann, agent, session, project, add, tree, basis, remove, tools, turn }
}

async function child(w: World, who: TestUser, projectId: ProjectId, title: string, parentId: NodeId | null) {
  const { basis } = await w.ok<{ basis: number }>(who.session, 'projects.get', { projectId })
  const input = { projectId, basis, parentId, kind: 'doc', title, reason: '測試' }
  return (await w.ok<{ id: NodeId }>(who.session, 'tree.create_node', input)).id
}

/**
 * Makes pages that were created as documents into the nodes a version from before had, in the tree and in
 * the record of changes, which no write of today can do.
 */
function wereTools(w: World, projectId: ProjectId, nodes: readonly [NodeId, BuiltInTool][]) {
  const store = w.aina.stores.get(projectId)
  for (const [id, kind] of nodes) {
    store.db.run('UPDATE _aina_nodes SET kind = ? WHERE id = ?', [kind, id])
    const as = `replace(%, '"kind":"doc"', '"kind":"${kind}"')`
    store.log.run(
      `UPDATE change_rows SET before = ${as.replace('%', 'before')}, after = ${as.replace('%', 'after')}
       WHERE tbl = '_aina_nodes' AND node_id = ?`,
      [id],
    )
  }
}

/** What someone with a view link to the whole project is handed when they open it. */
async function throughLink(w: World, owner: TestUser, projectId: ProjectId) {
  const { links } = await w.ok<{ links: { url: string }[] }>(owner.session, 'links.open', {
    ...{ projectId, nodeId: null, library: false },
  })
  const site = w.aina.siteUrl()
  const opened = await w.aina.http().request(`${site}/api/shared/open`, {
    method: 'POST',
    headers: { origin: site, 'content-type': 'application/json' },
    body: JSON.stringify({ secret: links[0]?.url.split('#')[1] }),
  })
  expect(opened.status).toBe(200)
  return opened.text()
}

/** The project's data as a version from before left it: the next opening upgrades it. */
function notUpgraded(w: World, projectId: ProjectId) {
  w.aina.stores
    .get(projectId)
    .db.exec(
      "DROP TABLE IF EXISTS _aina_former_tools; DELETE FROM _aina_migrations WHERE set_name = 'project' AND version = 3",
    )
}

/** Restarts into this version: nothing has been decided about any project, and each is upgraded when opened. */
function upgrade(w: World, projects: readonly ProjectId[]) {
  for (const id of projects) notUpgraded(w, id)
  const aina = openDb(w.aina.paths.ainaDb)
  aina.run('UPDATE projects SET agent_terminal = NULL, agent_browser = NULL')
  aina.close()
  w.reopen()
}

describe('the owner’s switches', () => {
  test('both on in a new project; only the owner, a person, changes them, and it is written down', async () => {
    const x = setup()
    const { w, ann, session, turn, tools } = x
    const id = await x.project('旅行')
    expect(await tools(id)).toEqual({ terminal: true, browser: true })

    const bob = w.user('阿寶')
    w.grant(bob, id, 'develop', ann)
    // Nor the owner's own name on an app or an automation: neither is the person deciding.
    const appId = await x.add(id, '看板')
    const app = mintSession(
      ann.session.actor,
      { kind: 'app', appId },
      scopeOf(id, { id: appId, title: '看板' }, { read: [], write: [], files: true, sites: [] }, false),
    )
    const cron = automationSession({
      triggerId: 'trg_tools' as TriggerId,
      projectId: id,
      source: 'cron',
      person: ann.id,
    })
    for (const who of [bob.session, session, w.agentSession(w.agent(bob, '阿寶的')), app, cron]) {
      expect((await turn(id, 'terminal', false, who)).ok).toBe(false)
    }
    expect(await tools(id)).toEqual({ terminal: true, browser: true })

    expect((await turn(id, 'terminal', false)).ok).toBe(true)
    expect(await tools(id)).toEqual({ terminal: false, browser: true })
    w.reopen()
    expect(await x.tools(id)).toEqual({ terminal: false, browser: true })

    const theirs = await everyChange(w, ann.session, id)
    expect(theirs.changes.map((c) => c.detail)).toContainEqual({
      change: 'agent_tool',
      tool: 'terminal',
      allowed: false,
    })
    expect(JSON.stringify(await everyChange(w, session, id))).not.toContain('agent_tool')
    w.close()
  })

  test('the tree takes no node of either kind, from a person or an AI agent', async () => {
    const { w, ann, session, project } = setup()
    const id = await project('旅行')
    for (const who of [ann.session, session]) {
      for (const kind of ['terminal', 'browser']) {
        const { basis } = await w.ok<{ basis: number }>(who, 'projects.get', { projectId: id })
        const input = { projectId: id, basis, parentId: null, kind, title: kind, reason: '測試' }
        expect((await w.invoke(who, 'tree.create_node', input)).ok).toBe(false)
      }
    }
    w.close()
  })
})

describe('a project from when they were nodes', () => {
  test('AI agents may use what they could see a node of, and nothing else', async () => {
    const x = setup()
    const { w, ann, add, remove, project } = x
    /** What each project's tree held, and whether agents may use the terminal afterwards. */
    const cases: Record<string, (id: ProjectId) => Promise<readonly NodeId[]>> = {
      'a node they saw': async (id) => [await add(id, '終端機')],
      'one of two in the trash': async (id) => {
        const gone = await add(id, '舊的')
        await remove(id, gone)
        return [gone, await add(id, '終端機')]
      },
      'in the trash': async (id) => {
        const node = await add(id, '終端機')
        await remove(id, node)
        return [node]
      },
      'kept from them': async (id) => {
        const node = await add(id, '終端機')
        w.hide(ann, id, node)
        return [node]
      },
      'under a page kept from them': async (id) => {
        const page = await add(id, '私事')
        const node = await add(id, '終端機', page)
        w.hide(ann, id, page)
        return [node]
      },
      'under a page in the trash': async (id) => {
        const page = await add(id, '舊東西')
        const node = await add(id, '終端機', page)
        await remove(id, page)
        return [node]
      },
      never: async () => [],
    }
    const made: [string, ProjectId][] = []
    for (const [name, make] of Object.entries(cases)) {
      const id = await project(name)
      const nodes = await make(id)
      wereTools(
        w,
        id,
        nodes.map((node) => [node, 'terminal']),
      )
      made.push([name, id])
    }
    upgrade(
      w,
      made.map(([, id]) => id),
    )

    const may: Record<string, Tools> = {}
    for (const [name, id] of made) may[name] = await x.tools(id)
    const on = { terminal: true, browser: false }
    const off = { terminal: false, browser: false }
    expect(may).toEqual({
      'a node they saw': on,
      'one of two in the trash': on,
      'in the trash': off,
      'kept from them': off,
      'under a page kept from them': off,
      'under a page in the trash': off,
      never: off,
    })

    // Decided once: the owner's answer stays, and so does what was read off the tree.
    const [, first] = made[0] as [string, ProjectId]
    await x.turn(first, 'terminal', false)
    await x.turn(first, 'browser', true)
    w.reopen()
    expect(await x.tools(first)).toEqual({ terminal: false, browser: true })
    // A project made from now on starts with both.
    expect(await x.tools(await w.createProject(ann, '新的'))).toEqual({ terminal: true, browser: true })
    w.close()
  })

  test('its pages move up to where the node was, in order, and nothing is shown that was not', async () => {
    const x = setup()
    const { w, ann, session, add, remove, tree } = x
    const id = await x.project('旅行')
    await add(id, '首頁')
    const terminal = await add(id, '終端機')
    await add(id, '筆記甲', terminal)
    const inside = await add(id, '裡面的瀏覽器', terminal)
    const deeper = await add(id, '筆記乙', inside)
    await add(id, '筆記乙之一', deeper)
    await add(id, '筆記丙', terminal)
    await add(id, '結尾')
    const hidden = await add(id, '藏起來的終端機')
    await add(id, '機密', hidden)
    w.hide(ann, id, hidden)
    const trashed = await add(id, '丟掉的瀏覽器')
    const draft = await add(id, '舊草稿', trashed)
    await remove(id, trashed)
    const folder = await add(id, '私事')
    const within = await add(id, '私事的終端機', folder)
    await add(id, '日記', within)
    w.hide(ann, id, folder)

    const titles = (nodes: Node[], under: NodeId | null = null) =>
      nodes.filter((n) => n.parentId === under).map((n) => n.title)
    const agentSaw = new Set((await tree(id, session)).map((n) => n.title))
    wereTools(w, id, [
      [terminal, 'terminal'],
      [inside, 'browser'],
      [hidden, 'terminal'],
      [trashed, 'browser'],
      [within, 'terminal'],
    ])
    upgrade(w, [id])

    const after = await tree(id)
    expect(titles(after)).toEqual(['首頁', '筆記甲', '筆記乙', '筆記丙', '結尾', '機密', '私事'])
    const byTitle = (title: string) => after.find((n) => n.title === title)?.id as NodeId
    expect(titles(after, byTitle('筆記乙'))).toEqual(['筆記乙之一'])
    expect(titles(after, byTitle('私事'))).toEqual(['日記'])
    expect(after.some((n) => n.kind === 'terminal' || n.kind === 'browser')).toBe(false)

    const agentSees = (await tree(id, session)).map((n) => n.title)
    for (const title of agentSees) expect(agentSaw.has(title)).toBe(true)
    expect(agentSees.sort()).toEqual(['首頁', '筆記甲', '筆記乙', '筆記乙之一', '筆記丙', '結尾'].sort())

    // Their old addresses still lead somewhere, for people.
    const former = await w.ok<{ nodes: { id: string; tool: string }[] }>(ann.session, 'projects.former_tools', {
      projectId: id,
    })
    expect(former.nodes.map((n) => `${n.id} ${n.tool}`).sort()).toEqual(
      [
        [terminal, 'terminal'],
        [inside, 'browser'],
        [hidden, 'terminal'],
        [trashed, 'browser'],
        [within, 'terminal'],
      ]
        .map((n) => n.join(' '))
        .sort(),
    )
    expect((await w.invoke(session, 'projects.former_tools', { projectId: id })).ok).toBe(false)

    // A view link showed nothing that was kept from agents or in the trash, and shows none of it now.
    const guest = await throughLink(w, ann, id)
    expect(guest).toContain('筆記乙之一')
    for (const title of ['機密', '日記', '舊草稿', '私事']) expect(guest).not.toContain(title)

    // What was in the trash with its node is in the trash by itself, and can be taken out.
    await w.ok(ann.session, 'tree.restore_node', {
      projectId: id,
      nodeId: draft,
      basis: await x.basis(id),
      reason: '測試',
    })
    expect((await tree(id)).find((n) => n.id === draft)?.parentId).toBe(null)

    // The tree still takes a page between two that moved.
    const move = { projectId: id, nodeId: byTitle('首頁'), parentId: null, afterId: byTitle('筆記甲'), reason: '測試' }
    await w.ok(ann.session, 'tree.move_node', { ...move, basis: await x.basis(id) })
    expect(titles(await tree(id)).slice(0, 3)).toEqual(['筆記甲', '首頁', '筆記乙'])
    w.close()
  })

  test('the record stays readable, search finds no node, and no undo or rewind brings one back', async () => {
    const x = setup()
    const { w, ann, session, add, remove, tree, turn } = x
    const id = await x.project('旅行')
    const lastChange = async () =>
      (await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', { projectId: id, limit: 1 }))
        .changes[0]?.id as string
    await add(id, '首頁')
    const terminal = await add(id, '查號終端機')
    const created = await lastChange()
    await add(id, '筆記', terminal)
    await w.ok(ann.session, 'tree.move_node', {
      ...{ projectId: id, nodeId: terminal, parentId: null, afterId: null, reason: '測試' },
      basis: await x.basis(id),
    })
    const moved = await lastChange()
    const gone = await add(id, '丟掉的瀏覽器')
    await remove(id, gone)
    const removed = await lastChange()
    const found = async () => (await w.ok<{ hits: unknown[] }>(ann.session, 'search.query', { query: '查號' })).hits
    expect(await found()).not.toEqual([])
    const history = async () => (await everyChange(w, ann.session, id)).changes.length

    // A restore point of the data as it was before the upgrade, then the upgrade.
    wereTools(w, id, [
      [terminal, 'terminal'],
      [gone, 'browser'],
    ])
    notUpgraded(w, id)
    await add(id, '另一頁')
    const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', {
      projectId: id,
      name: '升級前',
    })
    const written = await history()
    upgrade(w, [id])

    const shape = async () => (await tree(id)).map((n) => [n.title, n.parentId, n.kind])
    const upgraded = await shape()
    expect(upgraded.map(([title]) => title)).toEqual(['筆記', '首頁', '另一頁'])
    expect(await found()).toEqual([])
    expect(await history()).toBe(written)
    expect(JSON.stringify(await everyChange(w, session, id))).not.toContain('查號終端機')

    for (const changeId of [created, moved, removed]) {
      const undone = await w.invoke(ann.session, 'history.undo', { projectId: id, changeId })
      expect(undone.ok ? 'ok' : undone.error.message).toBe(text.rules.builtInTool)
    }
    expect(await shape()).toEqual(upgraded)

    // Going back to before upgrades that data too; the switches are not data of the project.
    await turn(id, 'terminal', false)
    await w.ok(ann.session, 'timemachine.rewind', { projectId: id, pointId: point.id })
    expect((await tree(id)).map((n) => n.title).sort()).toEqual(['另一頁', '筆記', '首頁'].sort())
    expect((await tree(id)).some((n) => n.kind === 'terminal' || n.kind === 'browser')).toBe(false)
    expect(await x.tools(id)).toEqual({ terminal: false, browser: false })
    w.close()
  })
})
