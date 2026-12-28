import { sql, useRows, watch } from '@aina/sdk'
import { BarChart, formatNumber, Grid, LineChart, Notice, Page, Progress, Section, Stack, Stat } from '@aina/ui'
import { useEffect, useState } from 'react'

const expenses = 'nd_expenses' // Columns: Name, Date, Category, Amount
const budgets = 'nd_budget' // Columns: Category, Amount

type Answer = Awaited<ReturnType<typeof sql>>
const amount = (value: unknown) => (typeof value === 'number' ? value : 0)

export function Budget() {
  const plan = useRows(budgets)
  // There can be thousands of expenses, so SQL adds them up. Don’t read every row and add them up here.
  const [spent, setSpent] = useState<Answer | null>(null)
  const [daily, setDaily] = useState<Answer | null>(null)
  const [error, setError] = useState<Error | null>(null)
  useEffect(() => {
    const load = () => {
      sql(
        'SELECT Category, SUM(Amount) AS Total, COUNT(*) AS Entries FROM Expenses GROUP BY Category ORDER BY Total DESC',
      ).then(setSpent, setError)
      sql('SELECT Date, SUM(Amount) AS Total FROM Expenses GROUP BY Date').then(setDaily, setError)
    }
    load()
    return watch([expenses], load)
  }, [])

  const kinds = spent?.rows ?? []
  const total = kinds.reduce((sum, [, money]) => sum + amount(money), 0)
  const allowed = plan.data?.rows.reduce((sum, r) => sum + amount(r.cells.Amount), 0) ?? 0
  const spentOn = (kind: unknown) => amount(kinds.find(([name]) => name === kind)?.[1])
  const problem = error ?? plan.error

  return (
    <Page title="Trip budget" width="wide">
      <Stack>
        {problem ? <Notice tone="danger">{problem.message}</Notice> : null}
        <Stat main label="Left to spend" value={plan.data && spent && allowed - total} format="money" />
        <Grid phoneColumns={2}>
          <Stat label="Total spent" value={spent && total} format="money" />
          <Stat label="Expenses" value={spent && kinds.reduce((sum, [, , count]) => sum + amount(count), 0)} />
        </Grid>
        <Grid size="large">
          <BarChart title="Expenses by category" data={spent} x="Category" y="Total" format="money" />
          <LineChart title="Expenses by day" data={daily} x="Date" y="Total" format="money" />
        </Grid>
        <Section title="Budget by category">
          <Stack>
            {plan.data?.rows.map((r) => {
              const kind = String(r.cells.Category)
              const limit = amount(r.cells.Amount)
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
