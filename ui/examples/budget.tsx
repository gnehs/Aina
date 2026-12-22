import { sql, useRows, watch } from '@aina/sdk'
import {
  BarChart,
  type ChartData,
  formatNumber,
  Grid,
  LineChart,
  Notice,
  Page,
  Progress,
  Section,
  Stack,
  Stat,
} from '@aina/ui'
import { useEffect, useState } from 'react'

const expenses = 'nd_花費' // 欄位：名稱、日期、類別、金額
const budgets = 'nd_預算' // 欄位：類別、金額

const amount = (value: unknown) => (typeof value === 'number' ? value : 0)

export function Budget() {
  const spent = useRows(expenses, { limit: 500 })
  const plan = useRows(budgets)
  const [daily, setDaily] = useState<ChartData>(null)
  useEffect(() => {
    const load = () =>
      void sql('SELECT 日期, SUM(金額) AS 金額 FROM 花費 GROUP BY 日期').then(setDaily, () => setDaily([]))
    load()
    return watch([expenses], load)
  }, [])

  const rows = spent.data?.rows ?? []
  const total = rows.reduce((sum, r) => sum + amount(r.cells.金額), 0)
  const allowed = plan.data?.rows.reduce((sum, r) => sum + amount(r.cells.金額), 0) ?? 0
  const spentOn = (kind: unknown) =>
    rows.filter((r) => r.cells.類別 === kind).reduce((sum, r) => sum + amount(r.cells.金額), 0)
  const problem = spent.error ?? plan.error

  return (
    <Page title="旅行預算" width="wide">
      <Stack>
        {problem ? <Notice tone="danger">{problem.message}</Notice> : null}
        <Grid>
          <Stat label="總花費" value={spent.data && total} format="money" />
          <Stat label="還能花" value={plan.data && spent.data && allowed - total} format="money" />
          <Stat label="筆數" value={spent.data?.total} />
        </Grid>
        <Grid size="large">
          <BarChart title="各類花費" data={spent.data} x="類別" y="金額" format="money" />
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
