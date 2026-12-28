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
    between: '、',
    empty: '还没有行程',
    emptyHint: '在“行程”数据表加上日期和条目。',
    freeDay: '这天没有行程',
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
  /** The sample of the food map (food.ts). Names of shops, addresses and dishes are data, and stay as they are. */
  food: {
    name: '台湾美食地图',
    pages: { app: '美食地图', data: '得奖名单', about: '使用说明' },
    tables: { stores: '店家', awards: '得奖记录' },
    columns: {
      stores: {
        name: '店名',
        city: '县市',
        address: '地址',
        phone: '电话',
        cuisine: '菜系',
        lat: '纬度',
        lng: '经度',
        located: '定位方式',
        otherNames: '其他名称',
        note: '备注',
        demo: '示范（虚构）',
      },
      awards: {
        name: '名称',
        store: '店家',
        prize: '奖项',
        year: '年份',
        count: '得奖数',
        dishes: '得奖菜色',
        source: '来源',
        fresh: '新入选',
      },
    },
    prizes: { plate: '锅气奖', sweet: '糖霜奖', bib: '巷口推荐' },
    /** A shop's address, as far as a made-up one goes. */
    address: '{city}{district}',
    methods: { official: '官方地图', address: '按地址推算', open: '开放数据比对', missing: '待补' },
    cities: {
      taipei: '台北市',
      newTaipei: '新北市',
      taoyuan: '桃园市',
      taichung: '台中市',
      tainan: '台南市',
      kaohsiung: '高雄市',
      keelung: '基隆市',
      hsinchuCity: '新竹市',
      hsinchuCounty: '新竹县',
      miaoli: '苗栗县',
      changhua: '彰化县',
      nantou: '南投县',
      yunlin: '云林县',
      chiayiCity: '嘉义市',
      chiayiCounty: '嘉义县',
      pingtung: '屏东县',
      yilan: '宜兰县',
      hualien: '花莲县',
      taitung: '台东县',
      penghu: '澎湖县',
      kinmen: '金门县',
      lienchiang: '连江县',
      online: '在线通路',
    },
    doc: (at: {
      app: string
      data: string
      names: { project: string; stores: string; awards: string; app: string }
      stores: Readonly<Record<string, string>>
      awards: Readonly<Record<string, string>>
    }) => `**这里的店家和奖项全部是虚构的**，给你试玩用。真实的得奖名单因为数据授权，没办法放进 Aina。想看真的名单，可以请你的 AI 伙伴去找，加进这个项目。

## 换成真的名单

把“想看的名单”那一行改成你要的，再整段贴给你的 AI 伙伴：

\`\`\`text
帮我把 Aina 项目“${at.names.project}”里的示范数据换成真实的美食得奖名单。
想看的名单：（写在这里）

1. 先找名单的出处。读任何网站以前，先看它准不准自动读取。不准就停下来告诉我，改用我给你的文件或贴给你的内容。
2. 删掉“${at.names.stores}”和“${at.names.awards}”里原本的示范数据。
3. “${at.names.stores}”一家一行：${at.stores.name}、${at.stores.city}、${at.stores.address}、${at.stores.phone}（只放店家公开的市话）、${at.stores.cuisine}、${at.stores.lat}、${at.stores.lng}、${at.stores.located}（写坐标是怎么查到的）、${at.stores.otherNames}、${at.stores.note}。“${at.stores.demo}”不要勾。
4. 坐标照地址从公开的地图数据查。查不到就留空，不要猜。
5. “${at.names.awards}”一条得奖记录一行：${at.awards.name}、${at.awards.store}（选那一家）、${at.awards.prize}、${at.awards.year}、${at.awards.count}、${at.awards.dishes}（用“、”隔开）、${at.awards.source}（一定要放你查到的网址）、${at.awards.fresh}。
6. 名单上的奖项名称和年份直接加成新的选项。
7. APP“${at.names.app}”的封面（aina.json 和 cover.html）还写着示范的奖项名称，一起改掉。
8. 做完告诉我加了几家，哪些查不到。
\`\`\`

## 怎么玩

打开[美食地图](${at.app})。

- 地图上红色方牌是锅气奖，黄色圆牌是糖霜奖，数字是得了几个奖；蓝色菱形是巷口推荐。
- 用奖项、年份、县市和得奖数筛选，或搜索店名、菜色和地址。
- 按一家店看历年得奖和得奖的菜。

## 第一次打开要等一下

第一次打开要下载画面用的软件包和全台湾的地图（约 250 MB），放 Aina 的那台电脑要连得到网络。准备好以后就很快了。

## 想分享给别人

现在只有你打得开。打开 APP 按“上线”，再决定谁能看。

## 自己加一家

打开[得奖名单](${at.data})：在“店家”加一行，填店名、县市、纬度和经度；再到“得奖记录”加一行，“店家”列选那一家，选奖项和年份。地图只画有得奖记录的店。存好以后 APP 自己更新。

## 地图

地图数据 © OpenStreetMap 贡献者（ODbL）。
`,
    /** The made-up shops (food-data.ts), and what they cook. */
    shops: {
      s1: '打盹石狮食堂',
      s2: '三只猫量过的甜点铺',
      s3: '慢吞吞蜗牛面铺',
      s4: '倒着走的米糕摊',
      s5: '雨鞋阿伯茶寮',
      s6: '半截铅条寿司',
      s7: '纸飞机小酒馆',
      s8: '萝卜开会蔬食所',
      s9: '阿嬷说吃饱了才能走的巷尾那间没有招牌的面摊',
      s10: '左脚先生义面房',
      s11: '闹钟坏掉面包坊',
      s12: '七号云梯饺子馆',
      s13: '企鹅迟到冰室',
      s14: '阿飘不敢来热炒',
      s15: '双胞胎扁担面',
      s16: '退潮阿灶海味',
      s17: '天没亮豆浆所',
      s18: '牛角歪掉面包窑',
      s19: '飞行员的锅铲',
      s20: '大嗓门客家灶下',
      s21: '陀螺转转豆干铺',
      s22: '海雾打喷嚏小馆',
      s23: '风吹走帽子食堂',
      s24: '米粉树下冰店',
      s25: '竹蜻蜓拉面',
      s26: '石虎晒太阳茶饭',
      s27: '第十三阶梯餐室',
      s28: '太阳忘了下班饼铺',
      s29: '鲸鱼打鼾台菜楼',
      s30: '木瓜先生果汁站',
      s31: '阿公的铁板会唱歌',
      s32: '三分半义式厨房',
      s33: '石板路螃蟹点心',
      s34: '扁担挑月亮饭铺',
      s35: '山岚起床蔬房',
      s36: '咖啡豆迷路面馆',
      s37: '喷水池鸭子饭堂',
      s38: '凤梨田稻草人烘焙',
      s39: '天公打哈欠虱目鱼',
      s40: '晒衣绳下的冰果室',
      s41: '红瓦片阿舍菜',
      s42: '井边青蛙凉水',
      s43: '叶子盖印寿司',
      s44: '夕阳晚归海产',
      s45: '盐山脚豆花',
      s46: '甘蔗火车鹅肉',
      s47: '铁锚与汤匙',
      s48: '旗鱼游泳冰铺',
      s49: '龟兔赛跑包子所',
      s50: '第五个口袋法餐',
      s51: '凤凰午休面',
      s52: '槟榔树影饭桌',
      s53: '烧冷都可以两光冰',
      s54: '葱田青蛙合唱团食堂',
      s55: '雨伞开花点心室',
      s56: '飞鱼打水漂厨房',
      s57: '稻浪火车面',
      s58: '热气球迷路餐桌',
      s59: '风太大海胆食堂',
      s60: '风狮爷打瞌睡蚵嗲',
      s61: '蓝眼泪宵夜船',
      s62: '纸箱里的饼干工厂',
      s63: '每周搬家的私厨',
      s64: '行动中的月亮餐车',
    },
    dishes: {
      braised: '月光卤肉饭',
      duck: '打瞌睡熏鸭',
      beefNoodle: '三更半夜牛肉面',
      scallion: '云朵葱油饼',
      oyster: '涨潮蚵仔煎',
      dumpling: '胖元宝水饺',
      soupDumpling: '喷汁小笼包',
      riceBall: '拳头大饭团',
      radish: '阿嬷萝卜糕',
      stinky: '顺风臭豆腐',
      chicken: '午睡白斩鸡',
      goose: '呱呱烟熏鹅',
      ribs: '蒜爆排骨',
      eel: '迷路鳗鱼羹',
      milkfish: '清晨虱目鱼粥',
      squid: '夜钓小卷米粉',
      clam: '跳舞蛤蜊汤',
      crab: '横着走蟹肉饭',
      fish: '盐烤回头鱼',
      shrimp: '卷卷凤梨虾球',
      bamboo: '雨后笋排骨汤',
      rice: '客家咸猪肉饭',
      rolls: '卷心地瓜叶',
      millet: '小米香肠',
      mushroom: '打伞烤香菇',
      sushi: '偷懒握寿司',
      ramen: '柴鱼晨雾拉面',
      tempura: '叽喳天妇罗',
      duckFr: '慢火油封鸭',
      soupFr: '南瓜日落浓汤',
      pasta: '打结手工面',
      risotto: '慢半拍炖饭',
      taroBall: '滚滚芋圆',
      shaved: '雪崩黑糖冰',
      mango: '午后芒果冰',
      tofuPudding: '打嗝豆花',
      pineapple: '歪边凤梨酥',
      sunCake: '掉屑太阳饼',
      cheesecake: '半熟月亮奶酪',
      bread: '打呵欠菠萝面包',
      tart: '踮脚柠檬塔',
      tea: '回甘山岚茶',
      plum: '酸掉牙梅子汁',
      soyMilk: '焦香豆浆',
      papaya: '傻笑木瓜牛奶',
    },
    districts: {
      daan: '大安区',
      datong: '大同区',
      zhongshan: '中山区',
      wanhua: '万华区',
      xinyi: '信义区',
      songshan: '松山区',
      zhongzheng: '中正区',
      shilin: '士林区',
      banqiao: '板桥区',
      tamsui: '淡水区',
      yonghe: '永和区',
      sanxia: '三峡区',
      taoyuanD: '桃园区',
      zhongli: '中坜区',
      daxi: '大溪区',
      renai: '仁爱区',
      eastHc: '东区',
      northHc: '北区',
      zhubei: '竹北市',
      miaoliC: '苗栗市',
      westTc: '西区',
      xitun: '西屯区',
      nantun: '南屯区',
      fengyuan: '丰原区',
      lukang: '鹿港镇',
      changhuaC: '彰化市',
      puli: '埔里镇',
      douliu: '斗六市',
      westCy: '西区',
      minxiong: '民雄乡',
      westCentral: '中西区',
      eastTn: '东区',
      anping: '安平区',
      xinying: '新营区',
      yancheng: '盐埕区',
      zuoying: '左营区',
      lingya: '苓雅区',
      fengshan: '凤山区',
      pingtungC: '屏东市',
      chaozhou: '潮州镇',
      yilanC: '宜兰市',
      luodong: '罗东镇',
      hualienC: '花莲市',
      yuli: '玉里镇',
      taitungC: '台东市',
      magong: '马公市',
      jincheng: '金城镇',
      nangan: '南竿乡',
    },
    cuisines: {
      taiwanese: '台菜',
      noodle: '面食',
      snack: '小吃',
      japanese: '日式',
      chinese: '中式',
      french: '法式',
      italian: '义式',
      dessert: '甜点',
      ice: '冰品',
      bakery: '烘焙',
      drinks: '饮品',
      hakka: '客家菜',
      seafood: '海鲜',
      indigenous: '原民风味',
      vegetarian: '蔬食',
    },
    cover: {
      line: '得奖的店，一张地图找得到',
      title: '台湾',
      subtitle: '美食地图',
      dishes: '看得奖菜色',
    },
    /** The words on the APP's screen. `{n}` and the like are filled in by the APP. */
    app: {
      dishSep: '、',
      demoAll: '示范数据，店家和奖项都是虚构的',
      demoSome: '其中 {n} 家是虚构的示范店家',
      lang: 'zh-TW',
      mapLang: 'zh-Hant',
      title: '台湾美食地图',
      clear: '清除条件',
      searchLabel: '搜索店名、菜色、料理类型或地址',
      searchHint: '店名、菜色、料理类型或地址',
      prizeLabel: '奖项',
      all: '全部',
      plate: '锅气奖',
      sweet: '糖霜奖',
      bib: '巷口推荐',
      plateTab: '锅气奖',
      sweetTab: '糖霜奖',
      bibTab: '巷口',
      plateUnit: '锅',
      sweetUnit: '糖',
      bibUnit: '巷口推荐',
      bibMark: '巷',
      yearLabel: '年份',
      cityLabel: '县市',
      allCities: '全部县市',
      cityCount: '{city}（{n}）',
      onlyNew: '只看新入选',
      countLabel: '单届得奖数',
      anyCount: '得奖数不限',
      atLeast: '{n} 个以上',
      shops: '{n} 家',
      onlyView: '只看画面内',
      byName: '照店名排',
      byNameAfterWins: '也得过其他奖的在前，其他照店名排',
      byWinsThenBib: '总奖数多的在前，只有巷口推荐的在最后',
      byWins: '总奖数多的在前',
      stale: '名单没有更新',
      unread: '读不到名单',
      reload: '重新加载',
      nothing: '没有符合的店',
      empty: '名单里还没有店',
      tryOther: '换个年份、县市或关键字试试。',
      list: '得奖的店',
      nowhere: '没有固定地点',
      unplaced: '{place}，位置待补',
      fresh: '新入选',
      mapUnread: '读不到地图，请刷新',
      mapPreparing: '地图准备中',
      zoomIn: '放大',
      zoomOut: '缩小',
      mapLabel: '得奖店家地图',
      listOf: '{year} 年的{prize}名单',
      seeList: '看名单',
      shop: '店家',
      back: '回列表',
      before: '上一家',
      after: '下一家',
      google: '在 Google 地图找',
      address: '地址',
      onlineOnly: '在线贩售，没有店面',
      unknown: '还没查到',
      otherNames: '其他名称',
      note: '备注',
      wins: '历年得奖',
      winsAndListed: '得奖和入选',
      listed: '入选记录',
    },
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
