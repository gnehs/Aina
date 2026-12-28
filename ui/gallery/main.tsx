import {
  AinaIcon,
  Badge,
  BarChart,
  Button,
  ButtonLink,
  Card,
  Checkbox,
  ConfirmDialog,
  DateInput,
  Dialog,
  DialogClose,
  EmptyState,
  Field,
  FileDrop,
  Form,
  formatNumber,
  Grid,
  IconButton,
  Inline,
  Input,
  LineChart,
  List,
  ListItem,
  Loading,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Nav,
  NavItem,
  Notice,
  Page,
  Popover,
  Progress,
  RadioGroup,
  Section,
  Select,
  Stack,
  Stat,
  Switch,
  Table,
  Tabs,
  Textarea,
  type Tone,
  toast,
} from '@aina/ui'
import { DateCalendar, TimeField } from '@aina/ui/date'
import {
  CalendarDays,
  ChartColumn,
  Clapperboard,
  Ellipsis,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  ListIcon,
  type LucideIcon,
  MapPin,
  MousePointerClick,
  Palette,
  Pencil,
  Plane,
  Plus,
  Receipt,
  Rows3,
  Search as SearchIcon,
  SlidersHorizontal,
  SquarePen,
  Trash2,
  Wallet,
} from 'lucide-react'
import { type ComponentType, Fragment, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Budget } from '../examples/budget'
import { solar } from '../src/solar'
import { FirstParts } from './first-parts'
import './gallery.css'
import { Looks } from './looks'
import { Cases } from './scan/cases'
import { Fit } from './scan/fit'
import { Money } from './scan/money'
import { Parts } from './scan/parts'
import { Receipts } from './scan/receipts'
import { Shows } from './scan/shows'
import { Trip } from './scan/trip'
import { Controls } from './second/controls'
import { Layouts } from './second/layout'
import { Search } from './second/search'

const tones: readonly Tone[] = ['neutral', 'accent', 'success', 'warning', 'danger']

function Buttons() {
  const [last, setLast] = useState('')
  return (
    <>
      <Section title="按鈕">
        <Stack>
          <Inline>
            <Button variant="primary">
              <Plus />
              新增
            </Button>
            <Button>一般</Button>
            <Button variant="subtle">次要</Button>
            <Button variant="ghost">沒有框</Button>
            <Button danger>
              <Trash2 />
              刪除
            </Button>
            <ButtonLink href="#link">連結</ButtonLink>
          </Inline>
          <Inline>
            <Button small>小的</Button>
            <Button small variant="primary">
              小的
            </Button>
            <Button disabled>不能按</Button>
            <Button variant="primary" disabled>
              不能按
            </Button>
            <Button busy>儲存中</Button>
            <Button variant="primary" busy>
              儲存中
            </Button>
          </Inline>
          <Inline>
            <IconButton label="編輯">
              <Pencil />
            </IconButton>
            <IconButton label="更小的編輯" small>
              <Pencil />
            </IconButton>
            <IconButton label="不能編輯" disabled>
              <Pencil />
            </IconButton>
          </Inline>
          <Button wide>和外框同寬</Button>
        </Stack>
      </Section>
      <Section title="浮層">
        <Inline>
          <Dialog trigger={<Button>對話框</Button>} title="新增花費" description="記在「京都旅行」裡。">
            <Form
              onSubmit={(data) => {
                setLast(`記下 ${data.get('name')}`)
                toast('已新增', { type: 'success', description: String(data.get('name')) })
              }}
            >
              <Field label="名稱">
                <Input name="name" required />
              </Field>
              <Field label="類別">
                <Select name="kind">
                  <option>餐飲</option>
                  <option>交通</option>
                </Select>
              </Field>
              <Inline end>
                <DialogClose>取消</DialogClose>
                <Button type="submit" variant="primary">
                  新增
                </Button>
              </Inline>
            </Form>
          </Dialog>
          <ConfirmDialog
            trigger={<Button danger>確認對話框</Button>}
            title="刪除「午餐」？"
            description="可以在修改紀錄裡復原。"
            confirm="刪除"
            danger
            onConfirm={() => setLast('刪除了午餐')}
          />
          <Menu trigger={<Button>選單</Button>}>
            <MenuLabel>午餐</MenuLabel>
            <MenuItem onSelect={() => setLast('編輯午餐')}>
              <Pencil />
              編輯
            </MenuItem>
            <MenuItem onSelect={() => {}} disabled>
              <MapPin />
              在地圖上看
            </MenuItem>
            <MenuSeparator />
            <MenuItem onSelect={() => setLast('選單刪除')} danger>
              <Trash2 />
              刪除
            </MenuItem>
          </Menu>
          <Popover trigger={<Button>浮出面板</Button>} title="篩選">
            <Stack>
              <Checkbox defaultChecked>餐飲</Checkbox>
              <Checkbox>交通</Checkbox>
            </Stack>
          </Popover>
          <Button
            onClick={() =>
              toast('讀不到資料', { type: 'error', action: { label: '再試一次', onAction: () => setLast('再試') } })
            }
          >
            提示訊息
          </Button>
        </Inline>
        <p role="status" data-last="">
          {last}
        </p>
      </Section>
    </>
  )
}

