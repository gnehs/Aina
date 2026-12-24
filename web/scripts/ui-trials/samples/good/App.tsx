import { useRows } from '@aina/sdk'
import { Field, Inline, List, ListItem, Loading, Notice, Page, Section, Select } from '@aina/ui'
import { useState } from 'react'

const kinds = ['景點', '餐廳', '交通', '住宿', '購物']

export function App() {
  const { data, error } = useRows(
    { database: 'nd_…', table: '行程' },
    { limit: 500, sort: [{ column: '時間', direction: 'asc' }] },
  )
  const [day, setDay] = useState(new Date().toLocaleDateString('sv'))
  const [kind, setKind] = useState('')
  const days = [...new Set(data?.rows.map((r) => String(r.cells['日期'])))].sort()
  const shown = data?.rows.filter((r) => r.cells['日期'] === day && (!kind || r.cells['類別'] === kind)) ?? []
  return (
    <Page title="京都行程">
      <Inline>
        <Field label="日期">
          <Select value={day} onChange={(e) => setDay(e.currentTarget.value)}>
            {days.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </Select>
        </Field>
        <Field label="類別">
          <Select value={kind} onChange={(e) => setKind(e.currentTarget.value)}>
            <option value="">全部</option>
            {kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </Select>
        </Field>
      </Inline>
      {error && <Notice tone="danger">{error.message}</Notice>}
      {!data && !error && <Loading />}
      <Section title="這一天">
        <List label="行程">
          {shown.map((r) => (
            <ListItem
              key={r.rowId}
              title={r.cells['名稱']}
              meta={[r.cells['時間'], r.cells['地點'], r.cells['備註']].filter(Boolean).join('・')}
            />
          ))}
        </List>
      </Section>
    </Page>
  )
}
