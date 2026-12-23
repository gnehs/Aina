/** The real workspace and API client, against a server this file plays: one project, changed behind the page's back. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { NodeId, ProjectId } from '../domain'

type Wire = { id: string; parentId: null; kind: string; title: string; icon: null; pos: string }
const projectId = 'prj' as ProjectId
const node = (id: string, title: string): Wire => ({ id, parentId: null, kind: 'doc', title, icon: null, pos: id })

const server = {
  rev: 1,
  nodes: [] as Wire[],
  asked: [] as string[],
  /** Actions whose answers wait until `let go`. */
  slow: new Map<string, Promise<void>>(),
  refuses: false,
}
const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const project = { id: projectId, name: '旅行', icon: null, role: 'owner', lifecycle: 'active', draft: null }

function answer(action: string, input: { nodeId?: string; title?: string }) {
  switch (action) {
    case 'account.me':
      return { value: { id: 'ann', username: 'ann' } }
    case 'account.start':
      return { value: { open: null } }
    case 'projects.list':
      return { value: { projects: [project] } }
    case 'projects.versions':
      return { value: { list: 'same', trees: { [projectId]: server.rev } } }
    case 'projects.get':
      return { value: { basis: server.rev, tree: server.nodes } }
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
  location: { pathname: '/', search: '', hash: '', origin: 'http://localhost' },
  localStorage: { getItem: () => null, setItem() {} },
  fetch: async (path: string, init: { body: string }) => {
    const action = path.replace('/api/actions/', '')
    server.asked.push(action)
    if (server.refuses && action === 'tree.rename_node') {
      await server.slow.get(action)
      return Response.json({ ok: false, error: { code: 'internal', message: '' } })
    }
    const body = JSON.stringify({ ok: true, ...answer(action, JSON.parse(init.body)) })
    await server.slow.get(action)
    return new Response(body)
  },
}

const before = new Map<string, PropertyDescriptor | undefined>()
let mods: typeof import('./workspace')
let stop: () => void
beforeAll(async () => {
  for (const [k, value] of Object.entries(globals)) {
    before.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
  }
  mods = await import('./workspace')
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
  Object.assign(server, { nodes: [node('a', '行程')], slow: new Map(), refuses: false })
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
  const renamed = mods.workspace.rename('a' as NodeId, '第一天')
  await read()
  expect(titles()).toEqual(['第一天', '住宿'])
  await save()
  await renamed
  expect(titles()).toEqual(['第一天', '住宿'])
})

test('a write that fails takes back only itself', async () => {
  agentAdds('住宿')
  const read = holdBack('projects.get')
  await look()
  server.refuses = true
  const renamed = mods.workspace.rename('a' as NodeId, '第一天')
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