function Checks() {
  const some = (box: HTMLInputElement | null) => {
    if (box) box.indeterminate = true
  }
  return (
    <Grid>
      <Stack>
        <Checkbox>沒勾</Checkbox>
        <Checkbox defaultChecked>勾了</Checkbox>
        <Checkbox ref={some}>勾了一部分</Checkbox>
        <Checkbox disabled>停用</Checkbox>
        <Checkbox disabled defaultChecked>
          停用，勾了
        </Checkbox>
        <Checkbox disabled ref={some}>
          停用，一部分
        </Checkbox>
        <Checkbox aria-invalid="true">要勾才能送出</Checkbox>
        <Checkbox aria-invalid="true" defaultChecked>
          勾錯了
        </Checkbox>
      </Stack>
      <Stack>
        <RadioGroup
          label="可以選"
          defaultValue="b"
          options={[
            { value: 'a', label: '沒選' },
            { value: 'b', label: '選了' },
            { value: 'c', label: '字很長的一項：換行之後，圓圈還是對著第一行的字，不是整段的中間' },
          ]}
        />
        <fieldset className="aina-choices" disabled>
          <legend className="aina-label">停用</legend>
          <label className="aina-choice">
            <input type="radio" className="aina-box" name="off" />
            <span>沒選</span>
          </label>
          <label className="aina-choice">
            <input type="radio" className="aina-box" name="off" defaultChecked />
            <span>選了</span>
          </label>
        </fieldset>
      </Stack>
    </Grid>
  )
}

function Selects() {
  const [picked, setPicked] = useState('')
  return (
    <Grid>
      <Field label="分組">
        <Select defaultValue="b" onChange={(e) => setPicked(e.currentTarget.value)}>
          <optgroup label="京都旅行">
            <option value="a">花費</option>
            <option value="b">行程</option>
            <option value="off" disabled>
              不能選的
            </option>
          </optgroup>
          <optgroup label="打包">
            <option value="c">行李</option>
            <option value="t">Tokyo 備案</option>
            <option value="long">很長很長的名字：清單裡換行，關著的框裡到箭頭前面為止，不會撐破版面</option>
          </optgroup>
        </Select>
      </Field>
      <Field label="很多項">
        <Select defaultValue="40">
          {Array.from({ length: 200 }, (_, i) => String(i + 1)).map((n) => (
            <option key={n} value={n}>
              第 {n} 天
            </option>
          ))}
        </Select>
      </Field>
      <Field label="停用">
        <Select disabled>
          <option>不能改</option>
        </Select>
      </Field>
      <p data-picked="">{picked}</p>
    </Grid>
  )
}

