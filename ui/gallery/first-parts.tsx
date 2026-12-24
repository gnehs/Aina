import {
  Badge,
  DateBar,
  EmptyState,
  FilterBar,
  Gallery,
  Image,
  Loading,
  Section,
  Stack,
  Timeline,
  TimelineItem,
} from '@aina/ui'
import { MapPin, Utensils } from 'lucide-react'
import { useState } from 'react'

/** Drawn here, so the page needs no picture from anywhere. */
const picture = (hue: number, wide = 400, tall = 300) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${wide}" height="${tall}"><rect width="100%" height="100%" fill="hsl(${hue} 45% 55%)"/><circle cx="${wide * 0.3}" cy="${tall * 0.35}" r="${tall * 0.14}" fill="hsl(${hue} 60% 85%)"/><path d="M0 ${tall}L${wide * 0.4} ${tall * 0.55}L${wide * 0.6} ${tall * 0.75}L${wide * 0.75} ${tall * 0.6}L${wide} ${tall}Z" fill="hsl(${hue} 45% 30%)"/></svg>`,
  )}`

const long = '清水寺和三年坂、二年坂一路走到八坂神社，傍晚再到祇園找晚餐吃'
const spots = [
  { kind: ['景點'], name: '清水寺' },
  { kind: ['景點', '散步'], name: '嵐山' },
  { kind: ['餐飲'], name: '錦市場' },
  { kind: ['交通'], name: 'HARUKA' },
  { kind: ['住宿'], name: '四條的旅館' },
  { kind: ['餐飲'], name: '蕎麥麵' },
]
const data = spots.map((s) => ({ 類別: s.kind }))
const photos = [
  { src: picture(10), alt: '清水寺', caption: '清水寺' },
  { src: picture(80, 300, 500), alt: '竹林', caption: long },
  { src: picture(150), alt: '嵐山' },
  { src: 'data:image/png;base64,AAAA', alt: '讀不到的照片', caption: '壞掉的網址' },
  { src: picture(220, 600, 300), alt: '渡月橋' },
  { src: picture(290), alt: '祇園' },
]

export function FirstParts() {
  const [kind, setKind] = useState<string | null>(null)
  const [states, setStates] = useState<string[]>(['待訂'])
  const [day, setDay] = useState('')
  const [across, setAcross] = useState('')
  const [only, setOnly] = useState('')
  const [half, setHalf] = useState('')
  return (
    <>
      <Section title="篩選列">
        <Stack>
          <FilterBar label="類別" data={data} column="類別" value={kind} onChange={setKind} />
          <FilterBar
            label="狀態"
            multiple
            options={['待訂', { value: '已訂', count: 12 }, '付清了', '取消', '候補', '要改期', '問過了還沒回', long]}
            value={states}
            onChange={setStates}
          />
          <FilterBar label="只有一項" options={['餐飲']} value={null} onChange={() => {}} />
          <FilterBar label="還在讀取" data={null} column="類別" value={null} onChange={() => {}} />
          <p role="status" data-kind="">
            {kind ?? '全部'}／{states.join('、') || '全部'}
          </p>
        </Stack>
      </Section>
      <Section title="日期列">
        <Stack>
          <DateBar label="旅行日期" dates={['2026-03-29', '2026-04-07']} value={day} onChange={setDay} />
          <p role="status" data-day="">
            {day}
          </p>
          <DateBar
            label="很長的期間"
            dates={['2026-01-03', '2026-02-14', '2026-06-30']}
            value={across}
            onChange={setAcross}
          />
          <DateBar label="只有一天" dates={['2026-04-01']} value={only} onChange={setOnly} />
          <DateBar
            label="很多天"
            dates={Array.from({ length: 60 }, (_, i) => `2026-05-${String((i % 30) + 1).padStart(2, '0')}`)}
            value={half}
            onChange={setHalf}
          />
          <DateBar label="沒有日期" dates={[]} value="" onChange={() => {}} />
        </Stack>
      </Section>
      <Section title="時間軸">
        <Timeline label="行程">
          <TimelineItem
            time="2026-04-01T09:00"
            title="清水寺"
            meta="門票 500 日圓"
            actions={<Badge tone="success">已訂</Badge>}
          />
          <TimelineItem time="12:30" title={long} meta={long} icon={<Utensils />} onClick={() => {}} />
          <TimelineItem time="2026-04-02" title="只有日期" icon={<MapPin />} />
          <TimelineItem time="下午兩點左右" title="自己寫的時間">
            <Image src={picture(40)} alt="街景" ratio="16/9" />
          </TimelineItem>
          <TimelineItem title="沒有時間" />
        </Timeline>
        <Timeline label="只有一項，沒有時間">
          <TimelineItem title="買了車票" />
        </Timeline>
      </Section>
      <Section title="灰塊">
        <Stack>
          <Loading of="stats" />
          <Loading of="cards" count={2} />
          <Loading of="list" count={2} />
          <Loading of="text" />
        </Stack>
      </Section>
      <Section title="圖片">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          <Image src={picture(200)} alt="湖邊" />
          <Image src="data:image/png;base64,AAAA" alt="不存在的照片" />
          <Image src={null} alt="" ratio="1/1" />
        </div>
      </Section>
      <Section title="圖片格">
        <Gallery label="旅行照片" images={photos} />
        <Gallery label="只有一張" images={[picture(330)]} />
        <Gallery label="沒有照片" images={[]} empty={<EmptyState title="還沒有照片" />} />
      </Section>
    </>
  )
}
