import {
  Aside,
  Badge,
  Button,
  ButtonLink,
  Card,
  DateBar,
  DetailList,
  DetailRow,
  Divider,
  Grid,
  List,
  ListItem,
  Page,
  Section,
  Stat,
  Timeline,
  TimelineItem,
} from '@aina/ui'
import { useState } from 'react'

const days = ['2026-04-01', '2026-04-02', '2026-04-03', '2026-04-04', '2026-04-05']

/** One day of a trip, from what comes next: ?look=tool&color=teal#trip */
export function Trip() {
  const [day, setDay] = useState('2026-04-03')
  return (
    <Page title="京都車站">
      <DateBar label="日期" dates={days} value={day} onChange={setDay} />
      <Card main>
        <Grid size="large">
          <Stat main label="接下來" value="18:00 車站拉麵街" meta="晚餐，17:50 出門，走路 8 分鐘" />
          <DetailList>
            <DetailRow label="訂位">4 人</DetailRow>
            <DetailRow label="代號">K-27</DetailRow>
            <DetailRow label="最後點餐">20:30</DetailRow>
          </DetailList>
        </Grid>
        <Divider />
        <ButtonLink variant="primary" href="#map">
          打開地圖
        </ButtonLink>
      </Card>
      <Section title="今天">
        <Timeline label="今天" now="12:40">
          <TimelineItem time="09:00" until="09:40" title="搭巴士去水族館" />
          <TimelineItem time="12:00" until="15:00" title="京都水族館" meta="先看企鵝，再看海豚表演" />
          <TimelineItem time="18:00" title="晚餐" actions={<Badge tone="accent">接下來</Badge>} />
          <TimelineItem time="20:30" title="車站大樓看夜景" meta="天台開到 23:00" />
        </Timeline>
      </Section>
      <Aside>
        <Section title="今晚住">
          <List label="今晚住">
            <ListItem title="八條口旅店" meta="15:00 後可以入住" actions={<Button>地圖</Button>} />
            <ListItem title="退房" meta="後天早上，行李可以寄放" value="11:00" />
          </List>
        </Section>
      </Aside>
    </Page>
  )
}
