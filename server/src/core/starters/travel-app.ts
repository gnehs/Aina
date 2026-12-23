/** The source of the trip's 「今天」 APP, as it is written into the project's repo. */
export function travelAppFiles(dir: string, database: string, table: string) {
  return [
    {
      path: `apps/${dir}/aina.json`,
      content: `${JSON.stringify({ read: [database], write: [database], files: false }, null, 2)}\n`,
    },
    { path: `apps/${dir}/src/main.tsx`, content: main(database, table) },
  ]
}

const main = (database: string, table: string) => `import { database, me, type Me, useRows } from '@aina/sdk'
import {
  Badge,
  Card,
  Checkbox,
  EmptyState,
  Loading,
  Notice,
  Page,
  Progress,
  Stack,
  Tabs,
  toast,
} from '@aina/ui'
import { CalendarDays } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

const from = { database: ${JSON.stringify(database)}, table: ${JSON.stringify(table)} } as const

// 行程在日本，所以「今天」以日本時間為準
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date())
const dayLabel = (day: string) => {
  const date = new Date(day + 'T00:00:00Z')
  return \`\${date.getUTCMonth() + 1}/\${date.getUTCDate()}（\${'日一二三四五六'[date.getUTCDay()]}）\`
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)
const textOf = (value: unknown) => (Array.isArray(value) ? value.join('、') : String(value ?? ''))
// 關聯欄位是「名稱 (編號)」
const placeOf = (value: unknown) => textOf(value).replace(/ \\([^()]*\\)$/, '')

function App() {
  const [person, setPerson] = useState<Me | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const { data, error } = useRows(from, { sort: [{ column: '時間', direction: 'asc' }], limit: 500 })
  useEffect(() => {
    void me().then(setPerson)
  }, [])

  if (error) return <Page title="今天"><Notice tone="danger">{error.message}</Notice></Page>
  if (!data) return <Page title="今天"><Loading /></Page>

  const days = [...new Set(data.rows.map((r) => textOf(r.cells['日期'])).filter(Boolean))].sort()
  if (!days.length) {
    return (
      <Page title="今天">
        <EmptyState icon={<CalendarDays />} title="還沒有行程">在「行程」資料表加上日期和項目。</EmptyState>
      </Page>
    )
  }
  const now = today()
  const first = days[0]!
  const last = days[days.length - 1]!
  const active = chosen && days.includes(chosen) ? chosen : (days.find((d) => d >= now) ?? last)
  const countdown =
    now < first ? \`還有 \${daysBetween(now, first)} 天出發\` : now > last ? '這趟旅行結束了' : \`旅行第 \${daysBetween(first, now) + 1} 天\`

  const tick = async (rowId: string, done: boolean) => {
    try {
      await database(from.database).table(from.table).update(rowId, { 完成: done })
    } catch (e) {
      toast(e instanceof Error ? e.message : '沒有存到，再試一次', { type: 'error' })
    }
  }

  return (
    <Page title="今天" description={countdown}>
      <Stack>
        {person && !person.canWrite ? (
          <Notice>{person.preview ? '現在是預覽，只能看。按「上線」之後就能打勾。' : '你只能看，不能打勾。'}</Notice>
        ) : null}
        <Tabs
          label="日期"
          value={active}
          onChange={setChosen}
          items={days.map((day) => {
            const items = data.rows.filter((r) => textOf(r.cells['日期']) === day)
            const done = items.filter((r) => r.cells['完成'] === true).length
            return {
              value: day,
              label: dayLabel(day),
              content: (
                <Stack>
                  <Progress label="完成" value={(done / items.length) * 100} detail={\`\${done} / \${items.length}\`} />
                  {items.map((r) => {
                    const place = placeOf(r.cells['景點'])
                    const note = textOf(r.cells['備註'])
                    return (
                      <Card key={r.rowId}>
                        <Checkbox
                          checked={r.cells['完成'] === true}
                          disabled={!person?.canWrite}
                          onChange={(e) => void tick(r.rowId, e.currentTarget.checked)}
                          hint={[textOf(r.cells['時間']), note].filter(Boolean).join(' · ')}
                        >
                          {textOf(r.cells['項目'])} {place && place !== textOf(r.cells['項目']) ? <Badge>{place}</Badge> : null}
                        </Checkbox>
                      </Card>
                    )
                  })}
                </Stack>
              ),
            }
          })}
        />
      </Stack>
    </Page>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
`
