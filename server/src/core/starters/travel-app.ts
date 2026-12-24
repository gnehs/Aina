import type { Language } from '../languages'
import type { StarterWords } from './words'

/**
 * The source of the trip's 「今天」 APP, as it is written into the project's repo. The page of an app is in
 * Traditional Chinese until it says otherwise, and `@aina/ui` goes by that (docs/decisions/59).
 */
export function travelAppFiles(dir: string, database: string, words: StarterWords, language: Language) {
  return [
    {
      path: `apps/${dir}/aina.json`,
      content: `${JSON.stringify({ read: [database], write: [database], files: false }, null, 2)}\n`,
    },
    { path: `apps/${dir}/src/main.tsx`, content: main(database, words, language) },
  ]
}

function main(database: string, words: StarterWords, language: Language): string {
  const w = words.app
  const title = words.travel.pages.app
  const table = words.travel.tables.plan
  const column = words.travel.columns.plan
  const speaks = language === 'zh-TW' ? '' : `document.documentElement.lang = '${language}'\n\n`
  return `import { database, me, type Me, useRows } from '@aina/sdk'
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

${speaks}const from = { database: ${JSON.stringify(database)}, table: ${JSON.stringify(table)} } as const

// ${w.whichToday}
const today = () => new Intl.DateTimeFormat('en-CA').format(new Date())
const dayLabel = (day: string) => {
  const date = new Date(day + 'T00:00:00Z')
  return ${w.dayLabel}
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)
const textOf = (value: unknown) => (Array.isArray(value) ? value.join('${w.between}') : String(value ?? ''))
// ${w.relation}
const placeOf = (value: unknown) => textOf(value).replace(/ \\([^()]*\\)$/, '')

function App() {
  const [person, setPerson] = useState<Me | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const { data, error } = useRows(from, { sort: [{ column: '${column.time}', direction: 'asc' }], limit: 500 })
  useEffect(() => {
    void me().then(setPerson)
  }, [])

  if (error) return <Page title="${title}"><Notice tone="danger">{error.message}</Notice></Page>
  if (!data) return <Page title="${title}"><Loading /></Page>

  const days = [...new Set(data.rows.map((r) => textOf(r.cells['${column.date}'])).filter(Boolean))].sort()
  if (!days.length) {
    return (
      <Page title="${title}">
        <EmptyState icon={<CalendarDays />} title="${w.empty}">${w.emptyHint}</EmptyState>
      </Page>
    )
  }
  const now = today()
  const first = days[0]!
  const last = days[days.length - 1]!
  const active = chosen && days.includes(chosen) ? chosen : (days.find((d) => d >= now) ?? last)
  const countdown =
    now < first ? \`${w.leavesIn(`\${daysBetween(now, first)}`)}\` : now > last ? '${w.over}' : \`${w.dayOfTrip(`\${daysBetween(first, now) + 1}`)}\`

  const tick = async (rowId: string, done: boolean) => {
    try {
      await database(from.database).table(from.table).update(rowId, { ${column.done}: done })
    } catch (e) {
      toast(e instanceof Error ? e.message : '${w.notSaved}', { type: 'error' })
    }
  }

  return (
    <Page title="${title}" description={countdown}>
      <Stack>
        {person && !person.canWrite ? (
          <Notice>{person.preview ? '${w.preview}' : '${w.viewer}'}</Notice>
        ) : null}
        <Tabs
          label="${w.days}"
          value={active}
          onChange={setChosen}
          items={days.map((day) => {
            const items = data.rows.filter((r) => textOf(r.cells['${column.date}']) === day)
            const done = items.filter((r) => r.cells['${column.done}'] === true).length
            return {
              value: day,
              label: dayLabel(day),
              content: (
                <Stack>
                  <Progress label="${w.done}" value={(done / items.length) * 100} detail={\`\${done} / \${items.length}\`} />
                  {items.map((r) => {
                    const place = placeOf(r.cells['${column.place}'])
                    const note = textOf(r.cells['${column.note}'])
                    return (
                      <Card key={r.rowId}>
                        <Checkbox
                          checked={r.cells['${column.done}'] === true}
                          disabled={!person?.canWrite}
                          onChange={(e) => void tick(r.rowId, e.currentTarget.checked)}
                          hint={[textOf(r.cells['${column.time}']), note].filter(Boolean).join(' · ')}
                        >
                          {textOf(r.cells['${column.item}'])} {place && place !== textOf(r.cells['${column.item}']) ? <Badge>{place}</Badge> : null}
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
}
