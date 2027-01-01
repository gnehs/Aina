/** The real workspace and API client, against a server this file plays: one project, changed behind the page's back. */
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test'
import type { NodeId, ProjectId } from '../domain'

type Wire = {
  id: string
  parentId: null
  kind: string
  title: string
  icon: null
  pos: string
  row?: { id: string; tableId: string }
}
const projectId = 'prj' as ProjectId
const node = (id: string, title: string): Wire => ({ id, parentId: null, kind: 'doc', title, icon: null, pos: id })

const server = {
  rev: 1,
  nodes: [] as Wire[],
  asked: [] as string[],
  /** Actions whose answers wait until `let go`. */
  slow: new Map<string, Promise<void>>(),
  refuses: false,
  /** The names given to the project, as they came in. */
  names: [] as string[],
  /** The moves of projects, as they came in. */
  moves: [] as string[],
  offline: false,
  /** The person's sections and which project is in which, as the server has them. */
  sections: [] as { id: string; name: string }[],
  filed: new Map<string, string>(),
  made: 0,
  /** What waits for the person, which is its own mark here. */
  waiting: 'a draft',
  /** The clock of every page. */
  written: 1,
  /** What the person chose to read, perhaps on another device. */
  language: null as string | null,
  signedOut: false,
}
const doc = Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { lang: 'en' } })
let reloads = 0
const project = { id: projectId, name: '旅行', icon: null, role: 'owner', lifecycle: 'active', draft: null }
const others = ['乙', '丙'].map((name) => ({ ...project, id: name, name }))
/** The list as the server has it after the moves it was given. */
let order: string[] = []

type Asked = {
  nodeId?: string
  title?: string
  name?: string
  projectId?: string
  afterId?: string | null
  sectionId?: string | null
  projectIds?: string[]
  told?: { notices?: string }
  nodes?: { nodeId: string }[]
}

function answer(action: string, input: Asked) {
  switch (action) {
    case 'account.me':
      return { value: { id: 'ann', username: 'ann', language: server.language } }
    case 'account.start':
      return { value: { open: null } }
    case 'projects.list': {
      const all = [{ ...project, name: server.names.at(-1) ?? project.name }, ...others]
      const listed = order.map((id) => ({
        ...all.find((p) => p.id === id),
        sectionId: server.filed.get(id) ?? null,
      }))
      return { value: { projects: listed, sections: server.sections } }
    }
    case 'sections.create': {
      const id = `sct_${++server.made}`
      server.sections = [...server.sections, { id, name: input.name ?? '' }]
      for (const p of input.projectIds ?? []) server.filed.set(p, id)
      return { value: { id } }
    }
    case 'sections.rename':
      server.sections = server.sections.map((s) => (s.id === input.sectionId ? { ...s, name: input.name ?? '' } : s))
      return { value: {} }
    case 'sections.delete':
      server.sections = server.sections.filter((s) => s.id !== input.sectionId)
      for (const [p, s] of server.filed) if (s === input.sectionId) server.filed.delete(p)
      return { value: {} }
    case 'projects.move': {
      const rest = order.filter((id) => id !== input.projectId)
      rest.splice(input.afterId === null ? 0 : rest.indexOf(input.afterId ?? '') + 1, 0, input.projectId ?? '')
      order = rest
      server.moves.push(`${input.projectId}>${input.afterId}`)
      if (input.sectionId) server.filed.set(input.projectId ?? '', input.sectionId)
      return { value: {} }
    }
    case 'projects.versions': {
      const { notices: mark } = input.told ?? {}
      const waiting = server.waiting
      const now = mark !== waiting && { now: { waiting: [waiting], errors: [] } }
      return {
        value: {
          ...{ list: 'same', faces: '', trees: { [projectId]: server.rev }, clocks: { [projectId]: server.rev } },
          nodes: Object.fromEntries(input.nodes?.map((n) => [n.nodeId, server.written]) ?? []),
          ...(mark !== undefined && { notices: { mark: waiting, ...now } }),
        },
      }
    }
    case 'projects.get':
      return { value: { basis: server.rev, tree: server.nodes } }
    case 'projects.rename':
      server.names.push(input.name ?? '')
      return { value: {} }
    case 'tree.rename_node': {
      server.nodes = server.nodes.map((n) => (n.id === input.nodeId ? { ...n, title: input.title ?? '' } : n))
      return { value: { title: input.title }, change: { rev: ++server.rev, changeId: 'c', rows: [{}] } }
    }
  }
  throw new Error(`no answer for ${action}`)
}

