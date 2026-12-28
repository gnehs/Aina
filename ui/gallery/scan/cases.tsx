import {
  Avatar,
  Badge,
  BarChart,
  Breakdown,
  Button,
  Card,
  type ColorName,
  Dialog,
  FilterBar,
  formatNumber,
  Grid,
  IconButton,
  List,
  ListItem,
  LoadMore,
  Section,
  Stack,
  Stat,
  Table,
  Tile,
  Timeline,
  TimelineItem,
} from '@aina/ui'
import { X } from 'lucide-react'
import { useState } from 'react'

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
const records = Array.from({ length: 500 }, (_, i) => i + 1)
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
          <Stat label="字在前面" value="第 7 章" />
          <Stat label="單位在前" value={1200} format={(n) => `NT$ ${formatNumber(n)}`} />
        </Grid>
        <Card main title={long} meta={long}>
          <Stat main label="接下來" value="18:00" />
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
      <Section title="一列有標籤和按鈕">
        <List label="預約">
          {['林小雨', long, 'Maximilian-Alexander Featherstonehaugh'].map((name, i) => (
            <ListItem
              key={name}
              icon={<Avatar name={name} small={i === 0} />}
              title={name}
              meta="護髮，阿哲"
              value={i < 2 ? '10:00' : undefined}
              actions={
                <>
                  <Badge tone="warning">待確認</Badge>
                  <IconButton label="取消">
                    <X />
                  </IconButton>
                </>
              }
            />
          ))}
          {['2 樓之 2', long].map((name) => (
            <ListItem
              key={`${name} 按鈕`}
              icon={<Tile color="teal">郵</Tile>}
              title={name}
              meta="林小雨・郵局"
              value="B 架 14"
              actions={
                <>
                  <Badge tone="warning">超過一週</Badge>
                  <Button small>領走了</Button>
                </>
              }
            />
          ))}
          <ListItem icon={<Avatar name="小美" />} title="小美" value="$860" actions={<Button small>改</Button>} />
          <ListItem icon={<Avatar name="小博" />} title="小博" meta="只有按鈕" value="14:30" />
        </List>
      </Section>
      <Section title="一天的時間">
        <Timeline label="一天的時間" now="18:30">
          <TimelineItem time="09:00" until="09:40" title="搭巴士去水族館" />
          <TimelineItem time="11:11" title={long} meta={long} />
          <TimelineItem time="18:00" until="20:30" title="晚餐" meta="車站拉麵街" />
          <TimelineItem time="20:30" title="看夜景" actions={<Button small>改</Button>} />
          <TimelineItem time="23:40" until="00:20" title="搭末班車回旅館" meta="兩站" />
        </Timeline>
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
      <Section title="同一類到處同色">
        <FilterBar
          label="全部的顏色"
          options={colors.map((color) => ({ value: color, color }))}
          value={null}
          onChange={() => {}}
        />
        <Breakdown label="全部的顏色" parts={colors.map((color) => ({ label: color, color, value: 1 }))} main="green" />
      </Section>
      <Section title="很多、很少和沒有">
        <Grid size="large">
          <Breakdown label="一份" parts={[{ label: '剩下', value: 1_234_567 }]} main="剩下" format="money" />
          <Breakdown
            label="有零和很長的名稱"
            parts={[
              { label: long, value: 1_234_567 },
              { label: '沒花到', value: 0 },
              { label: '零頭', value: 45 },
              { label: '剩下', value: 900_000 },
            ]}
            main="剩下"
            format="money"
          />
          <Breakdown label="全部是零" parts={kinds.map((k) => ({ label: k.類別, value: 0 }))} />
          <BarChart title="還沒有資料" data={[]} x="類別" y="金額" main="住宿" />
          <BarChart title="只有一條" data={kinds.slice(0, 1)} x="類別" y="金額" format="money" main="住宿" />
        </Grid>
        <Grid size="split">
          <Stat label="很大的數字" value={1_234_567} format="money" change={-1_234_567} changeLabel="比上個月" />
          <Stat label="還沒有數字" value={null} />
        </Grid>
        <Card main>
          <Stat main label="很長的一段" value={`18:00 ${long}`} />
          <Grid phoneColumns={3}>
            <Stat label="合計" value={1_234_567} format="money" />
            <Stat label="代號" value="K-27" />
            <Stat label="最後點餐" value="20:30" />
          </Grid>
        </Card>
        <List label="還沒有紀錄">{[]}</List>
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
            <LoadMore shown={shown} total={records.length} onLoadMore={() => setShown((n) => n + 30)} />
          </Stack>
        </Dialog>
      </Section>
    </>
  )
}
