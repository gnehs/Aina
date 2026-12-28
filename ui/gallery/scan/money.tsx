import { BarChart, Card, formatNumber, Grid, Nav, NavItem, Page, Section, SegmentedControl, Stat } from '@aina/ui'
import { useState } from 'react'

const wan = (n: number) => `${formatNumber(Math.round(n / 1000) / 10)} 萬`
const months = [38, 52, 66, 45, 28, 85, 24, 98, 61, 69, 40].map((n, i) => ({
  月份: `2026-${String(i + 1).padStart(2, '0')}`,
  支出: n * 1000,
}))
const kinds = [
  { 分類: '旅遊', 支出: 231_000 },
  { 分類: '餐飲和交通', 支出: 146_000 },
  { 分類: '3C', 支出: 102_000 },
  { 分類: '保險', 支出: 67_000 },
]
const pages = ['總覽', '收支', '帳戶', '固定扣款', '明細']

/** A year of money, from what is left of it: ?look=tool&color=green#money */
export function Money() {
  const [at, setAt] = useState('總覽')
  const [year, setYear] = useState('2026')
  const [month, setMonth] = useState('2026-08')
  const spent = months.find((m) => m.月份 === month)?.支出 ?? 0
  return (
    <Page
      width="wide"
      title={`${year} 年`}
      actions={
        <SegmentedControl
          label="年份"
          value={year}
          onChange={setYear}
          options={['2026', '2025', '2024'].map((y) => ({ value: y, label: y }))}
        />
      }
      nav={
        <Nav label="記帳">
          {pages.map((p) => (
            <NavItem key={p} current={p === at} onClick={() => setAt(p)}>
              {p}
            </NavItem>
          ))}
        </Nav>
      }
    >
      <Grid phoneColumns={2}>
        <Stat main label="今年剩下" value={124_000} format={wan} meta="比去年同期多 3.1 萬" />
        <Stat label="收入" value={730_000} format={wan} meta="平均每月 6.6 萬" />
        <Stat label="支出" value={606_000} format={wan} meta="平均每月 5.5 萬" />
      </Grid>
      <Section title="值得看一下">
        <Grid>
          <Card label="比平常高" title="雲端硬碟這個月突然變貴" value="1,200 元" meta="平常大約 90 元" />
          <Card label="不在訂閱清單裡" title="有兩個服務還在扣款" value="459 元" meta="食譜盒子、每日讀報" />
          <Card label="待分類" title="17 筆小額應該是搭公車" value="255 元" meta="可以一次分到交通" />
        </Grid>
      </Section>
      <Section title="花在哪裡">
        <Grid size="large">
          <BarChart title="旅遊花最多" data={kinds} x="分類" y="支出" format={wan} main="旅遊" />
          <BarChart
            title={`${Number(month.slice(5))} 月花了 ${wan(spent)}`}
            data={months}
            x="月份"
            y="支出"
            format="money"
            main={month}
            onPick={setMonth}
          />
        </Grid>
      </Section>
    </Page>
  )
}
