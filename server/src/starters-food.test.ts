/** The sample food map (docs/decisions/40). Its shops and awards are made up. */
import { afterEach, expect, test } from 'bun:test'
import { sampleFiles } from './actions/samples'
import type { ProjectId } from './core/ids'
import { languages } from './core/languages'
import { inLanguage } from './core/speaking'
import { foodGenerated, foodRows } from './core/starters/food'
import { shops } from './core/starters/food-data'
import { starterWords } from './core/starters/words'
import { cleanupTempDirs } from './testing/tmp'
import { createWorld } from './testing/world'

afterEach(cleanupTempDirs)

test('the made-up shops have something of everything to play with', () => {
  const w = starterWords['zh-TW'].food
  const rows = foodRows(w)
  const s = w.columns.stores
  const a = w.columns.awards
  const cells = rows.stores.map((r) => r.cells)
  expect(rows.stores).toHaveLength(shops.length)
  expect(new Set(cells.map((c) => c[s.name])).size).toBe(shops.length)
  expect(cells.every((c) => c[s.demo] === true && !(s.phone in c))).toBe(true)
  expect(cells.filter((c) => !(s.lat in c)).length).toBeGreaterThan(1)
  const counts = rows.awards.map((r) => r.cells[a.count] as number)
  expect(Math.max(...counts) - Math.min(...counts)).toBeGreaterThan(8)
  expect(new Set(rows.awards.map((r) => r.cells[a.prize]))).toEqual(new Set(Object.values(w.prizes)))
  expect(rows.awards.some((r) => r.cells[a.fresh] === true)).toBe(true)
  for (const [id, city] of shops) expect([id, w.cities[city]]).not.toContain(undefined)
})

test('the app is its real files, with words and names in the maker’s language beside them', () => {
  const files = sampleFiles('food', 'map', {
    generated: foodGenerated('nd_x', starterWords.en.food),
    manifest: { read: ['nd_x'] },
    words: { title: 'A <b>' },
  })
  const file = (path: string) => files.find((f) => f.path === path)?.content ?? ''
  expect(files.filter((f) => f.path.endsWith('.d.ts'))).toEqual([])
  expect(JSON.parse(file('apps/map/aina.json'))).toMatchObject({ read: ['nd_x'], write: [] })
  expect(file('apps/map/cover.html')).toContain('A &#60;b&#62;')
  expect(file('apps/map/src/words.ts')).toContain('"Back to list"')
  expect(file('apps/map/src/source.ts')).toContain('"table": "Shops"')
  expect(file('package.json')).toContain('"leaflet"')
  expect(file('pnpm-lock.yaml')).toContain('leaflet@1.9.4')
})

type Tree = { tree: { id: string; title: string; kind: string }[] }
type Rows = { total: number; rows: { cells: Record<string, unknown> }[] }

test.each(languages)(
  'the food map in %s: its tables, its page and its APP',
  async (l) => {
    const words = starterWords[l].food
    const w = createWorld()
    const ann = w.user('小安')
    const opening = await inLanguage(l, () =>
      w.ok<{ projectId: ProjectId; nodeId: string }>(ann.session, 'projects.add_sample', { sample: 'food' }),
    )
    const { projectId } = opening
    const { tree } = await w.ok<Tree>(ann.session, 'projects.get', { projectId })
    const node = (kind: string) => tree.find((n) => n.kind === kind)?.id ?? ''
    expect(tree.map((n) => [n.kind, n.title])).toEqual([
      ['app', words.pages.app],
      ['database', words.pages.data],
      ['doc', words.pages.about],
    ])
    expect(opening.nodeId).toBe(node('app'))

    const query = (table: string) =>
      w.ok<Rows>(ann.session, 'database.query', { projectId, nodeId: node('database'), table, limit: 500 })
    const made = foodRows(words)
    const [stores, awards] = [await query(words.tables.stores), await query(words.tables.awards)]
    expect([stores.total, awards.total]).toEqual([made.stores.length, made.awards.length])
    // Every award points at a shop that is there.
    expect(awards.rows.every((r) => (r.cells[words.columns.awards.store] as string[])?.length === 1)).toBe(true)

    const doc = await w.ok<{ markdown: string }>(ann.session, 'doc.read', { projectId, nodeId: node('doc') })
    expect(doc.markdown).toContain(`(/p/${projectId}/n/${node('app')})`)
    expect(doc.markdown).toContain('OpenStreetMap')
    // The words to hand an agent name the tables and columns as this project has them.
    for (const name of [words.name, words.tables.stores, words.columns.awards.source, words.columns.stores.demo]) {
      expect(doc.markdown).toContain(name)
    }
    const history = await w.ok<{ changes: { action: string }[] }>(ann.session, 'history.read_changes', { projectId })
    expect(history.changes.filter((c) => c.action === 'apps.push')).toHaveLength(1)
    w.close()
  },
  60_000,
)
