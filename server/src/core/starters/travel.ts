/**
 * What the sample trip 「旅行安排」 is made of. It is content, not code: change the plan here. The people,
 * the hotel and every number are made up; the places are real public names. Every day is counted from
 * the day the project is made, so it never goes out of date.
 */
import { addDays, longDay, shortDay } from './dates'

export const travelName = '旅行安排'
export const travelIcon = 'suitcase'
/** How long after making it the trip leaves, and how many days it lasts. */
export const leavesAfterDays = 60
export const tripDays = 5

export const nodeNames = {
  overview: '行程總覽',
  schedule: '每日行程',
  data: '旅行資料',
  app: '今天',
} as const
export const nodeIcons = { overview: 'notebook', schedule: 'calendar', data: 'checklist', app: 'check-circle' } as const

export const tableNames = { places: '景點', bookings: '訂位', plan: '行程' } as const

export const tableColumns = {
  places: [
    { name: '名稱', type: 'text' },
    { name: '城市', type: 'select', options: ['京都', '大阪', '奈良'] },
    { name: '類型', type: 'select', options: ['寺社', '散步', '市場', '夜景'] },
    { name: '想去程度', type: 'select', options: ['一定去', '有空再去'] },
    { name: '筆記', type: 'text' },
  ],
  bookings: [
    { name: '名稱', type: 'text' },
    { name: '類型', type: 'select', options: ['機票', '住宿', '餐廳', '交通'] },
    { name: '日期', type: 'date' },
    { name: '時間', type: 'text' },
    { name: '狀態', type: 'select', options: ['已確認', '待確認', '還沒訂'] },
    { name: '地點', type: 'relation', table: tableNames.places },
    { name: '費用（範例）', type: 'number' },
    { name: '備註', type: 'text' },
  ],
  plan: [
    { name: '項目', type: 'text' },
    { name: '日期', type: 'date' },
    { name: '時間', type: 'text' },
    { name: '景點', type: 'relation', table: tableNames.places },
    { name: '完成', type: 'bool' },
    { name: '備註', type: 'text' },
  ],
} as const

const places = [
  ['清水寺', '京都', '寺社', '一定去', '早上人比較少'],
  ['伏見稻荷大社', '京都', '寺社', '一定去', '千本鳥居，穿好走的鞋'],
  ['嵐山渡月橋', '京都', '散步', '一定去', '順路走竹林'],
  ['錦市場', '京都', '市場', '有空再去', '邊走邊吃'],
  ['金閣寺', '京都', '寺社', '有空再去', '離市區遠一點'],
  ['奈良公園', '奈良', '散步', '一定去', '餵鹿要小心包包'],
  ['大阪城公園', '大阪', '散步', '有空再去', ''],
  ['道頓堀', '大阪', '夜景', '一定去', '晚上去拍招牌'],
] as const

/** Cost in the same made-up yen as the expense table of the sheet. */
const bookings = [
  {
    name: '去程班機 台北→大阪',
    type: '機票',
    day: 0,
    time: '09:00',
    status: '已確認',
    cost: 36_000,
    note: '三人，範例價格',
  },
  {
    name: '京都車站附近的旅館',
    type: '住宿',
    day: 0,
    time: '15:00',
    status: '已確認',
    cost: 48_000,
    note: '虛構的旅館，四晚',
  },
  { name: '關西機場到京都的特急', type: '交通', day: 0, time: '13:30', status: '待確認', cost: 9_000, note: '' },
  {
    name: '嵐山湯豆腐午餐',
    type: '餐廳',
    day: 2,
    time: '12:00',
    status: '待確認',
    place: '嵐山渡月橋',
    cost: 7_500,
    note: '小安負責訂',
  },
  { name: '道頓堀晚餐', type: '餐廳', day: 3, time: '18:30', status: '還沒訂', place: '道頓堀', cost: 9_000, note: '' },
  {
    name: '回程班機 大阪→台北',
    type: '機票',
    day: 4,
    time: '17:00',
    status: '已確認',
    cost: 36_000,
    note: '三人，範例價格',
  },
] as const

/** `hours` is how long it takes in the schedule: the colored block covers that many rows. */
type Stop = {
  readonly day: number
  readonly at: number
  readonly hours: number
  readonly label: string
  readonly color: keyof typeof colors
  readonly place?: (typeof places)[number][0]
  /** Left out of the list of things to tick off: getting up, checking in. */
  readonly quiet?: true
  readonly note?: string
}

export const colors = { move: '#cfe2ff', see: '#d3ecd6', eat: '#ffe6b3', rest: '#e6dcf5' } as const

export const stops: readonly Stop[] = [
  { day: 0, at: 9, hours: 4, label: '飛往大阪', color: 'move', note: '台北出發，大阪當地時間 12:30 左右抵達' },
  { day: 0, at: 13, hours: 2, label: '搭車到京都', color: 'move' },
  { day: 0, at: 15, hours: 1, label: '旅館放行李', color: 'rest', note: '入住時間以訂房信為準' },
  { day: 0, at: 17, hours: 2, label: '錦市場', color: 'eat', place: '錦市場' },
  { day: 1, at: 9, hours: 3, label: '清水寺', color: 'see', place: '清水寺' },
  { day: 1, at: 12, hours: 1, label: '二年坂午餐', color: 'eat' },
  { day: 1, at: 14, hours: 3, label: '伏見稻荷大社', color: 'see', place: '伏見稻荷大社' },
  { day: 2, at: 9, hours: 3, label: '嵐山竹林', color: 'see', place: '嵐山渡月橋' },
  { day: 2, at: 12, hours: 2, label: '湯豆腐午餐', color: 'eat' },
  { day: 2, at: 15, hours: 2, label: '金閣寺', color: 'see', place: '金閣寺' },
  { day: 3, at: 9, hours: 4, label: '奈良公園', color: 'see', place: '奈良公園' },
  { day: 3, at: 14, hours: 3, label: '大阪城公園', color: 'see', place: '大阪城公園' },
  { day: 3, at: 18, hours: 3, label: '道頓堀', color: 'eat', place: '道頓堀' },
  { day: 4, at: 10, hours: 2, label: '買伴手禮', color: 'see' },
  { day: 4, at: 14, hours: 2, label: '前往機場', color: 'move' },
  { day: 4, at: 17, hours: 4, label: '飛回台北', color: 'move', note: '大阪當地時間起飛' },
]

