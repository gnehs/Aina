import {
  Button,
  DateRangeInput,
  Field,
  Form,
  Inline,
  List,
  ListItem,
  LoadMore,
  NumberStepper,
  Rating,
  Section,
  SegmentedControl,
  Stack,
  toast,
} from '@aina/ui'
import { ListIcon, Map as MapIcon } from 'lucide-react'
import { useState } from 'react'

const long = '非常非常長的選項名稱，長到一行放不下的那一種'

function More({ fails }: { fails?: boolean }) {
  const [shown, setShown] = useState(20)
  return (
    <Stack>
      <span>
        列出 {shown} 筆{fails ? '（讀取一直失敗）' : ''}
      </span>
      <LoadMore shown={shown} total={50} onLoadMore={() => !fails && setTimeout(() => setShown((n) => n + 20), 800)} />
    </Stack>
  )
}

/** Rows that save as they are changed, and one that cannot be saved. */
function Stock() {
  const [rows, setRows] = useState([
    { name: '電池', count: 12 },
    { name: '寫不進去的紙杯', count: 5 },
  ])
  const [saved, setSaved] = useState<string[]>([])
  const [score, setScore] = useState(3)
  const rate = async (n: number) => {
    await new Promise((done) => setTimeout(done, 600))
    setScore(n)
  }
  const save = async (name: string, count: number) => {
    await new Promise((done) => setTimeout(done, 300))
    if (name !== '電池') throw new Error('你只能看，不能改')
    setSaved((was) => [...was, `${name} ${count}`])
    setRows((was) => was.map((r) => (r.name === name ? { ...r, count } : r)))
  }
  return (
    <>
      <List label="庫存">
        {rows.map((r) => (
          <ListItem
            key={r.name}
            title={r.name}
            meta="A-1"
            actions={
              <NumberStepper aria-label={`${r.name}的數量`} min={0} value={r.count} onSave={(n) => save(r.name, n)} />
            }
          />
        ))}
      </List>
      <Rating label="電池的評分，按了就存" value={score} onSave={rate} />
      <Rating
        label="存不進去的評分"
        value={2}
        onSave={async () => {
          throw new Error('你只能看，不能改')
        }}
      />
      <output id="stock-saved">{saved.join('、')}</output>
    </>
  )
}

export function Controls() {
  const [view, setView] = useState<'list' | 'map'>('list')
  const [people, setPeople] = useState('2')
  const [score, setScore] = useState(3)
  const [stay, setStay] = useState({ start: '2026-04-01', end: '2026-04-05' })
  const [sent, setSent] = useState('')
  const send = (data: FormData) => setSent(JSON.stringify([...data]))
  return (
    <>
      <Section title="分段切換">
        <Stack>
          <SegmentedControl
            label="檢視"
            value={view}
            onChange={setView}
            options={[
              {
                value: 'list',
                label: (
                  <>
                    <ListIcon />
                    清單
                  </>
                ),
              },
              {
                value: 'map',
                label: (
                  <>
                    <MapIcon />
                    地圖
                  </>
                ),
              },
            ]}
          />
          <span>受控：{view}</span>
          <SegmentedControl label="只有一項" options={[{ value: 'a', label: '全部' }]} />
          <SegmentedControl
            label="很長"
            options={[
              { value: 'a', label: long },
              { value: 'b', label: long },
              { value: 'c', label: '短' },
            ]}
          />
          <SegmentedControl
            label="很多"
            options={Array.from({ length: 12 }, (_, i) => ({ value: String(i), label: `${i + 1} 月` }))}
          />
          <SegmentedControl label="空的" options={[]} />
          <fieldset disabled style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <SegmentedControl
              label="停用"
              options={[
                { value: 'a', label: '月' },
                { value: 'b', label: '週' },
              ]}
            />
          </fieldset>
        </Stack>
      </Section>
      <Section title="數字加減">
        <Stack>
          <Inline>
            <NumberStepper
              aria-label="人數"
              min={1}
              max={10}
              value={people}
              onChange={(e) => setPeople(e.target.value)}
            />
            <span>受控：{people}</span>
          </Inline>
          <Inline>
            <NumberStepper aria-label="空的" />
            <NumberStepper aria-label="很大" defaultValue={123456789} />
            <NumberStepper aria-label="停用" defaultValue={3} disabled />
            <NumberStepper aria-label="唯讀" defaultValue={3} readOnly />
          </Inline>
          <Stock />
          <Field label="數量" error="最多只能訂 4 份">
            <NumberStepper defaultValue={8} min={0} />
          </Field>
        </Stack>
      </Section>
      <Section title="評分">
        <Stack>
          <Rating label="評分" value={score} onChange={setScore} />
          <span>受控：{score}</span>
          <Rating label="還沒評" />
          <Rating label="必填" required />
          <Rating label="十顆星" max={10} defaultValue={7} />
          <Rating label="只有一顆" max={1} />
          <Inline>
            <Rating readOnly value={4.3} />
            <Rating label="平均" readOnly value={2.5} />
            <Rating readOnly value={0} />
            <Rating readOnly value={5} />
          </Inline>
          <Rating readOnly max={10} value={6.8} />
          <fieldset disabled style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <Rating label="停用" defaultValue={2} />
          </fieldset>
          <Field label="滿意度" error="請給分" hint="1 到 5">
            <Rating />
          </Field>
        </Stack>
      </Section>
      <Section title="日期範圍">
        <Stack>
          <DateRangeInput label="住宿" value={stay} onChange={setStay} />
          <span>
            受控：{stay.start || '—'} 到 {stay.end || '—'}
          </span>
          <DateRangeInput label="空的" />
          <DateRangeInput label="停用" disabled defaultValue={{ start: '2026-04-01', end: '2026-04-02' }} />
          <Field label="請假期間，名稱很長很長很長的一個欄位" error="這幾天已經有人請假" hint="含頭尾兩天">
            <DateRangeInput />
          </Field>
        </Stack>
      </Section>
      <Section title="表單">
        <Form
          id="controls-form"
          onSubmit={(data) => {
            send(data)
            toast('送出了')
          }}
        >
          <Field label="檢視方式" hint="之後可以改">
            <SegmentedControl
              name="view"
              defaultValue="map"
              options={[
                { value: 'list', label: '清單' },
                { value: 'map', label: '地圖' },
              ]}
            />
          </Field>
          <Field label="幾位">
            <NumberStepper name="people" min={1} max={8} defaultValue={2} required />
          </Field>
          <Field label="給幾顆星" hint="點一顆">
            <Rating name="score" required />
          </Field>
          <Field label="哪幾天">
            <DateRangeInput startName="from" endName="to" required />
          </Field>
          <Inline>
            <Button type="submit" variant="primary">
              送出
            </Button>
            <Button type="reset">重填</Button>
          </Inline>
          <output>{sent}</output>
        </Form>
      </Section>
      <Section title="載入更多">
        <Stack>
          <More />
          <More fails />
          <LoadMore shown={0} total={0} onLoadMore={() => {}} />
          <LoadMore shown={1} total={1000000} onLoadMore={() => {}} />
        </Stack>
      </Section>
    </>
  )
}