function Fields() {
  const [split, setSplit] = useState<'even' | 'one'>('even')
  const [files, setFiles] = useState<string[]>([])
  const [on, setOn] = useState(true)
  return (
    <>
      <Section title="欄位">
        <Form onSubmit={(data) => toast(`送出 ${[...data.keys()].length} 個欄位`)}>
          <Field label="名稱" hint="給一起去的人看。">
            <Input name="name" placeholder="例如：京都旅行" required />
          </Field>
          <Field label="預算" error="要大於 0。">
            <Input name="budget" type="number" defaultValue={-5} />
          </Field>
          <Field label="備註">
            <Textarea name="note" rows={3} defaultValue={'第一天先去清水寺。\n傍晚到鴨川走走。'} />
          </Field>
          <Grid>
            <Field label="類別">
              <Select name="kind">
                <option>餐飲</option>
                <option>交通</option>
              </Select>
            </Field>
            <Field label="出發">
              <DateInput name="from" defaultValue="2026-04-01" />
            </Field>
            <Field label="集合">
              <DateInput name="at" time defaultValue="2026-04-01T09:30" />
            </Field>
            <Field label="不能改">
              <Input disabled defaultValue="小安" />
            </Field>
          </Grid>
          <Checkbox name="paid" defaultChecked hint="付過的不會再提醒。">
            已付款
          </Checkbox>
          <Checkbox disabled>不能勾</Checkbox>
          <Switch checked={on} onChange={(e) => setOn(e.currentTarget.checked)}>
            每天提醒
          </Switch>
          <Switch>關著的</Switch>
          <Switch disabled>不能開</Switch>
          <RadioGroup
            label="分法"
            value={split}
            onChange={setSplit}
            options={[
              { value: 'even', label: '平分', hint: '每個人一樣多' },
              { value: 'one', label: '一個人付' },
            ]}
          />
          <Inline end>
            <Button type="reset">清掉</Button>
            <Button type="submit" variant="primary">
              儲存
            </Button>
          </Inline>
        </Form>
      </Section>
      <Section title="核取和單選">
        <Checks />
      </Section>
      <Section title="下拉選單">
        <Selects />
      </Section>
      <Section title="檔案">
        <Stack>
          <FileDrop accept={['.csv', '.xlsx']} multiple onFiles={(all) => setFiles(all.map((f) => f.name))} />
          <p data-files="">{files.join('、')}</p>
        </Stack>
      </Section>
    </>
  )
}

function Dates() {
  const [day, setDay] = useState('2026-12-23')
  const [at, setAt] = useState('09:10')
  const [controlled, setControlled] = useState('2026-02-27')
  const [sent, setSent] = useState('')
  return (
    <>
      <Section title="日期欄位">
        <Form onSubmit={(data) => setSent(JSON.stringify(Object.fromEntries(data)))}>
          <Grid>
            <Field label="沒選">
              <DateInput name="empty" />
            </Field>
            <Field label="有值">
              <DateInput name="day" defaultValue="2026-12-23" />
            </Field>
            <Field label="日期和時間">
              <DateInput name="moment" time defaultValue="2026-03-08T02:30" />
            </Field>
            <Field label="受控" hint={`現在是 ${controlled || '空的'}`}>
              <DateInput name="controlled" value={controlled} onChange={(e) => setControlled(e.currentTarget.value)} />
            </Field>
            <Field label="有範圍" hint="2026-04-10 到 2026-05-20">
              <DateInput name="ranged" min="2026-04-10" max="2026-05-20" />
            </Field>
            <Field label="必填">
              <DateInput name="needed" required defaultValue="2026-12-31" />
            </Field>
            <Field label="停用">
              <DateInput disabled defaultValue="2026-12-23" />
            </Field>
            <Field label="唯讀">
              <DateInput readOnly defaultValue="2026-12-23" />
            </Field>
            <Field label="出錯" error="要在出發之後。">
              <DateInput defaultValue="2026-12-23" />
            </Field>
          </Grid>
          <Inline end>
            <Button type="reset">清掉</Button>
            <Button type="submit" variant="primary">
              儲存
            </Button>
          </Inline>
        </Form>
        <p role="status" data-sent="">
          {sent}
        </p>
      </Section>
      <Section title="對話框裡和畫面邊緣">
        <Inline>
          <Dialog trigger={<Button>選日期的對話框</Button>} title="改日期">
            <Field label="哪一天">
              <DateInput time defaultValue="2026-12-31T23:45" />
            </Field>
            <Inline end>
              <DialogClose>取消</DialogClose>
            </Inline>
          </Dialog>
        </Inline>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <DateInput aria-label="靠右邊" style={{ width: 160 }} defaultValue="2026-12-23" />
        </div>
      </Section>
      <Section title="Aina 自己用的月曆和時間">
        <Grid>
          <div style={{ width: 272 }}>
            <DateCalendar value={day} min="2026-12-05" onPick={setDay} />
          </div>
          <TimeField aria-label="時間" value={at} onChange={(e) => setAt(e.currentTarget.value)} />
        </Grid>
      </Section>
    </>
  )
}

