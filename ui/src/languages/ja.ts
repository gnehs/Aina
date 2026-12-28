import type { UiWords } from '../text'

export const text: UiWords = {
  /** For components that put words together: what stands between them is the language's. */
  joins: {
    list: (items: readonly string[]) => items.join('、'),
    /** What there is to say of one thing. */
    details: (said: readonly string[]) => said.join('、'),
  },
  cancel: 'キャンセル',
  loading: '読み込み中…',
  dropFile: 'ここにファイルをドラッグ',
  chooseFile: 'ファイルを選択',
  wrongFile: (names: string) => `この種類のファイルは使えません：${names}`,
  oneFile: '一度に選べるファイルは1つだけです',
  closeDialog: '閉じる',
  toasts: '通知',
  closeToast: '通知を閉じる',
  over: (percent: string) => `${percent}超過`,
  noValue: '—',
  change: (up: boolean, by: string) => `${by}${up ? '増' : '減'}`,
  same: '変化なし',
  filter: {
    all: 'すべて',
  },
  image: {
    failed: (alt: string) => (alt ? `画像を読み込めません：${alt}` : '画像を読み込めません'),
    open: (name: string) => `画像を拡大：${name}`,
    position: (n: number, of: number) => `${n} / ${of}`,
    previous: '前の画像',
    next: '次の画像',
  },
  date: {
    weekdays: ['日', '月', '火', '水', '木', '金', '土'],
    week: (day: string) => day,
    spoken: (m: number, d: number, weekday: string, today: boolean) =>
      `${m}月${d}日 ${weekday}曜日${today ? '、今日' : ''}`,
    /** The day picked, in words under the days. */
    monthDay: (m: number, d: number) => `${m}月${d}日`,
    weekday: (day: string) => `${day}曜日`,
    /** Where there is little room, such as beside a clock. */
    short: (m: number, d: number) => `${m}/${d}`,
    open: 'カレンダーを開く',
    calendar: 'カレンダー',
    previousMonth: '前の月',
    nextMonth: '次の月',
    year: '年',
    month: '月',
    yearName: (y: number) => `${y}年`,
    monthName: (m: number) => `${m}月`,
    /** All of a date that is known: only the year, a month, a day or a time as well. */
    full: (y: string, m: number, d: number, clock: string) =>
      `${y}年${m ? `${m}月` : ''}${d ? `${d}日` : ''}${clock ? ` ${clock}` : ''}`,
    /** A month below a chart, where there is little room. */
    axisMonth: (m: number) => `${m}月`,
    time: '時刻',
    times: '一覧から時刻を選択',
    today: '今日',
    clear: 'クリア',
    done: '完了',
  },
  /** What stands at the hour it is. */
  timeline: {
    now: '現在',
    until: (time: string) => `${time} まで`,
    untilNextDay: (time: string) => `翌日 ${time} まで`,
  },
  chart: {
    empty: 'データはまだありません',
    asTable: '表で見る',
    asChart: 'グラフで見る',
    name: 'グラフ',
    blank: '（空白）',
    /** A cell with several values, as the name of a point. */
    several: (values: readonly string[]) => values.join('、'),
    rest: (n: string, sums: string) => `ほか${n}件の合計：${sums}`,
    partial: (shown: string, total: string) => `全${total}行のうち、最初の${shown}行だけを集計しています`,
    monthly: '月ごとの合計',
    yearly: '年ごとの合計',
    missing: (column: string) => `列「${column}」が見つかりません`,
    tooMany: (n: number) => `最初の${n}組だけを描いています。ほかは表で確認できます`,
  },
  carousel: { previous: '前へ', next: '次へ' },
  loadMore: (left: number) => `さらに読み込む（残り${left.toLocaleString('ja')}件）`,
  stepper: { less: '減らす', more: '増やす' },
  rating: {
    stars: (n: number) => `星${n}つ`,
    outOf: (n: string, max: number) => `${max}点満点中${n}点`,
    none: '未評価',
  },
  steps: {
    done: '完了',
    todo: '未完了',
    current: (n: number, all: number) => `全${all}ステップ中${n}ステップ目、現在`,
  },
  searchSelect: {
    placeholder: '入力して検索',
    empty: '一致する選択肢はありません',
    open: '選択肢を開く',
    clear: 'クリア',
    remove: (name: string) => `${name}を外す`,
    done: '完了',
  },
  dateRange: { start: '開始', end: '終了' },
}
