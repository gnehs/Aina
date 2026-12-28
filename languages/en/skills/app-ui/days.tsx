import type { Row } from '@aina/sdk'
import { formatNumber, List, ListItem, Section, Stack, Stat, Tile, type TileProps } from '@aina/ui'

const colors: Record<string, TileProps['color']> = { Food: 'orange', Transport: 'teal', Lodging: 'indigo' }

/** rows: sorted by date, newest first, already cut to 50. month: added up with sql(). */
export function Expenses({ rows, month }: { rows: Row[]; month: number | null }) {
  const dayOf = (r: Row) => String(r.cells.Date ?? '')
  return (
    <Stack>
      <Stat main label="Spent this month" value={month} format="money" />
      {[...new Set(rows.map(dayOf))].map((day) => (
        <Section key={day} {...(day ? { date: day } : { title: 'No date' })}>
          <List label={day || 'No date'}>
            {rows
              .filter((r) => dayOf(r) === day)
              .map((r) => {
                const kind = String(r.cells.Category ?? 'Other')
                return (
                  <ListItem
                    key={r.rowId}
                    icon={<Tile color={colors[kind] ?? 'gray'}>{kind.slice(0, 1)}</Tile>}
                    title={String(r.cells.Name ?? '')}
                    meta={kind}
                    value={formatNumber(Number(r.cells.Amount ?? 0), 'money')}
                  />
                )
              })}
          </List>
        </Section>
      ))}
    </Stack>
  )
}
