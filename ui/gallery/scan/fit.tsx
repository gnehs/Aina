import {
  BarChart,
  Button,
  Card,
  DetailList,
  DetailRow,
  Dialog,
  FilterBar,
  formatNumber,
  Grid,
  LineChart,
  List,
  ListItem,
  Popover,
  Section,
  Tile,
} from '@aina/ui'
import { useState } from 'react'

const long = '清水寺和三年坂、二年坂一路走到八坂神社，傍晚再到祇園找晚餐吃'
const months = [310, 360, 1050, 800, 680, 3120, 570, 630, 1200, 800, 1550, 700].map((n, i) => ({
  月份: `2026-${String(i + 1).padStart(2, '0')}`,
  今年: n,
  去年: 1800 - n / 3,
}))
const kinds = [
  { 類別: '餐飲', 今年: 1280, 去年: 960 },
  { 類別: '交通', 今年: 600, 去年: 780 },
]
const both = ['今年', '去年']

const OneLine = () => (
  <List label="不換行的名稱">
    <ListItem title={<span className="one-line">{long.repeat(3)}</span>} meta="河邊書店" value="$1,280" />
  </List>
)

const Facts = () => (
  <DetailList>
    <DetailRow label="地址">京都市下京區東塩小路町 721 之 1，車站北口出來走三分鐘，郵局後面那一棟的二樓</DetailRow>
    <DetailRow label="早餐券兩張，十點前都能用，可以外帶也可以坐在店裡吃">$1,234,567</DetailRow>
    <DetailRow label="付款">現金</DetailRow>
    <DetailRow label="合計" strong>
      {formatNumber(1_234_567, 'money')}
    </DetailRow>
  </DetailList>
)

/** Where there is little room, or two things stand beside each other: ?look=tool&color=teal#fit */
export function Fit() {
  const [month, setMonth] = useState('2026-06')
  const [kind, setKind] = useState<string | null>('其他')
  return (
    <>
      <Section title="不換行的名稱">
        <OneLine />
        <Dialog trigger={<Button>在對話框裡</Button>} title="不換行的名稱">
          <OneLine />
        </Dialog>
      </Section>
      <Section date="2026-02-28" actions={<Button small>加一筆</Button>}>
        <List label="2 月 28 日">
          <ListItem icon={<Tile color="gray">書</Tile>} title={long} meta="河邊書店" value="$1,280" />
        </List>
      </Section>
      <Grid size="large">
        <Section title="沒有按鈕">
          <List label="沒有按鈕">
            <ListItem title="明信片" value="$60" />
          </List>
        </Section>
        <Section title="有按鈕" actions={<Button>加一筆</Button>}>
          <List label="有按鈕">
            <ListItem title="早餐" value="$95" />
          </List>
        </Section>
      </Grid>
      <Section title="兩組數字和選到的那一條">
        <Grid size="large">
          <BarChart title="每月，兩年" data={months} x="月份" y={both} format="money" />
          <BarChart title="各類，兩年" data={kinds} x="類別" y={both} format="money" />
          <BarChart
            title="每月，選一個"
            data={months}
            x="月份"
            y="今年"
            format="money"
            main={month}
            onPick={setMonth}
          />
          <BarChart title="各類，標一個" data={kinds} x="類別" y="今年" format="money" main="餐飲" />
          <LineChart title="兩年的折線" data={months} x="月份" y={both} format="money" />
        </Grid>
        <Card main>
          <BarChart title="主色塊上選一個" data={months} x="月份" y="今年" format="money" main={month} />
          <BarChart title="主色塊上兩組" data={months} x="月份" y={both} format="money" />
        </Card>
      </Section>
      <Section title="名稱和值">
        <Grid size="large">
          <Card title="訂房">
            <Facts />
          </Card>
        </Grid>
        <Popover trigger={<Button>付款資訊</Button>} title="付款資訊">
          <Facts />
        </Popover>
      </Section>
      <Section title="灰色的分類">
        <FilterBar
          label="灰色的分類"
          options={[
            { value: '書店', color: 'gray' },
            { value: '其他', color: 'gray' },
          ]}
          value={kind}
          onChange={setKind}
        />
      </Section>
    </>
  )
}
