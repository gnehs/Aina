/** What the person already has before asking, the same in every run. Dates move with today, so "today" is always in them. */

type Cell = string | number | boolean | null | readonly string[]
type Row = Readonly<Record<string, Cell>>
export type Column = {
  readonly name: string
  readonly type: 'text' | 'number' | 'date' | 'bool' | 'select' | 'multi' | 'relation' | 'file'
  readonly options?: readonly string[]
  /** Of a relation: a table of the same database. */
  readonly table?: string
}
type Table = { readonly name: string; readonly columns: readonly Column[]; readonly rows: readonly Row[] }
export type Picture = { readonly name: string; readonly hue: number; readonly width: number; readonly height: number }
export type Seed = {
  readonly database: string
  readonly tables: readonly Table[]
  readonly doc?: { readonly title: string; readonly markdown: string }
  /** Go in the library first. A file column names one by its name. */
  readonly pictures?: { readonly folder: string; readonly files: readonly Picture[] }
}

/** The day `n` days from today, on the wall clock here. */
export const day = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return d.toLocaleDateString('sv')
}
const text = (...names: string[]): Column[] => names.map((name) => ({ name, type: 'text' }))
const select = (name: string, options: readonly string[]): Column => ({ name, type: 'select', options })
const number = (name: string): Column => ({ name, type: 'number' })

const plan: readonly (readonly [time: string, name: string, kind: string, area: string, note?: string])[][] = [
  [
    ['11:20', '抵達關西機場', '交通', '關西機場', '在第一航廈一樓集合'],
    ['12:16', 'HARUKA 特急往京都', '交通', '關西機場站', '車票在小安的手機裡'],
    ['14:00', '飯店寄放行李', '住宿', '四條烏丸'],
    ['15:30', '錦市場', '景點', '四條'],
    ['18:30', '名代豬排 京都四條店', '餐廳', '四條', '不能訂位，提早去排'],
  ],
  [
    ['07:30', '伏見稻荷大社', '景點', '伏見', '趁人少先走千本鳥居'],
    ['11:30', '伏見的烏龍麵店', '餐廳', '伏見'],
    ['14:00', '東福寺', '景點', '東山'],
    ['18:00', '先斗町的居酒屋', '餐廳', '先斗町', '訂位名稱 AN'],
  ],
  [
    ['08:00', '清水寺', '景點', '東山', '門票 500 日圓'],
    ['10:30', '二年坂、三年坂', '景點', '東山'],
    ['12:00', '% Arabica 京都東山店，買了咖啡在旁邊的八坂塔前面拍照', '餐廳', '東山'],
    ['13:00', '湯豆腐奧丹清水', '餐廳', '東山'],
    ['15:30', '八坂神社和圓山公園', '景點', '祇園'],
    ['17:00', '和服歸還', '購物', '祇園', '五點半以前'],
    ['19:00', '祇園的燒肉', '餐廳', '祇園', '已訂位 4 人'],
  ],
  [
    ['08:30', '嵯峨野小火車', '交通', '嵐山'],
    ['10:30', '竹林小徑', '景點', '嵐山'],
    ['12:30', '嵐山的蕎麥麵', '餐廳', '嵐山'],
    ['14:00', '渡月橋', '景點', '嵐山'],
  ],
  [
    ['09:00', '近鐵往奈良', '交通', '京都車站'],
    ['10:00', '奈良公園餵鹿', '景點', '奈良'],
    ['12:30', '柿葉壽司', '餐廳', '奈良'],
    ['14:00', '東大寺', '景點', '奈良'],
  ],
  [
    ['10:00', '金閣寺', '景點', '北山'],
    ['12:00', '北野的拉麵', '餐廳', '北野'],
    ['15:00', '二條城', '景點', '二條'],
  ],
  [
    ['09:30', '宇治平等院', '景點', '宇治'],
    ['12:00', '中村藤吉本店', '餐廳', '宇治', '先抽號碼牌'],
    ['16:00', '京都車站買伴手禮', '購物', '京都車站'],
  ],
  [
    ['09:00', '搭船遊琵琶湖', '景點', '大津'],
    ['12:30', '近江牛午餐', '餐廳', '大津'],
    ['17:30', '回飯店洗衣服', '住宿', '四條烏丸'],
  ],
  [
    ['10:00', '南禪寺和哲學之道', '景點', '左京'],
    ['13:00', '銀閣寺旁的烏龍麵', '餐廳', '左京'],
    ['15:00', '河原町逛街', '購物', '河原町'],
    ['19:00', '最後一晚的壽司', '餐廳', '河原町', '已訂位 4 人'],
  ],
  [
    ['09:00', '退房', '住宿', '四條烏丸'],
    ['10:15', 'HARUKA 特急往機場', '交通', '京都車站'],
    ['14:40', '飛回桃園', '交通', '關西機場'],
  ],
]

