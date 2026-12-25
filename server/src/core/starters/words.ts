/**
 * What the sample projects say, in the language of whoever they are made for: names of tables and columns,
 * docs, and the words inside the APP's code. It is content, not code. What happens on which day, and what it
 * costs, is in travel.ts, the same for all. The people, the inn and every number are made up; the places are
 * real public names.
 *
 * What `app` says stands between single quotes in the APP's code, so it has no straight quote of its own.
 */
import type { Language, Words } from '../languages'
import { starters as en } from '../languages/starters.en'
import { starters as ja } from '../languages/starters.ja'
import { starters as zhCN } from '../languages/starters.zh-CN'

const travelName = '旅行安排'
const pages = { overview: '行程總覽', schedule: '每日行程', data: '旅行資料', app: '今天' }
const tables = { places: '景點', bookings: '訂位', plan: '行程' }
const places = {
  kiyomizu: '清水寺',
  inari: '伏見稻荷大社',
  arashiyama: '嵐山渡月橋',
  nishiki: '錦市場',
  kinkakuji: '金閣寺',
  nara: '奈良公園',
  castle: '大阪城公園',
  dotonbori: '道頓堀',
}

export const zhTW = {
  days: {
    weekdays: ['日', '一', '二', '三', '四', '五', '六'],
    /** The way a day is written at the head of a column. */
    short: (month: number, day: number, weekday: string) => `${month}/${day}（${weekday}）`,
    long: (year: number, month: number, day: number, weekday: string) => `${year} 年 ${month}/${day}（${weekday}）`,
  },
  travel: {
    name: travelName,
    pages,
    tables,
    columns: {
      places: { name: '名稱', city: '城市', kind: '類型', wish: '想去程度', note: '筆記' },
      bookings: {
        name: '名稱',
        kind: '類型',
        date: '日期',
        time: '時間',
        status: '狀態',
        place: '地點',
        cost: '費用（範例）',
        note: '備註',
      },
      plan: { item: '項目', date: '日期', time: '時間', place: '景點', done: '完成', note: '備註' },
    },
    cities: { kyoto: '京都', osaka: '大阪', nara: '奈良' },
    placeKinds: { temple: '寺社', walk: '散步', market: '市場', night: '夜景' },
    wishes: { must: '一定去', maybe: '有空再去' },
    bookingKinds: { flight: '機票', stay: '住宿', food: '餐廳', transport: '交通' },
    statuses: { confirmed: '已確認', pending: '待確認', open: '還沒訂' },
    places,
    placeNotes: {
      kiyomizu: '早上人比較少',
      inari: '千本鳥居，穿好走的鞋',
      arashiyama: '順路走竹林',
      nishiki: '邊走邊吃',
      kinkakuji: '離市區遠一點',
      nara: '餵鹿要小心包包',
      dotonbori: '晚上去拍招牌',
    },
    bookings: {
      outbound: '去程班機 台北→大阪',
      inn: '京都車站附近的旅館',
      express: '關西機場到京都的特急',
      tofu: '嵐山湯豆腐午餐',
      dinner: '道頓堀晚餐',
      homebound: '回程班機 大阪→台北',
    },
    bookingNotes: {
      outbound: '三人，範例價格',
      inn: '虛構的旅館，四晚',
      tofu: '小安負責訂',
      homebound: '三人，範例價格',
    },
    /** What is done on the way, beside going to a place. */
    stops: {
      flyOut: '飛往大阪',
      toKyoto: '搭車到京都',
      luggage: '旅館放行李',
      lunch: '二年坂午餐',
      bamboo: '嵐山竹林',
      tofu: '湯豆腐午餐',
      souvenirs: '買伴手禮',
      toAirport: '前往機場',
      flyHome: '飛回台北',
    },
    stopNotes: {
      flyOut: '台北出發，大阪當地時間 12:30 左右抵達',
      luggage: '入住時間以訂房信為準',
      flyHome: '大阪當地時間起飛',
    },
    sheet: {
      /** How wide the hours and a day are, for what is written in them here. */
      widths: { hours: 110, day: 132 } as { hours: number; day: number },
      time: '時間',
      day: (n: number, date: string) => `第 ${n} 天 ${date}`,
      expenses: '花費（範例）',
      item: '項目',
      yen: '日圓',
      booked: (kind: string) => `${kind}（訂位）`,
      meals: '其他餐費',
      tickets: '門票與零花',
      total: '合計',
      each: '每人',
    },
    /** The trip's own page: what is decided, and the way to everything else in the project. */
    overview: (at: {
      first: string
      last: string
      leaving: string
      days: number
      calendar: string
      data: string
      schedule: string
      app: string
    }) => `這是一份範例行程，人名、旅館和價格都是虛構的。隨便改，或叫你的 AI 夥伴改。

- 日期：${at.first}到 ${at.last}，共 ${at.days} 天
- 同行：小安、阿哲、美玲
- 住宿：京都車站附近的旅館（虛構）
- 時間都是日本當地時間

## 出發前要做的事

- [ ] 確認護照效期
- [ ] 訂嵐山的午餐
- [ ] 查清水寺當天的開放時間

## 這個專案裡有什麼

- [訂位月曆](${at.calendar})：機票、住宿和餐廳訂在哪天。打開就是出發那個月。
- [${pages.data}](${at.data})：景點、訂位和行程三張表，彼此連著。
- [${pages.schedule}](${at.schedule})：一天一欄的時間表，下面是花費。
- [${pages.app}](${at.app})：列出當天行程的 APP，做完一項打一個勾。打開後按「上線」才能打勾。

## 第一天怎麼走

1. ${at.leaving}早上從台北出發，下午到京都。
2. 先放行李，再去錦市場吃晚餐。
`,
  },
  app: {
    /** Two comments in the code. */
    whichToday: '「今天」以打開的裝置所在地為準，到了日本就是日本的日期',
    relation: '關聯欄位是「名稱 (編號)」',
    /** An expression in the code: how a tab says the day of `date`. */
    dayLabel: `\`\${date.getUTCMonth() + 1}/\${date.getUTCDate()}（\${'日一二三四五六'[date.getUTCDay()]}）\``,
    between: '、',
    empty: '還沒有行程',
    emptyHint: '在「行程」資料表加上日期和項目。',
    /** The number is worked out by the code, so these say it without a plural. */
    leavesIn: (days: string) => `還有 ${days} 天出發`,
    over: '這趟旅行結束了',
    dayOfTrip: (n: string) => `旅行第 ${n} 天`,
    notSaved: '沒有存到，再試一次',
    preview: '現在是預覽，只能看。按「上線」之後就能打勾。',
    viewer: '你只能看，不能打勾。',
    days: '日期',
    done: '完成',
  },
  welcome: {
    name: '歡迎使用 Aina',
    page: '開始使用',
    /** Whoever was invited is here for a project of someone else's, which may not be shared with them yet. */
    waiting: '等邀你的人把你加進專案，它會出現在左邊的「與我共用」。等的時候可以先做下面的事。',
    /** Sentences to hand an agent, each about something the sample trip really holds. */
    tasks: [
      (trip: string) =>
        `打開 Aina 的「${trip}」，在「${tables.places}」加上「平安神宮」，城市是京都，再把它排進第二天下午的「${tables.plan}」。`,
      (trip: string) => `幫我把「${trip}」的「${pages.overview}」加一段行李清單，五天四夜用的。`,
      (trip: string) =>
        `看一下「${trip}」的「${tables.bookings}」，哪些還沒確認？把要做的事整理在「${pages.overview}」最後面。`,
    ],
    /** What is in square brackets becomes a link where there is something to open. */
    more: {
      doc: '[文件]：寫計畫和筆記，AI 夥伴可以在裡面嵌入資料庫和試算表。',
      sheet: '[試算表]：排時間表、算花費，支援公式。',
      database: '[資料庫]：一筆一筆的資料，可以用表格、月曆、時間軸和圖庫看。',
      files: '[檔案庫]：放照片和文件；Excel、CSV、Word 可以匯入成試算表、資料庫或文件。',
      app: '[APP]：叫 AI 夥伴幫你寫小工具，你按「上線」後就能用。',
      browser: '瀏覽器：在專案裡新增「瀏覽器」，看著 AI 夥伴上網，重要的動作由你核准。',
      terminal: '終端機：在專案裡新增「終端機」，讓你和 AI 夥伴在隔開的環境跑指令。',
      automation: '[自動化]和[密碼管理器]：定時或收到通知時呼叫外部網址，存起來的密碼和金鑰不會給 AI 夥伴看到。',
      invite: '[邀請家人朋友]：建立邀請連結，再到專案的「成員與分享」加他們。',
      share: '邀請家人朋友：到專案的「成員與分享」加人。沒有帳號的人，請管理員邀請。',
    },
    lookAt: (overview: string) => `打開[${pages.overview}](${overview})看它改了什麼。`,
    noTrip: (trip: string) => `還沒有「${trip}」的話，按「新增專案」，選「旅行」範例。`,
    doc: (say: { prompt: string; tasks: string; next: string; trip: string; more: string }) =>
      `帶你的 AI 夥伴上線，讓它做第一件看得到的事。大約五分鐘。

還沒有 AI 夥伴，或想自己先看看？直接跳到最後一段，之後隨時回來。

## 1. 把 AI 夥伴接上來

複製這段話，貼給你的 AI 夥伴（例如 Claude Code 或 Codex，它要支援 MCP 的 OAuth，或能執行指令）：

${say.prompt}

網址換過的話，以[設定裡的「AI 夥伴」](/agents)那一頁的話為準。

接著會這樣：

1. 它請你打開 Aina 的確認頁，有的會直接幫你打開。
2. 頁面上有代碼時，確認和它說的一樣；沒有代碼時，確認「同意後會回到」的是它的網站。再按「連接」。它可以改你所有的專案，私人的除外。只想給它幾個的話，先選「僅允許部分專案」。
3. 它說連上了，就回到這裡做下一步。

不想給 AI 夥伴改或看到的專案，打開它的「成員與分享」，把「所有 AI 夥伴」改成「只讀」或「私人」。

## 2. 叫它做第一件事

挑一句貼給它：

${say.tasks}

${say.next}

## 3. 看它改了什麼，不喜歡就撤銷

打開「${say.trip}」，按右上角的「⋯」，選「修改紀錄」。每一筆都寫著誰改的、為什麼改。哪一筆不想要，按那一筆的「撤銷」。

## 4. 還能做什麼

${say.more}
`,
  },
} as const
export type StarterWords = Words<typeof zhTW>

export const starterWords: Readonly<Record<Language, StarterWords>> = { 'zh-TW': zhTW, en, ja, 'zh-CN': zhCN }
