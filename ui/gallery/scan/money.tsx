import {
  Aside,
  BarChart,
  Breakdown,
  formatNumber,
  List,
  ListItem,
  Nav,
  NavItem,
  Page,
  Section,
  SegmentedControl,
  Tile,
} from '@aina/ui'
import { useState } from 'react'

const wan = (n: number) => `${formatNumber(Math.round(n / 1000) / 10)} 萬`
const months = [38, 52, 66, 45, 28, 85, 24, 98, 61, 69, 40].map((n, i) => ({
  月份: `2026-${String(i + 1).padStart(2, '0')}`,
  支出: n * 1000,
}))
const parts = [
  { label: '旅遊', value: 231_000 },
  { label: '餐飲和交通', value: 146_000 },
  { label: '3C', value: 102_000 },
  { label: '保險', value: 67_000 },
  { label: '其他', value: 60_000 },
  { label: '剩下', value: 124_000 },
]
const biggest = [
  { name: '環島火車和住宿', of: '旅', color: 'sky', when: '8 月 14 日，旅遊', cost: '4.2 萬' },
  { name: '筆記型電腦', of: '3', color: 'indigo', when: '6 月 3 日，3C', cost: '3.9 萬' },
  { name: '壽險年繳', of: '保', color: 'olive', when: '3 月 20 日，保險', cost: '2.4 萬' },
] as const
const pages = ['總覽', '收支', '帳戶', '固定扣款', '明細']

/** A year of money, from where it went: ?look=tool&color=green#money */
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
      <Breakdown
        title="今年剩下"
        value={wan(124_000)}
        meta="收入 73 萬，比去年同期多留 3.1 萬"
        parts={parts}
        main="剩下"
        format={wan}
      />
      <BarChart
        title={`${Number(month.slice(5))} 月花了`}
        value={wan(spent)}
        data={months}
        x="月份"
        y="支出"
        format="money"
        main={month}
        onPick={setMonth}
      />
      <Section title="花最多的幾筆">
        <List label="花最多的幾筆">
          {biggest.map((b) => (
            <ListItem
              key={b.name}
              icon={<Tile color={b.color}>{b.of}</Tile>}
              title={b.name}
              meta={b.when}
              value={b.cost}
            />
          ))}
        </List>
      </Section>
      <Aside>
        <Section title="值得看一下">
          <List label="值得看一下">
            <ListItem title="雲端硬碟突然變貴" meta="平常大約 90 元" value="1,200 元" onClick={() => {}} />
            <ListItem title="兩個服務還在扣款" meta="不在訂閱清單裡" value="459 元" onClick={() => {}} />
            <ListItem title="17 筆小額沒分類" meta="應該是搭公車" value="255 元" onClick={() => {}} />
          </List>
        </Section>
      </Aside>
    </Page>
  )
}