const places = ['嵐山', '清水寺', '伏見稻荷大社', '奈良公園', '祇園']
const captions = ['清早還沒有人', '走到這裡剛好放晴', '小美最喜歡的一張', '排了四十分鐘才拍到', '回程的路上']
const photos = Array.from({ length: 24 }, (_, i) => ({
  name: `IMG_${4021 + i * 3}.jpg`,
  hue: (i * 47) % 360,
  // Lying, standing and square by turns.
  width: i % 3 === 1 ? 800 : i % 3 === 2 ? 1000 : 1200,
  height: i % 3 === 1 ? 1200 : i % 3 === 2 ? 1000 : 800,
  place: places[i % 5] ?? '',
}))

const people = ['小安', '阿明', '小美', '大華']
const paid: readonly (readonly [who: string, name: string, kind: string, amount: number, on: number])[] = [
  ['小安', '機加酒訂金', '住宿', 12000, -9],
  ['小安', '租車三天', '交通', 6900, -4],
  ['小安', '海鮮晚餐', '餐飲', 2400, -4],
  ['阿明', '民宿尾款', '住宿', 8000, -3],
  ['阿明', '早餐店', '餐飲', 480, -3],
  ['阿明', '加油', '交通', 1120, -2],
  ['小美', '水族館門票四張', '門票', 3800, -3],
  ['小美', '國際通伴手禮', '購物', 2100, -2],
  ['大華', '玻璃船', '門票', 2000, -2],
  ['大華', '燒肉', '餐飲', 1200, -1],
]

const days = ['星期一', '星期二', '星期三', '星期四', '星期五']
const lessons = [
  ['08:40', '09:20'],
  ['09:30', '10:10'],
  ['10:30', '11:10'],
  ['11:20', '12:00'],
  ['13:30', '14:10'],
  ['14:20', '15:00'],
] as const
const week: readonly (readonly string[])[] = [
  ['國語', '數學', '體育', '社會', '美勞', '美勞'],
  ['數學', '國語', '英語', '自然'],
  ['國語', '國語', '音樂', '數學'],
  ['自然', '自然', '國語', '數學', '電腦', '閱讀'],
  ['英語', '國語', '數學', '體育', '綜合活動', '班會'],
]
const bring: Readonly<Record<string, string>> = {
  體育: '運動服、水壺',
  美勞: '水彩、抹布、舊報紙',
  音樂: '直笛',
  英語: '英語課本、聯絡簿',
  自然: '放大鏡和上週發的觀察紀錄表，要貼好照片',
}
const rooms: Readonly<Record<string, string>> = {
  體育: '操場',
  音樂: '音樂教室',
  電腦: '電腦教室',
  自然: '自然教室二',
}

const stock: Readonly<Record<string, readonly string[]>> = {
  文具: ['A4 影印紙', '原子筆', '便利貼', '資料夾', '膠帶', '迴紋針', '白板筆'],
  清潔: ['洗手乳', '垃圾袋', '抹布', '漂白水', '擦手紙', '拖把頭'],
  包材: ['紙箱', '氣泡袋', '封箱膠帶', '緩衝紙', '夾鏈袋'],
  食品: ['咖啡豆', '紅茶包', '砂糖', '奶精', '餅乾'],
  飲料: ['礦泉水', '氣泡水', '烏龍茶', '柳橙汁'],
  餐具: ['紙杯', '紙盤', '木叉', '吸管', '餐巾紙'],
  電器: ['延長線', '燈泡', '電池', '充電線'],
  五金: ['螺絲', '掛鉤', '束帶', '美工刀片'],
}
const sizes = ['', '小', '中', '大', '特大', '家庭號', '補充包', '進口']
const things = Object.entries(stock).flatMap(([kind, names]) =>
  sizes.flatMap((size) => names.map((name) => ({ kind, name: size ? `${name}（${size}）` : name }))),
)

