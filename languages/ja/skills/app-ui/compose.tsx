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

/** 家計簿。主役はお金の行き先。大きい数字と、同じお金を区切った1本の棒を、1つのブロックに入れる。 */
export const Money = () => (
  <Card>
    <Stat main label="4月の支出" value={48200} format="money" meta="半分は宿泊費" />
    <Breakdown
      label="4月のお金の行き先"
      parts={[
        { label: '宿泊費', value: 24100, color: 'indigo' },
        { label: '食費', value: 15300, color: 'orange' },
        { label: '交通費', value: 8800, color: 'teal' },
      ]}
      main="宿泊費"
      format="money"
    />
  </Card>
)

/** 予約。主役はいま来ている人で、メインカラーはここだけ。隣は今日1日の予定で、終わったものは自動で薄くなる。 */
export const Bookings = () => (
  <Grid size="split">
    <Card main>
      <Stat main label="いま" value="14:30 鈴木" meta="カット、担当は佐藤" />
      <Divider />
      <Button variant="primary" wide>
        完了
      </Button>
    </Card>
    <Timeline label="今日" now="14:40">
      <TimelineItem time="13:00" title="田中" meta="カラー" />
      <TimelineItem time="14:30" title="鈴木" meta="カット" />
      <TimelineItem time="16:00" title="高橋" meta="トリートメント" />
    </Timeline>
  </Grid>
)

/** 植物。主役は今日水やりする鉢で、1鉢ずつ大きいブロックにする。大きい数字は置かず、数は見出しに書く。ほかは小さい行にする。 */
export const Plants = ({ photo }: { photo: string }) => (
  <Stack>
    <Section title="今日水やりする2鉢">
      <Grid phoneColumns={2}>
        {['モンステラ', 'ミント'].map((name) => (
          <Card key={name} title={name} meta="窓辺">
            <Image src={photo} alt={name} ratio="1" />
            <Button wide>水やりした</Button>
          </Card>
        ))}
      </Grid>
    </Section>
    <Section title="このあと">
      <List label="このあと">
        <ListItem icon={<Sprout />} title="サンスベリア" meta="机" value="3日後" />
      </List>
    </Section>
  </Stack>
)

/** 本。主役は読んでいる本の表紙で、左を狭く、右を広くする。ほかの本は表紙だけを、ブロックに入れず背景に直接並べる。 */
export const Books = ({ cover, others }: { cover: string; others: { name: string; cover: string }[] }) => (
  <Stack>
    <Grid size="split" phoneColumns={2}>
      <Image src={cover} alt="読んでいる本" ratio="2/3" />
      <Card>
        <Stat main label="ここまで" value="第7章" />
        <Progress label="海辺の本屋" value={58} />
      </Card>
    </Grid>
    <Section title="読みたい本">
      <Grid phoneColumns={3}>
        {others.map((b) => (
          <Image key={b.name} src={b.cover} alt={b.name} ratio="2/3" />
        ))}
      </Grid>
    </Section>
  </Stack>
)
