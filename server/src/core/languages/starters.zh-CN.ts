import type { StarterWords } from '../starters/words'

export const starters: StarterWords = {
  days: {
    weekdays: ['日', '一', '二', '三', '四', '五', '六'],
    /** The way a day is written at the head of a column. */
    short: (month: number, day: number, weekday: string) => `${month}/${day}（${weekday}）`,
    long: (year: number, month: number, day: number, weekday: string) => `${year} 年 ${month}/${day}（${weekday}）`,
  },
  /** The sample trip to Hokkaido (travel.ts). `{…}` is filled in with a date of the trip, or by the APP. */
  travel: {
    name: '北海道旅游',
    pages: { overview: '行程总览', app: '{month} 北海道', data: '旅行数据', costs: '旅费', ideas: '空档提案' },
    tables: { plan: '行程', days: '每天', stays: '住宿', passes: '周游券', prep: '准备', places: '地点' },
    columns: {
      plan: {
        name: '名称',
        date: '日期',
        time: '时间',
        order: '排序',
        kind: '类别',
        area: '目的地',
        status: '状态',
        train: '车次',
        from: '起点',
        to: '终点',
        dep: '出发',
        arr: '抵达',
        seat: '座位',
        seatKind: '座位类型',
        note: '说明',
        map: '地图',
      },
      days: { title: '标题', date: '日期', note: '备注' },
      stays: {
        name: '酒店',
        city: '城市',
        checkIn: '入住',
        checkOut: '退房',
        inTime: '入住时间',
        outTime: '退房时间',
        room: '房型',
        site: '订房网站',
        code: '订单编号',
        price: '金额',
        paid: '付款',
        breakfast: '早餐',
        cancel: '取消规定',
        note: '备注',
        map: '地图',
      },
      passes: {
        name: '名称',
        start: '开始',
        end: '结束',
        code: '预订编号',
        count: '张数',
        price: '金额',
        collect: '领取',
        bring: '要带',
        covers: '可搭',
        excludes: '不能搭',
        note: '备注',
      },
      prep: { task: '事项', due: '期限', done: '完成', note: '说明' },
      places: { name: '名称', aliases: '对应文字', lat: '纬度', lon: '经度', source: '位置来源' },
    },
    kinds: { flight: '航班', rail: 'JR交通', sight: '行程', food: '餐饮' },
    statuses: { booked: '已预订', plan: '计划', open: '待确认' },
    seatKinds: { free: '自由席', luggage: '特大行李席', reserved: '一般指定席' },
    places: {
      chitose: '新千岁机场',
      sapporo: '札幌',
      odori: '大通公园',
      susukino: '薄野',
      tower: '札幌电视塔',
      market: '二条市场',
      otaru: '小樽',
      canal: '小樽运河',
      musicBox: '小樽音乐盒堂',
      asahikawa: '旭川',
      zoo: '旭山动物园',
      biei: '美瑛',
      bluePond: '青池',
      shikisai: '四季彩之丘',
      tomita: '富田农场',
      furano: '富良野',
    },
    /** How an end of a flight is written. The APP tells Taiwan's time from `app.taiwan`, which has to fit this. */
    taoyuan: '桃园 TPE',
    areas: {
      taoyuanAirport: '桃园国际机场',
      newChitose: '新千岁',
      susukinoArea: '札幌薄野',
      nearAsahikawa: '旭川车站附近',
      nakafurano: '中富良野',
      taoyuan: '桃园',
    },
    trains: {
      dm101: 'DM101',
      dm102: 'DM102',
      airport901: '快速 Airport 901',
      airport906: '快速 Airport 906',
      airportLine: '快速 Airport',
      furanoLine: '富良野线',
      lilac: '特急 Lilac 907',
      kamui: '特急 Kamui 910',
    },
    stops: {
      early: '提早到机场',
      flyOut: 'DM101 飞新千岁',
      airportIn: '快速 Airport',
      odori: '大通公园散步',
      soupCurry: '晚餐 汤咖喱',
      toOtaru: '札幌到小樽',
      canal: '小樽运河',
      musicBox: '小樽音乐盒堂',
      sushi: '午餐 寿司',
      fromOtaru: '小樽回札幌',
      tower: '札幌电视塔夜景',
      toAsahikawa: '札幌到旭川',
      zoo: '旭山动物园',
      ramen: '晚餐 旭川酱油拉面',
      toBiei: '旭川到美瑛',
      bluePond: '青池',
      shikisai: '四季彩之丘',
      tomita: '富田农场',
      fromFurano: '富良野回旭川',
      toSapporo: '旭川回札幌',
      free: '札幌下午',
      seafood: '早餐 二条市场海鲜丼',
      airportOut: '札幌到新千岁',
      flyHome: 'DM102 回桃园',
    },
    stopNotes: {
      early: '第 1 航厦',
      flyOut: '示范航班，不是真的班次',
      airportIn: '带行李直接到酒店',
      odori: '放完行李再出门',
      toOtaru: '坐右边看得到海',
      musicBox: '沿着堺町通慢慢走过去',
      sushi: '还没选店',
      toAsahikawa: '带行李换酒店',
      zoo: '先看企鹅馆和北极熊馆',
      bluePond: '上午光线比较好',
      shikisai: '在园区里吃午餐',
      tomita: '看薰衣草，吃哈密瓜',
      free: '北海道大学或白色恋人公园，二选一。',
      flyHome: '示范航班，不是真的班次',
    },
    dayTitles: { d0: '抵达札幌', d1: '小樽', d2: '旭川', d3: '美瑛・富良野', d4: '回札幌', d5: '回家' },
    dayNotes: { d0: '今天只散步和吃饭，早点睡', d2: '换酒店，行李带着走', d3: '整天在外面，记得防晒' },
    hotels: {
      north: {
        name: '北国微风酒店（示范）',
        short: '北国微风酒店',
        room: '双床房，禁烟',
        breakfast: '含早餐',
        cancel: '入住前 3 天免费取消',
      },
      hill: {
        name: '丘之町旅店（示范）',
        short: '丘之町旅店',
        room: '双床房，禁烟',
        breakfast: '不含早餐',
        cancel: '不能取消',
      },
      lavender: {
        name: '薰衣草旅馆（示范）',
        short: '薰衣草旅馆',
        room: '双人房，禁烟',
        breakfast: '含早餐',
        cancel: '入住前 1 天免费取消',
      },
    },
    bookingSite: '示范订房网',
    paid: { later: '现场付款', done: '已付款' },
    hotelNote: '酒店是虚构的',
    madeUp: '虚构',
    pass: {
      name: '北海道五日券（示范）',
      collect: '新千岁机场车站的服务台',
      bring: '护照',
      covers: '这份示范行程里的 JR',
      excludes: '地铁、巴士',
      note: '票券、价格和规定都是虚构的',
    },
    prep: {
      passport: '确认护照效期',
      insurance: '买旅游保险',
      sushi: '订 {sushi} 的寿司店',
      sim: '买网卡',
      afternoon: '{open} 下午选一个地方',
    },
    prepNotes: { passport: '要超过六个月', sushi: '小樽，中午一点，两位', afternoon: '北海道大学或白色恋人公园' },
    costs: {
      /** How wide the three columns are, for what is written in them here. */
      widths: [220, 110, 110] as number[],
      item: '条目',
      yen: '日元',
      note: '备注',
      meals: '餐费',
      tickets: '门票与零花',
      estimate: '估计',
      total: '合计',
      each: '每人',
    },
    /** The trip's own page: what it is, and the way to everything else in the project. */
    overview: (at: {
      first: string
      last: string
      title: string
      app: string
      data: string
      costs: string
      ideas: string
    }) => `这是一份范例行程：两个人去北海道看薰衣草。酒店、座位、周游券和价格都是虚构的，DM101、DM102 不是真的航班。随便改，或叫你的 AI 伙伴改。

- 日期：${at.first}到 ${at.last}，六天五夜
- 时间都是当地时间

## 这个项目里有什么

- [${at.title}](${at.app})：今天要去哪、地图、车票、住宿和要准备的事。打开后按“上线”才能勾选准备事项。
- [旅行数据](${at.data})：行程、每天、住宿、周游券、准备、地点六张表。APP 读的就是这里，改了画面跟着变。
- [旅费](${at.costs})：住宿、周游券和餐费合计的电子表格，不含机票。
- [空档提案](${at.ideas})：还没决定的那个下午可以做什么。

## 地图

第一次打开地图要等一下：放 Aina 的那台电脑要连得到网络，下载这一带的地图。地图数据 © OpenStreetMap 贡献者（ODbL）。
`,
    /** The page of ideas for the open afternoon. The APP shows the part under the heading with that day. */
    ideas: (day: string) => `这是示范用的提案，出发前请自己确认营业时间。

## ${day} 札幌下午

### 北海道大学

- 校园很大，适合散步，也可以看综合博物馆
- 从札幌站走路就到，不用另外安排交通

### 白色恋人公园

- 可以看饼干工厂，也适合买伴手礼
- 要搭地铁过去，留半天比较不赶
`,
    /** The words on the APP's screen. `{n}` and the like are filled in by the APP. */
    app: {
      area: '北海道',
      tabs: { day: '行程', map: '地图', tickets: '车票', stay: '住宿', prep: '准备' },
      weekdays: ['日', '一', '二', '三', '四', '五', '六'],
      shortDate: '{m}/{d}',
      longDate: '{m} 月 {d} 日（{w}）',
      onWeekday: '周{w}',
      minutes: '{m} 分',
      hours: '{h} 小时',
      hoursMinutes: '{h} 小时 {m} 分',
      comma: '，',
      stop: '。',
      list: '、',
      seatSep: '・',
      car: '{car} 号车 {seats}',
      carName: '{car} 号车',
      station: '{name}站',
      airport: '机场',
      /** A name that has one of these needs no `station` after it. */
      stationWords: ['机场', '駅', '站'] as string[],
      /** An end of a ride with one of these in its name keeps Taiwan's time. */
      taiwan: ['TPE', '桃园', '台北', '台北'] as string[],
      today: '今天',
      thisDay: '这天',
      dayLine: '{date}，第 {n} 天',
      pinned: '模拟时间：{time}（日本）',
      emptyTrip: '行程数据库还是空的',
      demo: '示范行程，航班、车次、住宿和价格都是虚构的',
      bigger: '放大地图',
      everyDay: '每一天',
      dates: '日期',
      work: '要处理的事',
      restUnplanned: '其他时间还没排',
      unplanned: '这天还没排',
      showPast: '展开过了的 {n} 件',
      hidePast: '隐藏过了的 {n} 件',
      timeline: '行程',
      night: '住宿',
      tripDone: '行程走完了',
      backTo: '回{name}',
      leavesIn: '还有 {n} 天出发',
      riding: '在车上，还有 {time}',
      upNext: '接下来，还有 {time}',
      startsHere: '这天从这里开始',
      arrivesAt: '{time} 到{place}',
      nextRide: '下一班订好的车',
      about: '约 {time}',
      booked: '已预订',
      taiwanTime: '台湾时间',
      japanTime: '日本时间',
      zones: '起飞是{from}，抵达是{to}',
      placeCount: '{n} 个地点',
      onlyRides: '只有交通',
      noPlaces: '还没排地点',
      departs: '{train}出发',
      arrives: '{time} 抵达',
      comesFrom: '从{from}过来',
      sleepHere: '今晚住这里',
      hotelMark: '住',
      missing: '还没有位置：{names}。在“旅行数据”的“地点”表加上坐标就会出现。',
      wholeTrip: '看整趟',
      thisDayPlan: '看这天的行程',
      thisDayPlaces: '这天的地点',
      noneThisDay: '这天还没有排地点。',
      google: 'Google 地图',
      seeOnGoogle: '在 Google 地图看{name}',
      openMap: '开地图',
      findTrains: '查班次',
      seat: '座位',
      booking: '预订',
      carLabel: '车厢',
      copy: '复制{label}',
      copied: '已复制{label}',
      copyFailed: '没有复制成功，请长按号码选取',
      seeIdeas: '看这天可以做什么',
      seeEvents: '看这天的限定活动',
      ideasTitle: '{date} {title}的提案',
      ideasBy: 'AI 伙伴整理的候选，还没决定。',
      checkOut: '退房',
      until: '{time} 前',
      from: '{time} 后',
      checkInTonight: '今晚入住，{time} 后可以进房',
      orderNo: '订单编号',
      leftToDo: '还有 {n} 件事要处理',
      doFirst: '先{task}',
      doFirstBy: '先在 {date} 前{task}',
      leaveBy: '{time} 前退房',
      leaveToday: '今天退房',
      lateCount: '{n} 件事过期了',
      toDoCount: '{n} 件事要处理',
      lateAmong: '，{n} 件过期',
      besides: '另外有 {what}',
      andStill: '还有 {what}',
      doToday: '今天要做完',
      doBeforeDay: '这天前要做',
      expired: '{date} 过期',
      around: '前后一天',
      ridden: '搭过的',
      noTickets: '还没有订好的车票',
      sheetCount: '{n} 张',
      range: '{a} 到 {b}',
      passCode: '预订编号',
      passMore: '怎么领、能搭什么',
      noStays: '还没有订好的住宿',
      tonight: '今晚入住',
      leavingToday: '今天退房',
      hereNow: '现在住这里',
      nights: '{n} 晚',
      checkInOn: '入住（{w}）',
      checkOutOn: '退房（{w}）',
      siteOrder: '{site}订单编号',
      room: '房型',
      amount: '金额',
      breakfast: '早餐',
      cancel: '取消',
      remark: '备注',
      luggage: '行李',
      allDone: '都准备好了',
      stillLeft: '还有 {n} 件',
      notDone: '还没做',
      finished: '做好了',
      cannotRead: '读不到地图',
      zoomIn: '放大',
      zoomOut: '缩小',
      mapLabel: '行程地图',
      mapFailed: '有一块地图打不开',
      mapPreparing: '地图准备中，好了会自己出现',
    },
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
      (trip: string, evening: string) =>
        `打开 Aina 的“${trip}”，在“行程”数据表加上 ${evening}晚上吃成吉思汗烤肉，类别是“餐饮”。`,
      (trip: string) => `帮我把“${trip}”的“行程总览”加一段行李清单，六天五夜用的。`,
      (trip: string) => `看一下“${trip}”的“准备”和“行程”两张表，哪些还没做或待确认？整理在“行程总览”最后面。`,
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
    lookAt: (overview: string) => `打开[行程总览](${overview})看它改了什么。`,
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
