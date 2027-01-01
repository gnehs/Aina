import { expect, test } from 'bun:test'
import type { NodeId, Project, ProjectId, RowKey, TreeNode } from '../../domain'
import type { TreeState } from '../../state/workspace'
import { buildSection, landingOf, pageUnder, soleApp } from './rows'

const id = 'trip' as ProjectId
const project: Project = { id, name: '京都旅行', icon: null, role: 'owner', lifecycle: 'active', draft: null }

const page = (key: string, kind: string, parentId: string | null = null, more: Partial<TreeNode> = {}): TreeNode => ({
  id: key as NodeId,
  projectId: id,
  parentId: parentId as NodeId | null,
  kind,
  title: key,
  icon: null,
  pos: key,
  ...more,
})
const ready = (...nodes: TreeNode[]): TreeState => ({
  status: 'ready',
  basis: 1,
  nodes,
  said: nodes,
  unanswered: [],
})

const app = page('app', 'app')
const booking = page('booking', 'database', 'app')
const budget = page('budget', 'database', 'app')
const merged = ready(app, booking, budget)
const build = (tree: TreeState | undefined, expanded: string[] = [], current: string | null = null) =>
  buildSection([project], tree ? { [id]: tree } : {}, expanded, current)
const shown = (model: ReturnType<typeof build>) => model.visible.map((r) => `${r.depth}:${r.key}`)
const row = (model: ReturnType<typeof build>) => model.meta.get('p:trip')

test('a project whose only top page is an app is one row', () => {
  const model = build(merged)
  expect(model.rows).toEqual([
    { key: 'p:trip', depth: 0 },
    { key: 'n:booking', depth: 1 },
    { key: 'n:budget', depth: 1 },
  ])
  expect(row(model)).toMatchObject({ label: '京都旅行', branch: true, app: { id: 'app' } })
  expect(model.meta.get('n:booking')).toMatchObject({ parentKey: 'p:trip', position: 1, setSize: 2 })
})

test('it has no arrow when nothing is under the app', () => {
  expect(row(build(ready(app)))).toMatchObject({ branch: false, expanded: false })
})

test('it stays two rows or more otherwise', () => {
  const not = (one: Project, tree: TreeState | undefined) => expect(soleApp(one, tree, null)).toBeNull()
  not(project, undefined)
  not(project, { status: 'loading' })
  not(project, { status: 'failed' })
  not(project, ready())
  not(project, ready(page('plan', 'doc')))
  not(project, ready(page('data', 'database')))
  not(project, ready(app, page('plan', 'doc')))
  not(project, ready(app, page('second', 'app')))
  not(project, ready(page('app', 'app', null, { pending: true })))
  not({ ...project, lifecycle: 'draft' }, merged)
  expect(soleApp({ ...project, lifecycle: 'retired' }, merged, null)).toBe(app)
})

test('an app being named in the tree has its own row until the name is in', () => {
  const key = 'n:app' as RowKey
  expect(soleApp(project, merged, { key, where: 'tree', isNew: false })).toBeNull()
  expect(soleApp(project, merged, { key, where: 'title', isNew: false })).toBe(app)
  expect(soleApp(project, merged, { key: 'p:trip' as RowKey, where: 'tree', isNew: false })).toBe(app)
})

test('it is open by the app, not by the project, so splitting and joining keep it', () => {
  // The shell opens the project on every visit; that does not open the row.
  expect(shown(build(merged, ['p:trip']))).toEqual(['0:p:trip'])
  expect(row(build(merged, ['p:trip']))).toMatchObject({ expanded: false, fold: 'n:app' })
  expect(shown(build(merged, ['n:app']))).toEqual(['0:p:trip', '1:n:booking', '1:n:budget'])

  const split = build(ready(app, booking, budget, page('plan', 'doc')), ['p:trip', 'n:app'])
  expect(shown(split)).toEqual(['0:p:trip', '1:n:app', '2:n:booking', '2:n:budget', '1:n:plan'])
})

test('the row is the current one on the app and on the project’s own page', () => {
  expect(row(build(merged, [], 'n:app'))?.current).toBe(true)
  expect(row(build(merged, [], 'p:trip'))?.current).toBe(true)
  expect(row(build(merged, [], 'n:booking'))?.current).toBe(false)
  expect(row(build(ready(app, page('plan', 'doc')), [], 'n:app'))?.current).toBe(false)
})

test('a page dragged right under the row stays under the app', () => {
  const model = build(merged, ['n:app'])
  const moved = [model.rows[0], model.rows[2], model.rows[1]].filter((r) => r !== undefined)
  expect(landingOf(moved, 'n:budget')).toEqual({ parent: 'p:trip', root: 'p:trip' })
  expect(pageUnder(model.meta, 'p:trip')).toBe(app.id)
  expect(pageUnder(model.meta, 'n:booking')).toBe(booking.id)

  const two = build(ready(app, page('plan', 'doc')))
  expect(pageUnder(two.meta, 'p:trip')).toBeNull()
})
