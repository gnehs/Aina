import type * as Sdk from '../../sdk/src/types'

/** A trip's worth of data in place of @aina/sdk, so the example page runs here as it is written. */
const kinds = ['住宿', '餐飲', '交通', '門票', '紀念品'] as const
const plan = [24_000, 12_000, 9_000, 4_000, 5_000]
const spent = Array.from({ length: 42 }, (_, i) => {
  const kind = kinds[(i * 7) % 5] ?? '餐飲'
  const day = String(1 + (i % 6)).padStart(2, '0')
  const base = { 住宿: 2300, 餐飲: 420, 交通: 610, 門票: 380, 紀念品: 760 }[kind]
  return { 名稱: `${kind} ${i + 1}`, 日期: `2026-04-${day}`, 類別: kind, 金額: base + ((i * 137) % 290) }
})
const rowsOf = (cells: readonly Sdk.Row['cells'][]) => cells.map((c, i) => ({ rowId: `row_${i}`, cells: c }))
const expenses: Sdk.QueryResult = {
  title: '花費',
  table: '花費',
  columns: [
    { name: '名稱', type: 'text' },
    { name: '日期', type: 'date' },
    { name: '類別', type: 'select' },
    { name: '金額', type: 'number' },
  ],
  rows: rowsOf(spent),
  total: spent.length,
}
const budgets: Sdk.QueryResult = {
  title: '預算',
  table: '預算',
  columns: [
    { name: '類別', type: 'select' },
    { name: '金額', type: 'number' },
  ],
  rows: rowsOf(kinds.map((k, i) => ({ 類別: k, 金額: plan[i] ?? 0 }))),
  total: kinds.length,
}

const sdk: Pick<Sdk.Sdk, 'useRows' | 'watch' | 'sql'> = {
  useRows: (from) => ({
    data: JSON.stringify(from).includes('預算') ? budgets : expenses,
    error: null,
    refresh: () => {},
  }),
  watch: () => () => {},
  async sql() {
    const days = new Map<string, number>()
    for (const s of spent) days.set(s.日期, (days.get(s.日期) ?? 0) + s.金額)
    const rows = [...days].map(([d, n]): (string | number | null)[] => [d, n])
    return { columns: ['日期', '金額'], rows, total: rows.length, more: false }
  },
}
export const { useRows, watch, sql } = sdk