const people = [
  { id: 'a', name: '清水寺', day: '4 月 1 日', cost: 400, done: true },
  { id: 'b', name: '伏見稻荷大社和周邊的小路', day: '4 月 2 日', cost: 0, done: false },
  { id: 'c', name: '嵐山', day: '4 月 3 日', cost: 12_800, done: false },
]

function Data() {
  return (
    <>
      <Section title="表格">
        <Table
          label="行程"
          columns={[
            { label: '名稱', cell: (r) => r.name },
            { label: '日期', cell: (r) => r.day },
            { label: '狀態', cell: (r) => (r.done ? <Badge tone="success">去過</Badge> : <Badge>還沒</Badge>) },
            { label: '花費', number: true, cell: (r) => formatNumber(r.cost, 'money') },
          ]}
          rows={people}
          rowKey={(r) => r.id}
        />
      </Section>
      <Section title="清單" actions={<Button small>全部</Button>}>
        <List label="行程">
          {people.map((r) => (
            <ListItem
              key={r.id}
              icon={<MapPin />}
              title={r.name}
              meta={r.day}
              onClick={r.done ? () => toast(r.name) : undefined}
              actions={
                <>
                  {r.done ? <Badge tone="success">去過</Badge> : null}
                  <Menu
                    trigger={
                      <IconButton label={`${r.name}的更多動作`}>
                        <Ellipsis />
                      </IconButton>
                    }
                  >
                    <MenuItem onSelect={() => {}}>改名</MenuItem>
                  </Menu>
                </>
              }
            />
          ))}
        </List>
      </Section>
      <Section title="卡片">
        <Grid>
          <Card icon={<Plane />} title="京都" meta="4 天 3 夜" onClick={() => toast('京都')} />
          <Card icon={<Plane />} title="大阪" meta="2 天 1 夜" />
          <Card title="打包">
            <Checkbox defaultChecked>護照</Checkbox>
            <Checkbox>轉接頭</Checkbox>
          </Card>
        </Grid>
      </Section>
      <Section title="分頁">
        <Tabs
          label="檢視"
          items={[
            { value: 'list', label: '清單', content: <p>清單的內容</p> },
            { value: 'map', label: '地圖', content: <p>地圖的內容</p> },
            { value: 'days', label: '每一天', content: <p>每一天的內容</p> },
          ]}
        />
      </Section>
      <Section title="標籤片">
        <Inline>
          {tones.map((t) => (
            <Badge key={t} tone={t}>
              {t}
            </Badge>
          ))}
        </Inline>
        <Grid>
          {['', '、花椒、辣豆瓣醬、太白粉、雞高湯、米酒'].map((more) => (
            <Card key={more} title="麻婆豆腐">
              <Badge tone="warning">還差：板豆腐、豬絞肉、蒜{more}</Badge>
            </Card>
          ))}
        </Grid>
      </Section>
      <Section title="狀態">
        <Stack>
          {tones.map((t) => (
            <Notice key={t} tone={t} title={t === 'warning' ? '預算快用完了' : undefined}>
              {t === 'danger' ? '讀不到資料。' : '改過的內容會自動儲存。'}
            </Notice>
          ))}
          <Notice action={<Button small>再試一次</Button>}>連線中斷了。</Notice>
          <Loading of="spinner" />
          <Inline>
            <AinaIcon name="map-point" />
            <AinaIcon name="bus" />
            <AinaIcon name="wallet" />
            <Badge tone="accent">
              <AinaIcon name="map-point" label="地點" />
              京都
            </Badge>
            <Button>
              <AinaIcon name="bus" />
              公車
            </Button>
          </Inline>
          <EmptyState title="還沒有花費" action={<Button variant="primary">新增</Button>}>
            記下第一筆，這裡會算出總共花了多少。
          </EmptyState>
        </Stack>
      </Section>
    </>
  )
}

