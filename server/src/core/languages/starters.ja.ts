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
    dayLabel: `\`\${date.getUTCMonth() + 1}/\${date.getUTCDate()}（\${'日月火水木金土'[date.getUTCDay()]}）\``,
    between: '、',
    empty: '予定はまだありません',
    emptyHint: '「旅程」テーブルに日付と予定を追加してください。',
    leavesIn: (days) => `出発まであと${days}日`,
    over: 'この旅行は終わりました',
    dayOfTrip: (n) => `旅行${n}日目`,
    notSaved: '保存できませんでした。もう一度お試しください',
    preview: 'プレビュー中は見るだけです。「公開」を押すとチェックできるようになります。',
    viewer: '閲覧のみのため、チェックできません。',
    days: '日付',
    done: '完了',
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