const globals = {
  window: new EventTarget(),
  document: doc,
  location: { pathname: '/', search: '', hash: '', origin: 'http://localhost', reload: () => void reloads++ },
  history: { state: null },
  localStorage: { getItem: () => null, setItem() {} },
  fetch: async (path: string, init: { body: string }) => {
    const action = path.replace('/api/actions/', '')
    server.asked.push(action)
    if (server.offline) throw new TypeError('Failed to fetch')
    if (server.signedOut) return Response.json({ ok: false, error: { code: 'unauthenticated', message: '' } })
    if (server.refuses && action === 'tree.rename_node') {
      await server.slow.get(action)
      return Response.json({ ok: false, error: { code: 'internal', message: '' } })
    }
    // A name counts when it gets there, which for one held back is later.
    if (['projects.rename', 'projects.move', 'sections.create'].includes(action)) await server.slow.get(action)
    const input = JSON.parse(init.body)
    // The name of a row's document is a cell, so anything written to the row since `basis` turns it away.
    if (action === 'tree.rename_node' && server.nodes.some((n) => n.id === input.nodeId && n.row))
      if (input.basis < server.rev)
        return Response.json({ ok: false, error: { code: 'conflict', message: '', basis: server.rev, rows: [] } })
    const body = JSON.stringify({ ok: true, ...answer(action, input) })
    await server.slow.get(action)
    return new Response(body)
  },
}

const before = new Map<string, PropertyDescriptor | undefined>()
let mods: typeof import('./workspace')
let hold: typeof import('./unsaved').hold
let stop: () => void
beforeAll(async () => {
  for (const [k, value] of Object.entries(globals)) {
    before.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
  }
  mods = await import('./workspace')
  hold = (await import('./unsaved')).hold
  await mods.workspace.boot()
  stop = mods.workspace.watchProjects()
})
afterAll(() => {
  stop()
  for (const [k, d] of before) {
    if (d) Object.defineProperty(globalThis, k, d)
    else Reflect.deleteProperty(globalThis, k)
  }
})
beforeEach(async () => {
  Object.assign(server, {
    nodes: [node('a', '行程')],
    slow: new Map(),
    refuses: false,
    names: [],
    moves: [],
    offline: false,
    sections: [],
    filed: new Map(),
    language: null,
    signedOut: false,
  })
  reloads = 0
  order = [projectId, '乙', '丙']
  await mods.workspace.refreshProjects()
  server.rev++
  await mods.workspace.loadTree(projectId)
  await look()
  server.asked = []
})

const soon = () => new Promise((r) => setTimeout(r, 5))
/** What the page does every two seconds, now. */
const look = async () => {
  doc.dispatchEvent(new Event('visibilitychange'))
  await soon()
}
const agentAdds = (title: string) => {
  server.nodes = [...server.nodes, node(`n${server.nodes.length}`, title)]
  server.rev++
}
const holdBack = (action: string) => {
  const { promise, resolve } = Promise.withResolvers<void>()
  server.slow.set(action, promise)
  return async () => {
    server.slow.delete(action)
    resolve()
    await soon()
  }
}
const titles = () => {
  const tree = mods.getWorkspace().trees[projectId]
  return tree?.status === 'ready' ? tree.nodes.map((n) => n.title) : tree?.status
}

test('what someone else adds comes into the tree by itself', async () => {
  agentAdds('住宿')
  await look()
  expect(titles()).toEqual(['行程', '住宿'])
})

test('while nothing changes the page asks one thing and draws nothing again, and out of sight it asks nothing', async () => {
  const shown = mods.getWorkspace()
  await look()
  expect(server.asked).toEqual(['projects.versions'])
  expect(mods.getWorkspace()).toBe(shown)
  doc.visibilityState = 'hidden'
  await look()
  doc.visibilityState = 'visible'
  expect(server.asked).toEqual(['projects.versions'])
})

test('a name given while the tree is being read stays on the screen, and is saved on top of what was read', async () => {
  agentAdds('住宿')
  const read = holdBack('projects.get')
  const save = holdBack('tree.rename_node')
  await look()
  const renamed = mods.workspace.rename('n:a', '第一天')
  await read()
  expect(titles()).toEqual(['第一天', '住宿'])
  await save()
  await renamed
  expect(titles()).toEqual(['第一天', '住宿'])
})

