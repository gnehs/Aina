import { spoken, type Words } from './language'
import { text as en } from './languages/en'
import { text as ja } from './languages/ja'
import { text as zhCN } from './languages/zh-CN'

/** The few words the components say themselves. Everything else comes from whoever uses them. */
export const zhTW = {
  /** For components that put words together: what stands between them is the language's. */
  joins: {
    list: (items: readonly string[]) => items.join('、'),
    /** What there is to say of one thing. */
    details: (said: readonly string[]) => said.join('，'),
  },
  cancel: '取消',
  loading: '讀取中…',
  dropFile: '把檔案拖到這裡',
  chooseFile: '選擇檔案',
  wrongFile: (names: string) => `不收這種檔案：${names}`,
  oneFile: '一次只收一個檔案',
  closeDialog: '關閉',
  toasts: '通知',
  closeToast: '關閉通知',
  over: (percent: string) => `超過 ${percent}`,
  noValue: '—',
  change: (up: boolean, by: string) => `${up ? '多' : '少'} ${by}`,
  same: '一樣',
  filter: {
    all: '全部',
  },
  image: {
    failed: (alt: string) => (alt ? `讀不到圖片：${alt}` : '讀不到圖片'),
    open: (name: string) => `看大圖：${name}`,
    position: (n: number, of: number) => `${n} / ${of}`,
    previous: '上一張',
    next: '下一張',
  },
  date: {
    weekdays: ['日', '一', '二', '三', '四', '五', '六'],
    week: (day: string) => `週${day}`,
    spoken: (m: number, d: number, weekday: string, today: boolean) =>
      `${m} 月 ${d} 日 星期${weekday}${today ? '，今天' : ''}`,
    /** The day picked, in words under the days. */
    monthDay: (m: number, d: number) => `${m}月${d}日`,
    weekday: (day: string) => `星期${day}`,
    /** Where there is little room, such as beside a clock. */
    short: (m: number, d: number) => `${m}/${d}`,
    open: '打開月曆',
    calendar: '月曆',
    previousMonth: '上個月',
    nextMonth: '下個月',
    year: '年份',
    month: '月份',
    yearName: (y: number) => `${y} 年`,
    monthName: (m: number) => `${m} 月`,
    /** All of a date that is known: only the year, a month, a day or a time as well. */
    full: (y: string, m: number, d: number, clock: string) =>
      `${y}年${m ? `${m}月` : ''}${d ? `${d}日` : ''}${clock ? ` ${clock}` : ''}`,
    /** A month below a chart, where there is little room. */
    axisMonth: (m: number) => `${m}月`,
    time: '時間',
    times: '從清單選時間',
    today: '今天',
    clear: '清除',
    done: '完成',
  },
  /** What stands at the hour it is. */
  timeline: {
    now: '現在',
    until: (time: string) => `到 ${time}`,
    untilNextDay: (time: string) => `到隔天 ${time}`,
  },
  chart: {
    empty: '還沒有資料',
    asTable: '看表格',
    asChart: '看圖表',
    name: '圖表',
    blank: '（空白）',
    /** A cell with several values, as the name of a point. */
    several: (values: readonly string[]) => values.join('、'),
    rest: (n: string, sums: string) => `另外 ${n} 項共 ${sums}`,
    partial: (shown: string, total: string) => `只算了前 ${shown} 列，全部有 ${total} 列`,
    monthly: '按月加總',
    yearly: '按年加總',
    missing: (column: string) => `找不到欄位「${column}」`,
    tooMany: (n: number) => `只畫前 ${n} 組，其他在表格裡`,
  },
  carousel: { previous: '往前', next: '往後' },
  loadMore: (left: number) => `載入更多（還有 ${left.toLocaleString('zh-TW')} 筆）`,
  stepper: { less: '減少', more: '增加' },
  rating: {
    stars: (n: number) => `${n} 顆星`,
    outOf: (n: string, max: number) => `${n} 顆星，滿分 ${max}`,
    none: '還沒評分',
  },
  steps: { done: '完成', todo: '還沒做', current: (n: number, all: number) => `第 ${n} 步，共 ${all} 步，目前` },
  searchSelect: {
    placeholder: '打字搜尋',
    empty: '找不到符合的選項',
    open: '打開選單',
    clear: '清除',
    remove: (name: string) => `移除 ${name}`,
    done: '完成',
  },
  dateRange: { start: '開始', end: '結束' },
} as const
export type UiWords = Words<typeof zhTW>

export const text = spoken<UiWords>({ 'zh-TW': zhTW, en, ja, 'zh-CN': zhCN })
