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

/** 記帳。主角是錢的去向：一個大數字，和把它切成幾段的一長條，在同一塊裡。 */
export const Money = () => (
  <Card>
    <Stat main label="四月花了" value={48200} format="money" meta="住宿就佔了一半" />
    <Breakdown
      label="四月的錢花在哪"
      parts={[
        { label: '住宿', value: 24100, color: 'indigo' },
        { label: '餐飲', value: 15300, color: 'orange' },
        { label: '交通', value: 8800, color: 'teal' },
      ]}
      main="住宿"
      format="money"
    />
  </Card>
)

/** 預約。主角是現在這一位，只有它是主色。旁邊是今天整天的時間表，過去的會自己變淡。 */
export const Bookings = () => (
  <Grid size="split">
    <Card main>
      <Stat main label="現在" value="14:30 小美" meta="剪髮，設計師小波" />
      <Divider />
      <Button variant="primary" wide>
        完成
      </Button>
    </Card>
    <Timeline label="今天" now="14:40">
      <TimelineItem time="13:00" title="阿明" meta="染髮" />
      <TimelineItem time="14:30" title="小美" meta="剪髮" />
      <TimelineItem time="16:00" title="小安" meta="護髮" />
    </Timeline>
  </Grid>
)

/** 植物。主角是今天要澆的那幾盆，直接放大，一盆一塊。沒有大數字，盆數寫在標題。其他的是小小一列。 */
export const Plants = ({ photo }: { photo: string }) => (
  <Stack>
    <Section title="今天要澆 2 盆">
      <Grid phoneColumns={2}>
        {['龜背芋', '薄荷'].map((name) => (
          <Card key={name} title={name} meta="窗邊">
            <Image src={photo} alt={name} ratio="1" />
            <Button wide>澆了</Button>
          </Card>
        ))}
      </Grid>
    </Section>
    <Section title="之後">
      <List label="之後">
        <ListItem icon={<Sprout />} title="虎尾蘭" meta="書桌" value="3 天後" />
      </List>
    </Section>
  </Stack>
)

/** 書單。主角是正在讀的那本的封面，左窄右寬。其他的書只有封面，直接排在底色上，不包成塊。 */
export const Books = ({ cover, others }: { cover: string; others: { name: string; cover: string }[] }) => (
  <Stack>
    <Grid size="split" phoneColumns={2}>
      <Image src={cover} alt="正在讀的書" ratio="2/3" />
      <Card>
        <Stat main label="讀到" value="第 7 章" />
        <Progress label="海邊的書店" value={58} />
      </Card>
    </Grid>
    <Section title="想讀">
      <Grid phoneColumns={3}>
        {others.map((b) => (
          <Image key={b.name} src={b.cover} alt={b.name} ratio="2/3" />
        ))}
      </Grid>
    </Section>
  </Stack>
)
