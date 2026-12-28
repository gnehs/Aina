/** What stands in the README's pictures beside Aina's own words and its sample trip: readme-shots.ts. */
import { toSimplified } from '../../languages/zh-cn'
import type { Language } from '../../server/src/core/languages'

const zhTW = {
  person: '小安',
  helper: '小幫手',
  /** What the agent adds to the trip, the newest first, as the changes list them. */
  edits: {
    night: { place: '手宮公園', reason: '照你的話，第二天早上先去手宮公園' },
    market: { place: '旭川朝市', reason: '出發去動物園前有空，順路逛一下' },
    park: { place: '中島公園', reason: '最後一個整天早上，飯店走路就到' },
  },
  home: '新家佈置',
  shop: {
    name: '木與光',
    links: ['燈具', '會員'],
    cart: '購物車',
    lines: ['橡木立燈，1 盞', '總計 NT$1,290', '送到：台南市中西區'],
    pay: '確認付款',
    quote: '下載估價單',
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
    night: { place: 'Temiya Park', reason: 'Put Temiya Park on the second morning, as you asked' },
    market: { place: 'Asahikawa market', reason: 'There’s time before the zoo, and it’s on the way' },
    park: { place: 'Nakajima Park', reason: 'The last full morning was free. It’s a short walk from the hotel' },
  },
  home: 'New home',
  shop: {
    name: 'Oak & Light',
    links: ['Lamps', 'Account'],
    cart: 'Your cart',
    lines: ['Oak floor lamp, 1', 'Total $129.00', 'Deliver to: 12 Maple Street'],
    pay: 'Confirm payment',
    quote: 'Download a quote',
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
    night: { place: '手宮公園', reason: 'ご希望どおり、2日目の朝に手宮公園を追加' },
    market: { place: '旭川の朝市', reason: '動物園の前に時間があるので、道すがら寄れます' },
    park: { place: '中島公園', reason: '最後の朝が空いていたので、宿から歩ける公園を追加' },
  },
  home: '新居の準備',
  shop: {
    name: '木と灯り',
    links: ['照明', '会員'],
    cart: 'カート',
    lines: ['オークのフロアランプ、1台', '合計 ¥12,900', 'お届け先：東京都台東区'],
    pay: '支払いを確定する',
    quote: '見積書をダウンロード',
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
