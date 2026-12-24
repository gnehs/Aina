/** What stands in the README's pictures beside Aina's own words and its sample trip: readme-shots.ts. */
import { toSimplified } from '../../languages/zh-cn'
import type { Language } from '../../server/src/core/languages'

const zhTW = {
  person: '小安',
  helper: '小幫手',
  /** What the agent adds to the trip, the newest first, as the changes list them. */
  edits: {
    night: { place: '梅田夜景', reason: '你說想看夜景，第四天晚上加上梅田' },
    shrine: { place: '北野天滿宮', reason: '第三天傍晚有空，補一個走路就到的點' },
    garden: { place: '平安神宮', reason: '照你的話，把平安神宮排進第二天下午' },
  },
  fillIn: '填進每日行程',
  home: '新家佈置',
  shop: {
    name: '木與光',
    links: ['燈具', '會員'],
    cart: '購物車',
    lines: ['橡木立燈，1 盞', '總計 NT$1,290', '送到：台南市中西區'],
    pay: '確認付款',
    quote: '下載估價單',
    look: '看看購物車裡有什麼',
    checkOut: '結帳',
    what: '訂購一盞橡木立燈，送到台南',
    amount: 'NT$1,290',
  },
  /** By what stands in ui/examples/budget.tsx. */
  budget: {
    旅行預算: '旅行預算',
    總花費: '總花費',
    還能花: '還能花',
    筆數: '筆數',
    各類花費: '各類花費',
    每天花費: '每天花費',
    各類預算: '各類預算',
    花費: '花費',
    類別: '類別',
    金額: '金額',
    日期: '日期',
  },
  budgets: '預算',
  kinds: ['住宿', '餐飲', '交通', '門票'],
}
export type ShotWords = typeof zhTW

const en: ShotWords = {
  person: 'Ann',
  helper: 'Helper',
  edits: {
    night: { place: 'Umeda at night', reason: 'You wanted a night view, so I added Umeda on the fourth evening' },
    shrine: { place: 'Kitano Tenmangu', reason: 'The third evening was free. This one is a short walk away' },
    garden: { place: 'Heian Shrine', reason: 'Put Heian Shrine on the second afternoon, as you asked' },
  },
  fillIn: 'Fill in the daily schedule',
  home: 'New home',
  shop: {
    name: 'Oak & Light',
    links: ['Lamps', 'Account'],
    cart: 'Your cart',
    lines: ['Oak floor lamp, 1', 'Total $129.00', 'Deliver to: 12 Maple Street'],
    pay: 'Confirm payment',
    quote: 'Download a quote',
    look: 'See what’s in the cart',
    checkOut: 'Check out',
    what: 'Order one oak floor lamp, delivered to your home',
    amount: '$129.00',
  },
  budget: {
    旅行預算: 'Travel budget',
    總花費: 'Total spent',
    還能花: 'Left to spend',
    筆數: 'Expenses',
    各類花費: 'Spending by category',
    每天花費: 'Spending per day',
    各類預算: 'Budget by category',
    花費: 'Spending',
    類別: 'Category',
    金額: 'Amount',
    日期: 'Date',
  },
  budgets: 'Budgets',
  kinds: ['Lodging', 'Food', 'Transport', 'Tickets'],
}

const ja: ShotWords = {
  person: '遥',
  helper: 'アシスタント',
  edits: {
    night: { place: '梅田の夜景', reason: '夜景が見たいとのことなので、4日目の夜に梅田を追加' },
    shrine: { place: '北野天満宮', reason: '3日目の夕方が空いていたので、歩いて行ける場所を追加' },
    garden: { place: '平安神宮', reason: 'ご希望どおり、平安神宮を2日目の午後に追加' },
  },
  fillIn: '日ごとの予定に記入',
  home: '新居の準備',
  shop: {
    name: '木と灯り',
    links: ['照明', '会員'],
    cart: 'カート',
    lines: ['オークのフロアランプ、1台', '合計 ¥12,900', 'お届け先：東京都台東区'],
    pay: '支払いを確定する',
    quote: '見積書をダウンロード',
    look: 'カートの中身を確認',
    checkOut: '購入手続き',
    what: 'オークのフロアランプを1台注文し、自宅に届ける',
    amount: '¥12,900',
  },
  budget: {
    旅行預算: '旅行の予算',
    總花費: '支出の合計',
    還能花: '残り',
    筆數: '件数',
    各類花費: 'カテゴリ別の支出',
    每天花費: '1日ごとの支出',
    各類預算: 'カテゴリ別の予算',
    花費: '支出',
    類別: 'カテゴリ',
    金額: '金額',
    日期: '日付',
  },
  budgets: '予算',
  kinds: ['宿泊', '食事', '交通', 'チケット'],
}

/** Made from the Traditional Chinese like the rest of zh-CN, but for the keys, which stand in the example. */
const zhCN: ShotWords = JSON.parse(JSON.stringify(zhTW), (_, value) =>
  typeof value === 'string' ? toSimplified(value) : value,
)

export const shotWords: Readonly<Record<Language, ShotWords>> = { 'zh-TW': zhTW, en, ja, 'zh-CN': zhCN }
