import {
  Avatar,
  Badge,
  BarChart,
  Breakdown,
  Button,
  Card,
  DetailList,
  DetailRow,
  Divider,
  Grid,
  Inline,
  LineChart,
  List,
  ListItem,
  Progress,
  Section,
  Stack,
  Stat,
  Tile,
} from '@aina/ui'

const months = [31, 36, 105, 80, 68, 112, 57].map((n, i) => ({ 月份: `2026-0${i + 1}`, 金額: n * 100 }))
const kinds = [
  { 類別: '住宿', 金額: 23_400 },
  { 類別: '餐飲', 金額: 11_250 },
]
const parts = [
  { label: '住宿', value: 42 },
  { label: '交通', value: 25 },
  { label: '門票', value: 13 },
  { label: '剩下', value: 20 },
]

/** Every part once, as it stands on what it is put in. */
function Every() {
  return (
    <>
      <Stat main label="大數字" value="18:00 晚餐" meta="一行小字" />
      <Grid size="split">
        <Stat label="小一級" value={48_200} format="money" change={-3200} changeLabel="比預算" better="down" />
        <DetailList>
          <DetailRow label="訂位">4 人</DetailRow>
          <DetailRow label="合計" strong>
            $860
          </DetailRow>
        </DetailList>
      </Grid>
      <Divider />
      <List label="清單">
        <ListItem icon={<Tile color="teal">超</Tile>} title="一列" meta="小字" value="$45" onClick={() => {}} />
        <ListItem
          icon={<Avatar name="小美" />}
          title="正在看的"
          meta="小字"
          current
          actions={<Badge tone="warning">待確認</Badge>}
          onClick={() => {}}
        />
      </List>
      <Breakdown label="分到哪裡" parts={parts} main="剩下" format="percent" />
      <Progress label="進度" value={60} detail="6 / 10" />
      <Grid size="large">
        <BarChart title="每個月" data={months} x="月份" y="金額" format="money" main="2026-06" onPick={() => {}} />
        <LineChart title="變化" data={months} x="月份" y="金額" format="money" />
        <BarChart title="各類" data={kinds} x="類別" y="金額" format="money" main="住宿" />
      </Grid>
      <Inline>
        <Badge>中性</Badge>
        <Badge tone="success">完成</Badge>
        <Badge tone="danger">過期</Badge>
        <Button variant="primary">主要</Button>
        <Button>一般</Button>
        <Button variant="ghost">安靜</Button>
      </Inline>
    </>
  )
}

/** The parts on each ground they may stand on: a white card, the main card, and the page. */
export function Parts() {
  return (
    <>
      <Section title="放進白色塊">
        <Card>
          <Every />
        </Card>
      </Section>
      <Section title="放進主色塊">
        <Card main>
          <Every />
        </Card>
      </Section>
      <Section title="直接放在底色上">
        <Stack>
          <Every />
        </Stack>
      </Section>
    </>
  )
}
