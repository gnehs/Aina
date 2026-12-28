import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Change } from '../../domain'

// The names of pages come from the workspace, which reads the address as it loads.
const globals = {
  window: new EventTarget(),
  location: { pathname: '/', search: '', hash: '', origin: 'http://localhost' },
  history: { state: null },
}
const before = new Map<string, PropertyDescriptor | undefined>()
let describe: typeof import('./describeChange').describe
beforeAll(async () => {
  for (const [k, value] of Object.entries(globals)) {
    before.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
  }
  ;({ describe } = await import('./describeChange'))
})
afterAll(() => {
  for (const [k, d] of before) {
    if (d) Object.defineProperty(globalThis, k, d)
    else Reflect.deleteProperty(globalThis, k)
  }
})

const change = (action: string, rows: object[]) =>
  ({ kind: 'content', action, detail: null, undoes: [], rows }) as unknown as Change
const row = (table: string, before: object | null, after: object | null) => ({ table, node: null, before, after })
const cells = (name: string) => ({ cells: JSON.stringify({ col_1: name, col_2: 1200 }) })

test('a row’s document that is renamed is told by its own name, not by the cells of the row', () => {
  const rows = [
    row('_aina_db_rows', cells('京都'), cells('嵐山')),
    row('_aina_nodes', { title: '京都' }, { title: '嵐山' }),
  ]
  expect(describe(change('tree.rename_node', rows))).toBe('把「京都」改名為「嵐山」')
})

test('a document added to a row is told as that, with or without words in it', () => {
  const node = row('_aina_nodes', null, { title: '京都' })
  const link = row('_aina_row_docs', null, { row_id: 'row_1' })
  const words = row('_aina_doc_blocks', null, { md: '筆記' })
  for (const rows of [
    [node, link],
    [node, link, words],
  ])
    expect(describe(change('database.add_doc', rows))).toBe('替「京都」這一列新增內文')
})
