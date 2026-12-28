import type { UiWords } from '../text'

export const text: UiWords = {
  /** For components that put words together: what stands between them is the language's. */
  joins: {
    list: (items: readonly string[]) => items.join('、'),
    /** What there is to say of one thing. */
    details: (said: readonly string[]) => said.join('，'),
  },
  cancel: '取消',
  loading: '读取中…',
  dropFile: '把文件拖到这里',
  chooseFile: '选择文件',
  wrongFile: (names: string) => `不收这种文件：${names}`,
  oneFile: '一次只收一个文件',
  closeDialog: '关闭',
  toasts: '通知',
  closeToast: '关闭通知',
  over: (percent: string) => `超过 ${percent}`,
  noValue: '—',
  change: (up: boolean, by: string) => `${up ? '多' : '少'} ${by}`,
  same: '一样',
  filter: {
    all: '全部',
  },
  image: {
    failed: (alt: string) => (alt ? `读不到图片：${alt}` : '读不到图片'),
    open: (name: string) => `看大图：${name}`,
    position: (n: number, of: number) => `${n} / ${of}`,
    previous: '上一张',
    next: '下一张',
  },
  date: {
    weekdays: ['日', '一', '二', '三', '四', '五', '六'],
    week: (day: string) => `周${day}`,
    spoken: (m: number, d: number, weekday: string, today: boolean) =>
      `${m} 月 ${d} 日 星期${weekday}${today ? '，今天' : ''}`,
    /** The day picked, in words under the days. */
    monthDay: (m: number, d: number) => `${m}月${d}日`,
    weekday: (day: string) => `星期${day}`,
    /** Where there is little room, such as beside a clock. */
    short: (m: number, d: number) => `${m}/${d}`,
    open: '打开日历',
    calendar: '日历',
    previousMonth: '上个月',
    nextMonth: '下个月',
    year: '年份',
    month: '月份',
    yearName: (y: number) => `${y} 年`,
    monthName: (m: number) => `${m} 月`,
    /** All of a date that is known: only the year, a month, a day or a time as well. */
    full: (y: string, m: number, d: number, clock: string) =>
      `${y}年${m ? `${m}月` : ''}${d ? `${d}日` : ''}${clock ? ` ${clock}` : ''}`,
    /** A month below a chart, where there is little room. */
    axisMonth: (m: number) => `${m}月`,
    time: '时间',
    times: '从列表选时间',
    today: '今天',
    clear: '清除',
    done: '完成',
  },
  /** What stands at the hour it is. */
  timeline: {
    now: '现在',
    until: (time: string) => `到 ${time}`,
    untilNextDay: (time: string) => `到隔天 ${time}`,
  },
  chart: {
    empty: '还没有数据',
    asTable: '看表格',
    asChart: '看图表',
    name: '图表',
    blank: '（空白）',
    /** A cell with several values, as the name of a point. */
    several: (values: readonly string[]) => values.join('、'),
    rest: (n: string, sums: string) => `另外 ${n} 项共 ${sums}`,
    partial: (shown: string, total: string) => `只算了前 ${shown} 行，全部有 ${total} 行`,
    monthly: '按月合计',
    yearly: '按年合计',
    missing: (column: string) => `找不到字段“${column}”`,
    tooMany: (n: number) => `只画前 ${n} 组，其他在表格里`,
  },
  carousel: { previous: '往前', next: '往后' },
  loadMore: (left: number) => `加载更多（还有 ${left.toLocaleString('zh-CN')} 条）`,
  stepper: { less: '减少', more: '增加' },
  rating: {
    stars: (n: number) => `${n} 颗星`,
    outOf: (n: string, max: number) => `${n} 颗星，满分 ${max}`,
    none: '还没评分',
  },
  steps: { done: '完成', todo: '还没做', current: (n: number, all: number) => `第 ${n} 步，共 ${all} 步，目前` },
  searchSelect: {
    placeholder: '打字搜索',
    empty: '找不到符合的选项',
    open: '打开菜单',
    clear: '清除',
    remove: (name: string) => `移除 ${name}`,
    done: '完成',
  },
  dateRange: { start: '开始', end: '结束' },
}
