import type { UiWords } from '../text'

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthName = (m: number) => months[m - 1] ?? String(m)
const list = (items: readonly string[]) => new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(items)

export const text: UiWords = {
  /** For components that put words together: what stands between them is the language's. */
  joins: {
    list: (items: readonly string[]) => list(items),
    /** What there is to say of one thing. */
    details: (said: readonly string[]) => said.join(', '),
  },
  cancel: 'Cancel',
  loading: 'Loading…',
  dropFile: 'Drop a file here',
  chooseFile: 'Choose a file',
  wrongFile: (names: string) => `This kind of file isn’t accepted: ${names}`,
  oneFile: 'Only one file at a time',
  closeDialog: 'Close',
  toasts: 'Notifications',
  closeToast: 'Close notification',
  over: (percent: string) => `${percent} over`,
  noValue: '—',
  change: (up: boolean, by: string) => `${by} ${up ? 'more' : 'less'}`,
  same: 'No change',
  filter: {
    all: 'All',
  },
  image: {
    failed: (alt: string) => (alt ? `Can’t load the image: ${alt}` : 'Can’t load the image'),
    open: (name: string) => `View larger: ${name}`,
    position: (n: number, of: number) => `${n} / ${of}`,
    previous: 'Previous image',
    next: 'Next image',
  },
  date: {
    weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    week: (day: string) => day,
    spoken: (m: number, d: number, weekday: string, today: boolean) =>
      `${weekday}, ${monthName(m)} ${d}${today ? ', today' : ''}`,
    /** The day picked, in words under the days. */
    monthDay: (m: number, d: number) => `${monthName(m)} ${d}`,
    weekday: (day: string) => day,
    /** Where there is little room, such as beside a clock. */
    short: (m: number, d: number) => `${monthName(m)} ${d}`,
    open: 'Open calendar',
    calendar: 'Calendar',
    previousMonth: 'Previous month',
    nextMonth: 'Next month',
    year: 'Year',
    month: 'Month',
    yearName: (y: number) => String(y),
    monthName,
    /** All of a date that is known: only the year, a month, a day or a time as well. */
    full: (y: string, m: number, d: number, clock: string) =>
      `${m ? `${monthName(m)} ${d ? `${d}, ` : ''}` : ''}${y}${clock ? `, ${clock}` : ''}`,
    /** A month below a chart, where there is little room. */
    axisMonth: (m: number) => monthName(m),
    time: 'Time',
    times: 'Choose a time from the list',
    today: 'Today',
    clear: 'Clear',
    done: 'Done',
  },
  /** What stands at the hour it is. */
  timeline: {
    now: 'Now',
    until: (time: string) => `until ${time}`,
    untilNextDay: (time: string) => `until ${time} the next day`,
  },
  chart: {
    empty: 'No data yet',
    asTable: 'View as table',
    asChart: 'View as chart',
    name: 'Chart',
    blank: '(blank)',
    /** A cell with several values, as the name of a point. */
    several: (values: readonly string[]) => values.join(', '),
    rest: (n: string, sums: string) => `${n} more, ${sums} in total`,
    partial: (shown: string, total: string) => `Only the first ${shown} of ${total} rows are counted`,
    monthly: 'Totals by month',
    yearly: 'Totals by year',
    missing: (column: string) => `Column “${column}” wasn’t found`,
    tooMany: (n: number) => `Only the first ${n} series are drawn. The rest are in the table`,
  },
  carousel: { previous: 'Previous', next: 'Next' },
  loadMore: (left: number) => `Load more (${left.toLocaleString('en')} left)`,
  stepper: { less: 'Decrease', more: 'Increase' },
  rating: {
    stars: (n: number) => `${n} ${n === 1 ? 'star' : 'stars'}`,
    outOf: (n: string, max: number) => `${n} out of ${max} stars`,
    none: 'Not rated yet',
  },
  steps: {
    done: 'Done',
    todo: 'Not done yet',
    current: (n: number, all: number) => `Step ${n} of ${all}, current`,
  },
  searchSelect: {
    placeholder: 'Type to search',
    empty: 'No matching options',
    open: 'Open menu',
    clear: 'Clear',
    remove: (name: string) => `Remove ${name}`,
    done: 'Done',
  },
  dateRange: { start: 'Start', end: 'End' },
}