const day = (i: number) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10)
const wave = (i: number, by: number) => Math.round(400 + 300 * Math.sin(i / by) + ((i * 37) % 90))
const long = Array.from({ length: 1500 }, (_, i) => ({ 日期: day(i), 步數: wave(i, 60) * 12, 目標: 8000 }))
const months = ['01', '02', '03', '04', '05', '06'].map((m, i) => ({
  月份: `2026-${m}`,
  收入: 42_000 + i * 900,
  支出: [38_000, 45_500, 31_000, 29_000, 52_000, 36_000][i],
}))
const temperatures = ['札幌', '東京', '京都', '那霸'].flatMap((city, c) =>
  Array.from({ length: 12 }, (_, i) => ({ city, i, t: Math.round(6 + c * 5 - 12 * Math.cos((i / 12) * 6.283)) })),
)
const climate = Array.from({ length: 12 }, (_, i) => ({
  月份: `2026-${String(i + 1).padStart(2, '0')}`,
  ...Object.fromEntries(temperatures.filter((t) => t.i === i).map((t) => [t.city, t.t])),
}))

function Charts() {
  return (
    <>
      <Section title="數字卡">
        <Grid>
          <Stat label="總花費" value={48_200} format="money" change={-3_200} changeLabel="比預算" better="down" />
          <Stat label="每天步數" value={12_345} change={1_200} changeLabel="比上週" better="up" />
          <Stat label="完成" value={45} format="percent" change={0} changeLabel="比昨天" />
          <Stat label="結餘" value={-1_250} format="money" change={900} changeLabel="比上個月" better="down" />
          <Stat label="讀取中" value={null} meta="還沒有資料" />
          <Stat label="距離" value={1234.5} format={(n) => `${formatNumber(n)} 公里`} />
        </Grid>
      </Section>
      <Section title="進度">
        <Stack>
          <Progress label="住宿" value={82} detail="$8,200 / $10,000" />
          <Progress label="餐飲" value={120} detail="$12,000 / $10,000" />
          <Progress label="門票" value={0} />
          <Progress label="上傳中" value={null} />
        </Stack>
      </Section>
      <Section title="長條圖">
        <Grid size="large">
          <BarChart
            title="各類花費"
            data={[
              { 類別: '住宿', 金額: 23_400 },
              { 類別: '餐飲', 金額: 11_250 },
              { 類別: '很長很長的分類名稱會換行', 金額: 6_300 },
              { 類別: '門票', 金額: 0 },
            ]}
            x="類別"
            y="金額"
            format="money"
          />
          <BarChart
            title="和預算比"
            data={[
              { 類別: '住宿', 差額: -1_200 },
              { 類別: '餐飲', 差額: 2_400 },
              { 類別: '交通', 差額: -300 },
            ]}
            x="類別"
            y="差額"
            format="money"
          />
          <BarChart title="每月收支" data={months} x="月份" y={['收入', '支出']} format="money" />
          <BarChart
            title="每月結餘"
            data={months.map((m) => ({ 月份: m.月份, 結餘: m.收入 - (m.支出 ?? 0) }))}
            x="月份"
            y="結餘"
            format="money"
          />
          <BarChart title="1,500 天的步數" data={long} x="日期" y="步數" />
          <BarChart
            title="80 個地方"
            data={{
              columns: ['地方', '次數'],
              rows: Array.from({ length: 80 }, (_, i) => [`地方 ${i + 1}`, (i * 31) % 97]),
              total: 300,
            }}
            x="地方"
            y="次數"
          />
          <BarChart
            title="兩組分類"
            data={months.slice(0, 3).map((m, i) => ({ ...m, 月份: ['小安', '小布', '小琪'][i] }))}
            x="月份"
            y={['收入', '支出']}
            format="money"
          />
          <BarChart title="只有一天" data={[{ 日期: '2026-04-01', 金額: 500 }]} x="日期" y="金額" />
        </Grid>
      </Section>
      <Section title="折線圖">
        <Grid size="large">
          <LineChart title="1,500 天的步數" data={long} x="日期" y={['步數', '目標']} />
          <LineChart
            title="每月平均氣溫"
            data={climate}
            x="月份"
            y={['札幌', '東京', '京都', '那霸']}
            format={(n) => `${n}°C`}
          />
          <LineChart
            title="匯率，中間缺兩天"
            data={[31.2, 31.4, null, null, 31.9, 31.7].map((v, i) => ({ 日期: day(i), 匯率: v }))}
            x="日期"
            y="匯率"
          />
          <LineChart title="只有一筆" data={[{ 日期: '2026-04-01', 金額: 500 }]} x="日期" y="金額" />
          <LineChart title="沒有資料" data={[]} x="日期" y="金額" />
          <LineChart title="讀取中" data={null} x="日期" y="金額" />
          <LineChart title="欄位寫錯" data={[{ a: 1 }]} x="日期" y="a" />
        </Grid>
      </Section>
    </>
  )
}

