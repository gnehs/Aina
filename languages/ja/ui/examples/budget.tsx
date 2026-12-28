import { sql, useRows, watch } from '@aina/sdk'
import { BarChart, formatNumber, Grid, LineChart, Notice, Page, Progress, Section, Stack, Stat } from '@aina/ui'
import { useEffect, useState } from 'react'

const expenses = 'nd_支出' // 列：名前、日付、カテゴリ、金額
const budgets = 'nd_予算' // 列：カテゴリ、金額

type Answer = Awaited<ReturnType<typeof sql>>
const amount = (value: unknown) => (typeof value === 'number' ? value : 0)

export function Budget() {
  const plan = useRows(budgets)
  // 支出は何千件にもなることがあるので、合計はSQLで出す。全部の行を読み取って自分で足さない。
  const [spent, setSpent] = useState<Answer | null>(null)
  const [daily, setDaily] = useState<Answer | null>(null)
  const [error, setError] = useState<Error | null>(null)
  useEffect(() => {
    const load = () => {
      sql('SELECT カテゴリ, SUM(金額) AS 合計, COUNT(*) AS 件数 FROM 支出 GROUP BY カテゴリ ORDER BY 合計 DESC').then(
        setSpent,
        setError,
      )
      sql('SELECT 日付, SUM(金額) AS 合計 FROM 支出 GROUP BY 日付').then(setDaily, setError)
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
    <Page title="旅行の予算" width="wide">
      <Stack>
        {problem ? <Notice tone="danger">{problem.message}</Notice> : null}
        <Stat main label="残り" value={plan.data && spent && allowed - total} format="money" />
        <Grid phoneColumns={2}>
          <Stat label="支出合計" value={spent && total} format="money" />
          <Stat label="件数" value={spent && kinds.reduce((sum, [, , count]) => sum + amount(count), 0)} />
        </Grid>
        <Grid size="large">
          <BarChart title="カテゴリ別の支出" data={spent} x="カテゴリ" y="合計" format="money" />
          <LineChart title="毎日の支出" data={daily} x="日付" y="合計" format="money" />
        </Grid>
        <Section title="カテゴリ別の予算">
          <Stack>
            {plan.data?.rows.map((r) => {
              const kind = String(r.cells.カテゴリ)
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
