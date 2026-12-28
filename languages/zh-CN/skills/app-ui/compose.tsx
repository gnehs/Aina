import {
  Breakdown,
  Button,
  Card,
  Divider,
  Grid,
  Image,
  List,
  ListItem,
  Progress,
  Section,
  Stack,
  Stat,
  Timeline,
  TimelineItem,
} from '@aina/ui'
import { Sprout } from 'lucide-react'

/** 记账。主角是钱的去向：一个大数字，和把它切成几段的一长条，在同一块里。 */
export const Money = () => (
  <Card>
    <Stat main label="四月花了" value={48200} format="money" meta="住宿就占了一半" />
    <Breakdown
      label="四月的钱花在哪"
      parts={[
        { label: '住宿', value: 24100, color: 'indigo' },
        { label: '餐饮', value: 15300, color: 'orange' },
        { label: '交通', value: 8800, color: 'teal' },
      ]}
      main="住宿"
      format="money"
    />
  </Card>
)

/** 预约。主角是现在这一位，只有它是主色。旁边是今天整天的时间表，过去的会自己变淡。 */
export const Bookings = () => (
  <Grid size="split">
    <Card main>
      <Stat main label="现在" value="14:30 小美" meta="剪发，设计师小波" />
      <Divider />
      <Button variant="primary" wide>
        完成
      </Button>
    </Card>
    <Timeline label="今天" now="14:40">
      <TimelineItem time="13:00" title="阿明" meta="染发" />
      <TimelineItem time="14:30" title="小美" meta="剪发" />
      <TimelineItem time="16:00" title="小安" meta="护发" />
    </Timeline>
  </Grid>
)

/** 植物。主角是今天要浇的那几盆，直接放大，一盆一块。没有大数字，盆数写在标题。其他的是小小一行。 */
export const Plants = ({ photo }: { photo: string }) => (
  <Stack>
    <Section title="今天要浇 2 盆">
      <Grid phoneColumns={2}>
        {['龟背芋', '薄荷'].map((name) => (
          <Card key={name} title={name} meta="窗边">
            <Image src={photo} alt={name} ratio="1" />
            <Button wide>浇了</Button>
          </Card>
        ))}
      </Grid>
    </Section>
    <Section title="之后">
      <List label="之后">
        <ListItem icon={<Sprout />} title="虎尾兰" meta="书桌" value="3 天后" />
      </List>
    </Section>
  </Stack>
)

/** 书单。主角是正在读的那本的封面，左窄右宽。其他的书只有封面，直接排在底色上，不包成块。 */
export const Books = ({ cover, others }: { cover: string; others: { name: string; cover: string }[] }) => (
  <Stack>
    <Grid size="split" phoneColumns={2}>
      <Image src={cover} alt="正在读的书" ratio="2/3" />
      <Card>
        <Stat main label="读到" value="第 7 章" />
        <Progress label="海边的书店" value={58} />
      </Card>
    </Grid>
    <Section title="想读">
      <Grid phoneColumns={3}>
        {others.map((b) => (
          <Image key={b.name} src={b.cover} alt={b.name} ratio="2/3" />
        ))}
      </Grid>
    </Section>
  </Stack>
)