/** A row's document on the screen, and then a write to its row that the tree does not move for. */
async function rowWritten(title = '京都') {
  server.nodes = [{ ...node('d', '京都'), row: { id: 'row_1', tableId: 'tbl_1' } }]
  server.rev++
  await mods.workspace.loadTree(projectId)
  server.nodes = server.nodes.map((n) => ({ ...n, title }))
  server.rev++
}

test('a row’s document is renamed after another field of its row was written', async () => {
  await rowWritten()
  await mods.workspace.rename('n:d', '嵐山')
  expect(server.nodes[0]?.title).toBe('嵐山')
  expect(titles()).toEqual(['嵐山'])
})

test('a row’s document that someone else has renamed since is not renamed over theirs', async () => {
  await rowWritten('奈良')
  await mods.workspace.rename('n:d', '嵐山')
  expect(server.nodes[0]?.title).toBe('奈良')
  expect(titles()).toEqual(['奈良'])
})

test('a write that fails takes back only itself', async () => {
  agentAdds('住宿')
  const read = holdBack('projects.get')
  await look()
  server.refuses = true
  const renamed = mods.workspace.rename('n:a', '第一天')
  await read()
  await renamed
  expect(titles()).toEqual(['行程', '住宿'])
})

test('while a name is typed or a row dragged the tree stays, and catches up afterwards', async () => {
  const letGo = mods.workspace.holdTrees()
  agentAdds('住宿')
  await look()
  expect(titles()).toEqual(['行程'])
  letGo()
  await look()
  expect(titles()).toEqual(['行程', '住宿'])
})

const projectName = () => mods.getWorkspace().projects[0]?.name

test('a project named while offline has its old name back at once, and the same name can be given again', async () => {
  server.offline = true
  await mods.workspace.rename('p:prj', '東京')
  expect(projectName()).toBe('旅行')
  server.offline = false
  await mods.workspace.rename('p:prj', '東京')
  expect(server.names).toEqual(['東京'])
  expect(projectName()).toBe('東京')
})

test('two names in a row for a project arrive in that order, and the list read in between does not undo them', async () => {
  const save = holdBack('projects.rename')
  const first = mods.workspace.rename('p:prj', '東京')
  await soon()
  // Only the first is held back: sent beside it, the second would get there before it.
  server.slow.delete('projects.rename')
  const second = mods.workspace.rename('p:prj', '大阪')
  await mods.workspace.refreshProjects()
  expect(projectName()).toBe('大阪')
  await save()
  await Promise.all([first, second])
  expect(server.names).toEqual(['東京', '大阪'])
  expect(projectName()).toBe('大阪')
})

const listed = () => mods.getWorkspace().projects.map((p) => p.id as string)
const move = (id: string, afterId: string | null) =>
  mods.workspace.moveProject(id as ProjectId, afterId as ProjectId | null)

test('a moved project is in its new place at once, and back in the old one when the move fails', async () => {
  server.offline = true
  const moved = move('丙', null)
  expect(listed()).toEqual(['丙', projectId, '乙'])
  await moved
  expect(listed()).toEqual([projectId, '乙', '丙'])
})

test('two moves arrive in the order they were made, though they are of different projects', async () => {
  const save = holdBack('projects.move')
  const first = move('丙', null)
  await soon()
  // Sent beside the first, the second would get there before the project it goes after had moved.
  server.slow.delete('projects.move')
  const second = move('乙', '丙')
  await mods.workspace.refreshProjects()
  expect(listed()).toEqual(['丙', '乙', projectId])
  await save()
  await Promise.all([first, second])
  expect(server.moves).toEqual(['丙>null', '乙>丙'])
  expect(listed()).toEqual(['丙', '乙', projectId])
})

const shownSections = () =>
  mods.getWorkspace().sections.map((s) => [
    s.name,
    mods
      .getWorkspace()
      .projects.filter((p) => p.sectionId === s.id)
      .map((p) => p.id),
  ])

