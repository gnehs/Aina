import {
  BarChart,
  Button,
  Card,
  type ColorName,
  Dialog,
  FilterBar,
  formatNumber,
  Grid,
  Image,
  List,
  ListItem,
  LoadMore,
  Section,
  Stack,
  Stat,
  Table,
  Tile,
} from '@aina/ui'
import { useState } from 'react'
import { poster } from './poster'

const long = '清水寺和三年坂、二年坂一路走到八坂神社，傍晚再到祇園找晚餐吃'
const colors: readonly ColorName[] = [
  'red',
  'orange',
  'amber',
  'olive',
  'green',
  'teal',
  'sky',
  'blue',
  'indigo',
  'purple',
  'pink',
  'gray',
]
const minutes = (n: number) => `${Math.floor(n / 60)} 小時 ${n % 60} 分`
const days = Array.from({ length: 90 }, (_, i) => ({
  日期: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
  金額: ((i * 137) % 900) + 100,
}))
const kinds = [
  { 類別: '住宿', 金額: 23_400 },
  { 類別: '餐飲', 金額: 11_250 },
  { 類別: '門票', 金額: 2_300 },
]
const records = Array.from({ length: 80 }, (_, i) => i + 1)
const places = [
  { name: '清水寺', kind: '景點', note: long, cost: 400 },
  { name: '伏見稻荷大社', kind: '景點', note: long, cost: 0 },
  { name: '四條的居酒屋', kind: '晚餐', note: long, cost: 12_800 },
]

/** The parts that make a page easy to scan, with more and longer in them than the four example pages have. */
export function Cases() {
  const [kind, setKind] = useState<string | null>(null)
  const [day, setDay] = useState('2026-03-14')
  const [most, setMost] = useState('餐飲')
  const [shown, setShown] = useState(30)
  return (
    <>
      <Section title="最重要的一個">
        <Grid>
          <Stat main label="走了" value={77} format={minutes} meta="比昨天多" />
          <Stat label="睡了" value={452} format={minutes} change={-31} changeLabel="比上週" />
          <Stat label="花了" value={48_200} format="money" />
          <Stat label="單位在前" value={1200} format={(n) => `NT$ ${formatNumber(n)}`} />
        </Grid>
        <Card main label="接下來" value="18:00" title={long} meta={long} />
        <Card main label="正在播" title="巷口咖啡店" meta="公共頻道">
          <Image src={poster('咖啡店', '#4a2c12')} alt="" ratio="2/3" />
        </Card>
      </Section>
      <Section title="清單">
        <FilterBar
          label="顏色"
          options={colors.slice(0, 4).map((color) => ({ value: color, color, count: 3 }))}
          value={kind}
          onChange={setKind}
        />
        <List label="每種顏色">
          {colors.map((color, i) => (
            <ListItem
              key={color}
              icon={<Tile color={color}>{color[0]?.toUpperCase()}</Tile>}
              title={i === 1 ? long : color}
              meta={i === 2 ? long : '一行小字'}
              value={i === 3 ? '$1,234,567' : `$${i * 45}`}
              current={i === 4}
              actions={i === 5 ? <Button small>改</Button> : undefined}
              onClick={() => setKind(null)}
            />
          ))}
        </List>
      </Section>
      <Section date="2026-02-28">
        <List label="2 月 28 日">
          <ListItem title="別的月份" meta="日期上面寫幾月" value="$95" />
        </List>
      </Section>
      <Section date="2026-02-27" actions={<Button small>加一筆</Button>}>
        <List label="2 月 27 日">
          <ListItem title="右邊有按鈕" value="$102" />
        </List>
      </Section>
      <Section title="按得到的長條">
        <Grid size="large">
          <BarChart
            title={`每天花費：${day}`}
            data={days}
            x="日期"
            y="金額"
            format="money"
            main={day}
            onPick={setDay}
          />
          <BarChart
            title={`各類：${most}`}
            data={kinds}
            x="類別"
            y="金額"
            format="money"
            main={most}
            onPick={setMost}
          />
          <BarChart title="只標出來，不能按" data={kinds} x="類別" y="金額" format="money" main="住宿" />
        </Grid>
      </Section>
      <Section title="有一欄很長的表格">
        <Table
          label="長備註"
          columns={[
            { label: '名稱', cell: (r) => r.name },
            { label: '類別', cell: (r) => r.kind },
            { label: '備註', cell: (r) => r.note.repeat(3) },
            { label: '訂位', cell: () => '訂好了，四個人，晚上七點' },
            { label: '花費', number: true, cell: (r) => formatNumber(r.cost, 'money') },
          ]}
          rows={places}
          rowKey={(r) => r.name}
        />
      </Section>
      <Section title="很長的對話框">
        <Dialog trigger={<Button>全部紀錄</Button>} title="全部紀錄">
          <Stack>
            <List label="紀錄">
              {records.slice(0, shown).map((r) => (
                <ListItem key={r} title={`第 ${r} 筆`} value={`$${r * 10}`} />
              ))}
            </List>
            <LoadMore shown={shown} total={80} onLoadMore={() => setShown((n) => n + 30)} />
          </Stack>
        </Dialog>
      </Section>
    </>
  )
}
