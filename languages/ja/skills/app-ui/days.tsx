import type { Row } from '@aina/sdk'
import { formatNumber, List, ListItem, Section, Stack, Stat, Tile, type TileProps } from '@aina/ui'

const colors: Record<string, TileProps['color']> = { 食費: 'orange', 交通費: 'teal', 宿泊費: 'indigo' }

/** rowsは日付の新しい順に並べ、50件に切り出したもの。monthはsql()で合計したもの。 */
export function Expenses({ rows, month }: { rows: Row[]; month: number | null }) {
  const dayOf = (r: Row) => String(r.cells['日付'] ?? '')
  return (
    <Stack>
      <Stat main label="今月の支出" value={month} format="money" />
      {[...new Set(rows.map(dayOf))].map((day) => (
        <Section key={day} {...(day ? { date: day } : { title: '日付なし' })}>
          <List label={day || '日付なし'}>
            {rows
              .filter((r) => dayOf(r) === day)
              .map((r) => {
                const kind = String(r.cells['カテゴリ'] ?? 'その他')
                return (
                  <ListItem
                    key={r.rowId}
                    icon={<Tile color={colors[kind] ?? 'gray'}>{kind.slice(0, 1)}</Tile>}
                    title={String(r.cells['名前'] ?? '')}
                    meta={kind}
                    value={formatNumber(Number(r.cells['金額'] ?? 0), 'money')}
                  />
                )
              })}
          </List>
        </Section>
      ))}
    </Stack>
  )
}