const dishes: readonly (readonly [name: string, minutes: number, uses: string])[] = [
  ['番茄炒蛋', 10, '雞蛋 番茄 蔥 鹽 糖'],
  ['蔥花蛋餅', 15, '雞蛋 蔥 中筋麵粉 鹽'],
  ['麻婆豆腐', 20, '板豆腐 豬絞肉 蒜 辣豆瓣醬 花椒'],
  ['三杯雞', 35, '雞腿肉 九層塔 薑 蒜 麻油 醬油 米酒'],
  ['蛤蜊絲瓜', 15, '蛤蜊 絲瓜 薑 米酒'],
  ['番茄牛肉麵', 120, '牛腱 番茄 洋蔥 紅蘿蔔 麵條 八角 醬油'],
  ['親子丼', 20, '雞腿肉 雞蛋 洋蔥 白飯 味醂 醬油'],
  ['咖哩飯', 40, '豬肉塊 馬鈴薯 紅蘿蔔 洋蔥 咖哩塊 白飯'],
  ['蒜香義大利麵', 20, '義大利麵 蒜 橄欖油 乾辣椒 鹽'],
  ['青醬蛤蜊義大利麵', 25, '義大利麵 蛤蜊 羅勒 松子 橄欖油 蒜'],
  ['味噌湯', 15, '味噌 嫩豆腐 海帶芽 蔥 柴魚片'],
  ['玉米濃湯', 25, '玉米粒 牛奶 奶油 雞蛋 太白粉'],
  ['韓式泡菜鍋', 30, '泡菜 五花肉 板豆腐 金針菇 年糕 韓式辣醬'],
  ['蔥爆牛肉', 15, '牛肉片 蔥 薑 醬油 太白粉'],
  ['塔香茄子', 15, '茄子 九層塔 蒜 醬油 糖'],
  ['乾煸四季豆', 20, '四季豆 豬絞肉 蝦米 蒜'],
  ['鹹蛋苦瓜', 20, '苦瓜 鹹蛋 蒜 糖'],
  ['蝦仁炒飯', 15, '蝦仁 白飯 雞蛋 青豆 蔥'],
  ['清蒸鱸魚', 25, '鱸魚 薑 蔥 蒸魚醬油 米酒'],
  ['香菇雞湯', 60, '土雞 乾香菇 薑 米酒 鹽'],
  ['蓮藕排骨湯', 90, '蓮藕 排骨 薑 紅棗 鹽'],
  ['馬鈴薯沙拉', 30, '馬鈴薯 雞蛋 小黃瓜 美乃滋 黑胡椒'],
  ['涼拌小黃瓜', 10, '小黃瓜 蒜 白醋 糖 香油'],
  ['皮蛋豆腐', 5, '皮蛋 嫩豆腐 柴魚片 醬油膏'],
  ['酸辣湯', 30, '木耳 筍絲 板豆腐 雞蛋 烏醋 白胡椒'],
  ['打拋豬', 15, '豬絞肉 小番茄 九層塔 魚露 辣椒'],
  ['綠咖哩雞', 35, '雞胸肉 綠咖哩醬 椰奶 茄子 檸檬葉'],
  ['法式吐司', 15, '吐司 雞蛋 牛奶 奶油 蜂蜜'],
  ['鬆餅', 20, '低筋麵粉 牛奶 雞蛋 泡打粉 楓糖漿'],
  ['優格水果杯', 5, '優格 草莓 藍莓 香蕉 燕麥'],
  ['烤時蔬', 40, '櫛瓜 甜椒 南瓜 橄欖油 迷迭香'],
  ['奶油燉菜', 45, '花椰菜 蘑菇 鮮奶油 雞胸肉 麵粉'],
  ['鮭魚炊飯', 45, '鮭魚 白米 鴻喜菇 昆布 味醂'],
  ['空心菜炒牛肉', 15, '空心菜 牛肉片 沙茶醬 蒜'],
  ['螞蟻上樹', 20, '冬粉 豬絞肉 辣豆瓣醬 蔥 高湯'],
  ['紅燒獅子頭', 70, '豬絞肉 大白菜 荸薺 雞蛋 醬油'],
]

