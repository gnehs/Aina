import {
  Aside,
  Avatar,
  Badge,
  Button,
  Detail,
  DetailList,
  DetailRow,
  Dialog,
  DialogClose,
  EmptyState,
  Field,
  FilterBar,
  formatNumber,
  Grid,
  Inline,
  Input,
  List,
  ListItem,
  Page,
  Progress,
  Section,
  Stat,
  Table,
  Timeline,
  TimelineItem,
} from '@aina/ui'
import { Plus } from 'lucide-react'
import { useState } from 'react'

const spent = [
  { id: 'a', day: '4 月 1 日', name: '町家旅館', kind: '住宿', paid: '小安', cost: 18200 },
  { id: 'b', day: '4 月 1 日', name: '機場特急', kind: '交通', paid: '阿哲', cost: 2900 },
  { id: 'c', day: '4 月 2 日', name: '烏龍麵', kind: '餐飲', paid: '小美', cost: 1200 },
  { id: 'd', day: '4 月 2 日', name: '鐵道博物館門票', kind: '門票', paid: '小安', cost: 1500 },
]
const money = (n: number) => formatNumber(n, 'money')

/**
 * What only a look shows, or what came with it (docs/decisions/83): the head of a page, what stands beside it, a
 * table that opens its rows, and a day drawn to scale. The address says which look: ?look=tool&color=teal#looks.
 */
export function Looks() {
  const [kind, setKind] = useState<string | null>(null)
  const [at, setAt] = useState<string | null>(null)
  const [second, setSecond] = useState(false)
  const row = spent.find((s) => s.id === at)
  if (second)
    return (
      <Page
        title="伏見稻荷大社"
        description="4 月 2 日 08:30"
        back={{ label: '京都旅行', onClick: () => setSecond(false) }}
      >
        <Section title="訂好的">
          <DetailList>
            <DetailRow label="門票">不用</DetailRow>
            <DetailRow label="合計" strong>
              {money(0)}
            </DetailRow>
          </DetailList>
        </Section>
      </Page>
    )
  return (
    <Page
      width="wide"
      title="京都旅行"
      description="4 月 1 日到 5 日，四個人"
      actions={
        <Dialog
          trigger={
            <Button variant="primary">
              <Plus />
              記一筆
            </Button>
          }
          title="記一筆花費"
        >
          <Inline end>
            <DialogClose>取消</DialogClose>
            <Button variant="primary">加入</Button>
          </Inline>
        </Dialog>
      }
    >
      <Grid phoneColumns={2}>
        <Stat label="花了" value={23800} format="money" change={1200} changeLabel="比預算" better="down" />
        <Stat label="還剩" value={3} format={(n) => `${n} 天`} />
      </Grid>
      <Section title="花費">
        <FilterBar label="類別" data={spent} column="kind" value={kind} onChange={setKind} />
        <Table
          label="花費"
          rows={spent.filter((s) => !kind || s.kind === kind)}
          rowKey={(s) => s.id}
          onRowClick={(s) => setAt(s.id)}
          current={at}
          group={(s) => s.day}
          groupTotal={(all) => money(all.reduce((sum, s) => sum + s.cost, 0))}
          empty={<EmptyState title="還沒有花費" />}
          columns={[
            { label: '名稱', cell: (s) => s.name },
            { label: '類別', cell: (s) => s.kind },
            { label: '誰付的', cell: (s) => s.paid },
            { label: '金額', number: true, cell: (s) => money(s.cost) },
          ]}
        />
      </Section>
      <Aside>
        {row ? (
          <Detail title={row.name} description={row.day} onClose={() => setAt(null)}>
            <DetailList>
              <DetailRow label="類別">{row.kind}</DetailRow>
              <DetailRow label="誰付的">{row.paid}</DetailRow>
              <DetailRow label="金額" strong>
                {money(row.cost)}
              </DetailRow>
            </DetailList>
            <Field label="備註">
              <Input />
            </Field>
          </Detail>
        ) : null}
        <Section title="要給小安">
          <List label="要給小安">
            <ListItem
              icon={<Avatar name="阿哲" />}
              title={money(3050)}
              actions={<Badge tone="success">給過了</Badge>}
            />
            <ListItem icon={<Avatar name="小美" />} title={money(4750)} actions={<Button small>給了</Button>} />
          </List>
          <Progress label="預算" value={82} />
        </Section>
      </Aside>
      <Section title="今天">
        <Timeline label="今天" now="10:20">
          <TimelineItem time="07:20" until="08:10" title="吃早餐" meta="車站對面的咖啡店" />
          <TimelineItem time="08:30" until="10:30" title="伏見稻荷大社" onClick={() => setSecond(true)} />
          <TimelineItem time="12:30" title="烏龍麵" meta="不能訂位" />
        </Timeline>
      </Section>
    </Page>
  )
}
