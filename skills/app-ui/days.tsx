import type { Row } from '@aina/sdk'
import { formatNumber, List, ListItem, Section, Stack, Stat, Tile, type TileProps } from '@aina/ui'

const colors: Record<string, TileProps['color']> = { 餐飲: 'orange', 交通: 'teal', 住宿: 'indigo' }

/** rows 照日期排，新的在前，先切成 50 筆。month 是用 sql() 加總的。 */
export function Expenses({ rows, month }: { rows: Row[]; month: number | null }) {
  const dayOf = (r: Row) => String(r.cells['日期'] ?? '')
  return (
    <Stack>
      <Stat main label="這個月花了" value={month} format="money" />
      {[...new Set(rows.map(dayOf))].map((day) => (
        <Section key={day} {...(day ? { date: day } : { title: '沒有日期' })}>
          <List label={day || '沒有日期'}>
            {rows
              .filter((r) => dayOf(r) === day)
              .map((r) => {
                const kind = String(r.cells['類別'] ?? '其他')
                return (
                  <ListItem
                    key={r.rowId}
                    icon={<Tile color={colors[kind] ?? 'gray'}>{kind.slice(0, 1)}</Tile>}
                    title={String(r.cells['名稱'] ?? '')}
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