const looks = [
  ['平常', undefined],
  ['滑過', 'hover'],
  ['按下', 'hover active'],
  ['焦點', 'focus-visible'],
] as const

/** Every look side by side, held still by data-see (plugins.ts). The same names stand in the first column. */
function States() {
  const rows: readonly [string, (look: { 'data-see'?: string }) => ReactNode, ReactNode][] = [
    [
      '主要',
      (look) => (
        <Button variant="primary" {...look}>
          上線
        </Button>
      ),
      <Button variant="primary" disabled key="off">
        上線
      </Button>,
    ],
    [
      '一般',
      (look) => (
        <Button {...look}>
          <Pencil />
          改名
        </Button>
      ),
      <Button disabled key="off">
        <Pencil />
        改名
      </Button>,
    ],
    [
      '次要',
      (look) => (
        <Button variant="subtle" {...look}>
          匯出
        </Button>
      ),
      <Button variant="subtle" disabled key="off">
        匯出
      </Button>,
    ],
    [
      '沒有框',
      (look) => (
        <Button variant="ghost" {...look}>
          取消
        </Button>
      ),
      <Button variant="ghost" disabled key="off">
        取消
      </Button>,
    ],
    [
      '危險',
      (look) => (
        <Button danger {...look}>
          刪除
        </Button>
      ),
      <Button danger disabled key="off">
        刪除
      </Button>,
    ],
    [
      '確認時的危險',
      (look) => (
        <Button variant="primary" danger {...look}>
          刪除
        </Button>
      ),
      <Button variant="primary" danger disabled key="off">
        刪除
      </Button>,
    ],
    [
      '圖示',
      (look) => (
        <IconButton label="更多" {...look}>
          <Ellipsis />
        </IconButton>
      ),
      <IconButton label="更多，停用" disabled key="off">
        <Ellipsis />
      </IconButton>,
    ],
    [
      '開關，關',
      (look) => <Switch {...look}>每天提醒</Switch>,
      <Switch disabled key="off">
        每天提醒
      </Switch>,
    ],
    [
      '開關，開',
      (look) => (
        <Switch defaultChecked {...look}>
          每天提醒
        </Switch>
      ),
      <Switch defaultChecked disabled key="off">
        每天提醒
      </Switch>,
    ],
    [
      '核取',
      (look) => (
        <Checkbox defaultChecked {...look}>
          餐飲
        </Checkbox>
      ),
      <Checkbox defaultChecked disabled key="off">
        餐飲
      </Checkbox>,
    ],
    [
      '輸入框',
      (look) => <Input aria-label="名稱" defaultValue="京都" {...look} />,
      <Input aria-label="名稱，停用" defaultValue="京都" disabled key="off" />,
    ],
    [
      '選單',
      (look) => (
        <Select aria-label="類別" {...look}>
          <option>餐飲</option>
        </Select>
      ),
      <Select aria-label="類別，停用" disabled key="off">
        <option>餐飲</option>
      </Select>,
    ],
  ]
  return (
    <>
      {(['paper', 'side', 'raised'] as const).map((on) => (
        <Section key={on} title={{ paper: '在紙上', side: '在桌面上', raised: '在浮起來的面上' }[on]}>
          <div className="states" data-aina-on={on}>
            <span />
            {[...looks.map(([name]) => name), '停用'].map((name) => (
              <span key={name} className="aina-meta">
                {name}
              </span>
            ))}
            {rows.map(([name, draw, off]) => (
              <Fragment key={name}>
                <span className="aina-meta">{name}</span>
                {looks.map(([look, see]) => (
                  <div key={look}>{draw({ 'data-see': see })}</div>
                ))}
                <div>{off}</div>
              </Fragment>
            ))}
          </div>
        </Section>
      ))}
      <Section title="錯誤和執行中">
        <Grid size="large">
          <Field label="網址" error="這個名稱有人用了">
            <Input defaultValue="kyoto" />
          </Field>
          <Field label="給誰看" hint="之後可以在分享裡改">
            <Input placeholder="寫名字" />
          </Field>
          <Inline>
            <Button variant="primary" busy>
              上線中
            </Button>
            <Button busy>
              <Plus />
              新增中
            </Button>
            <Button small busy>
              讀取中
            </Button>
          </Inline>
        </Grid>
      </Section>
    </>
  )
}

