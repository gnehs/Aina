import type { StarterWords } from '../starters/words'

const travelName = '旅行安排'
const pages = { overview: '行程总览', schedule: '每日行程', data: '旅行数据', app: '今天' }
const tables = { places: '景点', bookings: '预订', plan: '行程' }
const places = {
  kiyomizu: '清水寺',
  inari: '伏见稻荷大社',
  arashiyama: '岚山渡月桥',
  nishiki: '锦市场',
  kinkakuji: '金阁寺',
  nara: '奈良公园',
  castle: '大阪城公园',
  dotonbori: '道顿堀',
}

export const starters: StarterWords = {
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
      places: { name: '名称', city: '城市', kind: '类型', wish: '想去程度', note: '笔记' },
      bookings: {
        name: '名称',
        kind: '类型',
        date: '日期',
        time: '时间',
        status: '状态',
        place: '地点',
        cost: '费用（范例）',
        note: '备注',
      },
      plan: { item: '条目', date: '日期', time: '时间', place: '景点', done: '完成', note: '备注' },
    },
    cities: { kyoto: '京都', osaka: '大阪', nara: '奈良' },
    placeKinds: { temple: '寺社', walk: '散步', market: '市场', night: '夜景' },
    wishes: { must: '一定去', maybe: '有空再去' },
    bookingKinds: { flight: '机票', stay: '住宿', food: '餐厅', transport: '交通' },
    statuses: { confirmed: '已确认', pending: '待确认', open: '还没订' },
    places,
    placeNotes: {
      kiyomizu: '早上人比较少',
      inari: '千本鸟居，穿好走的鞋',
      arashiyama: '顺路走竹林',
      nishiki: '边走边吃',
      kinkakuji: '离市区远一点',
      nara: '喂鹿要小心包包',
      dotonbori: '晚上去拍招牌',
    },
    bookings: {
      outbound: '去程航班 台北→大阪',
      inn: '京都车站附近的旅馆',
      express: '关西机场到京都的特急',
      tofu: '岚山汤豆腐午餐',
      dinner: '道顿堀晚餐',
      homebound: '回程航班 大阪→台北',
    },
    bookingNotes: {
      outbound: '三人，范例价格',
      inn: '虚构的旅馆，四晚',
      tofu: '小安负责订',
      homebound: '三人，范例价格',
    },
    /** What is done on the way, beside going to a place. */
    stops: {
      flyOut: '飞往大阪',
      toKyoto: '乘车到京都',
      luggage: '旅馆放行李',
      lunch: '二年坂午餐',
      bamboo: '岚山竹林',
      tofu: '汤豆腐午餐',
      souvenirs: '买伴手礼',
      toAirport: '前往机场',
      flyHome: '飞回台北',
    },
    stopNotes: {
      flyOut: '台北出发，大阪当地时间 12:30 左右抵达',
      luggage: '入住时间以订房邮件为准',
      flyHome: '大阪当地时间起飞',
    },
    sheet: {
      /** How wide the hours and a day are, for what is written in them here. */
      widths: { hours: 110, day: 132 } as { hours: number; day: number },
      time: '时间',
      day: (n: number, date: string) => `第 ${n} 天 ${date}`,
      expenses: '花费（范例）',
      item: '条目',
      yen: '日元',
      booked: (kind: string) => `${kind}（预订）`,
      meals: '其他餐费',
      tickets: '门票与零花',
      total: '合计',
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
    }) => `这是一份范例行程，人名、旅馆和价格都是虚构的。随便改，或叫你的 AI 伙伴改。

- 日期：${at.first}到 ${at.last}，共 ${at.days} 天
- 同行：小安、阿哲、美玲
- 住宿：京都车站附近的旅馆（虚构）
- 时间都是日本当地时间

## 出发前要做的事

- [ ] 确认护照效期
- [ ] 订岚山的午餐
- [ ] 查清水寺当天的开放时间

## 这个项目里有什么

- [预订日历](${at.calendar})：机票、住宿和餐厅订在哪天。打开就是出发那个月。
- [${pages.data}](${at.data})：景点、预订和行程三张表，彼此连着。
- [${pages.schedule}](${at.schedule})：一天一列的时间表，下面是花费。
- [${pages.app}](${at.app})：列出当天行程的 APP，做完一项打一个勾。打开后按“上线”才能打勾。

## 第一天怎么走

1. ${at.leaving}早上从台北出发，下午到京都。
2. 先放行李，再去锦市场吃晚餐。
`,
  },
  app: {
    /** Two comments in the code. */
    whichToday: '“今天”以打开的设备所在地为准，到了日本就是日本的日期',
    relation: '关联字段是“名称 (编号)”',
    /** An expression in the code: how a tab says the day of `date`. */
    dayLabel: `\`\${date.getUTCMonth() + 1}/\${date.getUTCDate()}（\${'日一二三四五六'[date.getUTCDay()]}）\``,
    between: '、',
    empty: '还没有行程',
    emptyHint: '在“行程”数据表加上日期和条目。',
    /** The number is worked out by the code, so these say it without a plural. */
    leavesIn: (days: string) => `还有 ${days} 天出发`,
    over: '这趟旅行结束了',
    dayOfTrip: (n: string) => `旅行第 ${n} 天`,
    notSaved: '没有存到，再试一次',
    preview: '现在是预览，只能看。按“上线”之后就能打勾。',
    viewer: '你只能看，不能打勾。',
    days: '日期',
    done: '完成',
  },
  welcome: {
    name: '欢迎使用 Aina',
    page: '开始使用',
    /** Whoever was invited is here for a project of someone else's, which may not be shared with them yet. */
    waiting: '等邀你的人把你加进项目，它会出现在左边的“与我共享”。等的时候可以先做下面的事。',
    /** Sentences to hand an agent, each about something the sample trip really holds. */
    tasks: [
      (trip: string) =>
        `打开 Aina 的“${trip}”，在“${tables.places}”加上“平安神宫”，城市是京都，再把它排进第二天下午的“${tables.plan}”。`,
      (trip: string) => `帮我把“${trip}”的“${pages.overview}”加一段行李清单，五天四夜用的。`,
      (trip: string) =>
        `看一下“${trip}”的“${tables.bookings}”，哪些还没确认？把要做的事整理在“${pages.overview}”最后面。`,
    ],
    /** What is in square brackets becomes a link where there is something to open. */
    more: {
      doc: '[文档]：写计划和笔记，AI 伙伴可以在里面嵌入数据库和电子表格。',
      sheet: '[电子表格]：排时间表、算花费，支持公式。',
      database: '[数据库]：一条一条的数据，可以用表格、日历、时间轴和图库看。',
      files: '[文件库]：放照片和文档；Excel、CSV、Word 可以导入成电子表格、数据库或文档。',
      app: '[APP]：叫 AI 伙伴帮你写小工具，你按“上线”后就能用。',
      browser: '浏览器：在项目里添加“浏览器”，看着 AI 伙伴上网，重要的动作由你批准。',
      terminal: '终端：在项目里添加“终端”，让你和 AI 伙伴在隔开的环境跑命令。',
      automation: '[自动化]和[密码管理器]：定时或收到通知时调用外部网址，存起来的密码和密钥不会给 AI 伙伴看到。',
      invite: '[邀请家人朋友]：创建邀请链接，再到项目的“成员与分享”加他们。',
      share: '邀请家人朋友：到项目的“成员与分享”加人。没有账号的人，请管理员邀请。',
    },
    lookAt: (overview: string) => `打开[${pages.overview}](${overview})看它改了什么。`,
    noTrip: (trip: string) => `还没有“${trip}”的话，按“新建项目”，选“旅行”范例。`,
    doc: (say: { prompt: string; tasks: string; next: string; trip: string; more: string }) =>
      `带你的 AI 伙伴上线，让它做第一件看得到的事。大约五分钟。

还没有 AI 伙伴，或想自己先看看？直接跳到最后一段，之后随时回来。

## 1. 把 AI 伙伴接上来

复制这段话，贴给你的 AI 伙伴（例如 Claude Code 或 Codex，它要支持 MCP 的 OAuth，或能运行命令）：

${say.prompt}

网址换过的话，以[设置里的“AI 伙伴”](/agents)那一页的话为准。

接着会这样：

1. 它请你打开 Aina 的确认页，有的会直接帮你打开。
2. 页面上有配对码时，确认和它说的一样；没有配对码时，确认“同意后会回到”的是它的网站。再按“连接”。它可以改你所有的项目，私人的除外。只想给它几个的话，先选“仅允许部分项目”。
3. 它说连上了，就回到这里做下一步。

不想给 AI 伙伴改或看到的项目，打开它的“成员与分享”，把“所有 AI 伙伴”改成“只读”或“私人”。

## 2. 叫它做第一件事

挑一句贴给它：

${say.tasks}

${say.next}

## 3. 看它改了什么，不喜欢就撤销

打开“${say.trip}”，按右上角的“⋯”，选“修改记录”。每一条都写着谁改的、为什么改。哪一条不想要，按那一条的“撤销”。

## 4. 还能做什么

${say.more}
`,
  },
}
