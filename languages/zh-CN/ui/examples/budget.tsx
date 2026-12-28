import { sql, useRows, watch } from '@aina/sdk'
import { BarChart, formatNumber, Grid, LineChart, Notice, Page, Progress, Section, Stack, Stat } from '@aina/ui'
import { useEffect, useState } from 'react'

const expenses = 'nd_花费' // 字段：名称、日期、类别、金额
const budgets = 'nd_预算' // 字段：类别、金额

type Answer = Awaited<ReturnType<typeof sql>>
const amount = (value: unknown) => (typeof value === 'number' ? value : 0)

export function Budget() {
  const plan = useRows(budgets)
  // 花费可能有好几千条，所以由 SQL 合计，不读出每一行自己加。
  const [spent, setSpent] = useState<Answer | null>(null)
  const [daily, setDaily] = useState<Answer | null>(null)
  const [error, setError] = useState<Error | null>(null)
  useEffect(() => {
    const load = () => {
      sql('SELECT 类别, SUM(金额) AS 金额, COUNT(*) AS 条数 FROM 花费 GROUP BY 类别 ORDER BY 金额 DESC').then(
        setSpent,
        setError,
      )
      sql('SELECT 日期, SUM(金额) AS 金额 FROM 花费 GROUP BY 日期').then(setDaily, setError)
    }
    load()
    return watch([expenses], load)
  }, [])

  const kinds = spent?.rows ?? []
  const total = kinds.reduce((sum, [, money]) => sum + amount(money), 0)
  const allowed = plan.data?.rows.reduce((sum, r) => sum + amount(r.cells.金额), 0) ?? 0
  const spentOn = (kind: unknown) => amount(kinds.find(([name]) => name === kind)?.[1])
  const problem = error ?? plan.error

  return (
    <Page title="旅行预算" width="wide">
      <Stack>
        {problem ? <Notice tone="danger">{problem.message}</Notice> : null}
        <Stat main label="还能花" value={plan.data && spent && allowed - total} format="money" />
        <Grid phoneColumns={2}>
          <Stat label="总花费" value={spent && total} format="money" />
          <Stat label="条数" value={spent && kinds.reduce((sum, [, , count]) => sum + amount(count), 0)} />
        </Grid>
        <Grid size="large">
          <BarChart title="各类花费" data={spent} x="类别" y="金额" format="money" />
          <LineChart title="每天花费" data={daily} x="日期" y="金额" format="money" />
        </Grid>
        <Section title="各类预算">
          <Stack>
            {plan.data?.rows.map((r) => {
              const kind = String(r.cells.类别)
              const limit = amount(r.cells.金额)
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
