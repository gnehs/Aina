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
    between: '、',
    empty: '還沒有行程',
    emptyHint: '在「行程」資料表加上日期和項目。',
    freeDay: '這天沒有行程',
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
  /** The sample of the food map (food.ts). Names of shops, addresses and dishes are data, and stay as they are. */
  food: {
    name: '台灣美食地圖',
    pages: { app: '美食地圖', data: '得獎名單', about: '使用說明' },
    tables: { stores: '店家', awards: '得獎紀錄' },
    columns: {
      stores: {
        name: '店名',
        city: '縣市',
        address: '地址',
        phone: '電話',
        cuisine: '菜系',
        lat: '緯度',
        lng: '經度',
        located: '定位方式',
        otherNames: '其他名稱',
        note: '備註',
        demo: '示範（虛構）',
      },
      awards: {
        name: '名稱',
        store: '店家',
        prize: '獎項',
        year: '年份',
        count: '得獎數',
        dishes: '得獎菜色',
        source: '來源',
        fresh: '新入選',
      },
    },
    prizes: { plate: '鍋氣獎', sweet: '糖霜獎', bib: '巷口推薦' },
    /** A shop's address, as far as a made-up one goes. */
    address: '{city}{district}',
    methods: { official: '官方地圖', address: '依地址推算', open: '開放資料比對', missing: '待補' },
    cities: {
      taipei: '台北市',
      newTaipei: '新北市',
      taoyuan: '桃園市',
      taichung: '台中市',
      tainan: '台南市',
      kaohsiung: '高雄市',
      keelung: '基隆市',
      hsinchuCity: '新竹市',
      hsinchuCounty: '新竹縣',
      miaoli: '苗栗縣',
      changhua: '彰化縣',
      nantou: '南投縣',
      yunlin: '雲林縣',
      chiayiCity: '嘉義市',
      chiayiCounty: '嘉義縣',
      pingtung: '屏東縣',
      yilan: '宜蘭縣',
      hualien: '花蓮縣',
      taitung: '台東縣',
      penghu: '澎湖縣',
      kinmen: '金門縣',
      lienchiang: '連江縣',
      online: '線上通路',
    },
    doc: (at: {
      app: string
      data: string
      names: { project: string; stores: string; awards: string; app: string }
      stores: Readonly<Record<string, string>>
      awards: Readonly<Record<string, string>>
    }) => `**這裡的店家和獎項全部是虛構的**，給你試玩用。真實的得獎名單因為資料授權，沒辦法放進 Aina。想看真的名單，可以請你的 AI 夥伴去找，加進這個專案。

## 換成真的名單

把「想看的名單」那一行改成你要的，再整段貼給你的 AI 夥伴：

\`\`\`text
幫我把 Aina 專案「${at.names.project}」裡的示範資料換成真實的美食得獎名單。
想看的名單：（寫在這裡）

1. 先找名單的出處。讀任何網站以前，先看它准不准自動讀取。不准就停下來告訴我，改用我給你的檔案或貼給你的內容。
2. 刪掉「${at.names.stores}」和「${at.names.awards}」裡原本的示範資料。
3. 「${at.names.stores}」一家一列：${at.stores.name}、${at.stores.city}、${at.stores.address}、${at.stores.phone}（只放店家公開的市話）、${at.stores.cuisine}、${at.stores.lat}、${at.stores.lng}、${at.stores.located}（寫座標是怎麼查到的）、${at.stores.otherNames}、${at.stores.note}。「${at.stores.demo}」不要勾。
4. 座標照地址從公開的地圖資料查。查不到就留空，不要猜。
5. 「${at.names.awards}」一筆得獎紀錄一列：${at.awards.name}、${at.awards.store}（選那一家）、${at.awards.prize}、${at.awards.year}、${at.awards.count}、${at.awards.dishes}（用「、」隔開）、${at.awards.source}（一定要放你查到的網址）、${at.awards.fresh}。
6. 名單上的獎項名稱和年份直接加成新的選項。
7. APP「${at.names.app}」的封面（aina.json 和 cover.html）還寫著示範的獎項名稱，一起改掉。
8. 做完告訴我加了幾家，哪些查不到。
\`\`\`

## 怎麼玩

打開[美食地圖](${at.app})。

- 地圖上紅色方牌是鍋氣獎，黃色圓牌是糖霜獎，數字是得了幾個獎；藍色菱形是巷口推薦。
- 用獎項、年份、縣市和得獎數篩選，或搜尋店名、菜色和地址。
- 按一家店看歷年得獎和得獎的菜。

## 第一次打開要等一下

第一次打開要下載畫面用的套件和全台灣的地圖（約 250 MB），放 Aina 的那台電腦要連得到網路。準備好以後就很快了。

## 想分享給別人

現在只有你打得開。打開 APP 按「上線」，再決定誰能看。

## 自己加一家

打開[得獎名單](${at.data})：在「店家」加一列，填店名、縣市、緯度和經度；再到「得獎紀錄」加一列，「店家」欄選那一家，選獎項和年份。地圖只畫有得獎紀錄的店。存好以後 APP 自己更新。

## 地圖

地圖資料 © OpenStreetMap 貢獻者（ODbL）。
`,
    /** The made-up shops (food-data.ts), and what they cook. */
    shops: {
      s1: '打盹石獅食堂',
      s2: '三隻貓量過的甜點舖',
      s3: '慢吞吞蝸牛麵舖',
      s4: '倒著走的米糕攤',
      s5: '雨鞋阿伯茶寮',
      s6: '半截鉛筆壽司',
      s7: '紙飛機小酒館',
      s8: '蘿蔔開會蔬食所',
      s9: '阿嬤說吃飽了才能走的巷尾那間沒有招牌的麵攤',
      s10: '左腳先生義麵房',
      s11: '鬧鐘壞掉麵包坊',
      s12: '七號雲梯餃子館',
      s13: '企鵝遲到冰室',
      s14: '阿飄不敢來熱炒',
      s15: '雙胞胎扁擔麵',
      s16: '退潮阿灶海味',
      s17: '天沒亮豆漿所',
      s18: '牛角歪掉麵包窯',
      s19: '飛行員的鍋鏟',
      s20: '大嗓門客家灶下',
      s21: '陀螺轉轉豆乾舖',
      s22: '海霧打噴嚏小館',
      s23: '風吹走帽子食堂',
      s24: '米粉樹下冰店',
      s25: '竹蜻蜓拉麵',
      s26: '石虎曬太陽茶飯',
      s27: '第十三階梯餐室',
      s28: '太陽忘了下班餅舖',
      s29: '鯨魚打鼾台菜樓',
      s30: '木瓜先生果汁站',
      s31: '阿公的鐵板會唱歌',
      s32: '三分半義式廚房',
      s33: '石板路螃蟹點心',
      s34: '扁擔挑月亮飯舖',
      s35: '山嵐起床蔬房',
      s36: '咖啡豆迷路麵館',
      s37: '噴水池鴨子飯堂',
      s38: '鳳梨田稻草人烘焙',
      s39: '天公打哈欠虱目魚',
      s40: '曬衣繩下的冰果室',
      s41: '紅瓦片阿舍菜',
      s42: '井邊青蛙涼水',
      s43: '葉子蓋印壽司',
      s44: '夕陽晚歸海產',
      s45: '鹽山腳豆花',
      s46: '甘蔗火車鵝肉',
      s47: '鐵錨與湯匙',
      s48: '旗魚游泳冰舖',
      s49: '龜兔賽跑包子所',
      s50: '第五個口袋法餐',
      s51: '鳳凰午休麵',
      s52: '檳榔樹影飯桌',
      s53: '燒冷都可以兩光冰',
      s54: '蔥田青蛙合唱團食堂',
      s55: '雨傘開花點心室',
      s56: '飛魚打水漂廚房',
      s57: '稻浪火車麵',
      s58: '熱氣球迷路餐桌',
      s59: '風太大海膽食堂',
      s60: '風獅爺打瞌睡蚵嗲',
      s61: '藍眼淚宵夜船',
      s62: '紙箱裡的餅乾工廠',
      s63: '每週搬家的私廚',
      s64: '行動中的月亮餐車',
    },
    dishes: {
      braised: '月光滷肉飯',
      duck: '打瞌睡燻鴨',
      beefNoodle: '三更半夜牛肉麵',
      scallion: '雲朵蔥油餅',
      oyster: '漲潮蚵仔煎',
      dumpling: '胖元寶水餃',
      soupDumpling: '噴汁小籠包',
      riceBall: '拳頭大飯糰',
      radish: '阿嬤蘿蔔糕',
      stinky: '順風臭豆腐',
      chicken: '午睡白斬雞',
      goose: '呱呱煙燻鵝',
      ribs: '蒜爆排骨',
      eel: '迷路鰻魚羹',
      milkfish: '清晨虱目魚粥',
      squid: '夜釣小卷米粉',
      clam: '跳舞蛤蜊湯',
      crab: '橫著走蟹肉飯',
      fish: '鹽烤回頭魚',
      shrimp: '捲捲鳳梨蝦球',
      bamboo: '雨後筍排骨湯',
      rice: '客家鹹豬肉飯',
      rolls: '捲心地瓜葉',
      millet: '小米香腸',
      mushroom: '打傘烤香菇',
      sushi: '偷懶握壽司',
      ramen: '柴魚晨霧拉麵',
      tempura: '嘰喳天婦羅',
      duckFr: '慢火油封鴨',
      soupFr: '南瓜日落濃湯',
      pasta: '打結手工麵',
      risotto: '慢半拍燉飯',
      taroBall: '滾滾芋圓',
      shaved: '雪崩黑糖冰',
      mango: '午後芒果冰',
      tofuPudding: '打嗝豆花',
      pineapple: '歪邊鳳梨酥',
      sunCake: '掉屑太陽餅',
      cheesecake: '半熟月亮乳酪',
      bread: '打呵欠菠蘿麵包',
      tart: '踮腳檸檬塔',
      tea: '回甘山嵐茶',
      plum: '酸掉牙梅子汁',
      soyMilk: '焦香豆漿',
      papaya: '傻笑木瓜牛奶',
    },
    districts: {
      daan: '大安區',
      datong: '大同區',
      zhongshan: '中山區',
      wanhua: '萬華區',
      xinyi: '信義區',
      songshan: '松山區',
      zhongzheng: '中正區',
      shilin: '士林區',
      banqiao: '板橋區',
      tamsui: '淡水區',
      yonghe: '永和區',
      sanxia: '三峽區',
      taoyuanD: '桃園區',
      zhongli: '中壢區',
      daxi: '大溪區',
      renai: '仁愛區',
      eastHc: '東區',
      northHc: '北區',
      zhubei: '竹北市',
      miaoliC: '苗栗市',
      westTc: '西區',
      xitun: '西屯區',
      nantun: '南屯區',
      fengyuan: '豐原區',
      lukang: '鹿港鎮',
      changhuaC: '彰化市',
      puli: '埔里鎮',
      douliu: '斗六市',
      westCy: '西區',
      minxiong: '民雄鄉',
      westCentral: '中西區',
      eastTn: '東區',
      anping: '安平區',
      xinying: '新營區',
      yancheng: '鹽埕區',
      zuoying: '左營區',
      lingya: '苓雅區',
      fengshan: '鳳山區',
      pingtungC: '屏東市',
      chaozhou: '潮州鎮',
      yilanC: '宜蘭市',
      luodong: '羅東鎮',
      hualienC: '花蓮市',
      yuli: '玉里鎮',
      taitungC: '台東市',
      magong: '馬公市',
      jincheng: '金城鎮',
      nangan: '南竿鄉',
    },
    cuisines: {
      taiwanese: '台菜',
      noodle: '麵食',
      snack: '小吃',
      japanese: '日式',
      chinese: '中式',
      french: '法式',
      italian: '義式',
      dessert: '甜點',
      ice: '冰品',
      bakery: '烘焙',
      drinks: '飲品',
      hakka: '客家菜',
      seafood: '海鮮',
      indigenous: '原民風味',
      vegetarian: '蔬食',
    },
    cover: {
      line: '得獎的店，一張地圖找得到',
      title: '台灣',
      subtitle: '美食地圖',
      dishes: '看得獎菜色',
    },
    /** The words on the APP's screen. `{n}` and the like are filled in by the APP. */
    app: {
      dishSep: '、',
      demoAll: '示範資料，店家和獎項都是虛構的',
      demoSome: '其中 {n} 家是虛構的示範店家',
      lang: 'zh-TW',
      mapLang: 'zh-Hant',
      title: '台灣美食地圖',
      clear: '清除條件',
      searchLabel: '搜尋店名、菜色、料理類型或地址',
      searchHint: '店名、菜色、料理類型或地址',
      prizeLabel: '獎項',
      all: '全部',
      plate: '鍋氣獎',
      sweet: '糖霜獎',
      bib: '巷口推薦',
      plateTab: '鍋氣獎',
      sweetTab: '糖霜獎',
      bibTab: '巷口',
      plateUnit: '鍋',
      sweetUnit: '糖',
      bibUnit: '巷口推薦',
      bibMark: '巷',
      yearLabel: '年份',
      cityLabel: '縣市',
      allCities: '全部縣市',
      cityCount: '{city}（{n}）',
      onlyNew: '只看新入選',
      countLabel: '單屆得獎數',
      anyCount: '得獎數不限',
      atLeast: '{n} 個以上',
      shops: '{n} 家',
      onlyView: '只看畫面內',
      byName: '照店名排',
      byNameAfterWins: '也得過其他獎的在前，其他照店名排',
      byWinsThenBib: '總獎數多的在前，只有巷口推薦的在最後',
      byWins: '總獎數多的在前',
      stale: '名單沒有更新',
      unread: '讀不到名單',
      reload: '重新載入',
      nothing: '沒有符合的店',
      empty: '名單裡還沒有店',
      tryOther: '換個年份、縣市或關鍵字試試。',
      list: '得獎的店',
      nowhere: '沒有固定地點',
      unplaced: '{place}，位置待補',
      fresh: '新入選',
      mapUnread: '讀不到地圖，請重新整理',
      mapPreparing: '地圖準備中',
      zoomIn: '放大',
      zoomOut: '縮小',
      mapLabel: '得獎店家地圖',
      listOf: '{year} 年的{prize}名單',
      seeList: '看名單',
      shop: '店家',
      back: '回清單',
      before: '上一家',
      after: '下一家',
      google: '在 Google 地圖找',
      address: '地址',
      onlineOnly: '線上販售，沒有店面',
      unknown: '還沒查到',
      otherNames: '其他名稱',
      note: '備註',
      wins: '歷年得獎',
      winsAndListed: '得獎和入選',
      listed: '入選紀錄',
    },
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
