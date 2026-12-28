import { sql, useRows, watch } from '@aina/sdk'
import { BarChart, formatNumber, Grid, LineChart, Notice, Page, Progress, Section, Stack, Stat } from '@aina/ui'
import { useEffect, useState } from 'react'

const expenses = 'nd_花費' // 欄位：名稱、日期、類別、金額
const budgets = 'nd_預算' // 欄位：類別、金額

type Answer = Awaited<ReturnType<typeof sql>>
const amount = (value: unknown) => (typeof value === 'number' ? value : 0)

export function Budget() {
  const plan = useRows(budgets)
  // 花費可能有好幾千筆，所以由 SQL 加總，不讀出每一列自己加。
  const [spent, setSpent] = useState<Answer | null>(null)
  const [daily, setDaily] = useState<Answer | null>(null)
  const [error, setError] = useState<Error | null>(null)
  useEffect(() => {
    const load = () => {
      sql('SELECT 類別, SUM(金額) AS 金額, COUNT(*) AS 筆數 FROM 花費 GROUP BY 類別 ORDER BY 金額 DESC').then(
        setSpent,
        setError,
      )
      sql('SELECT 日期, SUM(金額) AS 金額 FROM 花費 GROUP BY 日期').then(setDaily, setError)
    }
    load()
    return watch([expenses], load)
  }, [])

  const kinds = spent?.rows ?? []
  const total = kinds.reduce((sum, [, money]) => sum + amount(money), 0)
  const allowed = plan.data?.rows.reduce((sum, r) => sum + amount(r.cells.金額), 0) ?? 0
  const spentOn = (kind: unknown) => amount(kinds.find(([name]) => name === kind)?.[1])
  const problem = error ?? plan.error

  return (
    <Page title="旅行預算" width="wide">
      <Stack>
        {problem ? <Notice tone="danger">{problem.message}</Notice> : null}
        <Stat main label="還能花" value={plan.data && spent && allowed - total} format="money" />
        <Grid phoneColumns={2}>
          <Stat label="總花費" value={spent && total} format="money" />
          <Stat label="筆數" value={spent && kinds.reduce((sum, [, , count]) => sum + amount(count), 0)} />
        </Grid>
        <Grid size="large">
          <BarChart title="各類花費" data={spent} x="類別" y="金額" format="money" />
          <LineChart title="每天花費" data={daily} x="日期" y="金額" format="money" />
        </Grid>
        <Section title="各類預算">
          <Stack>
            {plan.data?.rows.map((r) => {
              const kind = String(r.cells.類別)
              const limit = amount(r.cells.金額)
              const used = spentOn(kind)
              return (
                <Progress
                  key={r.rowId}
                  label={kind}
                  value={limit ? (used / limit) * 100 : 0}
                  detail={`${formatNumber(used, 'money')} / ${formatNumber(limit, 'money')}`}
                />
              )
            })}
          </Stack>
        </Section>
      </Stack>
    </Page>
  )
}