export const firstHour = 9
export const lastHour = 21
const travellers = 3
/** Estimates for what has no booking: meals out and tickets, for everyone. */
const estimates = [
  ['其他餐費', 30_000],
  ['門票與零花', 12_000],
] as const

const hourText = (hour: number) => `${String(hour).padStart(2, '0')}:00`

export function travelPlan(today: string) {
  const days = Array.from({ length: tripDays }, (_, i) => addDays(today, leavesAfterDays + i))
  const day = (i: number) => days[i] ?? days[0] ?? today

  const rows = {
    places: places.map(([name, city, type, wish, note]) => ({
      名稱: name,
      城市: city,
      類型: type,
      想去程度: wish,
      筆記: note,
    })),
    bookings: bookings.map((b) => ({
      名稱: b.name,
      類型: b.type,
      日期: day(b.day),
      時間: b.time,
      狀態: b.status,
      ...('place' in b ? { 地點: [b.place] } : {}),
      '費用（範例）': b.cost,
      備註: b.note,
    })),
    plan: stops.map((s) => ({
      項目: s.label,
      日期: day(s.day),
      時間: hourText(s.at),
      ...(s.place ? { 景點: [s.place] } : {}),
      完成: false,
      備註: s.note ?? '',
    })),
  }

  const costs: readonly (readonly [string, number])[] = [
    ...['機票', '住宿', '交通', '餐廳'].map(
      (type) =>
        [`${type}（訂位）`, bookings.filter((b) => b.type === type).reduce((sum, b) => sum + b.cost, 0)] as const,
    ),
    ...estimates,
  ]
  return { days, rows, costs, travellers }
}

export type TravelPlan = ReturnType<typeof travelPlan>

/** The trip's own page: what is decided, and the way to everything else in the project. */
export function overview(
  plan: TravelPlan,
  paths: { readonly calendar: string; readonly data: string; readonly schedule: string; readonly app: string },
): string {
  const first = plan.days[0] ?? ''
  const last = plan.days.at(-1) ?? ''
  return `這是一份範例行程，人名、旅館和價格都是虛構的。隨便改，或叫你的 AI 夥伴改。

- 日期：${longDay(first)}到${longDay(last)}，共 ${tripDays} 天
- 同行：小安、阿哲、美玲
- 住宿：京都車站附近的旅館（虛構）
- 時間都是日本當地時間

## 出發前要做的事

- [ ] 確認護照效期
- [ ] 訂嵐山的午餐
- [ ] 查清水寺當天的開放時間

## 這個專案裡有什麼

- [訂位月曆](${paths.calendar})：機票、住宿和餐廳訂在哪天。打開是本月，按「到最近有資料的」看出發那個月。
- [${nodeNames.data}](${paths.data})：景點、訂位和行程三張表，彼此連著。
- [${nodeNames.schedule}](${paths.schedule})：一天一欄的時間表，下面是花費。
- [${nodeNames.app}](${paths.app})：列出當天行程的 APP，做完一項打一個勾。打開後按「上線」才能打勾。

## 第一天怎麼走

1. ${shortDay(first)}早上從台北出發，下午到京都。
2. 先放行李，再去錦市場吃晚餐。
`
}

/** The schedule as cells: one column a day, one row an hour, and the expenses below. */
export function scheduleGrid(plan: TravelPlan) {
  const hours = Array.from({ length: lastHour - firstHour + 1 }, (_, i) => firstHour + i)
  const header = ['時間', ...plan.days.map((d, i) => `第 ${i + 1} 天 ${shortDay(d)}`)]
  const body = hours.map((h) => [
    // A time of day, as a sheet keeps one: the part of the day that has passed.
    h / 24,
    ...plan.days.map((_, day) => stops.find((s) => s.day === day && s.at === h)?.label ?? ''),
  ])
  const blocks = stops.map((s) => ({
    row: 1 + s.at - firstHour,
    col: 1 + s.day,
    rows: Math.min(s.hours, lastHour - s.at + 1),
    color: colors[s.color],
  }))

  /** Zero-based row where the expense table starts, one empty row below the hours. */
  const expensesAt = body.length + 2
  const items = plan.costs.map(([name, yen]) => [name, yen] as const)
  const firstItem = expensesAt + 2
  const lastItem = firstItem + items.length - 1
  const expenses: (readonly [string, string | number])[] = [
    ['花費（範例）', ''],
    ['項目', '日圓'],
    ...items,
    ['合計', `=SUM(B${firstItem + 1}:B${lastItem + 1})`],
    ['每人', `=ROUND(B${lastItem + 2}/${plan.travellers},0)`],
  ]
  return { header, body, blocks, expensesAt, expenses }
}
