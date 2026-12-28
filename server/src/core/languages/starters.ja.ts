import type { StarterWords } from '../starters/words'

const travelName = '旅行の計画'
const pages = { overview: '旅のしおり', schedule: '日ごとの予定', data: '旅行データ', app: '今日の予定' }
const tables = { places: 'スポット', bookings: '予約', plan: '旅程' }
const places = {
  kiyomizu: '清水寺',
  inari: '伏見稲荷大社',
  arashiyama: '嵐山・渡月橋',
  nishiki: '錦市場',
  kinkakuji: '金閣寺',
  nara: '奈良公園',
  castle: '大阪城公園',
  dotonbori: '道頓堀',
}

export const starters: StarterWords = {
  days: {
    weekdays: ['日', '月', '火', '水', '木', '金', '土'],
    short: (month, day, weekday) => `${month}/${day}（${weekday}）`,
    long: (year, month, day, weekday) => `${year}年${month}月${day}日（${weekday}）`,
  },
  travel: {
    name: travelName,
    pages,
    tables,
    columns: {
      places: { name: '名前', city: '都市', kind: '種類', wish: '行きたい度', note: 'メモ' },
      bookings: {
        name: '名前',
        kind: '種類',
        date: '日付',
        time: '時刻',
        status: '状況',
        place: '場所',
        cost: '費用（例）',
        note: '備考',
      },
      plan: { item: '予定', date: '日付', time: '時刻', place: 'スポット', done: '完了', note: '備考' },
    },
    cities: { kyoto: '京都', osaka: '大阪', nara: '奈良' },
    placeKinds: { temple: '寺社', walk: '散策', market: '市場', night: '夜景' },
    wishes: { must: '必ず行く', maybe: '時間があれば' },
    bookingKinds: { flight: '航空券', stay: '宿泊', food: '食事', transport: '交通' },
    statuses: { confirmed: '確定', pending: '確認待ち', open: '未予約' },
    places,
    placeNotes: {
      kiyomizu: '朝のほうが空いている',
      inari: '千本鳥居。歩きやすい靴で',
      arashiyama: '竹林の小径にも寄る',
      nishiki: '食べ歩き',
      kinkakuji: '中心部から少し離れている',
      nara: '鹿にせんべいをあげるときは、かばんに注意',
      dotonbori: '夜に看板の写真を撮る',
    },
    bookings: {
      outbound: '行きの飛行機 台北→大阪',
      inn: '京都駅近くの旅館',
      express: '関西空港から京都への特急',
      tofu: '嵐山で湯豆腐ランチ',
      dinner: '道頓堀で夕食',
      homebound: '帰りの飛行機 大阪→台北',
    },
    bookingNotes: {
      outbound: '3人分、価格は例',
      inn: '架空の旅館、4泊',
      tofu: '遥が予約する',
      homebound: '3人分、価格は例',
    },
    stops: {
      flyOut: '飛行機で大阪へ',
      toKyoto: '電車で京都へ',
      luggage: '荷物を預ける',
      lunch: '二年坂でランチ',
      bamboo: '嵐山の竹林',
      tofu: '湯豆腐ランチ',
      souvenirs: 'おみやげを買う',
      toAirport: '空港へ移動',
      flyHome: '飛行機で台北へ',
    },
    stopNotes: {
      flyOut: '台北を出発、日本時間12:30ごろ大阪に到着',
      luggage: 'チェックインの時刻は予約確認メールを見る',
      flyHome: '出発は日本時間',
    },
    sheet: {
      widths: { hours: 110, day: 132 },
      time: '時刻',
      day: (n, date) => `${n}日目 ${date}`,
      expenses: '費用（例）',
      item: '項目',
      yen: '金額（円）',
      booked: (kind) => `${kind}（予約）`,
      meals: 'その他の食費',
      tickets: '拝観料・雑費',
      total: '合計',
      each: '1人あたり',
    },
    overview: (
      at,
    ) => `サンプルの旅行計画です。人名、旅館、価格は架空のものです。自由に書き換えたり、AIエージェントに頼んで変えたりしてください。

- 日程：${at.first}〜${at.last}、${at.days}日間
- メンバー：遥、健太、美咲
- 宿泊：京都駅近くの旅館（架空）
- 時刻はすべて日本時間

## 出発までにやること

- [ ] パスポートの有効期限を確認する
- [ ] 嵐山のランチを予約する
- [ ] 清水寺の当日の拝観時間を調べる

## このプロジェクトにあるもの

- [予約カレンダー](${at.calendar})：航空券、宿、食事の予約が入っている日。出発する月が開きます。
- [${pages.data}](${at.data})：スポット、予約、旅程の3つのテーブル。互いにつながっています。
- [${pages.schedule}](${at.schedule})：1日を1列にした時間割。その下に費用があります。
- [${pages.app}](${at.app})：その日の予定を並べるアプリ。終わったものからチェックできます。チェックするには、開いてから「公開」を押してください。

## 1日目の流れ

1. ${at.leaving}の朝に台北を出発し、午後に京都へ着く。
2. 荷物を預けてから、錦市場で夕食。
`,
  },
  app: {
    whichToday: '「今日」は開いた端末のある場所の日付。日本に着けば日本の日付になる',
    relation: 'リレーションの値は「名前 (ID)」',
    between: '、',
    empty: '予定はまだありません',
    emptyHint: '「旅程」テーブルに日付と予定を追加してください。',
    freeDay: 'この日の予定はありません',
    leavesIn: (days) => `出発まであと${days}日`,
    over: 'この旅行は終わりました',
    dayOfTrip: (n) => `旅行${n}日目`,
    notSaved: '保存できませんでした。もう一度お試しください',
    preview: 'プレビュー中は見るだけです。「公開」を押すとチェックできるようになります。',
    viewer: '閲覧のみのため、チェックできません。',
    days: '日付',
    done: '完了',
  },
  food: {
    name: '台湾グルメマップ',
    pages: { app: 'グルメマップ', data: '受賞リスト', about: '使い方' },
    tables: { stores: 'お店', awards: '受賞記録' },
    columns: {
      stores: {
        name: '店名',
        city: '県市',
        address: '住所',
        phone: '電話',
        cuisine: 'ジャンル',
        lat: '緯度',
        lng: '経度',
        located: '位置の調べ方',
        otherNames: '別の名前',
        note: '備考',
        demo: 'サンプル（架空）',
      },
      awards: {
        name: '掲載名',
        store: 'お店',
        prize: '賞',
        year: '年',
        count: '受賞数',
        dishes: '受賞した料理',
        source: '出典',
        fresh: '今年初掲載',
      },
    },
    prizes: { plate: '鉄鍋賞', sweet: '砂糖賞', bib: '路地裏おすすめ' },
    /** A shop's address, as far as a made-up one goes. */
    address: '{city}{district}',
    methods: { official: '公式の地図', address: '住所から推定', open: '公開データと照合', missing: '未確認' },
    cities: {
      taipei: '台北市',
      newTaipei: '新北市',
      taoyuan: '桃園市',
      taichung: '台中市',
      tainan: '台南市',
      kaohsiung: '高雄市',
      keelung: '基隆市',
      hsinchuCity: '新竹市',
      hsinchuCounty: '新竹県',
      miaoli: '苗栗県',
      changhua: '彰化県',
      nantou: '南投県',
      yunlin: '雲林県',
      chiayiCity: '嘉義市',
      chiayiCounty: '嘉義県',
      pingtung: 'ピンドン県',
      yilan: '宜蘭県',
      hualien: '花蓮県',
      taitung: '台東県',
      penghu: 'ポンフー県',
      kinmen: '金門県',
      lienchiang: '連江県',
      online: '通販のみ',
    },
    doc: (
      at,
    ) => `**ここのお店と賞はすべて架空のものです**。試して遊ぶために入っています。実際の受賞リストは、データの利用許諾の都合でAinaに入れられません。実際のリストが見たいときは、AIエージェントに探してもらい、このプロジェクトに追加してください。

## 実際のリストに入れ替える

「見たいリスト」の行を書き換えてから、全体をAIエージェントに貼り付けてください。

\`\`\`text
Ainaのプロジェクト「${at.names.project}」のサンプルデータを、実際のグルメ受賞リストに入れ替えてください。
見たいリスト：（ここに書く）

1. まずリストの出どころを探してください。どのサイトも、読む前に自動での読み取りが認められているか確かめてください。認められていなければ作業を止めて知らせ、私が渡すファイルや貼り付ける内容を使ってください。
2. 「${at.names.stores}」と「${at.names.awards}」のサンプルの行を削除してください。
3. 「${at.names.stores}」はお店ごとに一行です：${at.stores.name}、${at.stores.city}、${at.stores.address}、${at.stores.phone}（お店が公開している固定電話のみ）、${at.stores.cuisine}、${at.stores.lat}、${at.stores.lng}、${at.stores.located}（座標の調べ方）、${at.stores.otherNames}、${at.stores.note}。「${at.stores.demo}」はチェックしないでください。
4. 座標は住所をもとに公開されている地図データで調べてください。見つからなければ空のままにして、推測しないでください。
5. 「${at.names.awards}」は受賞一件ごとに一行です：${at.awards.name}、${at.awards.store}（そのお店を選ぶ）、${at.awards.prize}、${at.awards.year}、${at.awards.count}、${at.awards.dishes}（「、」で区切る）、${at.awards.source}（見つけたページのアドレスを必ず入れる）、${at.awards.fresh}。
6. リストの賞の名前と年は、新しい選択肢として追加してください。
7. アプリ「${at.names.app}」の表紙（aina.jsonとcover.html）にはサンプルの賞の名前が残っているので、直してください。
8. 終わったら、追加した件数と見つからなかったものを教えてください。
\`\`\`

## 遊び方

[グルメマップ](${at.app})を開いてください。

- 地図の赤い四角は鉄鍋賞、黄色い丸は砂糖賞で、数字は受賞数です。青いひし形は路地裏おすすめです。
- 賞、年、県市、受賞数で絞り込んだり、店名、料理、住所で検索したりできます。
- お店を押すと、年ごとの受賞と料理が見られます。

## 初回は少し待ちます

初めて開くときに、画面で使うパッケージと台湾全体の地図（約250 MB）をダウンロードするので、Ainaを動かしているコンピューターがネットにつながっている必要があります。準備ができれば速く開きます。

## ほかの人に共有する

今は自分だけが開けます。アプリを開いて「公開」を押してから、誰が見られるかを決めてください。

## お店を自分で足す

[受賞リスト](${at.data})を開き、「お店」に行を足して店名、県市、緯度、経度を入れます。次に「受賞記録」に行を足し、「お店」でそのお店を選んで、賞と年を選びます。地図には受賞記録のあるお店だけが出ます。保存するとアプリは自動で更新されます。

## 地図

地図データ © OpenStreetMap contributors（ODbL）。
`,
    /** The made-up shops (food-data.ts), and what they cook. */
    shops: {
      s1: '居眠り石獅子食堂',
      s2: '三匹の猫が量る菓子店',
      s3: 'のろのろカタツムリ麺店',
      s4: '後ろ歩きのおこわ屋台',
      s5: '長靴おじさんの茶房',
      s6: 'ちび鉛筆寿司',
      s7: '紙ひこうきビストロ',
      s8: '大根会議の菜食処',
      s9: 'おばあちゃんがお腹いっぱいになるまで帰してくれない路地奥の看板のない麺屋台',
      s10: '左足さんのパスタ工房',
      s11: '寝坊ベーカリー',
      s12: '雲梯七号ギョーザ館',
      s13: '遅刻ペンギン氷室',
      s14: 'おばけも逃げる鍋屋',
      s15: 'ふたごの天秤麺',
      s16: '引き潮かまど海鮮',
      s17: '夜明け前の豆乳処',
      s18: '曲がり角パン窯',
      s19: 'パイロットのフライ返し',
      s20: '大声さんの客家台所',
      s21: 'くるくる独楽の豆干店',
      s22: '海霧のくしゃみ亭',
      s23: '帽子が飛んだ食堂',
      s24: 'ビーフンの木の下の氷屋',
      s25: '竹とんぼラーメン',
      s26: '日向ぼっこ山猫の茶飯',
      s27: '十三段目の食卓',
      s28: '残業太陽の菓子舗',
      s29: 'いびき鯨の台湾料理楼',
      s30: 'パパイヤさんのジュース屋',
      s31: '歌う鉄板じいさん',
      s32: '三分半トラットリア',
      s33: '石畳の蟹おやつ',
      s34: '月担ぎ飯店',
      s35: '霧の目覚め菜房',
      s36: '迷子の豆の麺屋',
      s37: '噴水あひる飯堂',
      s38: 'パイン畑の案山子ベーカリー',
      s39: 'あくび天のサバヒー',
      s40: '物干し竿の下の氷菓室',
      s41: '赤瓦の旦那料理',
      s42: '井戸端かえる冷茶',
      s43: '葉っぱ判子寿司',
      s44: '夕焼け朝帰り海産',
      s45: '塩の山のふもと豆花',
      s46: 'さとうきび列車のガチョウ',
      s47: '錨とスプーン',
      s48: '泳ぐカジキ氷店',
      s49: 'うさぎとかめの包子屋',
      s50: '五番目のポケット',
      s51: '昼寝ホウオウ麺',
      s52: 'ヤシ影の食卓',
      s53: 'ホットも冷たいもうっかり氷',
      s54: 'ねぎ畑の蛙合唱食堂',
      s55: '咲く傘の菓子室',
      s56: '水切りトビウオ厨房',
      s57: '稲穂列車麺',
      s58: '迷子の気球食卓',
      s59: '強風うに食堂',
      s60: '居眠り風獅子のかき揚げ',
      s61: '青い涙の夜食船',
      s62: '段ボール箱の焼き菓子工房',
      s63: '毎週引っ越す隠れ家厨房',
      s64: '流れ月キッチンカー',
    },
    dishes: {
      braised: '月夜の魯肉飯',
      duck: 'うたた寝のスモークダック',
      beefNoodle: '真夜中の牛肉麺',
      scallion: '雲のネギ餅',
      oyster: '満ち潮のカキオムレツ',
      dumpling: 'ふくふく水ギョーザ',
      soupDumpling: 'あふれるショーロンポー',
      riceBall: 'げんこつおにぎり',
      radish: 'おばあちゃんの大根餅',
      stinky: '風下の臭豆腐',
      chicken: '昼寝の蒸し鶏',
      goose: 'ガアガアスモークガチョウ',
      ribs: 'にんにく爆弾スペアリブ',
      eel: '迷子のうなぎあんかけ',
      milkfish: '夜明けのサバヒー粥',
      squid: '夜釣りイカのビーフン',
      clam: '踊るハマグリ汁',
      crab: '横歩き蟹ごはん',
      fish: '戻り魚の塩焼き',
      shrimp: 'くるくるパイン海老',
      bamboo: '雨上がりのタケノコスープ',
      rice: '客家の塩豚ごはん',
      rolls: 'さつまいも葉の巻き物',
      millet: '粟の腸詰め',
      mushroom: '傘さし焼き椎茸',
      sushi: 'なまけ握り寿司',
      ramen: '朝霧の鰹ラーメン',
      tempura: 'さえずり天ぷら',
      duckFr: 'とろ火の鴨コンフィ',
      soupFr: '夕焼けかぼちゃポタージュ',
      pasta: '結び目の手打ちパスタ',
      risotto: 'のんびりリゾット',
      taroBall: 'ころころ芋団子',
      shaved: '黒糖なだれ氷',
      mango: '昼下がりのマンゴー氷',
      tofuPudding: 'しゃっくり豆花',
      pineapple: 'いびつなパイナップルケーキ',
      sunCake: 'ぽろぽろ太陽餅',
      cheesecake: '半月の半熟チーズケーキ',
      bread: 'あくびメロンパン',
      tart: 'つま先立ちレモンタルト',
      tea: '山霧のお茶',
      plum: 'すっぱい梅ジュース',
      soyMilk: '香ばし豆乳',
      papaya: 'にこにこパパイヤミルク',
    },
    districts: {
      daan: '大安区',
      datong: '大同区',
      zhongshan: '中山区',
      wanhua: '万華区',
      xinyi: '信義区',
      songshan: '松山区',
      zhongzheng: '中正区',
      shilin: '士林区',
      banqiao: '板橋区',
      tamsui: '淡水区',
      yonghe: '永和区',
      sanxia: '三峡区',
      taoyuanD: '桃園区',
      zhongli: 'チョンリー区',
      daxi: '大渓区',
      renai: '仁愛区',
      eastHc: '東区',
      northHc: '北区',
      zhubei: '竹北市',
      miaoliC: '苗栗市',
      westTc: '西区',
      xitun: '西屯区',
      nantun: '南屯区',
      fengyuan: '豊原区',
      lukang: '鹿港鎮',
      changhuaC: '彰化市',
      puli: 'プーリー鎮',
      douliu: '斗六市',
      westCy: '西区',
      minxiong: '民雄郷',
      westCentral: '中西区',
      eastTn: '東区',
      anping: '安平区',
      xinying: '新営区',
      yancheng: 'イェンチェン区',
      zuoying: '左営区',
      lingya: '苓雅区',
      fengshan: '鳳山区',
      pingtungC: 'ピンドン市',
      chaozhou: '潮州鎮',
      yilanC: '宜蘭市',
      luodong: '羅東鎮',
      hualienC: '花蓮市',
      yuli: '玉里鎮',
      taitungC: '台東市',
      magong: '馬公市',
      jincheng: '金城鎮',
      nangan: '南竿郷',
    },
    cuisines: {
      taiwanese: '台湾料理',
      noodle: '麺類',
      snack: '軽食',
      japanese: '日本料理',
      chinese: '中華料理',
      french: 'フランス料理',
      italian: 'イタリア料理',
      dessert: 'スイーツ',
      ice: 'かき氷',
      bakery: 'ベーカリー',
      drinks: 'ドリンク',
      hakka: '客家料理',
      seafood: '海鮮',
      indigenous: '先住民料理',
      vegetarian: 'ベジタリアン',
    },
    cover: {
      line: '受賞店を一枚の地図で',
      title: '台湾',
      subtitle: 'グルメマップ',
      dishes: '受賞した料理',
    },
    app: {
      dishSep: '、',
      demoAll: 'サンプルデータです。お店も賞も架空のものです',
      demoSome: 'うち{n}軒は架空のサンプル店です',
      lang: 'ja',
      mapLang: 'ja',
      title: '台湾グルメマップ',
      clear: '条件をクリア',
      searchLabel: '店名、料理、ジャンル、住所で検索',
      searchHint: '店名、料理、ジャンル、住所',
      prizeLabel: '賞',
      all: 'すべて',
      plate: '鉄鍋賞',
      sweet: '砂糖賞',
      bib: '路地裏おすすめ',
      plateTab: '鉄鍋',
      sweetTab: '砂糖',
      bibTab: '路地裏',
      plateUnit: '鍋',
      sweetUnit: '糖',
      bibUnit: '路地裏',
      bibMark: '路',
      yearLabel: '年',
      cityLabel: '県市',
      allCities: 'すべての県市',
      cityCount: '{city}（{n}）',
      onlyNew: '初掲載のみ',
      countLabel: '一年の受賞数',
      anyCount: '受賞数は問わない',
      atLeast: '{n}以上',
      shops: '{n}軒',
      onlyView: '表示範囲のみ',
      byName: '店名順',
      byNameAfterWins: 'ほかの受賞店が先、ほかは店名順',
      byWinsThenBib: '受賞数の多い順、路地裏おすすめのみは最後',
      byWins: '受賞数の多い順',
      stale: 'リストを更新できませんでした',
      unread: 'リストを読み込めません',
      reload: '再読み込み',
      nothing: '当てはまるお店がありません',
      empty: 'リストにまだお店がありません',
      tryOther: '年、県市、キーワードを変えてみてください。',
      list: '受賞店',
      nowhere: '決まった場所なし',
      unplaced: '{place}、位置は未登録',
      fresh: '初掲載',
      mapUnread: '地図を読み込めません。再読み込みしてください',
      mapPreparing: '地図を準備中',
      zoomIn: '拡大',
      zoomOut: '縮小',
      mapLabel: '受賞店の地図',
      listOf: '{year}年の{prize}リスト',
      seeList: 'リストを見る',
      shop: 'お店',
      back: '一覧に戻る',
      before: '前のお店',
      after: '次のお店',
      google: 'Googleマップで探す',
      address: '住所',
      onlineOnly: '通販のみで、店舗はありません',
      unknown: '未確認',
      otherNames: '別の名前',
      note: '備考',
      wins: '年ごとの受賞',
      winsAndListed: '受賞と掲載',
      listed: '掲載年',
    },
  },
  welcome: {
    name: 'Ainaへようこそ',
    page: 'はじめに',
    waiting:
      '招待した人があなたをプロジェクトに追加すると、左側の「共有プロジェクト」に表示されます。待っているあいだに、次の手順を試せます。',
    tasks: [
      (trip) =>
        `Ainaの「${trip}」を開いて、「${tables.places}」に「平安神宮」を追加してください。都市は京都です。そのあと、2日目の午後の「${tables.plan}」に入れてください。`,
      (trip) => `「${trip}」の「${pages.overview}」に、4泊5日の持ち物リストを追加してください。`,
      (trip) =>
        `「${trip}」の「${tables.bookings}」を見て、まだ確定していないものを教えてください。やることは「${pages.overview}」の最後にまとめてください。`,
    ],
    more: {
      doc: '[ドキュメント]：計画やメモを書けます。AIエージェントは、データベースやスプレッドシートを埋め込めます。',
      sheet: '[スプレッドシート]：時間割や費用の計算に。数式も使えます。',
      database: '[データベース]：1件ずつのデータを、表、カレンダー、タイムライン、ギャラリーで見られます。',
      files:
        '[ファイル]：写真や書類を置けます。Excel、CSV、Wordは、スプレッドシート、データベース、ドキュメントとして取り込めます。',
      app: '[アプリ]：AIエージェントに小さなツールを作ってもらい、「公開」を押すと使えます。',
      browser:
        'ブラウザ：プロジェクトに「ブラウザ」を追加すると、AIエージェントのWeb操作を見守れます。重要な操作はあなたが承認します。',
      terminal:
        'ターミナル：プロジェクトに「ターミナル」を追加すると、あなたとAIエージェントが、分離された環境でコマンドを実行できます。',
      automation:
        '[自動化]と[パスワードマネージャー]：決まった時刻や通知を受けたときに、外部のURLを呼び出します。保存したパスワードとキーはAIエージェントには見えません。',
      invite: '[家族や友だちを招待]：招待リンクを作り、プロジェクトの「メンバーと共有」で追加します。',
      share:
        '家族や友だちを招待：プロジェクトの「メンバーと共有」で追加します。アカウントのない人は、管理者に招待してもらってください。',
    },
    lookAt: (overview) => `[${pages.overview}](${overview})を開いて、何が変わったか見てみましょう。`,
    noTrip: (trip) => `「${trip}」がまだない場合は、「プロジェクトを追加」を押し、サンプルの「旅行」を選んでください。`,
    doc: (say) =>
      `AIエージェントをつないで、目に見える最初の作業を頼んでみましょう。5分ほどで終わります。

AIエージェントがまだない場合や、先に自分で見て回りたい場合は、最後の章へ進んでください。いつでも戻ってこられます。

## 1. AIエージェントをつなぐ

次の文章をコピーして、AIエージェントに貼り付けてください（例：Claude Code、Codex。MCPのOAuthに対応しているか、コマンドを実行できるものが必要です）。

${say.prompt}

AinaのURLが変わった場合は、[設定の「AIエージェント」](/agents)のページにある文章を使ってください。

このあとの流れ：

1. AIエージェントが、Ainaの確認ページを開くように案内します。自動で開くものもあります。
2. ページにコードがあれば、AIエージェントから伝えられたものと同じか確認します。コードがなければ、「同意すると、次の場所に戻ります」に出ているのがそのサイトか確認します。それから「接続」を押します。AIエージェントは、「非公開」のものを除く、あなたのすべてのプロジェクトを変更できます。一部だけにしたい場合は、先に「一部のプロジェクトのみ」を選んでください。
3. つながったと言われたら、ここに戻って次へ進みます。

AIエージェントに変更されたくない、または見せたくないプロジェクトでは、「メンバーと共有」を開き、「すべてのAIエージェント」を「読み取りのみ」か「非公開」にしてください。

## 2. 最初の作業を頼む

どれか1つを選んで、AIエージェントに貼り付けてください。

${say.tasks}

${say.next}

## 3. 変更を確認し、気に入らなければ元に戻す

「${say.trip}」を開き、右上の「⋯」から「変更履歴」を選びます。どの変更にも、誰がなぜ変えたかが書かれています。いらない変更は、その行の「元に戻す」を押してください。

## 4. ほかにできること

${say.more}
`,
  },
}