const pages: Record<string, { name: string; icon: LucideIcon; body: ComponentType }> = {
  buttons: { name: '按鈕和浮層', icon: MousePointerClick, body: Buttons },
  states: { name: '每種狀態', icon: Layers, body: States },
  fields: { name: '表單', icon: SquarePen, body: Fields },
  dates: { name: '日期', icon: CalendarDays, body: Dates },
  data: { name: '資料和狀態', icon: ListIcon, body: Data },
  first: { name: '行程和照片', icon: Plane, body: FirstParts },
  charts: { name: '圖表', icon: ChartColumn, body: Charts },
  budget: { name: '旅行預算', icon: LayoutDashboard, body: Budget },
  layouts: { name: '排列和步驟', icon: LayoutGrid, body: Layouts },
  controls: { name: '選擇和輸入', icon: SlidersHorizontal, body: Controls },
  search: { name: '打字找選項', icon: SearchIcon, body: Search },
  looks: { name: '風格', icon: Palette, body: Looks },
  cases: { name: '重點和分組', icon: Rows3, body: Cases },
  fit: { name: '放不下和並排', icon: Rows3, body: Fit },
  parts: { name: '零件放在哪裡', icon: Layers, body: Parts },
  shows: { name: '範例：追劇', icon: Clapperboard, body: Shows },
  trip: { name: '範例：行程', icon: MapPin, body: Trip },
  money: { name: '範例：記帳', icon: Wallet, body: Money },
  receipts: { name: '範例：發票', icon: Receipt, body: Receipts },
}

const wholePages = ['budget', 'looks', 'shows', 'trip', 'money', 'receipts']

function Gallery() {
  const [at, setAt] = useState(() => location.hash.slice(1) || 'buttons')
  const page = pages[at]
  // Whole pages, with a head and a menu of their own.
  if (page && wholePages.includes(at)) return <page.body />
  return (
    <Page
      title="@aina/ui"
      description="每個元件的每種狀態"
      width="wide"
      nav={
        <Nav label="元件">
          {Object.entries(pages).map(([id, p]) => (
            <NavItem
              key={id}
              current={id === at}
              onClick={() => {
                history.replaceState(null, '', `#${id}`)
                setAt(id)
              }}
            >
              <p.icon />
              {p.name}
            </NavItem>
          ))}
        </Nav>
      }
    >
      {page ? <page.body /> : null}
    </Page>
  )
}

// As the platform does it for an app with a look in its aina.json: ?look=story&color=orange&density=compact
const asked = new URLSearchParams(location.search)
if (asked.has('look')) {
  for (const name of ['look', 'color', 'density'] as const) {
    const value = asked.get(name)
    if (value) document.documentElement.setAttribute(`data-aina-${name}`, value)
  }
  const icon = document.createElement('meta')
  icon.name = 'aina-icon'
  icon.content = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${solar['map-point']}</svg>`)}`
  document.head.append(icon)
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<Gallery />)