test('what is done to a section the server has not named yet shows at once and reaches it after it is made', async () => {
  const letGo = holdBack('sections.create')
  const id = mods.workspace.createSection('工作', [projectId])
  void mods.workspace.renameSection(id, '公事')
  void mods.workspace.fileProject('乙' as ProjectId, id)
  await look()
  expect(shownSections()).toEqual([['公事', [projectId, '乙' as ProjectId]]])
  await letGo()
  await soon()
  expect(server.sections).toEqual([{ id: 'sct_1', name: '公事' }])
  expect([...server.filed.values()]).toEqual(['sct_1', 'sct_1'])
  expect(shownSections()).toEqual([['公事', [projectId, '乙' as ProjectId]]])
  // The screen goes on knowing it by the id it was made under.
  expect(mods.getWorkspace().sections[0]?.id).toBe(id)
})

test('a deleted section is brought back under the id it had, with its projects in it', async () => {
  const id = mods.workspace.createSection('工作', [projectId])
  await soon()
  const putBack = await mods.workspace.deleteSection(id)
  expect(shownSections()).toEqual([])
  putBack?.()
  expect(shownSections()).toEqual([['工作', [projectId]]])
  await soon()
  expect(shownSections()).toEqual([['工作', [projectId]]])
  expect(mods.getWorkspace().sections[0]?.id).toBe(id)
  await mods.workspace.renameSection(id, '公事')
  expect(server.sections.map((s) => s.name)).toEqual(['公事'])
})

test('a section that could not be made is gone again, with its project back where it was', async () => {
  server.offline = true
  mods.workspace.createSection('工作', [projectId])
  expect(shownSections()).toEqual([['工作', [projectId]]])
  await soon()
  expect(shownSections()).toEqual([])
  expect(mods.getWorkspace().projects.every((p) => !p.sectionId)).toBe(true)
})

test('what waits for the person is told once, and again only when it is something else', async () => {
  const told: unknown[] = []
  const deaf = mods.workspace.hear('notices', ({ waiting }) => told.push(waiting[0]))
  await look()
  await look()
  expect(told).toEqual(['a draft'])
  server.waiting = 'a site'
  server.offline = true
  await look()
  server.offline = false
  await look()
  await look()
  expect(told).toEqual(['a draft', 'a site'])
  expect(new Set(server.asked)).toEqual(new Set(['projects.versions']))
  deaf()
  server.waiting = 'a connection'
  await look()
  expect(told).toHaveLength(2)
})

test('the clock of a page is there while it is watched, and never an old one after that', async () => {
  const page = 'a' as NodeId
  const leave = mods.workspace.watchNode(projectId, page)
  server.written = 7
  await look()
  expect(mods.getWorkspace().clocks[page]).toBe(7)
  // An answer that comes after the page was left says nothing of it either.
  const answer = holdBack('projects.versions')
  await look()
  leave()
  await answer()
  expect(mods.getWorkspace().clocks[page]).toBeUndefined()
  expect(mods.getWorkspace().clocks[projectId]).toBe(server.rev)
})

/** Logs in on the login page, which is in the browser's language: English here. */
const logIn = async (language: string | null) => {
  server.signedOut = true
  await mods.workspace.boot()
  expect(mods.getWorkspace().status).toBe('signed-out')
  Object.assign(server, { signedOut: false, language })
  await mods.workspace.boot()
}

test('logging in loads the page again in the language the person chose, and only when it is another one', async () => {
  await logIn('zh-TW')
  expect(reloads).toBe(1)
  await logIn('en')
  await logIn(null)
  expect(reloads).toBe(1)
  expect(mods.getWorkspace().status).toBe('ready')
})

test('text that is not saved yet is not lost to another language', async () => {
  const release = hold({ unsaved: () => true })
  await logIn('zh-TW')
  release()
  expect(reloads).toBe(0)
  expect(mods.getWorkspace().status).toBe('ready')
})

test('a page a browser kept from before is loaded again once, and a server that gives the same one is not asked forever', async () => {
  const came = spyOn(performance, 'getEntriesByType')
  server.language = 'zh-TW'
  came.mockReturnValue([{ type: 'back_forward' } as PerformanceNavigationTiming])
  await mods.workspace.boot()
  expect(reloads).toBe(1)
  came.mockReturnValue([{ type: 'reload' } as PerformanceNavigationTiming])
  await mods.workspace.boot()
  came.mockRestore()
  expect(reloads).toBe(1)
  expect(mods.getWorkspace().status).toBe('ready')
})
