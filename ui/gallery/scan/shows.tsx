import { Badge, Button, Card, Grid, Image, Page, Section, SegmentedControl, Timeline, TimelineItem } from '@aina/ui'
import { useState } from 'react'
import { poster } from './poster'

const coming = [
  { on: '2027-01-14', name: '海線末班車 第二季', short: '海線', color: '#7c2d12', where: '島嶼影音', left: '再 17 天' },
  { on: '2027-01-24', name: '夜市偵探社', short: '夜市', color: '#365314', where: '公共頻道', left: '再 27 天' },
  {
    on: '2027-01-27',
    name: '平行月台：最後一站',
    short: '月台',
    color: '#1e3a5f',
    where: '島嶼影音',
    left: '再 30 天',
  },
]
const unknown = [
  { name: '基隆雨季 第四季', short: '雨季', color: '#1f2937', state: '已續訂' },
  { name: '山裡的郵局', short: '郵局', color: '#a16207', state: '拍攝中' },
  { name: '霓虹樂園', short: '霓虹', color: '#701a55', state: '2027 年' },
]

/** What is on, what comes and what has no date yet: ?look=tool&color=amber#shows */
export function Shows() {
  const [list, setList] = useState<'want' | 'seen'>('want')
  return (
    <Page title="追劇清單" actions={<Button variant="primary">幫我挑一部</Button>}>
      <SegmentedControl
        label="清單"
        value={list}
        onChange={setList}
        options={[
          { value: 'want', label: '想看 7' },
          { value: 'seen', label: '看過 15' },
        ]}
      />
      <Section title="正在播">
        <Card main label="12 月 25 日起" title="巷口咖啡店" meta="公共頻道，播到 2 月 7 日">
          <Image src={poster('咖啡店', '#4b2e12')} alt="" ratio="2/3" />
        </Card>
      </Section>
      <Section title="快上線了">
        <Timeline label="快上線了">
          {coming.map((s) => (
            <TimelineItem
              key={s.name}
              time={s.on}
              icon={<Image src={poster(s.short, s.color)} alt="" ratio="2/3" />}
              title={s.name}
              meta={s.where}
            >
              <Badge tone="accent">{s.left}</Badge>
            </TimelineItem>
          ))}
        </Timeline>
      </Section>
      <Section title="日期還沒定">
        <Grid phoneColumns={3}>
          {unknown.map((s) => (
            <Card key={s.name} title={s.name} meta={s.state}>
              <Image src={poster(s.short, s.color)} alt="" ratio="2/3" />
            </Card>
          ))}
        </Grid>
      </Section>
    </Page>
  )
}