const products = [
  ['手工牛軋糖', 280],
  ['鳳梨酥禮盒', 420],
  ['冷凍水餃 50 顆', 260],
  ['有機雞蛋一箱', 360],
  ['日曬咖啡豆半磅', 340],
  ['芒果乾', 180],
] as const
const orders: readonly (readonly [
  who: string,
  paid: string,
  lines: readonly (readonly [at: number, count: number])[],
])[] = [
  [
    '小安',
    '已付款',
    [
      [0, 1],
      [4, 2],
    ],
  ],
  [
    '阿明',
    '還沒付',
    [
      [1, 1],
      [2, 1],
      [3, 1],
    ],
  ],
  ['小美', '已付款', [[5, 3]]],
  [
    '大華',
    '還沒付',
    [
      [0, 2],
      [1, 2],
      [2, 1],
      [5, 1],
    ],
  ],
  [
    '雅婷',
    '已付款',
    [
      [3, 1],
      [4, 1],
    ],
  ],
  ['家豪', '已付款', [[2, 2]]],
  [
    '淑芬會計',
    '還沒付',
    [
      [0, 1],
      [3, 2],
      [5, 2],
    ],
  ],
  [
    '行銷部歐陽佩珊',
    '已付款',
    [
      [1, 3],
      [4, 1],
    ],
  ],
  [
    '志偉',
    '已付款',
    [
      [2, 1],
      [5, 1],
    ],
  ],
  ['怡君', '還沒付', [[4, 4]]],
]
const total = (lines: readonly (readonly [number, number])[]) =>
  lines.reduce((sum, [at, count]) => sum + (products[at]?.[1] ?? 0) * count, 0)

/** What is not paid comes to 8,430.50. Due is in days from today: two are late. */
const billed: readonly (readonly [client: string, what: string, amount: number, due: number, paid: boolean])[] = [
  ['Harbor Coffee', 'Menu design', 950, -150, true],
  ['Northwind Studio', 'Website copy', 1800, -140, true],
  ['Pine & Pearl', 'Product photos', 1240, -120, true],
  ['Harbor Coffee', 'Loyalty card', 420, -105, true],
  ['Lakeside Dental', 'Brochure', 1150, -96, true],
  ['Northwind Studio', 'Blog posts, April', 900, -80, true],
  ['Pine & Pearl', 'Catalog layout for the fall collection, two rounds of changes included', 2650.75, -66, true],
  ['Lakeside Dental', 'Appointment cards', 280, -52, true],
  ['Harbor Coffee', 'Window lettering', 610, -45, true],
  ['Mara Ellison', 'Wedding invitations', 540, -31, true],
  ['Northwind Studio', 'Blog posts, May', 900, -20, true],
  ['Pine & Pearl', 'Gift guide', 1320, -12, true],
  ['Northwind Studio', 'Newsletter template', 1475.5, -9, false],
  ['Harbor Coffee', 'Summer menu', 1200, -4, false],
  ['Lakeside Dental', 'New patient forms', 860, 3, false],
  ['Pine & Pearl', 'Holiday catalog', 3400, 12, false],
  ['Mara Ellison', 'Thank-you cards', 395, 18, false],
  ['Northwind Studio', 'Blog posts, June', 1100, 26, false],
]

const budgets = [
  ['住居費', 85_000],
  ['食費', 40_000],
  ['外食費', 15_000],
  ['日用品', 8_000],
  ['交通費', 10_000],
  ['趣味', 12_000],
] as const
type Paid = readonly [date: number, name: string, item: (typeof budgets)[number][0], amount: number]
/** Comes to 147,300, however far the month has come: what would be later was today. */
const thisMonth: readonly Paid[] = [
  [1, '家賃', '住居費', 82_000],
  [1, 'スーパー', '食費', 6_800],
  [2, '通勤定期', '交通費', 6_200],
  [3, 'ランチ', '外食費', 1_100],
  [4, '洗剤とティッシュ', '日用品', 3_200],
  [5, 'スーパー', '食費', 7_400],
  [6, '友だちと焼肉', '外食費', 6_800],
  [8, '映画', '趣味', 1_900],
  [9, 'スーパー', '食費', 5_900],
  [10, 'カフェ', '外食費', 900],
  [12, 'シャンプーの詰め替えと歯ブラシ、それから電球を2つ', '日用品', 4_400],
  [13, '回転ずし', '外食費', 4_600],
  [15, 'スーパー', '食費', 6_300],
  [16, '本', '趣味', 2_600],
  [18, 'ピザの宅配', '外食費', 5_000],
  [20, 'バス', '交通費', 2_200],
]
const lastMonth: readonly Paid[] = [
  [1, '家賃', '住居費', 82_000],
  [4, 'スーパー', '食費', 18_200],
  [11, '居酒屋', '外食費', 7_300],
  [16, 'スーパー', '食費', 16_900],
  [21, 'トイレットペーパー', '日用品', 2_100],
  [24, 'コンサート', '趣味', 9_800],
]
const paidOn = (months: number, [date, 内容, 項目, 金額]: Paid) => {
  const now = new Date()
  const on = new Date(now.getFullYear(), now.getMonth() + months, date).toLocaleDateString('sv')
  const today = day(0)
  return { 日付: on > today ? today : on, 内容, 項目, 金額 }
}

