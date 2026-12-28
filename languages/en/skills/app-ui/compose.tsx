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

/** Expenses. The main thing is where the money went: one large number, and the same money as one bar in parts, in one block. */
export const Money = () => (
  <Card>
    <Stat main label="Spent in April" value={48200} format="money" meta="Half of it was lodging" />
    <Breakdown
      label="Where April’s money went"
      parts={[
        { label: 'Lodging', value: 24100, color: 'indigo' },
        { label: 'Food', value: 15300, color: 'orange' },
        { label: 'Transport', value: 8800, color: 'teal' },
      ]}
      main="Lodging"
      format="money"
    />
  </Card>
)

/** Bookings. The main thing is the person who’s here now, the only block in the main color. Beside it is the whole day, where what’s over fades by itself. */
export const Bookings = () => (
  <Grid size="split">
    <Card main>
      <Stat main label="Now" value="14:30 Mia" meta="Haircut with Leo" />
      <Divider />
      <Button variant="primary" wide>
        Done
      </Button>
    </Card>
    <Timeline label="Today" now="14:40">
      <TimelineItem time="13:00" title="Noah" meta="Color" />
      <TimelineItem time="14:30" title="Mia" meta="Haircut" />
      <TimelineItem time="16:00" title="Emma" meta="Treatment" />
    </Timeline>
  </Grid>
)

/** Plants. The main thing is the ones to water today, large, one block each. There’s no large number: the heading has the count. The others are small rows. */
export const Plants = ({ photo }: { photo: string }) => (
  <Stack>
    <Section title="2 plants to water today">
      <Grid phoneColumns={2}>
        {['Monstera', 'Mint'].map((name) => (
          <Card key={name} title={name} meta="By the window">
            <Image src={photo} alt={name} ratio="1" />
            <Button wide>Watered</Button>
          </Card>
        ))}
      </Grid>
    </Section>
    <Section title="Later">
      <List label="Later">
        <ListItem icon={<Sprout />} title="Snake plant" meta="Desk" value="In 3 days" />
      </List>
    </Section>
  </Stack>
)

/** Books. The main thing is the cover of the one being read, narrow on the left with the rest on the right. The other books are covers only, right on the background without a block. */
export const Books = ({ cover, others }: { cover: string; others: { name: string; cover: string }[] }) => (
  <Stack>
    <Grid size="split" phoneColumns={2}>
      <Image src={cover} alt="The book you’re reading" ratio="2/3" />
      <Card>
        <Stat main label="Reached" value="Chapter 7" />
        <Progress label="The Bookshop by the Sea" value={58} />
      </Card>
    </Grid>
    <Section title="To read">
      <Grid phoneColumns={3}>
        {others.map((b) => (
          <Image key={b.name} src={b.cover} alt={b.name} ratio="2/3" />
        ))}
      </Grid>
    </Section>
  </Stack>
)