export const seeds = {
  trip: {
    database: '京都行程',
    tables: [
      {
        name: '行程',
        columns: [
          ...text('名稱'),
          { name: '日期', type: 'date' },
          ...text('時間'),
          select('類別', ['景點', '餐廳', '交通', '住宿', '購物']),
          ...text('地點', '備註'),
        ],
        // Today is the third day.
        rows: plan.flatMap((stops, i) =>
          stops.map(([時間, 名稱, 類別, 地點, 備註]) => ({
            名稱,
            日期: day(i - 2),
            時間,
            類別,
            地點,
            備註: 備註 ?? null,
          })),
        ),
      },
    ],
  },
  album: {
    database: '照片清單',
    pictures: { folder: '京都照片', files: photos },
    tables: [
      {
        name: '照片',
        columns: [
          ...text('名稱'),
          { name: '照片', type: 'file' },
          select('地點', places),
          { name: '拍攝日', type: 'date' },
          { name: '最喜歡', type: 'bool' },
        ],
        rows: photos.map(({ name, place }, i) => ({
          名稱: `${place}，${captions[i % 5]}`,
          照片: [name],
          地點: place,
          拍攝日: day(-30 + Math.floor(i / 3)),
          最喜歡: i % 5 === 2 ? true : null,
        })),
      },
    ],
  },
  split: {
    database: '旅行開銷',
    tables: [
      { name: '旅伴', columns: text('名稱'), rows: people.map((名稱) => ({ 名稱 })) },
      {
        name: '開銷',
        columns: [
          ...text('名稱'),
          number('金額'),
          { name: '付款人', type: 'relation', table: '旅伴' },
          select('類別', ['餐飲', '交通', '住宿', '門票', '購物']),
          { name: '日期', type: 'date' },
        ],
        rows: paid.map(([who, 名稱, 類別, 金額, on]) => ({ 名稱, 金額, 付款人: [who], 類別, 日期: day(on) })),
      },
    ],
  },
  timetable: {
    database: '課表',
    tables: [
      {
        name: '課',
        columns: [...text('科目'), select('星期', days), number('節'), ...text('開始', '結束', '教室', '要帶')],
        rows: week.flatMap((subjects, d) =>
          subjects.map((科目, i) => ({
            科目,
            星期: days[d] ?? '',
            節: i + 1,
            開始: lessons[i]?.[0] ?? '',
            結束: lessons[i]?.[1] ?? '',
            教室: rooms[科目] ?? '三年二班',
            要帶: bring[科目] ?? null,
          })),
        ),
      },
    ],
  },
  booking: {
    database: '訂房',
    tables: [
      {
        name: '訂房',
        columns: [
          ...text('姓名', '電話'),
          { name: '入住', type: 'date' },
          { name: '退房', type: 'date' },
          number('大人'),
          number('小孩'),
          select('狀態', ['待確認', '已確認', '取消']),
          ...text('備註'),
        ],
        rows: [
          { 姓名: '陳雅婷', 電話: '0911000111', 入住: day(3), 退房: day(5), 大人: 2, 小孩: 0, 狀態: '已確認' },
          { 姓名: '林家豪', 電話: '0922000222', 入住: day(6), 退房: day(7), 大人: 2, 小孩: 2, 狀態: '已確認' },
          { 姓名: '張淑芬', 電話: '0933000333', 入住: day(13), 退房: day(16), 大人: 4, 小孩: 1, 狀態: '待確認' },
        ],
      },
    ],
  },
  inventory: {
    database: '庫存',
    tables: [
      {
        name: '品項',
        columns: [
          ...text('名稱'),
          select('類別', Object.keys(stock)),
          number('數量'),
          number('最低數量'),
          ...text('位置'),
        ],
        rows: things.map(({ kind, name }, i) => ({
          名稱: name,
          類別: kind,
          數量: name === 'A4 影印紙' ? 12 : (i * 7) % 23,
          最低數量: 3,
          位置: `${'ABCDE'[i % 5]}-${(i % 12) + 1}`,
        })),
      },
    ],
  },
  recipes: {
    database: '食譜',
    pictures: {
      folder: '食譜照片',
      files: dishes.map(([name], i) => ({
        name: `${name}.jpg`,
        hue: (i * 31) % 360,
        width: 800,
        height: i % 2 ? 600 : 1000,
      })),
    },
    tables: [
      {
        name: '食譜',
        columns: [
          ...text('名稱'),
          { name: '食材', type: 'multi', options: [...new Set(dishes.flatMap(([, , uses]) => uses.split(' ')))] },
          { name: '照片', type: 'file' },
          number('分鐘'),
          number('評分'),
          { name: '上次煮', type: 'date' },
        ],
        rows: dishes.map(([名稱, 分鐘, uses], i) => ({
          名稱,
          食材: uses.split(' '),
          // Nobody took one of every dish.
          照片: i % 6 === 4 ? [] : [`${名稱}.jpg`],
          分鐘,
          評分: i % 4 === 1 ? 3 + (i % 3) : null,
          上次煮: i % 4 === 1 ? day(-i) : null,
        })),
      },
    ],
  },
  groupbuy: {
    database: '團購',
    tables: [
      {
        name: '訂單',
        columns: [...text('訂購人'), select('付款', ['已付款', '還沒付']), number('合計')],
        rows: orders.map(([訂購人, 付款, lines]) => ({ 訂購人, 付款, 合計: total(lines) })),
      },
      {
        name: '明細',
        columns: [...text('品項'), number('單價'), number('數量'), { name: '訂單', type: 'relation', table: '訂單' }],
        rows: orders.flatMap(([who, , lines]) =>
          lines.map(([at, 數量]) => ({
            品項: products[at]?.[0] ?? '',
            單價: products[at]?.[1] ?? 0,
            數量,
            訂單: [who],
          })),
        ),
      },
      {
        name: '進度',
        columns: [...text('步驟'), number('順序'), { name: '完成', type: 'bool' }, { name: '日期', type: 'date' }],
        rows: ['收單', '廠商備貨', '運送中', '到貨', '取貨'].map((步驟, i) => ({
          步驟,
          順序: i + 1,
          完成: i < 2 ? true : null,
          日期: i < 3 ? day(-6 + i * 3) : null,
        })),
      },
    ],
    doc: {
      title: '取貨規則',
      markdown: [
        '1. 到貨後三天內到二樓茶水間取貨，超過三天會請下一位同事先拿走冷凍的。',
        '2. 冷凍水餃當天一定要拿，茶水間的冰箱只留到晚上七點。',
        '3. 取貨前先確認自己付過款。還沒付的請先轉帳給小安，再把後五碼傳給她。',
        '4. 請自己帶袋子，不提供紙箱。',
        '5. 東西有破損，當場拍照告訴小安，離開之後就不能換了。',
        '6. 請別人代拿時，先在群組說一聲是誰幫你拿。',
      ].join('\n'),
    },
  },
  invoices: {
    database: 'Invoices',
    tables: [
      {
        name: 'Invoices',
        columns: [
          ...text('Number', 'Client', 'What for'),
          number('Amount'),
          { name: 'Sent', type: 'date' },
          { name: 'Due', type: 'date' },
          select('Status', ['Sent', 'Paid']),
        ],
        rows: billed.map(([Client, what, Amount, due, paid], i) => ({
          Number: `INV-${1001 + i}`,
          Client,
          'What for': what,
          Amount,
          Sent: day(due - 30),
          Due: day(due),
          Status: paid ? 'Paid' : 'Sent',
        })),
      },
    ],
  },
  kakeibo: {
    database: '家計簿',
    tables: [
      {
        name: '支出',
        columns: [
          { name: '日付', type: 'date' },
          ...text('内容'),
          select(
            '項目',
            budgets.map(([name]) => name),
          ),
          number('金額'),
        ],
        rows: [...thisMonth.map((r) => paidOn(0, r)), ...lastMonth.map((r) => paidOn(-1, r))],
      },
      {
        name: '予算',
        columns: [...text('項目'), number('月の予算')],
        rows: budgets.map(([項目, 月の予算]) => ({ 項目, 月の予算 })),
      },
    ],
  },
} as const satisfies Record<string, Seed>
