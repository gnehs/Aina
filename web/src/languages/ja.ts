import { link } from '../../../server/src/core/languages/link.ja'
import type { AgentAccess, NodeKind, SecurityActor, SecurityEventKind } from '../domain'
import type { WebWords, WrittenData } from '../text'

const kindName: Record<NodeKind, string> = {
  doc: 'ドキュメント',
  sheet: 'スプレッドシート',
  database: 'データベース',
  app: 'アプリ',
}

const count = (n: number) => n.toLocaleString('ja')

const causeName = {
  manual: '手動で作成',
  hourly: '1時間ごとに自動作成',
  before_rewind: '巻き戻し前に自動作成',
  before_retire: 'アーカイブ前に自動作成',
  before_migration: 'アップグレード前に自動作成',
  before_schema_change: '列の変更前に自動作成',
  before_publish: '公開前に自動作成',
} as const

/** Rows by name: 「伏見稲荷」「嵐山」など5行. Rows without a name only count. */
const someRows = (names: readonly string[], total: number) => {
  const known = names.filter(Boolean).slice(0, 3)
  if (!known.length) return `${count(total)}行`
  return `${known.map((n) => `「${n}」`).join('')}${total > known.length ? `など${count(total)}行` : ''}`
}

/** 3.2秒、2分5秒、1時間3分 */
function span(from: string, to: string | null): string {
  const s = Math.max(0, (Date.parse(to ?? new Date().toISOString()) - Date.parse(from)) / 1000)
  if (s < 10 && to) return `${s.toFixed(1)}秒`
  if (s < 60) return `${Math.floor(s)}秒`
  if (s < 3600) return `${Math.floor(s / 60)}分${Math.floor(s % 60)}秒`
  return `${Math.floor(s / 3600)}時間${Math.floor((s % 3600) / 60)}分`
}
const megabytes = (mb: number) => (mb >= 1024 ? `${Number((mb / 1024).toFixed(1))} GB` : `${mb} MB`)
const commandEnded = {
  stopped: '停止',
  timeout: '時間切れで停止',
  memory: 'メモリの上限を超えて停止',
  disk: '容量不足で停止',
  idle: '長時間使われず停止',
  lost: 'サービス中断で停止',
} as const
type CommandEnd = {
  readonly at: string
  readonly code: number | null
  readonly why: keyof typeof commandEnded | 'exited'
}
/** What draws the pages of the agents' browser, and why it is not what was asked for. */
type DrawnBy = {
  readonly using: 'unknown' | 'cpu' | 'gpu'
  readonly device: string | null
  readonly note: 'none' | 'no_device' | 'not_used' | 'not_sandboxed' | 'gpu_crashed'
}
const firstLine = (command: string) => command.trim().split('\n')[0] ?? ''

const undoing = { undo: '元に戻す', redo: 'やり直す' } as const
/** With 。 after each that has no end of its own, except the last. */
const sentences = (said: readonly string[]) =>
  said.map((s, i) => (i < said.length - 1 && !/[。！？：]$/.test(s) ? `${s}。` : s)).join('')

export const text: WebWords = {
  appName: 'Aina',

  /** For code that puts words together: what stands between them is the language's. */
  joins: {
    list: (items: readonly string[]) => items.join('、'),
    /** Things that are each a sentence, or could be, such as what is wrong with several fields. */
    clauses: (said: readonly string[]) => sentences(said),
    /** Whole sentences, one after another. */
    passage: (said: readonly string[]) => sentences(said),
    /** What there is to say of one thing. */
    details: (said: readonly string[]) => said.join('、'),
    /** The same, before something that is an element of its own, such as a time. */
    leading: (said: readonly string[]) => said.map((s) => `${s}、`).join(''),
    labelled: (label: string, value: string) => `${label}：${value}`,
    aside: (words: string, more: string) => `${words}（${more}）`,
    quoted: (words: string) => `「${words}」`,
  },

  kindName,
  newNodeName: (kind: NodeKind) => `新しい${kindName[kind]}`,
  unknownKind: 'まだ対応していない内容です',

  boot: {
    loading: '読み込み中…',
    offlineTitle: 'Ainaに接続できません',
    offlineBody:
      'サーバーから応答がありません。サーバーが動いていることとネットワークを確認して、もう一度お試しください。',
    retry: '再試行',
  },

  /** A screen whose code did not come. */
  trouble: {
    title: '今は開けません',
    unreachable: 'サーバーに接続できません。接続が戻ると自動で開きます。',
    gone: 'Ainaが更新されました。再読み込みすると開けます。',
    unsaved:
      'サーバーに保存されていない内容があり、再読み込みすると失われます。先にそのページに戻って対処してください。',
    retry: '再試行',
    reload: '再読み込み',
  },

  /** A dialog with a form, and what is asked before something filled in and not saved goes off the screen. */
  discard: {
    close: '閉じる',
    title: '入力した内容を破棄しますか？',
    body: 'まだ保存していません。離れると失われます。',
    confirm: '破棄',
  },

  sidebar: {
    label: 'サイドバー',
    open: 'サイドバーを開く',
    openWithNew: 'サイドバーを開く、新しい下書きあり',
    hide: 'サイドバーを隠す',
    show: 'サイドバーを表示',
    switcher: (name: string) => `${name}、プロジェクトとページを切り替え`,
    switcherWithNew: (name: string) => `${name}、プロジェクトとページを切り替え、新しい下書きあり`,
    switch: 'プロジェクトを切り替え',
    close: 'サイドバーを閉じる',
    resize: 'サイドバーの幅を調整',
    search: '検索',
    mine: '自分のプロジェクト',
    shared: '共有プロジェクト',
    drafts: '下書き',
    retired: 'アーカイブ',
    newProject: 'プロジェクトを追加',
    emptyMine: 'プロジェクトはまだありません。',
    privateBadge: (name: string) => `${name}、AIエージェントには見えません`,
    newDraft: (name: string) => `${name}、新しい下書き`,
    madeBy: (who: string) => `${who}が作成`,
    ownedBy: (name: string) => `${name}さんのプロジェクト`,
    doing: (who: string, what: string) => `${who}が${what}`,
    treeHelp:
      '上下キーで移動、左右キーで折りたたみと展開。Enterで開く、F2で名前を変更、Deleteでページを削除（プロジェクトには効きません）、⌘ZまたはCtrl+Zで削除を元に戻す、Shift+F10でメニューを開く。スペースキーでページやプロジェクトをつかみ、矢印キーで移動し、もう一度スペースキーで置きます。Escでキャンセルします。',
    more: (name: string) => `「${name}」のその他の操作`,
    addChild: (name: string) => `「${name}」の中に追加`,
    treeLoading: '読み込み中…',
    treeFailed: '読み込めませんでした',
    treeEmpty: 'まだ何もありません',
  },

  sections: {
    add: '新しいセクション',
    addInMenu: '新しいセクション…',
    unnamed: '新しいセクション',
    move: 'セクションに移動',
    none: 'セクションに入れない',
    empty: 'ここにプロジェクトをドラッグ',
    moveUp: '上へ移動',
    moveDown: '下へ移動',
    delete: 'セクションを削除',
    deleted: (name: string) => `セクション「${name}」を削除しました。プロジェクトは残っています`,
    moved: (project: string, section: string) => `「${project}」を「${section}」に移しました。`,
  },

  account: {
    menu: 'アカウントメニュー',
    signOut: 'ログアウト',
    devicesDescription: 'あなたのアカウントにログイン中のブラウザです。心当たりのないものはログアウトしてください。',
    current: 'このブラウザ',
    lastUsed: (when: string) => `最終使用：${when}`,
    since: (when: string) => `ログイン：${when}`,
    unknownIp: '場所不明',
    end: 'ログアウト',
    endLogin: (device: string) => `「${device}」をログアウト`,
    endedLogin: (device: string) => `「${device}」をログアウトしました`,
    logoutOthers: 'ほかのデバイスをログアウト',
    loggedOutOthers: (n: number) => (n ? `ほかの${n}台をログアウトしました` : 'ほかにログイン中のデバイスはありません'),
    install: 'Ainaをインストール…',
    reload: '再読み込み',
  },

  install: {
    title: 'Ainaをインストール',
    description: 'ホーム画面やデスクトップから、専用のウィンドウで開けます。',
    now: 'このデバイスにインストール',
    devices: 'デバイス',
    device: { iphone: 'iPhone・iPad', android: 'Android', computer: 'パソコン' },
    steps: {
      iphone: [
        'Safariで下のURLを開きます。',
        '「共有」を押します。見当たらないときは、先にURLの横のメニューを押します。',
        '「ホーム画面に追加」を選びます。見当たらないときは、先に「もっと見る」を押します。',
        '「追加」を押します。',
      ],
      android: [
        'Chromeで下のURLを開きます。',
        '右上の「⋮」を押します。',
        '「ホーム画面に追加」を選び、画面の案内に従います。',
      ],
      computer: [
        'ChromeまたはEdge：アドレスバーの右にあるインストールアイコンを押します。',
        'MacのSafari：メニューバーの「ファイル」から「Dockに追加」を選びます。',
      ],
    },
    loginAgain: 'ホーム画面から初めて開くときは、もう一度ログインが必要です。',
    androidPlain:
      '今はHTTPでAinaを開いているため、ショートカットとしてしか追加できず、ブラウザの中で開きます。専用のウィンドウで開くにはHTTPSが必要です。',
    computerPlain:
      '今はHTTPでAinaを開いているため、ChromeとEdgeにインストールアイコンが出ません。HTTPSにすると表示されます。',
    address: 'AinaのURL',
    copy: 'コピー',
  },

  nodeMenu: {
    open: '開く',
    rename: '名前を変更',
    changeIcon: 'アイコンを変更',
    changeIconOf: (name: string) => `「${name}」のアイコンを変更`,
    addChild: '追加',
    export: 'エクスポート…',
    delete: '削除',
    actions: (name: string) => `「${name}」の操作`,
  },

  exporting: {
    title: (name: string) => `「${name}」をエクスポート`,
    format: '形式',
    typedHint: '日付、数値、チェックボックスは元の型のまま',
    formats: {
      xlsx: { name: 'Excel（.xlsx）', hint: '書式と数式を保持' },
      csv: { name: 'CSV（.csv）', hint: '値のみ、1回に1つの表' },
      docx: { name: 'Word（.docx）', hint: '画像はファイルに埋め込み' },
      md: { name: 'Markdown（.md）', hint: '画像があるときは.zipにまとめます' },
    },
    tab: 'シート',
    firstTab: '表示されている最初のシート',
    table: 'テーブル',
    allTables: (n: number) => `全${n}テーブル、1つずつシートに`,
    rows: '内容',
    everything: 'すべてのデータ',
    currentView: '現在のビューのとおり（絞り込み、並べ替え、非表示の列）',
    download: 'ダウンロード',
    making: '作成中…',
    cancel: 'キャンセル',
    close: '閉じる',
    again: 'もう一度ダウンロード',
    started: (name: string) => `「${name}」のダウンロードを開始しました。`,
    leftOut: '次のものは含まれていません：',
    where: (places: readonly string[]) => `（${places.join('、')}）`,
    offline: 'サーバーに接続できません。ネットワークを確認して、もう一度お試しください。',
  },

  projectMenu: {
    retire: 'アーカイブ',
    activate: 'アーカイブを解除',
    keepDraft: '有効にする',
    retired: (name: string) => `「${name}」をアーカイブしました。内容は読み取り専用になりました`,
    activated: (name: string) => `「${name}」のアーカイブを解除しました`,
    draftKept: (name: string) => `「${name}」を有効にしました`,
    settings: 'プロジェクトの設定…',
  },

  projectSettings: {
    title: (name: string) => `「${name}」の設定`,
    palette: 'プロジェクトの設定',
    members: 'メンバーとAIエージェント',
    name: '名前',
    lifecycle: 'アーカイブと削除',
    retireHint: '内容は読み取り専用になります。いつでも解除できます。',
    activateHint: 'このプロジェクトはアーカイブされています。内容は読み取り専用です。',
    draftHint: 'これは下書きです。有効にすると、ほかのプロジェクトと同じになります。',
    delete: 'プロジェクトを削除',
    deleteHint: '中身はすべて完全に削除され、元に戻せません。',
  },

  icons: {
    label: 'アイコンを選択',
    search: 'アイコンを検索（例：飛行機）',
    common: 'よく使うもの',
    found: '検索結果',
    none: '見つかりません。別の言葉で検索してください。',
    reset: '既定のアイコンを使う',
    /** Every category of the set, in the order the picker shows them. */
    categories: {
      notes: 'ノート',
      files: 'ファイル',
      folders: 'フォルダ',
      school: '学校',
      business: 'ビジネス',
      money: 'お金',
      shopping: '買い物',
      time: '時間',
      map: '地図と交通',
      building: '建物',
      home: '住まい',
      food: '食べ物',
      nature: '自然',
      weather: '天気',
      astronomy: '天文',
      sports: 'スポーツ',
      medicine: '医療',
      like: 'お気に入り',
      faces: '表情',
      hands: '手',
      users: '人物',
      messages: 'メッセージ',
      call: '通話',
      notifications: '通知',
      list: 'リスト',
      search: '検索',
      tools: '道具',
      it: 'IT',
      devices: 'デバイス',
      security: 'セキュリティ',
      settings: '設定',
      parts: '自動車部品',
      video: '音楽と映像',
      'text-formatting': '文字の書式',
      ui: '画面',
      arrows: '矢印',
      'arrows-action': '操作の矢印',
    } as Record<string, string>,
  },

  rename: {
    label: '名前',
  },

  reorder: {
    grab: (label: string, level: number, position: number, total: number, parent?: string) =>
      `「${label}」をつかみました。${parent ? `「${parent}」の中、` : ''}第${level}階層、${total}件中${position}番目。`,
    move: (label: string, level: number, position: number, total: number, parent?: string) =>
      `「${label}」を移動しました。${parent ? `「${parent}」の中、` : ''}第${level}階層、${total}件中${position}番目。`,
    drop: (label: string, position: number, total: number, parent?: string) =>
      `「${label}」を${parent ? `「${parent}」の中` : '最上位'}に置きました。${total}件中${position}番目。`,
    cancel: (label: string) => `「${label}」を元の位置に戻しました。`,
    crossProject: '別のプロジェクトへの移動にはまだ対応していません。',
    topLevel: 'ページはプロジェクトの中に置いてください。',
  },

  main: {
    breadcrumb: '現在の場所',
    viewOnly: '閲覧のみ',
    topNodes: 'ページ',
    more: 'ほかのページ',
    pages: (n: number) => `${count(n)}ページ`,
    emptyProject: 'まだ何もありません。',
    addFirst: '最初のページを追加',
    save: {
      idle: '',
      editing: '未保存',
      saving: '保存中…',
      saved: '保存済み',
      offline: '保存できていません',
      failed: '保存できていません',
      conflict: '競合あり',
    },
    said: (words: string) => `「${words}」`,
    loading: '読み込み中…',
    loadFailed: 'プロジェクトの内容を読み込めませんでした。',
    retry: '再試行',
    noProjects: 'プロジェクトはまだありません',
    noProjectsBody: 'だれかがあなたをプロジェクトに追加すると、自動で開きます。自分で作ることもできます。',
    createFirst: '最初のプロジェクトを作成',
    noneActive: '使用中のプロジェクトはありません',
    noneActiveBody: 'アーカイブしたプロジェクトはサイドバーの下にあります。',
    notFound: 'ページが見つかりません',
    notFoundBody: '削除されたか、見る権限がない可能性があります。',
    backTo: (project: string) => `「${project}」に戻る`,
    backHome: 'ホームに戻る',
    draftNotice: 'これは下書きです。有効にすると正式なプロジェクトになります。',
    alreadyActive: 'このプロジェクトはすでに有効です。操作は不要です。',
    retiredNotice: 'このプロジェクトはアーカイブ済みで、読み取り専用です。',
  },

  imports: {
    add: 'ファイルをインポート…',
    fromLibrary: 'ページとしてインポート…',
    intoDatabase: 'データをインポート…',
    /** The server's own sentence for it (server/src/core/text.ts), which tells a busy server from a file it cannot read. */
    serverBusy: 'サーバーがほかの処理で混み合っているため、今回はインポートしていません。あとでもう一度お試しください',
    onlyStored: 'インポートせず、ファイルライブラリに保存しました',
    onlyStoredRows: 'データベースに取り込めるのはExcelとCSVだけです。ファイルライブラリに保存しました',
    onlyStoredBody: '一度にインポートできるのは、Excel、CSV、Word、Markdown、HTML、テキストのファイル1つです。',
    openLibrary: 'ファイルを開く',
    dropOnDatabase: 'ここに放すとこのデータベースにインポートします',
    dropOnDatabaseHint: '次に列の対応を選びます',

    title: 'ファイルをインポート',
    rowsTitle: (name: string) => (name ? `「${name}」にデータをインポート` : 'データをインポート'),
    fileName: (name: string) => `ファイル：${name}`,
    pageTitle: 'タイトル',
    as: 'インポート先の種類',
    reading: 'ファイルを読み込んでいます…大きいファイルは十数秒かかることがあります。',
    updating: 'プレビューを更新しています…',
    importing: 'インポートしています。お待ちください。',
    cancel: 'キャンセル',
    keepOnly: '保存だけする',
    submit: 'インポート',
    retry: '再試行',
    cancelled: (name: string) => `インポートを中止し、「${name}」を削除済みファイルに移しました`,
    cancelledNewVersion: (name: string) =>
      `インポートを中止しました。「${name}」はファイルライブラリに新しいバージョンとして保存済みです`,
    kept: (name: string) => `「${name}」をファイルライブラリに保存しました`,
    done: (title: string) => `「${title}」をインポートしました`,
    tablesDone: (names: readonly string[]) =>
      names.length === 1
        ? `テーブル「${names[0]}」としてインポートしました`
        : `${names.length}件のテーブルをインポートしました`,
    destination: 'インポート先',
    newTables: '新しいテーブル',
    tabsAsTables: 'インポートするシート（1つずつテーブルになります）',
    includeTab: (name: string) => `シート「${name}」をインポート`,
    noTabs: 'シートを1つ以上選んでください。',
    fixTab: (name: string) => `シート「${name}」の列名に問題があります。先に直してください。`,
    doneLost: '取り込めなかったものがあります。詳細で確認できます。',
    see: '確認',

    encoding: '文字コード',
    encodings: {
      'utf-8': 'UTF-8',
      big5: 'Big5（中国語・繁体字）',
      gb18030: 'GB18030（中国語・簡体字）',
      shift_jis: 'Shift_JIS（日本語）',
      'utf-16le': 'UTF-16 LE',
      'utf-16be': 'UTF-16 BE',
    },
    tab: 'シート',
    headerRow: '見出し行',
    headerNone: '見出し行なし',
    headerAt: (row: number) => `${row}行目`,
    tabs: 'シート',
    tabSize: (rows: number, columns: number) => `${count(rows)}行 × ${count(columns)}列`,
    emptyTab: 'このシートは空です。',
    sheetPreview: (name: string) => `「${name}」の先頭部分`,
    tablePreview: 'データのプレビュー',
    rowCount: (total: number, shown: number) =>
      total > shown ? `全${count(total)}行。先頭の${count(shown)}行を表示しています` : `全${count(total)}行`,
    include: (column: string) => `列「${column}」をインポート`,
    columnName: (column: string) => `「${column}」の列名`,
    columnType: (column: string) => `「${column}」の種類`,
    nameNeeded: 'すべての列に名前が必要です。',
    nameTwice: (name: string) => `「${name}」という列が2つあります。別の名前にしてください。`,
    noColumns: '列を1つ以上選んでください。',
    docSummary: (blocks: number, pictures: number) => `${count(blocks)}ブロック、画像${count(pictures)}枚`,
    docPreview: '内容の先頭部分',
    picture: '［画像］',

    lost: (n: number) => `取り込めないものが${n}種類あります`,
    lostKept: (n: number) => `取り込めなかったもの（${n}）`,
    lostCount: (n: number) => `${count(n)}か所`,
    lostWhere: (where: readonly string[], more: boolean) => `${where.join('、')}${more ? '…' : ''}`,

    fileColumn: (name: string) => `ファイルの「${name}」の入れ先`,
    columns: '列の対応',
    noColumn: 'インポートしない',
    mode: '入れ方',
    append: 'すべて末尾に追加',
    match: '列を照合して更新',
    matchColumn: '照合する列',
    matchHint: '照合する列が同じ行は更新し、ない行は追加します。インポート前に復元ポイントを自動で作成します。',
    matchNone: '照合できる列がありません。先にファイルの列をテキスト、数値、日付のいずれかの列に対応させてください。',
    counts: (added: number, updated: number, unchanged: number) =>
      `${count(added)}行を追加、${count(updated)}行を更新、${count(unchanged)}行は変更なし`,
    noMapping: '対応する列がまだありません。',
    changed: 'ほかの人がデータを変更したため、上の数を更新しました。もう一度確認してください。',
    rowsDone: 'インポートしました',

    source: '元のファイル',
    openSource: (name: string) => `ファイルライブラリで「${name}」を見る`,
    sourceGone: '元のファイルは削除されています',
  },

  details: {
    title: '詳細',
    hint: '種類、アイコン、その他の操作',
    ownHint: 'バージョン、公開範囲、その他の操作',
    terminalHint: 'サイト、作業フォルダ、その他の操作',
    browserHint: '使えるAIエージェント、操作の記録、消去',
    back: '詳細に戻る',
    filesHint: '選択したファイル、バージョン、タグ',
    close: '詳細を閉じる',
    kind: '種類',
    icon: 'アイコン',
  },

  history: {
    title: '変更履歴',
    close: '閉じる',
    toPoints: '復元ポイント',
    back: '変更履歴に戻る',
    loadFailed: '変更履歴を読み込めませんでした。',
    retry: '再試行',
    empty: '変更はまだありません',
    latest: (n: number) => `最近の${n}件のみ表示しています`,
    today: '今日',
    yesterday: '昨日',
    undo: '元に戻す',
    undoGroup: 'まとめて元に戻す…',
    undone: '元に戻しました',
    undoneToast: '元に戻しました',
    defaultIcon: '既定のアイコン',
    groupTitle: 'この一連の変更を元に戻しますか？',
    groupBody: (n: number, atLeast: boolean) =>
      `${n}件${atLeast ? '以上' : ''}の変更をまとめて元に戻します。元に戻す操作も変更として残るので、あとで取り消せます。`,
    groupWide: (n: number, nodes: number, from: string, to: string) =>
      `範囲の大きい変更です。${from}から${to}までの${n}件で、${nodes}ページに及びます。同じグループでも互いに関係があるとは限りません。下の一覧を確認してから決めてください。`,
    groupListLabel: 'この一連の変更',
    groupLoading: '読み込み中…',
    cancel: 'キャンセル',
    confirm: '元に戻す',
    confirmGroup: (n: number) => `${n}件を元に戻す`,
    conflictTitle: 'そのあとに変更された箇所があります',
    conflictBody:
      '元に戻すと、あとからの変更が上書きされます。項目ごとに、変更前に戻すか、今の内容を残すかを選んでください。',
    conflictRule: (message: string) => `戻すとルールに反します：${message}`,
    conflictNow: (title: string) => `現在は「${title}」`,
    conflictGone: '現在は存在しません',
    choiceRevert: '変更前に戻す',
    choiceKeep: '今の内容を残す',
    conflictSubmit: 'この内容で元に戻す',
    untitledRow: '（無題）',
    agentOf: (agent: string, owner: string | null) =>
      `${agent}（${owner === null ? 'あなた' : `${owner}さん`}のAIエージェント）`,
    /** What opens the changes that one line stands for. */
    steps: (n: number) => `${n}件の変更`,
    uploads: 'ファイルを確認',
    describe: {
      /** Where something was changed: a page, a table of it, or both. What was done follows it. */
      where: (page: string | null, table: string | null) =>
        page && table ? `「${page}」の「${table}」で` : page || table ? `「${page || table}」で` : '',
      /** Several of the lines below, for one change. */
      several: (said: readonly string[]) => said.join('、'),
      create: (title: string) => `「${title}」を作成`,
      imported: (name: string, amount: number, kind: NodeKind) =>
        `「${name}」からインポート（${count(amount)}${kind === 'sheet' ? 'セル' : kind === 'database' ? '行' : 'ブロック'}）`,
      addDoc: (title: string) => `「${title}」の行に本文を追加`,
      rename: (from: string, to: string) => `「${from}」の名前を「${to}」に変更`,
      move: (title: string) => `「${title}」を移動`,
      delete: (title: string) => `「${title}」を削除`,
      hiddenAlong: (n: number) => `（AIエージェントに見せていない${n}ページも削除。元に戻すと一緒に戻ります）`,
      restore: (title: string) => `「${title}」を復元`,
      restoredFrom: (title: string, name: string | null, at: string) =>
        `「${title}」を${name ? `復元ポイント「${name}」（${at}）` : `${at}`}の内容に復元`,
      icon: (title: string) => `「${title}」のアイコンを変更`,
      projectRenamed: (from: string, to: string) => `プロジェクト「${from}」の名前を「${to}」に変更`,
      projectIcon: 'プロジェクトのアイコンを変更',
      undo: (n: number) => `${n}件の変更を元に戻した`,
      undoOf: (what: string) => `「${what.replaceAll('「', '『').replaceAll('」', '』')}」を元に戻した`,
      rows: (n: number) => `${n}か所を変更`,
      sheetCells: (tab: string, ranges: readonly string[], all: boolean) =>
        `${tab ? `「${tab}」の` : ''}${ranges.join('、')}${all ? '' : 'など'}を変更`,
      sheetMany: (n: number) => `（計${count(n)}セル）`,
      sheetOther: '書式または設定を変更',
      fileAdded: (name: string) => `「${name}」をアップロード`,
      filesAdded: (n: number, folder: string | null) =>
        `${folder ? `「${folder}」に` : ''}${count(n)}件のファイルをアップロード`,
      appFolderMade: (folder: string) => `アプリが初めてファイルを保存し、フォルダ「${folder}」を作成`,
      fileVersion: (name: string, version: number) => `「${name}」のバージョン${version}をアップロード`,
      fileVersionRestored: (name: string) => `「${name}」を以前のバージョンに戻した`,
      filesMoved: (what: string, folder: string) => `${what}を${folder ? `「${folder}」` : '最上位'}に移動`,
      folderMoved: (n: number) => `フォルダを移動または名前を変更（ファイル${n}件）`,
      filesTagged: (what: string) => `${what}のタグを変更`,
      filesDeleted: (what: string) => `${what}を削除`,
      filesRestored: (what: string) => `${what}を復元`,
      fileOne: (name: string) => `「${name}」`,
      fileMany: (n: number) => `${n}件のファイル`,
      docBlocks: (added: number, changed: number, removed: number) =>
        [
          added ? `${added}ブロックを追加` : '',
          changed ? `${changed}ブロックを変更` : '',
          removed ? `${removed}ブロックを削除` : '',
        ]
          .filter(Boolean)
          .join('、') || 'ブロックの順序を変更',
      rowsAdded: (names: readonly string[], total: number) => `${someRows(names, total)}を追加`,
      rowsRemoved: (names: readonly string[], total: number) => `${someRows(names, total)}を削除`,
      cells: (rows: readonly string[], total: number) => `${someRows(rows, rows.length)}の${total}セルを変更`,
      rowsMoved: '行の順序を変更',
      moreTables: (n: number) => `ほか${n}件のテーブル`,
      appPushed: (message: string) => `アプリのコードをプッシュ：${message.split('\n')[0]}`,
      appPublished: (name: string, d: { number: number | null; before: number | null; opened: readonly string[] }) =>
        (d.number === null
          ? `「${name}」の公開を停止`
          : d.before !== null && d.number < d.before
            ? `「${name}」をバージョン${d.number}に戻した`
            : `「${name}」のバージョン${d.number}を公開`) +
        (d.opened.length ? `（新しい接続先：${d.opened.join('、')}）` : ''),
      appReach: (d: {
        title: string
        opened: readonly string[]
        closed: readonly string[]
        how: 'chosen' | 'deleted'
      }) => {
        if (d.how === 'deleted') return `「${d.title}」が削除され、${d.closed.join('、')}に接続できなくなりました`
        if (d.opened.length) return `「${d.title}」が${d.opened.join('、')}に接続できるように変更`
        return `「${d.title}」が${d.closed.join('、')}に接続できないように変更`
      },
      appsAutoPublish: (on: boolean) =>
        `「AIエージェントの新しいバージョンを自動で公開」を${on ? 'オン' : 'オフ'}に変更`,
      agentTool: (tool: 'terminal' | 'browser', on: boolean) =>
        `「AIエージェントの${tool === 'terminal' ? 'ターミナル' : 'ブラウザ'}使用を許可」を${on ? 'オン' : 'オフ'}に変更`,
      appSites: (d: {
        title: string
        agreed: readonly string[]
        withdrawn: readonly string[]
        how: 'chosen' | 'deleted'
      }) => {
        if (d.how === 'deleted') return `「${d.title}」が削除され、${d.withdrawn.join('、')}に接続できなくなりました`
        if (d.agreed.length) return `「${d.title}」が${d.agreed.join('、')}に接続することに同意`
        return `「${d.title}」が${d.withdrawn.join('、')}に接続する同意を取り消し`
      },
      appConnections: (d: {
        title: string
        agreed: readonly { name: string; host: string }[]
        withdrawn: readonly { name: string; host: string }[]
        how: 'chosen' | 'deleted'
      }) => {
        // The address first: the AI partner chose the name.
        const to = [...d.agreed, ...d.withdrawn].map((c) => `${c.host}（${c.name}）`).join('、')
        if (d.how === 'deleted') return `「${d.title}」が削除され、バックエンドが${to}に接続できなくなりました`
        return d.agreed.length
          ? `「${d.title}」のバックエンドが${to}に接続することに同意`
          : `「${d.title}」のバックエンドが${to}に接続する同意を取り消し`
      },
      appAccess: (d: {
        title: string
        from: string
        to: 'private' | 'members' | 'link'
        how: 'chosen' | 'renewed' | 'deleted'
      }) => {
        if (d.how === 'deleted') return `「${d.title}」が削除され、開けなくなりました`
        if (d.how === 'renewed') return `「${d.title}」の共有リンクを変更`
        if (d.from === 'link' && d.to === 'link')
          return `「${d.title}」が新しく使うデータを、リンクを知っている人にも見せるように変更`
        const to = { private: 'オーナーと開発者', members: 'プロジェクトのメンバー', link: 'リンクを知っている人' }[
          d.to
        ]
        return `「${d.title}」を開ける人を「${to}」に変更`
      },
      terminal: {
        command: (d: { text: string; code: number | null; why: string; seconds: number }) => {
          const how =
            d.code !== null
              ? d.code === 0
                ? '完了'
                : `失敗、コード${d.code}`
              : d.why in commandEnded
                ? commandEnded[d.why as keyof typeof commandEnded]
                : '終了'
          return `${firstLine(d.text)}を実行（${how}、${d.seconds}秒）`
        },
        shell: (open: boolean) => (open ? 'シェルを開いた' : 'シェルを閉じた'),
        paused: (name: string, paused: boolean) =>
          paused ? `${name}のターミナル使用を一時停止` : `${name}のターミナル使用を再開`,
        reach: (what: string, allowed: boolean) =>
          allowed ? `コマンドから${what}への接続を許可` : `コマンドから${what}への接続の許可を取り消し`,
      },
      automation: {
        trigger: (name: string, did: 'created' | 'changed' | 'deleted' | 'paused' | 'resumed' | 'address') =>
          ({
            created: `自動化「${name}」を追加`,
            changed: `自動化「${name}」を変更`,
            deleted: `自動化「${name}」を削除`,
            paused: `自動化「${name}」を一時停止`,
            resumed: `自動化「${name}」をオンに変更`,
            address: `「${name}」のURLまたは署名を変更`,
          })[did],
        paused: (paused: boolean) => (paused ? 'すべての自動化を一時停止' : 'すべての自動化を再開'),
        site: (site: string, allowed: boolean) =>
          allowed ? `${site}への送信を許可` : `${site}への送信の許可を取り消し`,
        consent: (name: string, agent: string, allowed: boolean) =>
          allowed ? `「${name}」が${agent}を起動することに同意` : `「${name}」が${agent}を起動することを拒否`,
        secret: (
          name: string,
          did: 'created' | 'changed' | 'deleted',
          kind: 'login' | 'identity' | 'custom' | 'key',
        ) => {
          const what = `${{ login: 'ログイン情報', identity: '本人情報', custom: '項目', key: 'キー' }[kind]}「${name}」`
          return { created: `${what}を追加`, changed: `${what}を変更`, deleted: `${what}を削除` }[did]
        },
      },
    },
    cellIn: (row: string, column: string) => `${row || '名前のない行'}：${column}`,
    cellEmpty: '（空白）',
    /** What happened to one block of a doc or one cell, before its words. */
    blockAdded: '追加',
    blockRemoved: '削除',
    blockBefore: '変更前',
    blockAfter: '変更後',
    blockStyled: '書式を変更',
    blockEmpty: '（空の段落）',
    blockEmbed: (title: string | null) => `埋め込み：${title ?? '（ページが見つかりません）'}`,
    moreBlocks: (n: number) => `ほか${n}ブロック`,
    moreCells: (n: number) => `ほか${n}セル`,
  },

  timeMachine: {
    title: '復元ポイント',
    description:
      '復元ポイントには、その時点のプロジェクト全体が残ります。巻き戻す前にも自動で作成されるので、巻き戻しを取り消せます。',
    ofNode:
      '時点を選ぶと、その時の内容を見て、復元するかどうかを決められます。プロジェクト全体を巻き戻すには、プロジェクトの変更履歴から操作してください。',
    viewContent: '内容を見る',
    createLabel: '復元ポイントの名前（任意）',
    createPlaceholder: '例：友だちに見せる前',
    create: '復元ポイントを作成',
    created: (name: string) => `復元ポイント「${name}」を作成しました`,
    createdUnnamed: '復元ポイントを作成しました',
    list: '復元ポイント',
    cause: causeName,
    rewind: 'ここに巻き戻す',
    view: '当時の内容を見る',
    viewTitle: (point: string) => `${point}のページ`,
    viewReadOnly: '編集はできません。ドキュメント、スプレッドシート、データベースを押すと、当時の内容を見られます。',
    viewEmpty: '当時、このプロジェクトは空でした。',
    back: '復元ポイントの一覧に戻る',
    empty: '復元ポイントはまだありません',
    loadFailed: '復元ポイントを読み込めませんでした。',
    retry: '再試行',
    confirmTitle: (point: string) => `プロジェクト全体を${point}に巻き戻しますか？`,
    pointLabel: (name: string | null, at: string) => (name ? `「${name}」（${at}）` : at),
    confirmBody: 'プロジェクトのすべてのページがその時点に戻ります。変更履歴はそのまま残ります。',
    confirmUndo: '巻き戻す前に復元ポイントを自動で作成します。気が変わったら、そこに巻き戻せます。',
    confirmCancel: 'キャンセル',
    confirmOk: '巻き戻す',
    rewound: (point: string) => `${point}に巻き戻しました`,
    undoRewind: '元に戻す',
    undone: '巻き戻す前に戻しました',
  },

  past: {
    label: '復元ポイントの当時の内容',
    loadFailed: '当時の内容を読み込めませんでした。',
    retry: '再試行',
    notThen: '見つかりません。当時はまだなかったか、この復元ポイントが削除されています。',
    contentOf: (at: string) => `${at}の内容`,
    readOnly: '編集不可',
    goneNow: (title: string) => `「${title}」は現在削除されています`,
    namedThen: (title: string) => `当時の名前は「${title}」`,
    back: '現在に戻る',
    backToProject: 'プロジェクトに戻る',
    restore: 'この内容に復元',
    restored: (title: string, at: string) => `「${title}」を${at}の内容に復元しました`,
    placedBack: '元の場所に戻しました。',
    placedTop: '元の親ページがないため、最上位に置きました。',
    same: (title: string, at: string) => `「${title}」は${at}の内容と同じなので、復元するものはありません`,
    changedSince: 'たった今だれかがこの内容を変更したため、まだ復元していません',
    changedSinceBody: '現在に戻って確認できます。もう一度「この内容に復元」を押すと、その変更も含めて置き換えます。',
    undoElsewhere: '復元のあとにだれかが変更しました。変更履歴から元に戻してください',
  },

  palette: {
    title: '検索',
    input: 'ページ、ファイル、プロジェクトを検索',
    empty: (query: string) => `「${query}」は見つかりません。`,
    tooShort: 'もう1文字入力すると、内容とファイルも検索します。',
    recent: '最近開いたもの',
    go: '移動',
    settings: (section: string) => `設定：${section}`,
    searching: '検索中…',
    unreachable: 'サーバーに接続できないため、今は検索できません。',
    again: '再試行',
    nodes: 'ページ',
    content: '内容',
    files: 'ファイル',
    projects: 'プロジェクト',
    create: '追加',
    newProject: 'プロジェクトを追加',
    newNode: (kind: string, project: string) => `「${project}」に${kind}を追加`,
  },

  newProject: {
    title: 'プロジェクトを追加',
    description: 'プロジェクトは、独自のデータと権限を持つ独立したスペースです。',
    name: 'プロジェクト名',
    namePlaceholder: '例：引っ越し',
    cancel: 'キャンセル',
    create: '作成',
    creating: '作成中…',
    nameRequired: 'プロジェクト名を入力してください。',
    samples: 'またはサンプルから始める',
    sample: {
      welcome: { name: 'ようこそ', hint: 'AIエージェントのつなぎ方と、できること' },
      travel: { name: '旅行', hint: '架空の北海道旅行。APP、データベース、費用の表、ドキュメント' },
      food: { name: 'グルメマップ', hint: '架空の受賞店の地図。初回は地図を約130 MBダウンロードします' },
    },
    addingSample: '作成中…',
  },

  sheet: {
    label: 'スプレッドシート',
    loading: '読み込み中…',
    loadFailed: 'スプレッドシートを開けません。',
    retry: '再試行',
    waiting: 'まだ保存できていません。再試行しています',
    waitingBody: 'サーバーから応答がありません。編集は続けられます。接続が戻ると自動で保存します。',
    unsupported: {
      title: 'この機能はありません',
      body: 'Ainaのスプレッドシートでは、保護範囲、テーブルのテーマ、名前付き範囲を設定できません。',
    },
    notWhileOffline: {
      title: '接続が戻るまで、行、列、シートを動かさないでください',
      body: '前の変更がまだ保存されていません。今動かすと、このあと編集するセルがほかの人の内容とずれることがあります。接続が戻ってからもう一度操作してください。',
    },
    lost: {
      title: '保存できなかった変更があります',
      elsewhere:
        'スプレッドシートを離れたあと、一部の変更が受け付けられませんでした。そのシートに戻ると内容を確認できます。',
      why: {
        conflict:
          'ほかの人が先に同じ場所を変更したか、数式が参照する行や列が移動しました。画面は最新の内容に更新済みです。',
        moved: '先に行った行や列の挿入、削除、移動が失敗し、そのあとの変更の位置が合わないため、保存していません。',
        refused: (message: string) => `サーバーが受け付けませんでした：${message}`,
      },
      retype: '必要な場合は、下の内容を見てもう一度入力してください。',
      more: (n: number) => `ほか${n}件。コピーするとすべて取得できます`,
      copy: '内容をコピー',
      copied: 'コピーしました',
      copyFailed: '自動でコピーできません。文字を選択してください',
      dismiss: 'OK',
      cleared: '（消去）',
      note: (value: string) => `メモ：${value}`,
      kinds: {
        structure: '行や列の挿入、削除、移動',
        merges: 'セルの結合または結合の解除',
        dims: '行の高さ、列の幅、非表示',
        settings: 'シート名、固定、外観',
        tabs: 'シートの追加、削除、並べ替え',
        note: 'メモの削除または移動',
        validation: 'ドロップダウンまたはチェックボックス',
      },
    },
  },

  files: {
    title: 'ファイル',
    openFor: (project: string) => `「${project}」のファイルを開く`,
    menu: 'ファイル',
    howMany: (n: number) => (n ? `${count(n)}件` : 'ファイルはまだありません'),
    trash: '削除済みファイル',
    list: 'ファイル一覧',
    cut: (shown: number, total: number) =>
      `このプロジェクトには${count(total)}件のファイルがあります。ここには最初の${count(shown)}件だけを表示しています。⌘Kですべてのファイル名を検索できます。`,

    upload: {
      files: 'ファイルをアップロード',
      here: 'アップロード',
      folder: 'フォルダをアップロード',
      dropHere: (folder: string) =>
        folder ? `放すと「${folder}」にアップロードします` : '放すとここにアップロードします',
      nothing: 'アップロードできるファイルが入っていません',
      noAccess: 'アップロード先が見つからないか、アップロードする権限がありません',
      signedOut: 'ログインの有効期限が切れました。もう一度ログインしてからお試しください',
      serverError: 'サーバーでエラーが起きました。少し待ってからもう一度お試しください',
      unreadable: 'ファイルを読み取れません。移動または削除された可能性があります。選び直してください',
      tray: 'アップロード',
      waiting: '待機中',
      sending: (percent: number) => `${percent}%`,
      offline: '接続が切れました。戻ると続きから送信します',
      done: '完了',
      newVersion: (version: number) => `完了（バージョン${version}）`,
      cancel: (name: string) => `「${name}」のアップロードをキャンセル`,
      dismiss: (name: string) => `「${name}」を一覧から消す`,
      retry: '再試行',
      retryName: (name: string) => `「${name}」のアップロードを再試行`,
      retryAll: (n: number) => `失敗した${n}件を再試行`,
      cancelAll: 'すべてキャンセル',
      close: 'アップロード一覧を閉じる',
      collapse: 'アップロード一覧を折りたたむ',
      expand: 'アップロード一覧を展開',
      running: (done: number, total: number) => `アップロード中（${done}/${total}件完了）`,
      finished: (done: number) => `${done}件のファイルをアップロードしました`,
      finishedWithFailures: (done: number, failed: number) => `${done}件完了、${failed}件失敗`,
      more: (n: number) => `ほか${count(n)}件のファイル`,
      progressOf: (name: string) => `「${name}」のアップロードの進み具合`,
      total: '全ファイルのアップロードの進み具合',
      openFolder: (name: string) => `フォルダで「${name}」を表示`,
    },

    search: 'ファイル名とタグを検索',
    clearSearch: '検索をクリア',
    filter: '絞り込み',
    filterActive: (n: number) => `絞り込み、${n}件選択中`,
    filterType: '種類',
    filterTags: 'タグ',
    noTags: 'タグはまだありません',
    clearFilter: '絞り込みをクリア',
    sort: '並べ替え',
    sortBy: { name: '名前', updatedAt: '更新日時', size: 'サイズ', type: '種類' },
    ascending: '昇順',
    descending: '降順',
    more: 'その他の操作',
    newFolder: 'フォルダを追加',
    newFolderName: '新しいフォルダ',
    typed: (name: string) => `入力した名前は「${name}」です。`,
    renameAgain: '入力し直す',
    mergeTitle: (path: string) => `「${path}」はすでにあります。統合しますか？`,
    mergeBody: (from: string, path: string) =>
      `「${from}」のファイルを「${path}」に移し、元からあるファイルと一緒にします。統合したあとに分けるには、自分で移動し直す必要があります。`,
    mergeConfirm: '統合',
    mergeCancel: 'キャンセル',
    back: 'ファイルに戻る',

    columns: { name: '名前', size: 'サイズ', updatedBy: '更新者', updatedAt: '更新日時', actions: '操作' },
    select: (name: string) => `「${name}」を選択`,
    selectAll: 'すべて選択',
    selected: (n: number) => `${count(n)}件選択中`,
    clearSelection: '選択を解除',
    count: (n: number) => `${count(n)}件のファイル`,
    actionsOf: (name: string) => `「${name}」の操作`,
    found: (n: number) => (n ? `${count(n)}件見つかりました` : '一致するファイルはありません'),

    empty: 'ファイルはまだありません',
    emptyFolder: 'このフォルダは空です',
    emptyTrash: '削除済みファイルはありません',

    open: '開く',
    openApp: 'アプリを開く',
    ofApp: (title: string) => `アプリ「${title}」のフォルダ`,
    ofAppHint: 'このアプリは、中のファイルを追加、名前変更、削除できます。あとからここに入れたファイルも対象です。',
    preview: 'プレビュー',
    download: 'ダウンロード',
    rename: '名前を変更',
    move: '移動…',
    moveShort: '移動',
    tags: 'タグ…',
    delete: '削除',
    restore: '復元',
    details: '詳細',
    deletedMany: (n: number) => `${count(n)}件のファイルを削除しました`,
    restoredMany: (n: number) => `${count(n)}件のファイルを復元しました`,
    versionRestored: (from: number, to: number) => `バージョン${from}を復元し、バージョン${to}として保存しました`,

    top: '最上位',
    moveTitle: (what: string) => `${what}を移動`,
    moveInput: 'フォルダを検索、または新しいフォルダ名を入力',
    moveCreate: (path: string) => `「${path}」を作成して移動`,
    moveNone: '一致するフォルダはありません',
    whatOne: (name: string) => `「${name}」`,
    whatMany: (n: number) => `${count(n)}件`,

    tagTitle: (what: string) => `${what}のタグ`,
    tagHint: 'ここで追加したタグは、選択したすべてのファイルに付きます。',
    tagAdd: 'タグを追加',
    tagRemove: (tag: string) => `タグ「${tag}」を外す`,
    tagNone: 'タグなし',
    tagPartial: '一部のファイルだけに付いているタグです',
    done: '完了',

    field: {
      type: '種類',
      size: 'サイズ',
      folder: '場所',
      app: 'アプリ',
      updated: '更新',
      deleted: '削除',
      tags: 'タグ',
      contents: '内容',
      usage: '使用量',
      limit: '上限',
    },
    usageOf: (used: string, max: string) => `${used}使用中（プロジェクトの上限は${max}）`,
    limitOf: (max: string) => `1ファイル${max}`,
    versions: 'バージョン',
    versionCount: (n: number) => `${n}版`,
    versionName: (n: number) => `バージョン${n}`,
    versionCurrent: '現在',
    versionDownload: (n: number) => `バージョン${n}をダウンロード`,
    versionRestore: '復元',
    versionRestoreOf: (n: number) => `バージョン${n}を復元`,
    versionsFailed: 'バージョンを読み込めませんでした。あとでもう一度お試しください。',
    nothingSelected: 'ファイルを選ぶと、ここにバージョンとタグが表示されます。',

    family: {
      image: '画像',
      video: '動画',
      audio: '音声',
      pdf: 'PDF',
      office: 'Office文書',
      text: 'テキストとコード',
      archive: '圧縮ファイル',
      other: 'その他',
    },

    previewClose: 'プレビューを閉じる',
    previewNext: '次のファイル',
    previewPrevious: '前のファイル',
    previewNewTab: '新しいタブで開く',
    previewNone: 'この種類のファイルはプレビューできません',
    previewNoneBody: 'ダウンロードして、パソコンのアプリで開いてください。',
    previewFailed: 'ブラウザでこのファイルを開けません',
    previewFailedBody: 'ファイル自体は変わっていません。ダウンロードしてお試しください。',
    previewCut: (size: string) => `先頭の${size}だけを表示しています。全体はダウンロードして見てください。`,
    previewGone: 'このファイルは見つかりません。削除された可能性があります。',
    pdfFrame: (name: string) => `PDFプレビュー：${name}`,
  },

  toast: {
    region: '通知',
    close: '通知を閉じる',
    restore: '元に戻す',
    deleted: (name: string) => `「${name}」を削除しました`,
    deletedWithChildren: (name: string, n: number) => `「${name}」と中の${n}ページを削除しました`,
    deletedLater: 'あとから変更履歴で元に戻せます。',
    restored: (name: string) => `「${name}」を復元しました`,
    failed: '保存できなかったため、元に戻しました',
    failedBody: '接続が不安定か、サーバーから応答がありません。直前の変更は取り消されました。もう一度お試しください。',
    internal: 'サーバーで問題が起きました',
    conflict: 'ほかの人が変更しました',
    conflictBody: (who: string | null) =>
      `${who ? `たった今、${who}がここを変更しました。` : 'たった今、ここが変更されました。'}最新の内容に更新しました。あなたの変更は反映されていないので、もう一度編集してください。`,
    notFound: '見つかりません',
    notFoundBody: '削除されたか、権限がない可能性があります。読み込み直しました。',
    forbidden: '権限がありません',
    forbiddenBody: 'このプロジェクトでのあなたのロールでは、この操作はできません。',
    readOnly: 'このプロジェクトは読み取り専用です',
    invalid: 'この操作はできません',
    retry: '再試行',
  },

  stranded: {
    title: (name: string) => `「${name}」に保存できなかった文章があります`,
    why: {
      gone: '入力した文章を送ったときには、この内容が削除されていたか、あなたがプロジェクトから外れていたため、保存できませんでした。文章はここに残っています。必要ならコピーしてください。',
      readOnly:
        'あなたの権限が閲覧のみに変わったため、入力した文章を保存できませんでした。文章はここに残っています。必要ならコピーしてください。',
    },
    label: '保存できなかった文章',
    copy: '文章をコピー',
    discard: '破棄',
  },

  notices: {
    title: '通知',
    markWaiting: (n: number) => `通知、${n}件が対応待ちです`,
    markErrors: '通知、新しいエラーがあります',
    openSidebar: {
      waiting: 'サイドバーを開く、対応待ちがあります',
      errors: 'サイドバーを開く、新しいエラーがあります',
    },
    switcher: {
      waiting: (project: string) => `${project}、プロジェクトとページを切り替える、対応待ちがあります`,
      errors: (project: string) => `${project}、プロジェクトとページを切り替える、新しいエラーがあります`,
    },
    waiting: '対応待ち',
    errors: 'エラー',
    changes: '変更履歴',
    noWaiting: '対応待ちはありません。',
    noErrors: '新しいエラーはありません。',
    noChanges: 'まだ変更はありません。',
    loadFailed: '通知を読み込めませんでした。',
    gotIt: '確認済み',
    gotAll: 'すべて確認済みにする',
    automationFailed: (name: string) => `自動化「${name}」が失敗しました`,
    buildFailed: (app: string) => `「${app}」をビルドできませんでした`,
    appError: (app: string) => `「${app}」の画面でエラーが起きました`,
    backendFailed: (app: string) => `「${app}」のバックエンドが失敗しました`,
    times: (n: number) => `${n}回`,
    mine: '自分の変更も含める',
    seenLine: '前回はここまで読みました',
    history: '履歴',
    historyOf: (change: string) => `履歴を見る：${change}`,
    more: 'さらに読み込む',
  },

  calendar: {
    title: 'カレンダー',
    openFor: (project: string) => `「${project}」のカレンダーを開く`,
    soon: (n: number) => `7日以内に${n}件`,
    mode: '表示形式',
    month: '月',
    list: 'リスト',
    add: '追加',
    addTo: 'どのデータベースに追加しますか？',
    addOn: (date: string) => `${date}に追加`,
    day: (date: string, n: number) => (n ? `${date}、${n}件` : date),
    moreOn: (n: number) => `他${n}件`,
    nothingDay: 'この日の予定はありません。',
    listCut: (n: number) => `他${n}件は表示していません。`,
    agenda: 'これからの予定',
    today: '今日',
    allDay: '終日',
    until: (date: string) => `${date}まで`,
    earlier: '以前の予定',
    later: 'さらに表示',
    since: (date: string) => `${date}から表示`,
    through: (date: string) => `${date}まで表示`,
    widest: (days: number) => `一度に表示できるのは${days}日分までです。`,
    nothingAhead: (days: number) => `今後${days}日間の予定はありません。`,
    nothingMonth: 'この月の予定はありません。',
    legend: '色とデータベース',
    legendProjects: '色とプロジェクト',
    allProjects: 'すべてのプロジェクト',
    shown: '表示する項目',
    shownOff: (n: number) => `${n}件を非表示`,
    allOff: 'このカレンダーの項目はすべて非表示です。',
    showFailed: '保存できなかったため、元に戻しました。',
    emptyAll: '各プロジェクトのカレンダーやタイムラインのレイアウトにある日付が、ここに表示されます。',
    emptyAllOwn: '自分のプロジェクトのカレンダーを開いて、テーブルを追加してください：',
    failed: 'カレンダーを読み込めませんでした。',
    retry: '再試行',
    openFailed: 'このデータベースを開けませんでした。',
    opening: 'データベースを開いています',
    open: (database: string) => `「${database}」を開く`,
    unsaved: (database: string) => `「${database}」に未保存の変更があります。`,
    waiting: (n: number) => `${n}件の日付変更が未保存です。データベースを開けたら自動で保存します。`,
    changed: (name: string) => `「${name}」は他の人が変更したため、日付は変更していません`,
    gone: (name: string) => `「${name}」は削除されました`,
    tableGone: (name: string) => `「${name}」のテーブルがないため、日付は変更していません`,
    columnGone: (name: string) => `「${name}」の日付の列がないため、日付は変更していません`,
    readOnly: (name: string) => `今は変更できないため、「${name}」の日付は変更していません`,
    movedOut: (name: string, date: string) => `「${name}」は${date}にあります`,
    filteredOut: 'ビューのフィルタに合わないため、追加した行はカレンダーに表示されません',
    putOn: 'カレンダーに追加',
    put: (table: string) => `「${table}」をカレンダーに追加しました`,
    takenOff: (table: string) => `「${table}」を外しました`,
    addable: '日付の列があり、カレンダーにまだないテーブル',
    emptyAddable: 'テーブルをカレンダーに追加すると、テーブル内の日付がここに表示されます。',
    emptyNone: 'カレンダーに追加できるテーブルがまだありません。日付の列があるデータベースを作ってください。',
    emptyReadOnly: 'このプロジェクトには、カレンダーに追加されたデータベースがまだありません。',
  },
  database: {
    label: 'データの表',
    keys: '矢印キーで移動、Enterで編集、Escでキャンセル、Tabで次のセルへ。Shiftを押しながらで複数のセルを選び、コピーや貼り付けができます。表から出るには、Escを押してからTabを押します。',
    picked: (rows: number, columns: number) => `${rows}行${columns}列を選択中`,
    loading: '読み込み中…',
    loadFailed: 'データベースを読み込めませんでした。',
    retry: '再試行',
    gone: 'このデータベースはなくなったか、見る権限がありません。',
    readOnly: '閲覧のみ',
    strandedCell: (row: string, column: string, value: string) => `${row || '新しい行'}　${column}：${value}`,
    types: {
      text: 'テキスト',
      number: '数値',
      date: '日付',
      bool: 'チェックボックス',
      select: '単一選択',
      multi: '複数選択',
      url: 'URL',
      file: 'ファイル',
      relation: 'リレーション',
    },
    save: {
      offline: '保存できていません：サーバーに接続できません。接続が戻ると自動で保存します',
      failed: (why: string) => `保存できていません：${why}`,
      retry: 'もう一度保存',
    },
    checked: 'チェック済み',
    unchecked: '未チェック',
    empty: '空白',
    untitled: '無題',
    openUrl: (url: string) => `新しいタブで${url}を開く`,
    addRow: '行を追加',
    addColumn: '列を追加',
    rowMenu: (n: number) => `${n}行目のメニュー`,
    column: (name: string, type: string) => `${name}、${type}の列`,
    resizeHint: 'Shiftと左右の矢印キーで列の幅を調整できます',
    noRows: 'データはまだありません。最初の行から始めましょう。',
    noRowsReadOnly: 'このテーブルにはまだデータがありません。',
    noMatches: '条件に合う行はありません。',
    clearFilters: '絞り込みをクリア',
    count: (shown: number, total: number) =>
      shown === total ? `全${count(total)}行` : `${count(total)}行中${count(shown)}行`,
    tables: {
      label: 'テーブル',
      add: 'テーブルを追加',
      full: (n: number) => `1つのデータベースに置けるテーブルは${n}件までです`,
      newName: (n: number) => `テーブル${n}`,
      menu: (name: string) => `「${name}」のメニュー`,
      rename: '名前を変更',
      duplicate: '列とビューを複製',
      left: '左へ移動',
      right: '右へ移動',
      delete: '削除',
      copied: (name: string) => `「${name}」を追加しました。列とビューだけで、行はありません`,
      deleted: (name: string) => `テーブル「${name}」を削除しました`,
      restored: (name: string) => `テーブル「${name}」を復元しました`,
      goneHere: (name: string) => `テーブル「${name}」は削除されています`,
    },
    views: {
      label: 'ビュー',
      current: (name: string) => `ビュー：${name}`,
      settingsItem: 'ビューの設定…',
      types: { table: '表', calendar: 'カレンダー', timeline: 'タイムライン', gallery: 'ギャラリー' },
      add: 'ビューを追加',
      addHint: '同じデータを別の見せ方で',
      newName: (type: string) => `${type}ビュー`,
      settings: (name: string) => `「${name}」の設定`,
      name: '名前',
      slots: { date: '日付の列', end: '終了日の列', cover: 'カバー画像の列' },
      start: '開始日の列',
      noEnd: '終了日なし',
      noColumn: { date: '日付の列がありません', end: '日付の列がありません', cover: 'ファイルの列がありません' },
      moveOf: (name: string) => `ビュー「${name}」を移動（ドラッグまたは上下の矢印キー）`,
      delete: 'ビューを削除',
      deleted: (name: string) => `ビュー「${name}」を削除しました。データは残っています`,
      needsDate: 'このビューは日付の列で並べますが、このテーブルにはまだ日付の列がありません。',
      addDate: '日付の列を追加',
      month: (day: string) => `${Number(day.slice(0, 4))}年${Number(day.slice(5, 7))}月`,
      weekdays: ['月', '火', '水', '木', '金', '土', '日'],
      nearest: (day: string) => `${Number(day.slice(0, 4))}年${Number(day.slice(5, 7))}月にデータがあります`,
      day: (day: string, n: number) => (n ? `${day}、${n}行` : day),
      addOn: (day: string) => `${day}に行を追加`,
      moreOn: (n: number) => `ほか${n}行`,
      nothing: 'この日のデータはありません。',
      undated: (n: number) => `日付のない行：${n}行`,
      listCut: (n: number) => `表示していない行がほかに${n}行あります。絞り込みで範囲を狭めてください。`,
      moved: (name: string, day: string) => `「${name}」を${day}に変更しました`,
      monthKeys: 'Shiftと矢印キーで日付を変更できます',
      timelineKeys: (end: boolean) =>
        end
          ? 'Shiftと左右の矢印キーで日付を変更、Altも押すと終了日だけを変更します'
          : 'Shiftと左右の矢印キーで日付を変更できます',
      scale: '目盛り',
      scales: { day: '日', week: '週', month: '月' },
      span: (from: string, to: string) => `${from}から${to}まで`,
      endsFirst: (from: string, to: string) => `${from}（終了日${to}が開始日より前のため、表示していません）`,
      goToDate: (name: string, span: string) => `「${name}」の日付（${span}）へスクロール`,
      cards: (n: number) => `${n}枚のカード`,
      close: '閉じる',
    },
    /** Rows an agent added or changed since this person last left the table. */
    fresh: {
      said: (who: string, others: number, added: number, changed: number) =>
        `${who}${others ? `とほか${others}件のAIエージェント` : ''}が${[added ? `${added}行を追加` : '', changed ? `${changed}行を変更` : ''].filter(Boolean).join('、')}しました`,
      see: '変更を見る',
      row: (who: string) => `${who}が変更したばかりです`,
      /** `number` is what the row is called without it. */
      rowOf: (number: string, who: string) => `${number}、${who}が変更したばかりです`,
    },
    form: {
      open: '行を追加',
      title: '行を追加',
      choose: '選択…',
      required: '必須',
      missing: '必須の項目です',
      uploading: (n: number) => `ファイル${n}個をアップロード中です。先に追加しても、終わりしだい自動で入ります`,
      submit: '追加',
      submitKeys: 'Ctrl または ⌘ + Enter',
      again: '追加して続ける',
      againKeys: 'Ctrl または ⌘ + Shift + Enter',
      added: (name: string, n: number) =>
        `${name ? `「${name}」を追加しました` : '1行を追加しました'}${n > 1 ? `（今回は計${n}行）` : ''}`,
      nothing: '少なくとも1つ入力してください',
      see: '開く',
    },
    row: {
      above: '上に行を追加',
      below: '下に行を追加',
      up: '上へ移動',
      down: '下へ移動',
      copy: '行をコピー',
      paste: 'この行から貼り付け…',
      delete: '行を削除',
      deleted: (name: string) => (name ? `「${name}」を削除しました` : '1行を削除しました'),
      undo: '元に戻す',
      open: 'この行を開く',
      addBody: '本文を書く',
      openBody: '本文を開く',
      hasBody: '本文あり',
      fields: '項目',
      sorted: '並べ替え中は手動で移動できません',
    },
    paste: {
      title: '貼り付け',
      hint: '表計算ソフトやほかのデータベースからコピーした内容を、下の枠に貼り付けてください。',
      box: 'ここに貼り付け',
      cancel: 'キャンセル',
      submit: '貼り付け',
      done: (n: number, added: number) =>
        added ? `${n}セルを貼り付け、${added}行を追加しました` : `${n}セルを貼り付けました`,
      copied: '行をコピーしました',
      copyFailed: 'コピーできません。キーボードでコピーしてください。',
      nothing: 'クリップボードに貼り付けられる文字がありません。',
      nowhere: '貼り付け先の行がなくなったため、貼り付けていません。',
      tooMany: (n: number) =>
        `一度に貼り付けられるのは${count(n)}行までです。それより多いときは、ファイルをここにドラッグしてインポートしてください。`,
      tooLong: '内容が多すぎて一度に貼り付けられません。ファイルをここにドラッグしてインポートするほうが速くできます。',
      full: (n: number) => `貼り付けると、1つのテーブルの上限${count(n)}行を超えます。`,
      lookupFailed:
        'リレーションまたはファイルの一覧を読み込めないため、まだ貼り付けていません。あとでもう一度お試しください。',
      missedTitle: (n: number) => `${n}セルは貼り付けられませんでした`,
      missedHint: (n: number) => `ほかの${n}セルは貼り付け済みです。貼り付けられなかったセルは元のままです。`,
      missedAll: 'これらのセルは元のままです。',
      where: (row: number, column: string) => `${row}行目、${column}`,
      why: {
        readOnly: 'この列はここでは変更できません',
        option: 'この選択肢はありません',
        none: 'この名前は見つかりません',
        many: '同じ名前が複数あります。セルで選んでください',
        unseen: 'リレーション先のテーブルが見えません',
        tooLong: '長すぎるか多すぎます',
      },
      more: (n: number) => `ほか${n}セル`,
      cut: (n: number, words: string) => `右端の${n}列は入りませんでした：${words}`,
      addOptions: (n: number) => `選択肢を${n}件追加して入力`,
      close: '閉じる',
    },
    undo: {
      button: '元に戻す',
      keys: '元に戻す（Ctrlまたは⌘+Z）',
      again: 'やり直す',
      deeds: {
        edit: '編集',
        clear: '内容の消去',
        cut: '切り取り',
        paste: '貼り付け',
        dates: '日付の変更',
        add: '行の追加',
        move: '行の移動',
        delete: '行の削除',
        column: '列の変更',
        view: 'ビューの変更',
      },
      undone: (deed: string) => `「${deed}」を元に戻しました`,
      redone: (deed: string) => `「${deed}」をやり直しました`,
      nothing: '元に戻せる変更はありません。',
      viewOnly: '絞り込みと並べ替えは元に戻せません',
      viewOnlyHint: '絞り込みは「クリア」で、並べ替えは「並べ替え」から外せます。',
      nothingAgain: 'やり直せる変更はありません。',
      waiting: '保存されていない変更があるため、今は元に戻せません。',
      waitingHint: '保存が終わってからもう一度お試しください。',
      dropped: (deed: string) => `保存できていない「${deed}」を破棄しました`,
      refused: (deed: string, which: 'undo' | 'redo') => `「${deed}」を${undoing[which]}ことはできません`,
      refusedPartly: (deed: string, which: 'undo' | 'redo') => `「${deed}」は一部だけ${undoing[which]}ことができました`,
      refusedWhy: (who: string) =>
        `そのあとに${who || 'だれか'}が同じ行または同じ設定を変更したため、そのままにしました。`,
      partly: (who: string) => `そのあとに${who || 'だれか'}が変更した部分は、そのままにしました。`,
      unsure: (deed: string) =>
        `「${deed}」についてサーバーから返事がなく、実行されたかわからないため、ここでは元に戻せません。変更履歴を確認してください。`,
    },
    columnMenu: {
      rename: '名前を変更',
      retype: '種類を変更',
      options: '選択肢を編集…',
      required: '行の追加時に必須',
      filter: 'この列で絞り込む',
      ascending: '昇順で並べ替え',
      descending: '降順で並べ替え',
      hide: '非表示',
      delete: '列を削除',
      deleted: (name: string) => `列「${name}」を削除しました`,
      retyped: (name: string, type: string) => `「${name}」を${type}に変更しました`,
      nameTaken: (name: string) => `「${name}」という列はすでにあります`,
    },
    newColumn: {
      title: '列を追加',
      name: '名前',
      newName: (n: number) => `列${n}`,
      type: '種類',
      submit: '追加',
      cancel: 'キャンセル',
      table: 'リレーション先のテーブル',
    },
    links: {
      unseen: '見えません',
      noAccess: '権限なし',
      unseenWhy:
        'この列のリレーション先のテーブルが見えません。削除されたか、権限がない可能性があります。テーブルを復元すると、つながっていた行も戻ります。',
      none: 'つながっている行はありません。',
      changeThere: (table: string, column: string) =>
        `これは「${table}」からのリレーションです。変更するには、「${table}」の「${column}」で操作してください。`,
      from: (table: string) => `「${table}」からのリレーションの列です。ここでは変更できません。`,
      goTo: (table: string) => `「${table}」でこの行を見る`,
      searchIn: (table: string) => `「${table}」の行を検索`,
      noRow: '一致する行はありません',
      noRows: (table: string) => `「${table}」にはまだ行がありません。`,
      more: (n: number) => `ほか${n}件。文字を入力して絞り込んでください。`,
      searchFailed: '一覧を読み込めません。あとでもう一度お試しください。',
      upload: 'ファイルをアップロード',
      searchFiles: 'ファイルライブラリから探す',
      noFile: '一致するファイルはありません',
      noFiles: 'ファイルライブラリにはまだファイルがありません。',
      preview: 'プレビュー',
      deleted: '削除済み',
      fileGone: '見つからないファイル',
      drop: 'このセルに入れる',
      full: '1つのセルに入るのは200件までです',
      fullRow: 'いくつか外してから追加してください。',
      fullUpload: (has: number, more: number) =>
        has
          ? `このセルにはすでに${has}件あり、${more}件を足すと上限を超えるため、アップロードしていません。`
          : `一度に${more}件は多すぎるため、アップロードしていません。`,
      uploadedFull: (name: string) =>
        `「${name}」をアップロードしましたが、セルはすでに200件で埋まっています。ファイルはファイルライブラリにあります。`,
      count: (n: number) => `${count(n)}行`,
      showing: (n: number, total: number) => `全${count(total)}行のうち、最初の${count(n)}行`,
      showMore: 'さらに表示',
      uploadedLate: (name: string) =>
        `「${name}」をアップロードしましたが、入れるセルがなくなっていました。ファイルはファイルライブラリにあります。`,
      relateTitle: (column: string) => `「${column}」をどのテーブルにつなげますか？`,
      relateHint: '今ある文字をそのテーブルの最初の列と照合し、同じ名前のものを自動でつなげます。',
      relate: 'つなげる',
      cancel: 'キャンセル',
    },
    confirm: {
      retypeTitle: (name: string, type: string) => `「${name}」を${type}に変更しますか？`,
      deleteTitle: (name: string) => `列「${name}」を削除しますか？`,
      optionsTitle: (name: string) => `「${name}」の選択肢を更新しますか？`,
      lost: (n: number) => `${n}セルの内容は新しい種類に合わないため、消去されます。`,
      lostDelete: (n: number) => `この列の内容がある${n}セルも一緒に削除されます。`,
      lostOptions: (n: number) => `${n}セルで使っている選択肢が削除され、そのセルから外れます。`,
      rewritten: (n: number) => `${n}セルの書き方が変わります。例：「1,200」が「1200」になります。`,
      kept: (n: number) => `ほかの${n}セルはそのまま残ります。`,
      again: 'ほかの人がこの列を変更したため、数を更新しました。もう一度確認してください。',
      samples: '消去される内容：',
      restorePoint: '実行前に復元ポイントを自動で作成します。あとから変更履歴でも元に戻せます。',
      cancel: 'キャンセル',
      retype: '種類を変更',
      delete: '削除',
      options: '選択肢を更新',
    },
    options: {
      title: (name: string) => `「${name}」の選択肢`,
      description: '名前、色、順序を変更できます。単一選択の列を並べ替えると、この順序になります。',
      name: (n: number) => `${n}番目の選択肢の名前`,
      color: (name: string) => `「${name}」の色`,
      moveOf: (name: string) => `選択肢「${name}」を移動（ドラッグまたは上下の矢印キー）`,
      remove: (name: string) => `「${name}」を削除`,
      add: '選択肢を追加',
      empty: '選択肢はまだありません。',
      save: '保存',
      cancel: 'キャンセル',
      duplicate: '同じ名前の選択肢が2つあるか、名前のない選択肢があります',
    },
    colors: {
      gray: 'グレー',
      blue: '青',
      green: '緑',
      orange: 'オレンジ',
      purple: '紫',
      pink: 'ピンク',
      yellow: '黄',
      red: '赤',
      teal: '青緑',
      brown: '茶',
    },
    filter: {
      button: '絞り込み',
      title: '絞り込み',
      add: '条件を追加',
      column: '列',
      op: '条件',
      value: '値',
      remove: 'この条件を削除',
      all: 'すべての条件に一致',
      any: 'いずれかの条件に一致',
      match: '条件が複数のとき',
      none: '条件に合う行だけを表示します。',
      mine: 'あなたは閲覧のみです。ここでの変更はあなたにだけ見えます。',
      shared: 'この絞り込みは全員に表示されます。データは減りません。',
      clear: 'クリア',
      ops: {
        eq: '等しい',
        neq: '等しくない',
        contains: '含む',
        not_contains: '含まない',
        gt: 'より大きい',
        gte: '以上',
        lt: 'より小さい',
        lte: '以下',
        empty: '空白',
        not_empty: '空白でない',
      },
      dateOps: { eq: '等しい', neq: '等しくない', gt: 'より後', gte: '以降', lt: 'より前', lte: '以前' },
      boolOps: { empty: '未チェック', not_empty: 'チェック済み' },
    },
    sort: {
      button: '並べ替え',
      title: '並べ替え',
      add: '並べ替えを追加',
      column: '並べ替える列',
      direction: '順序',
      asc: '昇順',
      desc: '降順',
      remove: 'この並べ替えを削除',
      none: '選んだ列の順に並べます。空白は最後になります。',
      shared: 'この順序は全員に表示されます。',
    },
    fields: {
      button: '列',
      title: '表示する列',
      hidden: (n: number) => `${n}列を非表示`,
      moveOf: (name: string) => `列「${name}」を移動（ドラッグまたは上下の矢印キー）`,
    },
    moved: (name: string, at: number, of: number) => `「${name}」を移動しました。${of}件中${at}番目`,
    summary: {
      menu: (name: string) => `「${name}」の集計`,
      add: '集計',
      off: '表示しない',
      none: '数値なし',
      count: '件数',
      sum: '合計',
      avg: '平均',
    },
    edit: {
      title: (column: string) => `「${column}」を編集`,
      view: (column: string) => `「${column}」の内容`,
      done: '完了',
      open: '新しいタブで開く',
      clear: 'クリア',
      today: '今日',
      withTime: '時刻を含める',
      time: '時刻',
      date: '日付',
      previousMonth: '前の月',
      nextMonth: '次の月',
      search: '選択肢を検索または追加',
      noOptions: '選択肢はまだありません。名前を入力すると追加できます。',
      noMatch: '一致する選択肢はありません',
      create: (name: string) => `「${name}」を追加`,
      removeOption: (name: string) => `「${name}」を外す`,
      bad: {
        text: '文字が長すぎます',
        number: '数字だけを入力してください（例：1200、3.5）',
        date: '日付を入力してください（例：2026-04-01、4/1）',
        bool: 'チェックを付けるか外すかだけです',
        select: '選択肢を1つ選んでください',
        multi: '選択肢から選んでください',
        url: 'URLを入力してください（例：https://example.com）',
        file: 'ファイルライブラリから選ぶか、ファイルをアップロードしてください',
        relation: '一覧から行を選んでください',
      },
      notKept: (typed: string) => `「${typed}」は保存されませんでした`,
    },
    clash: {
      title: (row: string, column: string) => `「${row}」の「${column}」をほかの人と同時に変更しました`,
      changed: (who: string | null) =>
        `あなたが保存する前に、${who ?? 'ほかの人'}もこのセルを変更しました。残すほうを選んでください。`,
      rowGone: (who: string | null) =>
        `${who ?? 'ほかの人'}がこの行を削除したため、あなたの変更を入れる場所がありません。`,
      columnGone: 'この列は削除されたため、あなたの変更を入れる場所がありません。',
      retyped: (type: string) =>
        `この列は${type}に変わったため、入力した内容が入りません。必要なら先にコピーしてください。`,
      optionGone: '選んだ選択肢が削除されたため、保存できません。',
      mine: '自分の内容',
      theirs: '相手の内容',
      keepMine: '自分のを残す',
      keepTheirs: '相手のを使う',
      dismiss: 'OK',
      copy: 'コピー',
      rowTitle: (row: string) => `「${row}」はまだ削除されていません`,
      rowChanged: (who: string | null) =>
        `あなたが削除するのと同時に、${who ?? 'ほかの人'}がこの行を変更しました。内容を見て、削除するか決めてください。`,
      nowIs: (column: string) => `現在の${column}`,
      keepRow: '残す',
      deleteRow: '削除する',
    },
    refused: {
      title: (deed: string, where: string) => `「${deed}」を保存できませんでした：${where}`,
      cells: (n: number) => `${count(n)}セル`,
      rows: (n: number) => `${count(n)}行`,
      partly: '一部は保存できましたが、次のものはまだです。',
      rest: 'これらの内容はこの画面にしかなく、再読み込みすると消えます。ほかの変更は通常どおり保存されます。',
      copy: '保存できていない内容をコピー',
      copied: 'コピーしました',
      copyFailed: '自動でコピーできません。セルの文字を選択してください',
      retry: 'もう一度保存',
      drop: '破棄',
    },
    jump: {
      gone: 'その行は見つかりません。削除された可能性があります。',
    },
  },
  doc: {
    label: 'ドキュメントの内容',
    leave: 'Escを押してからTabを押すと、エディターから出ます',
    copyCode: 'コピー',
    copied: 'コピーしました',
    copyFailed: '文字を選択してコピーしてください',
    loadFailed: 'ドキュメントを読み込めませんでした。',
    retry: '再試行',
    gone: 'このドキュメントはなくなったか、見る権限がありません。',
    readOnly: 'このドキュメントは閲覧のみです。',
    save: {
      offline:
        '保存できていません：サーバーに接続できません。接続が戻ると自動で保存するので、このページを閉じないでください。',
      failed: (why: string) => `保存できていません：${why}`,
      retry: 'もう一度保存',
      conflicts: (n: number) => `${n}ブロックがほかの人の変更と競合し、まだ保存されていません`,
    },
    conflict: {
      title: 'このブロックをほかの人と同時に変更しました',
      body: (who: string | null) =>
        `あなたが保存する前に、${who ?? 'ほかの人'}もこのブロックを変更しました。両方とも残っているので、どちらかを選んでください。選ぶまで、このブロックは保存されません。`,
      bodyDeletedTheirs: (who: string | null) =>
        `あなたが編集しているこのブロックを、${who ?? 'ほかの人'}が削除しました。自分の内容を残すか、削除するかを選んでください。`,
      bodyDeletedMine: (who: string | null) =>
        `あなたが削除したこのブロックを、${who ?? 'ほかの人'}が同時に変更しました。削除するか、相手の内容を残すかを選んでください。`,
      mine: '自分の内容',
      theirs: '相手の内容',
      deleted: '（削除済み）',
      keepMine: '自分のを残す',
      keepTheirs: '相手のを使う',
      jump: 'このブロックへ',
    },
    /** What agents changed since the doc was last left. */
    marks: {
      label: 'AIエージェントによる変更',
      news: (who: string, others: number, places: number) =>
        `${who}${others ? `とほか${others}件のAIエージェント` : ''}が下の${places}か所を変更しました`,
      of: (owner: string) => `（${owner}さんのAIエージェント）が`,
      added: (blocks: number) => (blocks === 1 ? 'このブロックを追加' : `${blocks}ブロックを追加`),
      changed: (blocks: number) => (blocks === 1 ? 'このブロックを変更' : `${blocks}ブロックを変更`),
      sameChange: (what: string) => `${what}、同じ変更の一部`,
      /** In quotes: these are the agent's own words. */
      reason: (reason: string) => `「${reason}」`,
      undo: (places: number) => (places === 1 ? '元に戻す' : `${places}か所を元に戻す`),
      show: '変更を見る',
      dismiss: 'OK',
      notUndone: '元に戻していません：そのあとにここが変更されました',
      notUndoneBody: '変更履歴で「元に戻す」を押すと、ブロックごとに戻すか残すかを選べます。',
    },
    markdown: {
      toggle: 'Markdown',
      write: '編集',
      preview: 'プレビュー',
      source: 'Markdownの原文',
      toolbar: '書式',
      /** Selected in a new link, for the address to be pasted over. */
      url: 'https://アドレス',
      column: (n: number) => `列 ${n}`,
      /** `codeInLink`: the first has code in the words of a link, which is why. */
      literal: (places: number, first: string, codeInLink: boolean) =>
        `ドキュメントに保存できない書き方が${places}ブロックあり、原文のまま通常の文字として保存します：${first.length > 60 ? `${first.slice(0, 60)}…` : first}${codeInLink ? '。リンクの文字をインラインコードにすることはできません' : ''}`,
    },
    image: {
      label: '画像',
      insert: '画像を挿入',
      /** The library folder pasted and dropped pictures go to. */
      folder: 'ドキュメントの画像',
      pasted: '画像',
      untitled: '画像',
      external: '外部の画像',
      hint: 'ほかのサイトにある画像です。ここでは直接読み込みません。押すと新しいタブで開きます。',
      unsafe: 'この画像のURLは開けません',
      gone: 'この画像は現在見られません',
      again: '画像をまだ読み込めていません。少し待って再試行します',
      newer: '新しいバージョンあり',
      elsewhere: 'この画像は別のプロジェクトにあります。もう一度アップロードしてください',
      purged: 'この画像のファイルはファイルライブラリにありません。もう一度アップロードしてください',
      useNew: '新しいほうを使う',
      settings: '画像の設定',
      upload: '画像をアップロード',
      library: 'ファイルライブラリの画像',
      empty: 'ファイルライブラリにはまだ画像がありません。',
      loading: '読み込み中…',
      choose: (name: string) => `${name}を挿入`,
      alt: '代替テキスト',
      altHint: '画像が見えない人とAIエージェントが、この文章を読みます。',
      width: '幅',
      widths: { small: '小', medium: '中', large: '大', fit: '元のサイズ（ページ幅まで）' },
      custom: (px: number) => `現在（${px}ピクセル）`,
      save: '保存',
      cancel: 'キャンセル',
      onlyPictures: 'ドキュメントに入れられる画像は、PNG、JPEG、GIF、WebP、AVIF、BMPだけです。',
      failedUpload: (name: string, why: string) => `${name}をアップロードできませんでした：${why}`,
      retry: '再試行',
      remove: '削除',
    },
    embed: {
      kind: {
        sheet: 'スプレッドシート',
        database: 'データベース',
        dashboard: 'ダッシュボード',
        app: 'アプリ',
      } as Record<string, string>,
      open: '開く',
      missing: '見つかりません。削除されたか、見る権限がない可能性があります',
      untitled: '（無題）',
      database: {
        name: 'データベース',
        insert: 'データベースを挿入',
        search: 'データベースとビューを検索',
        none: 'このプロジェクトにはまだデータベースがありません。先にサイドバーで追加してください。',
        noMatch: '一致するビューがありません',
        views: 'ビュー',
        change: (view: string) => `ビュー: ${view}、切り替える`,
        another: '別のビューを選ぶ',
        label: (name: string) => `データベース：${name}`,
        add: '追加',
        more: 'さらに表示',
        viewGone: 'このビューは削除されました',
        needsDate: 'このビューの日付の列が選ばれていません',
        unsaved: '保存できていない変更があります',
      },
    },
    /** Wording over BlockNote's dictionary, in the words the rest of Aina uses. */
    editor: {
      placeholder: '文字を入力、または「/」で見出し、リスト、画像などを挿入',
      heading: '見出し',
      list: 'リスト',
      items: {
        heading: '見出し1',
        heading_2: '見出し2',
        heading_3: '見出し3',
        quote: '引用',
        numbered_list: '番号付きリスト',
        bullet_list: '箇条書き',
        check_list: 'チェックリスト',
        paragraph: '段落',
        code_block: 'コード',
        table: '表',
        image: '画像',
        emoji: '絵文字',
        divider: '区切り線',
      } as Record<string, string>,
    },
    toolbar: {
      bold: '太字',
      italic: '斜体',
      strike: '取り消し線',
      code: 'インラインコード',
      link: 'リンク',
    },
  },

  time: {
    justNow: 'たった今',
    minutesAgo: (n: number) => `${n}分前`,
    hoursAgo: (n: number) => `${n}時間前`,
    yesterday: '昨日',
    tomorrow: '明日',
    daysAgo: (n: number) => `${n}日前`,
  },

  avatar: {
    agent: (agent: string, owner: string) => `${agent}（${owner}さんのAIエージェント）`,
    guest: 'AIエージェント',
    tag: 'AI',
  },

  actor: {
    agentFor: (agent: string, owner: string) => `${agent}（${owner}さんの代理）`,
    automation: (source: string) =>
      source === 'cron' ? '自動化（スケジュール）' : source === 'webhook' ? '自動化（Webhook）' : '自動の復元ポイント',
  },

  signIn: {
    title: 'Ainaにログイン',
    expired: 'ログインの有効期限が切れました。もう一度ログインしてください。',
    username: 'アカウント名',
    password: 'パスワード',
    submit: 'ログイン',
    working: 'ログイン中…',
    passkey: 'パスキーでログイン',
    or: 'または',
    invalid: 'アカウント名またはパスワードが違います',
    throttled: (seconds: number) => `試行回数が多すぎます。${seconds}秒後にもう一度お試しください`,
    failed: 'ログインできませんでした。もう一度お試しください',
    network: 'サーバーに接続できません。ネットワークを確認して、もう一度お試しください',
    passwordOff:
      '管理者がパスワードでのログインをオフにしています。パスキーを使うか、管理者にワンタイムログインリンクを発行してもらってください。',
    passwordOffSso: '管理者がパスワードでのログインをオフにしています。次の方法でログインしてください。',
    sso: (name: string) => `${name}でログイン`,
    ssoLeaving: (name: string) => `${name}に移動しています…`,
    ssoOnly: (name: string) => `このAinaには${name}でのみログインできます。`,
    passkeyInsecure:
      'このURLはHTTPのため、ブラウザがパスキーを許可しません。パスワードでログインするか、HTTPSのURLを使ってください。',
    passkeyUnsupported:
      'このバージョンのブラウザはパスキーに対応していません。ブラウザを更新するか、パスワードでログインしてください。',
    passkeyUnknown:
      'このパスキーはAinaに登録されていません。削除された可能性があります。別の方法でログインしてください。',
    passkeyFailed: 'パスキーでログインできませんでした。もう一度お試しください',
    help: {
      title: 'パスワードを忘れた、ログインできないとき',
      ask: '管理者に、「設定」の「アカウントと招待」で再設定リンクを作ってもらってください。',
      run: 'あなたが管理者なら、Ainaを動かしているコンピューターでcompose.yamlのあるフォルダを開き、次のコマンドを実行します。annは自分のアカウント名に置き換えてください：',
      docker: 'docker compose exec aina bun server/src/cli.ts login-link ann',
      noDocker: 'Dockerを使わずにインストールした場合は、プロジェクトのフォルダで実行します：',
      source: 'bun run --cwd server login-link ann',
      open: '表示されたリンクを開き、「ログイン」を押します。リンクは15分間有効で、使えるのは1回だけです。',
      firstRun: 'インストールしたばかりでアカウントがない場合は、起動ログに最初の管理者を作成するリンクが出ています。',
      copy: 'コマンドをコピー',
      copied: 'コピーしました',
    },
  },

  /** Why an SSO trip failed, by the code the server puts in the address. */
  sso: {
    failures: {
      unavailable: '今は認証サービスに接続できません。あとでもう一度試すか、別の方法でログインしてください。',
      cancelled: '認証サービスでキャンセルしました。',
      expired: '今回のSSOは期限切れか、使用済みです。もう一度押してください。',
      rejected:
        '認証サービスの応答を検証できませんでした。もう一度試しても直らないときは、管理者にサーバーのログを確認してもらってください。',
      throttled: '試行回数が多すぎます。あとでもう一度お試しください。',
      not_allowed: 'このIDではこのAinaにログインできません。必要な場合は、管理者に招待を依頼してください。',
      linked_elsewhere: 'このIDは別のAinaアカウントに連携済みのため、もう一度連携することはできません。',
      already_linked:
        'あなたのアカウントには別のIDが連携されています。先に連携を解除してから、新しく連携してください。',
    },
  },

  push: {
    lead: 'パソコンの前にいないときにAIエージェントがあなたを待っていると、スマートフォンやパソコンに通知が届きます。押すとその画面が開きます。通知には何の用件かだけが書かれ、プロジェクト名や中身は書かれません。',
    thisDevice: 'この端末に通知する',
    thisDeviceHint: '端末ごとにオンにします。この端末でログアウトすると届かなくなります。',
    kinds: '通知する内容',
    kind: {
      approval: '承認を待っていることがある',
      help: 'AIエージェントが手助けを求めている',
      app_live: '自分のAIエージェントがアプリを公開した',
      automation: '自動化が失敗した',
    },
    devices: '通知が届く端末',
    noDevices: '通知をオンにした端末はまだありません。',
    current: 'この端末',
    lastSent: (when: string) => `最後の配信: ${when}`,
    neverSent: 'まだ送っていません',
    problem: {
      unreachable:
        '前回は届きませんでした。通知サービスに接続できません。Ainaを動かしているコンピューターがインターネットに接続できるか確認してください。',
      refused: '前回は届きませんでした。通知サービスが受け付けません。この端末を削除して、もう一度オンにしてください。',
    },
    gone: 'その端末の通知は無効になっていたため、削除しました。その端末でもう一度オンにしてください。',
    test: 'テスト送信',
    testOn: (device: string) => `${device} にテスト送信`,
    tested:
      '送信しました。数秒たっても表示されない場合は、システムの通知設定でブラウザーがブロックされていないか確認してください。',
    remove: '削除',
    removeNamed: (device: string) => `${device} を削除`,
    removed: (device: string) => `${device} には通知が届かなくなります`,
    cannot: {
      noHttps:
        'このAinaには HTTPS のURLがないため、通知をオンにできません。管理者に「設定 → URLとプロキシ」への追加を依頼してください。',
      insecure: 'このアドレスは HTTP のため、ブラウザーは通知を使えません。HTTPS のアドレスでAinaを開いてください。',
      homeScreen:
        'iPhone と iPad では、先にAinaをホーム画面に追加してください。Safariの共有ボタンから「ホーム画面に追加」を選び、ホーム画面からAinaを開いて、このページでオンにします。',
      unsupported: 'このブラウザーは通知に対応していません。新しい Safari、Chrome、Edge、Firefox を使ってください。',
      denied:
        '通知がブロックされています。ブラウザーのサイト設定（アドレスバー横のアイコン）で、このサイトの通知を許可してください。iPhone と iPad は「設定」の「通知」でAinaを選びます。そのあとページを再読み込みしてください。',
    },
    failed:
      'オンにできませんでした。ブラウザーから通知用のアドレスが得られません。しばらくしてからもう一度試してください。',
    privacy:
      '通知は、使っているブラウザーに応じて Apple、Google、Mozilla、Microsoft のサーバーを経由します。内容は暗号化されます。それらのサーバーに分かるのは、送信した時刻、宛先の端末、このAinaのアドレスです。',
  },

  settings: {
    title: '設定',
    close: '設定を閉じる',
    back: '設定の分類に戻る',
    sections: '設定の分類',
    /** Where a part of a page could not be read. */
    unread: '読み込めませんでした。接続が不安定か、サーバーから応答がありません。',
    readAgain: '再試行',
    groups: { account: '個人', admin: 'サーバー' },
    section: {
      profile: 'プロフィール',
      login: 'ログイン方法',
      devices: 'ログイン中のデバイス',
      notifications: '通知',
      agents: 'AIエージェント',
      secrets: 'パスワードマネージャー',
      usage: 'ストレージ',
      about: '情報',
      people: 'アカウントと招待',
      site: 'ログインとSSO',
      address: 'URLとプロキシ',
      storage: 'ファイル',
      browser: 'ブラウザ',
      terminal: 'ターミナル',
      general: '一般',
      network: '内部ネットワークとDNS',
      other: 'ログとその他',
    },
    displayName: '表示名',
    username: 'アカウント名',
    usernameFixed: 'ログインに使います。変更できません。',
    language: '言語',
    languageOfBrowser: 'ブラウザに合わせる',
    timezone: 'タイムゾーン',
    zones: {
      open: 'すべてのタイムゾーンを見る',
      here: 'このブラウザのタイムゾーン',
      all: 'すべて',
      utc: '協定世界時',
      none: '見つかりません。都市の英語名かGMT+9のように入力してください。',
      found: (count: number) => (count ? `${count}件のタイムゾーン` : '見つかりません'),
    },
    profileSaved: 'プロフィールを保存しました',
    avatar: {
      title: 'アイコン画像',
      hint: '同じプロジェクトにいる人と管理者に見えます',
      choose: '画像を選択',
      change: '画像を変更',
      remove: '削除',
      saved: 'アイコン画像を変更しました',
      removed: 'アイコン画像を削除しました',
      undo: '元に戻す',
      kinds: 'アイコン画像に使えるのは、PNG、JPEG、WebPだけです',
      unreadable: 'この画像を開けません。ファイルが壊れている可能性があります。別の画像を選んでください',
      empty: '円の中がすべて透明で、表示するものがありません',
      adjust: 'アイコン画像を調整',
      how: 'ドラッグか矢印キーで動かします。クリックした場所が中央に来ます。拡大と縮小は、スライダー、+と-、2本指の操作でできます。',
      stage: '画像を移動（矢印キーも使えます）',
      moved: { left: '左へ移動', right: '右へ移動', up: '上へ移動', down: '下へ移動' },
      zoom: '拡大',
      zoomed: (times: number) => `${times.toFixed(1)}倍`,
      result: '表示イメージ',
      size: (px: number) => `${px}ピクセル`,
      cancel: 'キャンセル',
      use: '使用',
      using: '保存中…',
    },
    passwordTitle: 'パスワード',
    noWayInTitle: '次にログインする方法がまだありません',
    noWayIn:
      'ログアウトしたりデバイスを変えたりすると、入れなくなります。パスワードを設定するか、パスキーを追加してください。',
    setWayIn: '設定する',
    leaveTitle: 'ログアウトすると戻れなくなります',
    leaveBody: '次もログインできるように、先にパスワードかパスキーを設定してください。',
    leaveAnyway: 'それでもログアウト',
    passwordSet: '設定済み。',
    passwordNotSet: '未設定。',
    passwordOffSite: '管理者がパスワードでのログインをオフにしているため、現在は使えません。',
    morePassword: 'パスワードのその他の操作',
    currentPassword: '現在のパスワード',
    newPassword: '新しいパスワード',
    newPasswordHint:
      '10文字以上。大文字小文字や記号の組み合わせは問いません。変更するとほかのデバイスはログアウトします。',
    savePassword: 'パスワードを設定',
    changePassword: 'パスワードを変更',
    passwordSaved: (ended: number) =>
      ended ? `パスワードを更新し、ほかの${ended}台をログアウトしました` : 'パスワードを更新しました',
    removePassword: 'パスワードを削除',
    passwordRemoved: 'パスワードを削除しました',
    passkeyTitle: 'パスキー',
    passkeyLead: '指紋、顔認証、画面ロックでログインでき、パスワードを覚える必要がありません。複数登録できます。',
    passkeyEmpty: 'パスキーはまだありません。',
    addPasskey: 'パスキーを追加',
    passkeyAdded: 'パスキーを追加しました',
    passkeyExists: 'このデバイスには、このアカウントのパスキーがすでにあります',
    more: (name: string) => `「${name}」のその他の操作`,
    passkeyName: 'パスキーの名前',
    rename: '名前を変更',
    save: '保存',
    cancel: 'キャンセル',
    remove: '削除',
    passkeyRemoved: 'パスキーを削除しました',
    passkeyCreated: (when: string) => `追加：${when}`,
    passkeyUsed: (when: string) => `最終使用：${when}`,
    passkeyNeverUsed: '未使用',
    passkeyInsecure:
      'HTTPで接続しているため、ブラウザがパスキーを許可しません。追加と使用には、HTTPSのURLまたはlocalhostが必要です。',
    passkeyUnsupported: 'このバージョンのブラウザはパスキーに対応していません。ブラウザを更新してください。',
    ssoLead: (name: string) => `連携すると、${name}でこのアカウントにログインできます。`,
    ssoLinked: (label: string | null) => (label ? `${label}と連携済み` : '連携済み'),
    linkSso: (name: string) => `${name}と連携`,
    unlinkSso: '連携を解除',
    ssoUnlinked: (name: string) => `${name}との連携を解除しました`,
    ssoManaged: (name: string) =>
      `このIDは${name}が管理しています。そちらで無効化または削除されると、このアカウントとあなたのAIエージェントも無効になります。連携を解除したり別のIDに変えたりしても同じです。`,
    ssoOnlySite: (name: string) => `管理者が${name}でのログインだけを許可しているため、この方法は現在使えません。`,
    logTitle: 'アカウントのセキュリティ履歴',
    logLead:
      'ログイン方法、再設定リンク、アカウントの状態のすべての変更を記録します。管理者による変更と、あなたが削除したプロジェクトも含みます。見られるのはあなただけで、管理者も変更や削除はできません。',
    logEmpty: '記録はまだありません。',
    logBy: (by: SecurityActor) =>
      by.kind === 'self'
        ? 'あなた'
        : by.kind === 'admin'
          ? `管理者「${by.name}」`
          : by.kind === 'idp'
            ? `認証サービス「${by.name}」`
            : 'サーバーのコマンド',
    logWhat: (kind: SecurityEventKind, by: string, label: string | null) => {
      switch (kind) {
        case 'reset_link_created':
          return `${by}が再設定リンクを作成しました`
        case 'reset_link_revoked':
          return `${by}が再設定リンクを無効にしました`
        case 'reset_completed':
          return `${by}が作成した再設定リンクで、アカウントが再設定されました。以前のパスワード、パスキー、ログインはすべて消去されました`
        case 'password_set':
          return `${by}がパスワードを設定しました`
        case 'password_removed':
          return `${by}がパスワードを削除しました`
        case 'passkey_added':
          return label ? `${by}がパスキー「${label}」を追加しました` : `${by}がパスキーを追加しました`
        case 'passkey_removed':
          return label ? `${by}がパスキー「${label}」を削除しました` : `${by}がパスキーを削除しました`
        case 'sso_linked':
          return label ? `${by}がSSOのID「${label}」を連携しました` : `${by}がSSOのIDを連携しました`
        case 'sso_unlinked':
          return label ? `${by}がSSOのID「${label}」の連携を解除しました` : `${by}がSSOのIDの連携を解除しました`
        case 'disabled':
          return `${by}がアカウントを無効にしました`
        case 'enabled':
          return `${by}がアカウントを有効にしました`
        case 'admin_granted':
          return `${by}がアカウントを管理者にしました`
        case 'admin_revoked':
          return `${by}がアカウントを管理者から外しました`
        case 'project_deleted':
          return `${by}がプロジェクト「${label ?? ''}」を削除しました`
      }
    },
    logFrom: (device: string | null, ip: string | null) => [device, ip].filter(Boolean).join(' · '),
    noticeTitle: 'あなたのアカウントが再設定されました',
    noticeBody: (by: string, when: string) =>
      `${when}に、${by}が作成した再設定リンクで、あなたのアカウントが再設定されました。以前のパスワード、パスキー、すべてのログインは消去されています。自分でリンクを使って再設定したのなら問題ありません。そうでない場合は、すぐにほかの管理者に連絡してください。`,
    noticeSeeLog: 'セキュリティ履歴を見る',
    noticeOk: 'OK',
  },

  app: {
    loading: '読み込み中…',
    loadFailed: '読み込めませんでした。',
    logs: {
      title: 'バックエンドのログ',
      failedOnly: 'エラーのみ表示',
      more: 'さらに表示',
      none: 'まだ実行されていません。',
      noneFailed: 'エラーになった実行はありません。',
      kept: '保存されるのは直近 7 日分だけです。',
      scheduled: 'スケジュール実行',
      done: '完了',
      dev: '開発中',
      preview: (n) => `バージョン ${n} のプレビュー`,
      took: (ms) => (ms < 1000 ? `${Math.round(ms)} ミリ秒` : `${(ms / 1000).toFixed(1)} 秒`),
      errors: {
        busy: '空きがない',
        timeout: '時間切れ',
        crashed: '途中で停止',
        threw: 'コードのエラー',
        unavailable: 'ここでは実行不可',
      },
      detail: 'エラーの内容と場所',
      output: 'console の出力',
      noOutput: '出力はありません。',
      unfinished: 'バックグラウンド処理が終わりませんでした。',
      cpu: (used) => `CPU ${used}`,
      memory: (used) => `メモリ ${used}`,
    },
    retry: '再試行',
    version: (n: number) => `バージョン${n}`,
    meta: (by: string, when: string) => `${by} · ${when}`,
    live: '公開中',
    page: {
      versions: 'バージョン',
      dev: '開発',
      errors: '開いたときのエラー',
      backToDev: '開発に戻る',
    },
    row: {
      asksForMore: '要確認',
      count: (n: number) => `${n}件`,
      none: 'まだなし',
      pasteKey: 'キーが必要',
      chooseItem: '項目を選択',
      pasteAgain: '貼り直し',
      chooseAgain: '選び直し',
      newAddress: '新しい接続先',
      building: 'ビルド中',
      failed: 'ビルド失敗',
      waitsForYou: (n: number) => `第${n}版が確認待ち`,
      waits: (n: number) => `第${n}版は未公開`,
      errors: (n: number) => `エラー${n}件`,
    },
    openInTab: '新しいタブで開く',
    newTab: '（新しいタブで開きます）',
    install: {
      press: 'ホーム画面に追加…',
      title: 'アプリをホーム画面に追加',
      description: '専用のアイコンと名前が付き、開くといつも最新の公開版です。',
      address: 'アプリのURL',
      link: 'ログイン不要のURL',
      linkNote:
        'リンクを知っている人向けです。リンクは相手のデバイスに残りますが、リンクを交換するか閉じると開けなくなります。',
      afterAina:
        'このデバイスにAinaがインストール済みだと、ChromeとEdgeではアプリを追加でインストールできません。Ainaを削除してからアプリをインストールし、そのあとAinaを入れ直してください。',
    },
    /** Before an app takes the person to another website. */
    leave: link.linkText,
    /** Why there is no app on screen, or null where the app is. */
    standing: {
      closed: 'まだあなたには公開されていません',
      notLive: 'まだ公開されていません',
      takenDown: '公開停止中',
      building: 'ビルド中…',
      failed: '最新のコードのビルドに失敗しました',
      offline: 'ネットにつながらないため、この APP に必要なパッケージを取得できません',
      empty: 'ビルド済みのバージョンはまだありません',
      template: '作りたいものをAIエージェントに伝えてください',
    },
    ready: (n: number) => `バージョン${n}のビルドが完了しました。まだ公開していません`,
    buildingBody: '通常は数秒で終わります。完了すると、ここが自動で更新されます。',
    offlineRetry: 'プログラムに問題はありません。接続が戻ったら、この APP を開き直すと再試行します。',
    failedAsk: 'AIエージェントに修正を頼んでください。同じエラーを確認できます。',
    notLive: 'まだ公開されていません。公開すると、「開ける人」で選んだ人が開けるようになります。',
    seeProblems: '問題を見る',
    frameFailed: 'アプリを読み込めません',
    /** What the person hands to an agent, with the end left for them. */
    prompt: (project: string, app: string) =>
      `Ainaのプロジェクト「${project}」にあるアプリ「${app}」を作ってください。作りたいもの：`,
    promptLabel: 'AIエージェントに渡す文章',
    promptCopy: 'この文章をコピー',
    promptCopied: 'コピーしました。AIエージェントに貼り付けて、作りたいものを続けて書いてください',
    promptBody: (auto: boolean) =>
      auto
        ? 'できあがると自動で公開され、ここに表示されます。'
        : 'できあがるとAIエージェントが公開を依頼し、ここに表示されます。',
    /** What became of the request an agent's address names, when there is nothing left to press. */
    linked: {
      archived: 'このプロジェクトはアーカイブ済みです。公開するには、先にアーカイブを解除してください。',
      live: (n: number) => `バージョン${n}はすでに公開中です。`,
      notOwner: 'アプリを公開できるのは、プロジェクトのオーナーだけです。',
      replaced: (n: number, by: number) =>
        `このリンクはバージョン${n}の公開依頼でしたが、その後バージョン${by}に変わりました。`,
      passed: (n: number, by: number) =>
        `バージョン${n}を公開する必要はありません。より新しいバージョン${by}を公開中です。`,
      wasLive: (n: number) => `バージョン${n}は以前公開されていましたが、現在の公開版ではありません。`,
      gone: (n: number) => `バージョン${n}の公開依頼は取り消されています。`,
      unknown: (n: number, waiting: number | null) =>
        `バージョン${n}の公開依頼はありません。${waiting === null ? '' : `現在公開を待っているのはバージョン${waiting}です。`}`,
    },
    previewing: (n: number) => `バージョン${n}をプレビュー中。見るだけで、書き込みはできません`,
    backToLive: '公開版に戻る',
    endPreview: 'プレビューを終了',
    takeDown: '公開を停止',
    takeDownTitle: 'このアプリの公開を停止しますか？',
    takeDownBody: 'すぐにだれも開けなくなります。バージョンとデータは残るので、あとでまた公開できます。',
    tookDown: '公開を停止しました',
    built: (n: number) => `バージョン${n}のビルドが完了しました`,
    failed: (n: number) => `最新のコードのビルドに失敗しました（${n}件の問題）`,
    failedBody: '公開版に影響はありません。AIエージェントもget_appツールで同じメッセージを見られます。',
    needsLook: (live: boolean) =>
      `このAPPは古い見た目のままです。更新するには新しい見た目に移す必要があります。${live ? '公開中のものはそのまま使えます。' : ''}AIエージェントに「このAPPを新しい見た目にして」と伝えてください`,
    forAgent: 'AIエージェント向けの一覧',
    place: (file: string, line: number | null) => (line === null ? file : `${file} ${line}行目`),
    asks: (who: string, n: number, app?: string) =>
      `${who}が${app ? `「${app}」の` : ''}バージョン${n}の公開を依頼しています`,
    asksOwner: (who: string) => `${who}がこのバージョンの公開をオーナーに依頼しています`,
    asksPreviewing: 'プレビューを表示中です。見るだけで、書き込みはできません。',
    versionActions: (n: number) => `バージョン${n}の操作`,
    waiting: '未公開',
    previewingNow: 'プレビュー中',
    openPreview: 'プレビューを新しいタブで開く',
    older: (n: number) => `以前の${n}件のバージョン`,
    preview: 'プレビュー',
    previewOf: (n: number) => `バージョン${n}をプレビュー`,
    publish: '公開',
    publishOf: (n: number) => `バージョン${n}を公開`,
    goBack: 'この版に戻す',
    goBackOf: (n: number) => `バージョン${n}に戻す`,
    rewind: {
      press: 'データも一緒に巻き戻す',
      pressOf: (n: number) => `データごとバージョン${n}の公開前に巻き戻す`,
      title: (n: number) => `プロジェクト全体をバージョン${n}の公開前に巻き戻しますか？`,
      changed: (times: number, over: boolean, data: WrittenData | null) =>
        `${times.toLocaleString('ja')}回${over ? 'を超える' : 'の'}変更${
          data
            ? `（${data.count.toLocaleString('ja')}${data.unit === 'rows' ? '行' : 'か所'}${data.more ? '超' : ''}）`
            : ''
        }`,
      lead: (when: string, changed: string) => `${when}の状態に戻ります。それ以降の${changed}も取り消されます：`,
      leadMore: (when: string, changed: string) =>
        `${when}の状態に戻ります。それ以降の${changed}も取り消されます。変更したのは：`,
      byApp: (app: string, changed: string | null) =>
        changed === null ? `アプリ「${app}」` : `アプリ「${app}」：${changed}`,
      bySomeone: (name: string, changed: string | null) => (changed === null ? name : `${name}：${changed}`),
      byAutomation: (changed: string | null) =>
        changed === null ? 'スケジュールと自動化' : `スケジュールと自動化：${changed}`,
      version: (before: number | null) =>
        before === null ? 'アプリは公開前の状態に戻ります。' : `アプリはバージョン${before}に戻ります。`,
      other: (app: string, to: number | null) =>
        to === null ? `「${app}」も公開前の状態に戻ります` : `「${app}」もバージョン${to}に戻ります`,
      rest: 'スケジュールと自動化は一時停止するので、自分で再開してください。外部に送ったものは取り消せません。',
      undo: '巻き戻す前に復元ポイントを自動で作成するので、元に戻せます。',
      confirm: '巻き戻す',
      overtaken: (n: number) =>
        `バージョン${n}が公開されたため、巻き戻していません。プロジェクトの内容は変わっていません`,
      gone: 'この復元ポイントは使えなくなったため、巻き戻していません。プロジェクトの内容は変わっていません。ほかの復元ポイントはプロジェクトの変更履歴にあります',
      stillThere: (n: number) => `バージョン${n}の公開後に書き込まれたデータは残っています`,
      noPoint: 'バージョンを切り替える前の復元ポイントを作れませんでした。サーバーの空き容量を確認してください',
    },
    ignore: '無視',
    ignoreOf: (n: number) => `バージョン${n}の公開依頼を無視`,
    ownerPublishes: (auto: boolean) =>
      `${auto ? 'オーナーのAIエージェントがプッシュしたバージョンは自動で公開されます。それ以外はオーナーが決めます。' : '公開するかどうかはプロジェクトのオーナーが決めます。'}プレビューではデータの読み取りだけができ、書き込みはできません。`,
    publishTitle: (n: number) => `バージョン${n}を公開しますか？`,
    /** Who can open it once this version is live. `first`: nothing of it is live now. */
    opensTo: ({ level, onlyYou }: { level: 'private' | 'members' | 'link'; onlyYou: boolean }, first: boolean) => {
      const who = {
        private: onlyYou ? 'あなただけ' : 'オーナーと開発者だけ',
        members: 'プロジェクトのメンバー全員',
        link: 'プロジェクトのメンバーと、リンクを知っている人',
      }[level]
      if (first)
        return `公開すると、${who}が開けるようになります。${level === 'private' ? 'ほかの人が開けるようにするのは、そのあとでできます。' : ''}`
      return level === 'private' && onlyYou
        ? '公開すると、あなたが開くアプリはこのバージョンになります。'
        : '開ける人には、すぐにこのバージョンが表示されます。'
    },
    publishBody:
      'アプリは、開いた人自身の権限でデータを読み書きします。変更履歴には、だれがこのアプリを通して変更したかが残ります。',
    asksFor: 'このアプリが使うもの',
    asksForNothing: 'このプロジェクトのほかのデータは読み書きしません。',
    opens: '公開すると新たに接続する先',
    ownFiles: 'ファイルライブラリにある専用フォルダ',
    reads: '読み取り',
    writes: '読み取りと書き込み',
    files: 'プロジェクトのすべてのファイル',
    gone: 'なくなったページ',
    isNew: '新規',
    packages: {
      title: '使用しているnpmパッケージ',
      changes: '公開版と異なるnpmパッケージ',
      added: '追加',
      removed: '削除',
      changed: 'バージョン変更',
      fromTo: (from: string, to: string) => `${from} → ${to}`,
      more: (n: number) => `ほか${n}件`,
      same: (n: number) => `ほかの${n}件は公開版と同じです。`,
      risk: 'パッケージは第三者が書いたコードで、アプリと同じく、開いた人の権限で動きます。Ainaは中身を確認していません。',
    },
    published: (n: number) => `バージョン${n}を公開しました`,
    firstLive: (n: number, onlyYou: boolean) =>
      `バージョン${n}を公開しました。現在開けるのは${onlyYou ? 'あなた' : 'オーナーと開発者'}だけです`,
    openToOthers: '開ける人を増やす',
    dismiss: 'この通知を閉じる',
    cancel: 'キャンセル',
    /** What an agent put live, told to the app's owner until they have seen it (decision 54). */
    notice: {
      toast: (app: string, n: number) => `「${app}」のバージョン${n}が公開されました`,
      by: (who: string) => `${who}が公開しました`,
      title: (who: string, n: number) => `${who}がバージョン${n}を公開しました`,
      opened: 'このバージョンで増えた接続先：',
      openedShort: (hosts: string) => `。新しい接続先：${hosts}`,
      look: '見る',
      seen: 'OK',
    },
    /** The addresses an app asks to reach, in its details. */
    reach: {
      title: '接続',
      state: {
        open: '接続できます',
        closed: 'オフにしました。新しいバージョンでもオンになりません',
        new: '公開すると接続します',
        off: 'オンになっていません',
      },
      never: '公開後も接続しない',
      neverOf: (host: string) => `公開後も${host}に接続しない`,
      warning:
        'アプリが読めるデータやファイルは、すべてオンの接続先に送ることができます。開いた人が接続先にログイン済みの場合、アプリがその人としてリクエストを送ることもあります。',
      ownerDecides: 'オンとオフは、プロジェクトのオーナーが決めます。',
      closeTitle: (host: string) => `アプリが${host}に接続できないようにしますか？`,
      closeBody:
        '新しいバージョンがここに接続しようとしても、自動でオンにはなりません。オンに戻せるのはあなただけです。リンクで開いたゲストも接続できなくなります。開いたままの画面は、次にデータを読み書きするときに再読み込みされます。それまでは接続できるので、すぐに止めるには画面を閉じてください。',
      close: 'オフにする',
    },
    connect: {
      /** Under the address in the dialog that puts a version live. */
      asked: (name: string, write: boolean) =>
        `バックエンドのサービス：${name}（${write ? '読み取りと変更' : '読み取りのみ'}）`,
      changedPaste: 'このアプリの接続が変わりました。キーをもう一度貼り付けてください',
      connectYours: (host: string) => `あなたの${host}を接続すると、このアプリがあなたのデータを表示できます`,
      connectShared: (host: string) => `全員で使う${host}のキーを登録すると、このアプリがデータを表示できます`,
      look: '確認',
      connect: '接続',
      reads: '読み取りのみ',
      writes: '読み取りと変更',
      keys: { each: '各自のキーを使用', project: 'オーナーが登録したキーを全員で使用' },
      header: (header: string, prefix: string) =>
        `キーは${header}ヘッダーに入れます${prefix ? `（先頭に「${prefix.trim()}」を付加）` : ''}`,
      /** What someone pasting a key lets the app do (decision 28). */
      consent: {
        each: (host: string) =>
          `貼り付けると、このアプリはあなたのキーで${host}に接続します。アプリにキーは見えませんが、キーで読み取った内容は見えます。このアプリを変更できる人は、その内容をプロジェクトに保存させることができます。`,
        project: (host: string) =>
          `貼り付けると、アプリを開ける人は全員このキーで${host}に接続し、読み取った内容を見られます。このアプリを変更できる人は、その内容をプロジェクトに保存させることができます。`,
      },
      opensByPasting: {
        closed: 'この接続先は以前あなたがオフにしました。キーを貼り付けると、またオンになります。',
        new: 'キーを貼り付けると、公開前でもこの接続先がオンになり、プレビューからも接続できます。',
      },
      narrow: (host: string) =>
        `${host}で、このアプリ専用に必要な権限だけのキーを別に作ってください。問題があれば、そこで無効にできます。`,
      onlyHere: 'この欄にだけ貼り付けてください。アプリの画面には貼り付けないでください。',
      mayTitle: 'このキーでアプリができること',
      mayRead: '読み取りのみ',
      mayWrite: '変更も可',
      mayWarning:
        '「変更も可」を選ぶと、今後の新しいバージョンも、あなたに確認せずにこのキーで追加、変更、削除ができます。送信したものは取り消せません。',
      may: { read: '（読み取りのみ）', write: '（変更も可）' },
      yourKey: (host: string) => `あなたの${host}のキー`,
      sharedKey: (host: string) => `全員で使う${host}のキー`,
      ownerClosed: 'オーナーがこの接続先をオフにしました',
      notYet: 'キーを貼り付けられるのは、この接続先がオンになってからです',
      /** The agent chose the name, so it may say anything. The address is what counts. */
      name: (name: string) => `AIエージェントが付けた名前：${name}`,
      called: (host: string, name: string) => `${host}（${name}）`,
      changed: 'この接続が変わりました。キーをもう一度貼り付けてください。',
      moved: {
        was: '以前のキーの接続先',
        now: '現在の接続先',
        paste: (host: string) =>
          `${host}があなたのサービスだと確認してから貼り付けてください。以前のキーが新しいURLに送られることはありません。`,
      },
      login: {
        by: { each: '各自の項目を使う', project: 'オーナーが選んだ項目を全員で使う' },
        changedChoose: 'このアプリの接続が変わりました。項目を選び直してください',
        connectYours: (host: string) => `${host}の項目を選ぶと、このアプリにあなたのデータが表示されます`,
        connectShared: (host: string) => `全員で使う${host}の項目を選ぶと、このアプリにデータが表示されます`,
        consent: {
          each: (host: string) =>
            `このアプリはこれらのフィールドを${host}に送りますが、内容は見えません。信頼できる場合だけ選んでください。`,
          project: (host: string) =>
            `このアプリはこれらのフィールドを${host}に送りますが、内容は見えません。アプリを開ける人は全員この項目を使い、読み取ったデータも見えます。信頼できる場合だけ選んでください。`,
        },
        opensByChoosing: {
          closed: 'このアドレスはオフにしてあります。選ぶと、もう一度オンになります。',
          new: '選ぶと、先にこのアドレスがオンになり、プレビューからも接続できます。',
        },
        card: {
          suggested: (agent: string, app: string, item: string, host: string) =>
            `${agent}が「${item}」で「${app}」を${host}にログインさせることをおすすめしています`,
          wantsLogin: (app: string, host: string) => `「${app}」が${host}へのログインを求めています`,
          wantsKey: (app: string, host: string) => `「${app}」が${host}への接続を求めています`,
          byAina: 'Ainaのおすすめ：選べる項目のうち、このサイトを登録しているのはこれだけです。',
          noSite: (host: string) => `この項目の使えるサイトに${host}がありません`,
        },
        wants: (fields: string) => `必要なフィールド：${fields}`,
        choose: '使う項目',
        use: 'これを使う',
        missing: (fields: string) => `「${fields}」フィールドがありません`,
        fill: 'パスワードマネージャーで追加',
        fillOf: (name: string) => `パスワードマネージャーで「${name}」に足りないものを追加`,
        add: '新しく追加',
        addFirst: (host: string) => `${host}用の項目を追加`,
        saveAndUse: '保存して使う',
        where: '保存先',
        in: { project: 'このプロジェクト', mine: '自分のすべてのプロジェクト' },
        replace: '選び直す',
        set: { yours: '選んだ項目を使います', shared: '全員がこの項目を使います' },
        none: 'オーナーがまだ項目を選んでいません',
        notYet: 'このアドレスがオンになると、項目を選べます',
        changed: 'この接続は変わりました。選び直してください。',
        stale: '以前選んだ項目は使えなくなりました。選び直してください。',
        was: '項目を選んだときの接続先',
        again: (host: string) =>
          `${host}がログインしたいサイトだと確認してから選んでください。以前の選択が新しいアドレスに送られることはありません。`,
      },
      kept: {
        title: { key: '残っているキー', login: '残っている項目', both: '残っているキーと項目' },
        lead: '最新版では使っていません。AIエージェントが同じ設定に戻すと、そのまま有効になります。不要なら削除してください。',
        liveUses: '公開版ではまだ使っています。削除すると、公開版はここに接続できなくなります。',
        what: {
          key: { mine: 'あなたのキー', shared: '全員用に登録したキー' },
          login: { mine: 'あなたが選んだ項目', shared: '全員用に選んだ項目' },
        },
      },
      save: 'キーを保存',
      replace: '変更',
      remove: '削除',
      cancel: 'キャンセル',
      set: { yours: 'あなたのキーを登録済み', shared: '全員で使うキーを登録済み' },
      none: { shared: 'オーナーがまだキーを登録していません' },
      stale: (url: string) =>
        `この接続が変わりました。キーをもう一度貼り付けてください。以前のキーは${url}用のものです。`,
      live: (url: string, write: boolean, open: boolean) =>
        `公開版の接続先は${url}（${write ? '読み取りと変更' : '読み取りのみ'}）です。${
          open
            ? '現在も接続できます。新しい設定を使うには、先に新しいバージョンを公開してください。'
            : '現在は接続できません。新しいバージョンを公開すると、新しい設定を使います。'
        }`,
      blocked:
        'これは内部ネットワークのアドレスです。先に管理者が「設定」で「Ainaからの送信」に許可する必要があります。',
    },
    access: {
      title: '開ける人',
      levels: {
        private: 'オーナーと開発者のみ',
        members: 'プロジェクトのメンバー',
        link: 'リンクを知っている人',
      },
      mark: 'リンクで閲覧可',
      openTitle: 'リンクを知っている人が開けるようにしますか？',
      openBody: 'リンクを受け取った人は、ログインせずにこのアプリを開けます。見るだけで、変更はできません。',
      openRisk: 'Safariで開いた場合、アプリのコードが少量のデータをほかのサイトに送ることがあり、Ainaでは防げません。',
      exposes: '次のものは、あとから追加された分も含めてすべて見られます',
      exposesNothing: 'このアプリは、このプロジェクトのデータを読みません。',
      notLive:
        'このアプリはまだ公開されていません。公開するときに、読み取るデータの一覧を表示します。あなたが同意すると、ゲストが見られるようになります。',
      added: '新規',
      kinds: {
        database: 'データベース',
        doc: 'ドキュメント',
        sheet: 'スプレッドシート',
        file: 'ファイル',
        own: 'ファイル',
      },
      /** The list has none of the app's own files yet. */
      ownLater:
        'このアプリは、まだ自分のファイルを保存していません。今後保存したファイルは、あなたがここで確認して同意するまでゲストには見えません。',
      ownHidden: 'このアプリが自分で保存したファイルは、ゲストには見えません。',
      open: '許可',
      link: '共有リンク',
      linkNote: 'このリンクを受け取った人はログイン不要です。見るだけで、変更はできません。',
      replace: 'リンクを変更',
      replaceTitle: 'リンクを変更しますか？',
      replaceBody: '以前のリンクはすぐに使えなくなります。使っていた人には新しいリンクを渡してください。',
      close: 'リンクを閉じる',
      closeTitle: 'リンクを閉じますか？',
      closeBody:
        'リンクを受け取った人は、すぐに開けなくなります。閉じると元には戻せず、もう一度許可すると別のURLになります。',
      closesTo: {
        private: 'リンクを閉じると、開けるのはオーナーと開発者だけになります。',
        members: 'リンクを閉じても、プロジェクトのメンバーは引き続き開けます。',
      },
      moreTitle: '追加されたデータはまだゲストに見えません',
      moreBody:
        'このアプリが使うデータが増えたか、自分のファイルを保存し始めました。あなたが確認して同意すると、リンクを知っている人にも見えるようになります。',
      moreLook: '内容を確認',
    },
    sites: {
      warning:
        'アプリが読めるデータやファイルは、すべてこれらのサイトに送ることができます。開いた人がサイトにログイン済みの場合、アプリがその人としてリクエストを送ることもあります。',
      visitors: 'リンクで開いた人の画面でも、これらのサイトに接続する',
      /** Beside one that visitors do not reach, among others that they do. */
      notGiven: 'ゲストは接続不可',
      moreTitle: '追加されたサイトにゲストはまだ接続できません',
      moreBody: (sites: readonly string[]) =>
        `アプリは${sites.join('、')}にも接続するようになりました。確認して、チェックするかどうかを決めると、この通知は消えます。`,
      visitorsNone: 'ゲストが開いたとき、アプリは外部サイトに接続できません。',
      visitorsSome: (sites: readonly string[]) => `ゲストが開いたとき、アプリは${sites.join('、')}に接続できます。`,
      visitorsChange: 'ゲストが接続できるサイトを変更',
    },
    errorMeta: (n: number | null, times: number, when: string) =>
      [n === null ? null : `バージョン${n}`, `${times}回`, when].filter(Boolean).join(' · '),
    dev: '変更を見ながら開発',
    devLead: 'このコマンドをターミナルで実行すると、保存するたびに画面が更新されます。データは読み取りだけです。',
    devCommand: 'コマンド',
    copyCommand: 'コマンドをコピー',
    copyRepo: 'Gitのアドレスをコピー',
    copyFolder: 'フォルダーをコピー',
    copied: 'コピーしました',
    devOpen: '開発中の画面を開く',
    agentTitle: 'コード',
    agentLead: 'AIエージェントはget_appツールで場所と書き方を確認できます。プッシュすると、Ainaが自動でビルドします。',
    repo: 'GitのURL',
    folder: 'このアプリのフォルダ',
    copy: 'コピー',
  },

  admin: {
    addresses: {
      title: '許可した内部アドレス',
      lead: 'AIエージェントと自動化は、既定では内部ネットワークに接続できません。ここに追加したアドレスだけに接続でき、すぐに反映されます。',
      reach: {
        browser: 'ブラウザを使えるすべてのAIエージェントが、すぐに接続できるようになります。',
        terminal: 'コマンドが接続するには、さらにプロジェクトのオーナーの許可が必要です。',
        automation:
          'スケジュール、Webhook、キー付きのリクエスト、アプリの接続が、ここに送信できるようになります。さらにプロジェクトのオーナーまたはキーの持ち主の同意が必要です。',
      },
      warning: 'ルーターやNASなどにパスワードを設定していないと、AIエージェントが操作できてしまいます。',
      empty: '許可した内部アドレスはありません。',
      host: 'ホスト名、IP、ネットワーク範囲',
      hostHint:
        '例：nas.lan、192.168.1.20。範囲全体（192.168.1.0/24）を指定すると、このサーバーのほかのサービスも含まれます。できるだけ1つのアドレスとポートを指定してください。Aina自身は許可できません。',
      ports: 'ポート（任意）',
      portsHint: '例：80, 443。必要なものだけを入力してください。空欄はすべてのポートです。',
      portsWrong: 'ポートは1から65535までの数字をカンマで区切って入力してください',
      portsOf: (ports: readonly number[]) => (ports.length ? `ポート${ports.join('、')}` : 'すべてのポート'),
      usedBy: '使う機能',
      usedByWrong: '1つ以上選んでください',
      uses: { browser: 'ブラウザ', terminal: 'ターミナル', automation: 'Ainaからの送信' },
      meta: (by: string, when: string) => `${by}さんが${when}に許可`,
      usedByList: (uses: readonly string[]) => `${uses.join('、')}で使用`,
      add: 'アドレスを許可',
      addTitle: '内部アドレスを許可',
      changeUse: '使う機能を変更',
      changeUseOf: (host: string) => `${host}を使う機能`,
      open: '許可',
      opened: '許可しました',
      close: '取り消す',
      closed: '許可を取り消し、接続中の通信も切断しました',
    },
    invite: '招待',
    inviteTitle: '人を招待',
    inviteLead: 'リンクを作って相手に送ると、相手が開いてアカウントを作れます。7日間有効で、使えるのは1回だけです。',
    inviteReadyTitle: 'リンクを相手に送ってください',
    inviteUsername: 'アカウント名（任意）',
    inviteUsernameHint: '空欄にすると相手が自分で決めます',
    inviteAdmin: '管理者にする',
    inviteAdminHint: 'アカウントとサーバーの設定を管理できます。',
    createInvite: '招待リンクを作成',
    inviteReady: '招待リンク',
    linkExpires: (when: string) => `${when}まで有効です。閉じると二度と表示されないので、今すぐコピーしてください。`,
    copy: 'リンクをコピー',
    done: '完了',
    pendingTitle: '参加待ち',
    pendingFor: (name: string | null) => (name ? `${name}宛て` : 'アカウント名は相手が決める'),
    pendingMeta: (by: string, when: string) => `${by}さんが作成、${when}まで有効`,
    expired: '期限切れ',
    revoke: '無効にする',
    revokeOf: (what: string) => `リンクを無効にする：${what}`,
    revoked: '招待を無効にしました',
    usersTitle: 'アカウント',
    usersLead:
      '管理者はほかの人のプロジェクトを見られませんが、再設定リンクでどのアカウントも引き継げます。そのため、再設定、無効化、有効化のたびに、本人が確認できる記録を残します。',
    you: 'あなた',
    isAdmin: '管理者',
    disabled: '無効',
    disabledByIdp: '認証サービスが無効化',
    keepDisabled: '管理者による無効化に変更',
    keptDisabled: (name: string) =>
      `「${name}」を管理者による無効化に変更しました。認証サービスがこのアカウントを有効に戻すことはありません`,
    methods: (password: boolean, passkeys: number, sso: boolean) =>
      [password ? 'パスワード' : null, passkeys ? `パスキー×${passkeys}` : null, sso ? 'SSO' : null]
        .filter(Boolean)
        .join('、') || 'ログイン方法なし',
    lastSeen: (when: string | null) => (when ? `最終使用：${when}` : 'ログイン中のデバイスなし'),
    resetLink: '再設定リンクを作成',
    resetLinkLabel: '再設定リンク',
    resetReady: (name: string) => `${name}さんの再設定リンク`,
    resetHint:
      '相手が開いて新しいパスワードかパスキーを設定すると、以前のパスワード、パスキー、すべてのログインが消去されます。作成したことも使ったことも、相手のアカウントのセキュリティ履歴に残ります。',
    resetsTitle: '未使用の再設定リンク',
    resetsFor: (name: string) => `「${name}」の再設定`,
    resetsMeta: (by: string | null, when: string) =>
      `${by === null ? 'サーバーのコマンド' : `${by}さん`}が作成、${when}まで有効`,
    resetRevoked: '再設定リンクを無効にしました',
    makeAdmin: '管理者にする',
    removeAdmin: '管理者から外す',
    disable: '無効にする',
    enable: '有効にする',
    disabledDone: (name: string) => `「${name}」を無効にしました。ログインとAIエージェントはすべて停止しました`,
    enabledDone: (name: string) => `「${name}」を有効にしました`,
    adminDone: (name: string, on: boolean) =>
      on ? `「${name}」を管理者にしました` : `「${name}」を管理者から外しました`,
    passwordLogin: 'パスワードでのログインを許可',
    passwordLoginHint:
      'オフにすると、パスキーかSSOだけでログインします。サーバーのコマンドで作るワンタイムリンクはいつでも使えます。',
    ssoTitle: 'SSO',
    ssoWho: 'ログインできる人',
    ssoLead:
      'Pocket IDなどの認証サービスでログインします。先に接続をテストし、一度ログインを試してから保存してください。',
    ssoCallback: '認証サービスに設定するコールバックURL',
    ssoOnly: 'SSOログインのみ許可',
    ssoOnlyHint:
      'パスワードとパスキーではログインできなくなります。サーバーのコマンドで作るワンタイムリンクはいつでも使えます。ログイン中のデバイスはそのままです。ログアウトさせるには、アカウントを一度無効にしてから有効にしてください。',
    ssoConfirm: (name: string) =>
      `オンにする前に、自分がログインできることを確認します。${name}で一度ログインし、15分以内にオンにしてください。`,
    ssoLinkFirst: (name: string) =>
      `オンにする前に、自分がログインできることを確認します。「ログイン方法」で${name}と連携し、それを使って一度ログインしてください。`,
    ssoOpenSettings: '「ログイン方法」で連携',
    ssoConfirmLogin: (name: string) => `${name}でログイン`,
    ssoUnlinked: (names: readonly string[]) =>
      `SSOと連携していないアカウント：${names.join('、')}。オンにすると、この人たちがログインするには、あなたが渡す再設定リンクか、サーバーのワンタイムリンクが必要です。`,
    ssoOnlyDone: (on: boolean) =>
      on ? 'SSOログインのみを許可しました' : 'パスワードとパスキーでログインできるようになりました',
    scimTitle: '離れた人を自動で無効化（SCIM）',
    scimMissing: (name: string) =>
      `SCIMはまだ設定されていません。${name}で無効化または削除した人は、「アカウントと招待」でも手動で無効にしてください。そうしないと、その人のログインとAIエージェントは有効なままです。`,
    scimWaiting: (name: string) =>
      `${name}からはまだ接続がありません。同期が始まるまでは、そちらで削除した人を「アカウントと招待」でも手動で無効にしてください。`,
    scimActive: (when: string, people: number, waiting: number) =>
      `最後の同期：${when}。名簿は${people}人${waiting ? `（うち${waiting}人は未ログイン）` : ''}です。`,
    scimRefused: (names: readonly string[]) =>
      `認証サービスが${names.join('、')}の無効化を求めましたが、最後の管理者のため無効にしていません。別の管理者を設定すると、次の同期で無効になります。`,
    scimLimited: (by: string, name: string) =>
      `このトークンを作成した「${by}」は、現在は有効な管理者ではありませんが、トークンを持っている可能性があります。そのため、今このトークンでできるのはアカウントの無効化だけで、有効化や追加はできません。トークンを作り直して、${name}に貼り付けてください。`,
    scimEndpoint: 'SCIMのURL',
    copyEndpoint: 'URLをコピー',
    scimToken: 'SCIMトークン',
    newScimToken: '新しいSCIMトークン',
    scimTokenHint: '認証サービスのSCIM設定に貼り付けると、離れた人がAinaに通知されます。',
    copyToken: 'トークンをコピー',
    scimTokenOnce: '表示されるのは今回だけです。認証サービスのSCIM設定に貼り付けてください。',
    scimTokenMeta: (by: string, when: string) => `トークンは${by}さんが${when}に作成しました。`,
    issueToken: 'トークンを作成',
    replaceToken: 'トークンを作り直す',
    replaceTokenHint: '作り直すと、以前のトークンはすぐに使えなくなります。',
    revokeToken: 'トークンを無効にする',
    tokenRevoked: 'SCIMトークンを無効にしました',
    saved: '保存しました',
  },

  /** The server's own settings. What each one is called and means comes with it from the server. */
  server: {
    save: '保存',
    saved: '保存しました。すぐに反映されます',
    unsaved: '保存していない変更があります',
    drop: '破棄',
    unitOf: (setting: string) => `${setting}：単位`,
    sizeWrong: (min: string, max: string) => `${min}から${max}までのサイズを入力してください`,
    advanced: '詳細設定',
    groups: 'グループ',
    standard: (value: string) => `既定値：${value}`,
    fromEnv: (name: string) => `現在の値は環境変数${name}によるものです`,
    fromHere: 'ここで変更済み',
    fromUnknown: 'このサービスは独自の環境変数を持っています。現在接続できないため、実際の値はわかりません',
    backTo: {
      env: (value: string) => `環境変数の値に戻す（${value}）`,
      default: (value: string) => `既定値に戻す（${value}）`,
    },
    backToUnknown: '環境変数の値または既定値に戻す',
    backOf: (back: string, label: string) => `${back}：${label}`,
    onePerLine: '1行に1つ',
    /** What there is to know of one setting. Where its value comes from follows on the same line. */
    hints: (said: readonly string[]) => said.map((s) => `${s.replace(/。$/, '')}。`).join(''),
    timezoneOfServer: 'コンテナのタイムゾーンを使う',
    secretSet: '設定済み',
    secretReplace: '変更',
    secretKeep: '変更しない',
    secretNone: 'シークレットなし',
    secretNoneNow: '保存するとシークレットはなくなります',
    confirmTitle: '保存する前に確認してください',
    confirm: 'このまま保存',
    confirmCancel: 'やめる',
    addressTitle: 'URLとリバースプロキシ',
    seenAs: (address: string | null) =>
      address === null
        ? 'Ainaからは現在、あなたのアドレスがわかりません'
        : `Ainaから見た現在のあなたのアドレスは${address}です`,
    seenAsWith: (address: string | null) =>
      address === null
        ? 'この設定では、Ainaからあなたのアドレスがわかりません'
        : `この設定では、Ainaから見たあなたのアドレスは${address}になります`,
    seenAsWhy:
      'お使いのデバイスのアドレスと違う場合や、全員が同じアドレスになる場合は、設定が間違っています。段数が多すぎると、アドレスを偽装してログイン回数の制限を逃れられるようになります。',
    storageTitle: 'ファイルサイズ',
    maps: {
      title: '地図のキャッシュ',
      used: (size: string, count: number) => `内蔵地図は${size}、全部で${count}件です`,
      clear: '空にする',
      confirmTitle: '地図のキャッシュを空にしますか？',
      confirmWhy: '地図はアプリが必要としたときにまたダウンロードします。',
    },
    browserLimits: 'オン・オフと上限',
    terminalLimits: 'オン・オフと上限',
    backend: {
      title: 'アプリのバックエンド',
      lead: 'AIエージェントが作るアプリは、サーバーで動くプログラムを持てます。ターミナルのサービスの中で、コマンドとは分離して動き、オン・オフも別々に設定します。',
      ready: '実行できます。',
      off: 'オフになっています。アプリの画面は通常どおり開きますが、バックエンドは実行されません。',
      guide: 'ガイドを見る',
      limits: 'アプリのバックエンドのオン・オフと上限',
    },
    generalTitle: '言語',
    networkTitle: 'DNSとタイムゾーン',
    ssoTest: '接続をテスト',
    ssoTesting: 'テスト中…',
    ssoTry: 'ログインを試す',
    ssoTryHint: 'この設定で実際にログインしてみます。現在のログインは変わりません。設定はまだ保存されていません。',
    ssoTried: (name: string) => `ログインできました：${name}`,
    ssoTriedNobody: 'ログインできました',
    ssoTriedAccount: {
      mine: 'このIDは、あなたのアカウントと連携しています。',
      other: 'このIDは、ほかの人のアカウントと連携しています。',
      none: 'このIDはまだアカウントと連携していません。保存したあとに「ログイン方法」で連携できます。',
    },
    ssoTriedMember: (member: boolean) =>
      member
        ? '自分で参加できるグループに入っています。'
        : '自分で参加できるグループに入っていないため、グループによるログインはできません。',
    ssoTriedAdmin: (admin: boolean) =>
      admin
        ? '管理者のグループに入っています。'
        : '管理者のグループに入っていないため、SSOでログインしても管理者にはなりません。',
    ssoTriedSave: '問題がなければ保存してください。',
    ssoDraftGone: '試した設定の期限が切れました。もう一度入力してください',
    ssoSave: 'SSOの設定を保存',
    changesTitle: '変更履歴',
    changesLead: 'だれがサーバーのどの設定を変更したかの記録です。',
    changesEmpty: '変更はまだありません。',
    changeBy: (by: string | null, when: string) => `${by ?? 'サーバーのコマンド'} · ${when}`,
    startupTitle: '起動前にしか決められないもの',
    startupLead: 'compose.yamlまたは起動コマンドに書く設定です。変更したらコンテナを作り直してください。',
  },

  roles: {
    view: '閲覧',
    use: '利用',
    develop: '開発',
    owner: 'オーナー',
  } as Record<string, string>,
  roleHints: {
    view: '見るだけで、変更はできません',
    use: '内容を読み書きできます',
    develop: '「利用」に加えて、コードとスケジュールを変更できます',
  } as Record<string, string>,

  /** What a person set for their agents in a project. */
  agentAccess: { write: '書き込み可', read: '読み取りのみ', private: '非公開' } as Record<AgentAccess, string>,
  /** Which projects one agent is for (docs/decisions/45). */
  agentReach: {
    label: '使えるプロジェクト',
    all: 'すべてのプロジェクト',
    listed: '一部のプロジェクトのみ',
    pick: 'プロジェクトを1つ以上選んでください',
    projects: 'プロジェクトごとの権限',
    of: (agent: string, project: string) => `「${project}」での「${agent}」の権限`,
    usable: (n: number) => `${n}件使用可`,
    hint: '「非公開」のプロジェクトはAIエージェントからは見えず、存在しないのと同じです。',
    /** Said once, where the scope was just changed. */
    listStarted: '現在使えるプロジェクトは、引き続き使えます。',
    listRestored: '前回の一覧に戻しました。',
    listedHint:
      '使わせないものは「非公開」にしてください。今後追加するプロジェクトは見えません。使わせるにはここで追加します。',
    /** Why a project gives less than what is chosen for this one agent. */
    limit: {
      read: 'すべてのAIエージェントが「読み取りのみ」です',
      private: 'すべてのAIエージェントに「非公開」です',
      closed: 'オーナーがメンバーのAIエージェントを許可していません',
      viewer: 'あなたはここでは閲覧のみです',
    },
    saved: (agent: string, project: string) => `「${project}」での「${agent}」の権限を更新しました`,
  },
  agentAccessHints: {
    write: '内容の変更とアプリの作成ができます。プロジェクトで許可されていれば、ターミナルとブラウザも使えます。',
    read: '見ることはできますが、変更はできません。ターミナルとブラウザも使えません。',
    private: 'まったく見えず、プロジェクトがあることもわかりません。',
  } as Record<AgentAccess, string>,

  share: {
    open: 'メンバーと共有',
    takesEffect: '削除したりロールを下げたりすると、相手とそのAIエージェントの次の操作から反映されます。',
    membersTitle: 'メンバー',
    owner: 'オーナー',
    you: 'あなた',
    roleOf: (name: string) => `${name}さんのロール`,
    remove: '削除',
    removed: (name: string) => `${name}さんをプロジェクトから外しました`,
    roleChanged: (name: string, role: string, may: string) => `${name}さんのロールを「${role}」にしました。${may}`,
    transfer: 'オーナーを譲る',
    transferTitle: (name: string) => `${name}さんにオーナーを譲りますか？`,
    transferBody:
      '相手がオーナーになり、このプロジェクトの共有、巻き戻し、アーカイブができるようになります。あなたのロールは「開発」になり、その後の権限は相手が決めます。',
    transferConfirm: '譲る',
    transferred: (name: string) => `${name}さんがオーナーになりました`,
    cancel: 'キャンセル',
    leave: 'プロジェクトから抜ける',
    leaveTitle: 'このプロジェクトから抜けますか？',
    leaveBody:
      'あなたとあなたのAIエージェントは、このプロジェクトの権限を失います。戻るには、オーナーにもう一度追加してもらう必要があります。',
    left: (name: string) => `「${name}」から抜けました`,
    deleteArchiveFirst:
      '削除するには、先にアーカイブしてください。アーカイブすると読み取り専用になり、いつでも解除できます。',
    deleteOpen: 'プロジェクトを削除…',
    deleteAsk: (name: string) => `「${name}」を削除しますか？`,
    deleteWhat: '次のものを完全に削除します。元には戻せません：',
    deleteList: [
      'すべての内容とファイル',
      'アプリとそのコード',
      '変更履歴とすべての復元ポイント',
      '自動化とその実行履歴、プロジェクトのパスワードマネージャーの項目',
      'ターミナルの作業フォルダ',
      'このプロジェクトでの各自のブラウザのログイン状態',
    ],
    deleteType: (name: string) => `確認のため「${name}」と入力してください`,
    deleteMismatch: 'プロジェクト名と一致しません',
    deleteConfirm: '完全に削除',
    deleting: '削除中…',
    deleted: (name: string) => `「${name}」を削除しました`,
    addTitle: 'メンバーを追加',
    addLead: (role: string, may: string) =>
      `${role}：${may}。アカウントのない人は、先に管理者に招待してもらってください。`,
    pickOne: (typed: string) =>
      `「${typed}」というアカウントはありません。リストから選ぶか、アカウント名をすべて入力してください`,
    who: '名前またはアカウント名',
    whoHint: '選択または検索',
    showPeople: 'リストを開く',
    picked: (name: string, username: string) => `${name}（${username}）`,
    searching: '検索中…',
    found: (n: number) => `${count(n)}人見つかりました`,
    searchFailed: 'リストを読み込めませんでした。もう一度入力するか、アカウント名をすべて入力してください',
    nobodyElse: 'このサーバーにはまだほかの人がいません。先に管理者に招待してもらってください',
    noMatch: '見つかりません。アカウントのない人は、先に管理者に招待してもらってください',
    alreadyMember: 'メンバーです',
    alreadyIn: (name: string) => `${name}さんはすでにメンバーです。ロールは下のリストで変更できます`,
    moreHidden: 'ほかにもいます。入力すると探せます',
    role: 'ロール',
    add: '追加',
    added: (name: string, role: string) => `${name}さんを追加しました。ロールは「${role}」です`,
    agentsOf: (name: string) => `${name}さんのAIエージェント`,
    agentAccessLabel: 'すべてのAIエージェント',
    agentAccessMine: 'あなたのAIエージェント',
    agentAccessAll: 'どのAIエージェントも、この設定を超えることはできません。メンバーのものも同じです。',
    agentAccessYours: 'あなたのどのAIエージェントも、この設定を超えることはできません。',
    agentAccessSet: {
      write: 'AIエージェントが書き込めるようになりました',
      read: 'AIエージェントは読み取りだけになりました',
      private: 'AIエージェントからこのプロジェクトが見えなくなりました',
    } as Record<AgentAccess, string>,
    ownerLimits: (access: string) => `オーナーの設定は「${access}」です。厳しいほうが適用されます。`,
    memberAgentsLabel: 'メンバーのAIエージェントを許可',
    memberAgentsHint: '権限はそのメンバーを超えません。オフにすると、すぐに使えなくなります。',
    autoPublishLabel: 'AIエージェントの新しいバージョンを自動で公開',
    autoPublishHint:
      'オン：あなたのAIエージェントがプッシュしたバージョンは、ビルドに成功するとすぐ公開され、あとで通知が届きます。オフ：どのバージョンも、あなたが公開するまで待ちます。メンバーやそのAIエージェントが変更したバージョンは、どちらの場合もあなたの公開を待ちます。',
    autoPublishOn: '今後プッシュされる新しいバージョンは、自動で公開されます',
    autoPublishOff: '今後の新しいバージョンは、あなたが公開するまで待ちます',
    memberAgentsOn: 'メンバーのAIエージェントを許可しました',
    memberAgentsOff: 'メンバーのAIエージェントは使えなくなりました',
    agentTool: {
      terminal: {
        label: 'AIエージェントのターミナル使用を許可',
        hint: 'AIエージェントだけの設定で、メンバーは自分の権限で使います。オフにすると、実行中のコマンドはすぐに停止します。',
        on: 'AIエージェントのターミナル使用を許可しました',
        off: 'AIエージェントはターミナルを使えなくなりました',
      },
      browser: {
        label: 'AIエージェントのブラウザ使用を許可',
        hint: 'AIエージェントだけの設定で、メンバーは自分の権限で使います。オフにすると、開いているタブと対応待ちの依頼はすぐに無効になります。',
        on: 'AIエージェントのブラウザ使用を許可しました',
        off: 'AIエージェントはブラウザを使えなくなりました',
      },
    },
    memberAgentsClosed: (owner: string) =>
      `あなたのAIエージェントはまだ使えません。必要なら、${owner}さんにここで「メンバーのAIエージェントを許可」をオンにしてもらってください。`,
    addedNotice: (by: string, project: string) => `${by}さんがあなたを「${project}」に追加しました`,
    addedNoticeBody: (role: string) =>
      `ロールは「${role}」です。参加しない場合は、プロジェクトの設定の「メンバーとAIエージェント」から抜けられます。`,
    openAdded: '開く',
  },

  /** View links, as the owner makes and closes them. */
  links: {
    title: '閲覧リンク',
    lead: 'リンクを知っている人は、アカウントなしで見られます。非表示の内容も読めます。',
    menu: '閲覧リンク…',
    dialogTitle: (name: string) => `「${name}」の閲覧リンク`,
    pageShows:
      'リンクを知っている人は、アカウントなしでこのページとその下のページを見られます。今後追加、移動、復元したページも含みます。ほかのページにリンクした内容は表示されません。',
    projectTitle: 'プロジェクト全体を共有',
    projectShows: 'すべてのページが見えます。今後追加、復元したページも含みます。アプリは名前だけが表示されます。',
    also: '非表示の内容も読めます。データベースの非表示の列と絞り込みで隠れた行、スプレッドシートの非表示のシート、列、行が含まれます。ページで使っているファイルはダウンロードできます。',
    library: 'プロジェクトの「ファイル」も表示',
    libraryHint: 'すべてのファイルを見てダウンロードできます',
    unseen: (names: readonly string[], total: number) =>
      `埋め込まれた${names.map((n) => `「${n}」`).join('')}${total > names.length ? `など${total}件` : ''}は、相手には表示されません。`,
    unseenFailed: '埋め込みが相手に表示されるか確認できませんでした。',
    create: 'リンクを作成',
    whole: 'プロジェクト全体',
    withLibrary: '「ファイル」を含む',
    urlOf: (name: string) => `「${name}」のリンク`,
    copy: 'コピー',
    close: 'リンクを閉じる',
    closeOf: (name: string) => `「${name}」のリンクを閉じる`,
    closeTitle: (name: string) => `「${name}」のリンクを閉じますか？`,
    closeBody: 'リンクを受け取った人は、すぐに見られなくなります。閉じると元には戻せず、作り直すと別のURLになります。',
    closed: 'リンクを閉じました。受け取った人はもう見られません',
    done: '完了',
  },

  /** What someone with a view link reads. */
  guest: {
    closed: 'このリンクは開けません',
    closedBody: '閉じられたか、URLが不完全な可能性があります。',
    busy: '少しお待ちください',
    empty: 'まだ何もありません',
    pages: 'ページ',
    openPages: 'ページ一覧を開く',
    closePages: 'ページ一覧を閉じる',
    under: (title: string) => `「${title}」の下のページ`,
    notShown: {
      app: 'アプリには別のリンクが必要です。このリンクをくれた人に聞いてください。',
    } as Partial<Record<NodeKind, string>>,
  },

  reason: {
    /** In an agent's own words, which nobody has checked. */
    claim: (reason: string) => `エージェントの説明：「${reason}」`,
    human: (reason: string) => `理由：${reason}`,
    model: (model: string) => `モデル（自己申告）：${model}`,
    viaApp: (title: string | null) => (title ? `「${title}」から` : 'アプリから'),
  },

  draft: {
    made: (agent: string) => `${agent}がこのプロジェクトを作成しました`,
  },

  /** Connecting an agent with a prompt: the card in settings, and the page the agent's link opens. */
  connect: {
    title: 'AIエージェントを接続',
    lead: 'この文章をAIエージェントに貼り付けてください。Ainaの確認ページを開くように案内されるので、「接続」を押すとつながります。',
    promptLabel: 'AIエージェントに渡す文章',
    prompt: link.connectPrompt,
    copyPrompt: 'コピー',
    logInFirst: 'ログインすると、AIエージェントを接続するか確認できます。',
    codeTitle: 'AIエージェントの接続を確認',
    codeLead: 'AIエージェントから伝えられたコードを入力してください。',
    code: 'コード',
    codeSubmit: '次へ',
    missing: {
      gone: {
        title: 'この申請は見つかりません',
        body: '期限切れか処理済み、またはコードの入力間違いの可能性があります。AIエージェントにもう一度申請してもらってください。ツールの場合は、もう一度「接続」を押してください。',
      },
      late: {
        title: 'AIエージェントが接続しに来ませんでした',
        body: 'もう一度申請してもらい、確認するときに「その他」を開いて、「接続先」で先ほどのものを選んでください。設定は残っています。',
      },
      lateTool: {
        title: 'ツールが接続を完了しませんでした',
        body: 'ツールでもう一度「接続」を押し、確認するときに「その他」を開いて、「接続先」で先ほどのものを選んでください。設定は残っています。',
      },
    },
    wants: (name: string) => `${name}があなたのAinaに接続しようとしています`,
    compare: 'AIエージェントから伝えられたコードと違う場合は、接続しないでください。',
    /** For a tool that has no code to compare: where approving sends the browser is what to check. */
    returnsTo: '同意すると、次の場所に戻ります',
    /** 「接続」 was pressed before the page had been in front long enough to take it. */
    pressAgain: 'もう一度押してください',
    returnsToCheck: 'たった今「接続」を押したツールでなければ、同意しないでください。',
    asked: (byTool: boolean, when: string, ip: string | null) =>
      `${byTool ? '名前はツールの自己申告です。' : '名前とシステムは、AIエージェントの自己申告です。'}申請：${when}${ip ? `、${ip}から` : ''}。`,
    connectAs: '接続先',
    asNew: '新しいAIエージェント',
    /** For an agent of theirs that is connected again, from another computer say. */
    carriesOn: (name: string) => `既存の「${name}」に接続`,
    keeps: '名前と設定は変わりません。',
    /** `button` says useNamesake. */
    namesake: (name: string, button: string) =>
      `「${name}」はすでにあります。パソコンを変えた場合や入れ直した場合は、こちら：${button}`,
    useNamesake: '既存のものに接続',
    reach: '「非公開」のものを除く、あなたのすべてのプロジェクトを変更できます。',
    reachListed: '選んだプロジェクトだけを使えます。選んでいないものと、今後追加するものは見えません。',
    reachKept: (n: number) =>
      n
        ? `これまでに設定した${n}件のプロジェクトだけを使えます。`
        : 'これまでの設定では、使えるプロジェクトがありません。接続したあとに「設定 → AIエージェント」で追加してください。',
    limitedToken: '一部のプロジェクトに限定した以前のトークンがあります。今回の新しい接続は、その制限を受けません。',
    reachBrowser: 'Ainaのブラウザであなたがログインしたサイトも使えます。',
    more: 'その他',
    connect: '接続',
    notMine: '心当たりがない',
    asWhom: (name: string, until: string) => `「${name}」として接続します。申請は${until}まで有効です。`,
    decided: {
      approved: {
        title: (name: string) => `${name}が接続しています`,
        body: '同意しました。数秒で自動的に接続します。このページは閉じてかまいません。',
      },
      connected: { title: (name: string) => `${name}が接続しました`, body: 'AIエージェントに戻って続けてください。' },
      refused: {
        title: () => '拒否しました',
        body: 'この申請はもう使えません。AIエージェントには何も渡していません。',
      },
    },
    /** Approved, and the browser was sent back to the tool, which fetches its token from there. */
    returning: {
      title: (name: string) => `${name}に戻れます`,
      body: 'ツールに戻って確認してください。完了していない場合は、ツールでもう一度「接続」を押してください。',
    },
    addressOnly: 'URLしか入力できないツールでは、このMCPのURLを貼り付けてから「接続」を押してください。',
    manage: 'AIエージェントの設定',
    open: 'Ainaを開く',
  },

  agents: {
    /** How an agent is named wherever a person reads it. Both parts are its own words. */
    label: (name: string, system: string | null) =>
      system === null || system === name ? name : `${name} on ${system}`,
    connectAnother: '別のエージェントを接続',
    byHand: '手動で作成',
    createLead: '上の方法が使えないツール向けです。作成したあと、トークンを発行して渡します。',
    neverConnected: '未接続',
    /** Several AI partners behind one connection. */
    personas: {
      count: (n: number) => `AIエージェント${n}件`,
      under: (name: string) => `「${name}」に含まれるAIエージェント`,
      showAll: (n: number) => `${n}件すべて表示`,
      showFew: '折りたたむ',
      removeBody: '変更履歴の名前は残り、アイコン画像は削除されます。あとで同じ名前で登録し直せます。',
    },
    name: '名前',
    namePlaceholder: '例：Rakazo',
    reach:
      'AIエージェントは、既定ではあなたのすべてのプロジェクトを変更できます。1つだけ制限するには、そのエージェントを開いて設定します。すべてを制限するには、プロジェクトの「メンバーと共有」で「読み取りのみ」か「非公開」にします。',
    onlySome: '一部のプロジェクトのみ',
    canBrowse: 'ブラウザの使用を許可',
    canBrowseHint:
      'Ainaのブラウザであなたがログインしたサイトを使います。いつでも画面を見て、一時停止や操作の交代ができます。',
    canCreate: 'プロジェクトの作成を許可',
    canCreateHint: '作成したプロジェクトはまず下書きになり、オーナーはあなたです。',
    create: '作成',
    created: (name: string) => `AIエージェント「${name}」を作成しました`,
    since: (when: string) => `作成：${when}`,
    rename: '名前を変更',
    save: '保存',
    cancel: 'キャンセル',
    updated: 'AIエージェントを更新しました',
    revoke: '削除',
    removeAvatar: 'アイコン画像を削除',
    avatarRemoved: (name: string) => `${name}のアイコン画像を削除しました。AIエージェントはまた設定できます`,
    revokeTitle: (name: string) => `「${name}」を削除しますか？`,
    revokeBody:
      'すぐに接続できなくなり、すべてのトークンが無効になります。元には戻せません。行った作業と変更履歴は残ります。',
    revokeConfirm: '削除',
    revoked: (name: string) => `「${name}」を削除しました`,
    tokensTitle: 'トークン',
    tokensHint: 'AIツールがAinaに接続するために使います。文章を渡して接続した場合は、自動で受け取ります。',
    tokenUnnamed: '名前のないトークン',
    /** null is a project the person cannot see. */
    tokenOnly: (names: readonly (string | null)[]) =>
      `${names.map((n) => (n === null ? 'あなたには見えないプロジェクト' : `「${n}」`)).join('、')}のみ`,
    tokenExpires: (when: string) => `${when}まで有効`,
    tokenNoExpiry: '期限なし',
    tokenExpired: '期限切れ',
    tokenUsed: (when: string, from: string | null) => `最終使用：${when}${from ? `、${from}` : ''}`,
    tokenNeverUsed: '未使用',
    tokenCreated: (when: string) => `発行：${when}`,
    revokeToken: '無効にする',
    revokeTokenOf: (name: string) => `トークン「${name}」を無効にする`,
    tokenRevoked: 'トークンを無効にしました。次のリクエストから使えません',
    issueTitle: (name: string) => `「${name}」にトークンを発行`,
    tokenName: 'トークンの名前（任意）',
    tokenNamePlaceholder: '例：ノートパソコンのClaude',
    expiry: '有効期限',
    expiryNever: '期限なし',
    expiryDays: (n: number) => `${n}日後`,
    issue: 'トークンを発行',
    issuedTitle: '新しいトークン',
    issuedOnce: '表示されるのは今回だけです。今すぐAIツールにコピーしてください。',
    token: 'トークン',
    mcpUrl: 'MCPのURL',
    header: 'ヘッダー',
    configJson: 'MCPの設定（JSON）',
    configHint: 'MCPに対応したツールの多く（Claude Desktop、Cursorなど）がこの形式を使います。',
    claudeCode: 'Claude Codeのコマンド',
    copy: 'コピー',
    copyToken: 'トークンをコピー',
    copyUrl: 'URLをコピー',
    copyHeader: 'ヘッダーをコピー',
    copyConfig: '設定をコピー',
    copyCommand: 'コマンドをコピー',
    copied: 'コピーしました',
    copyFailed: 'コピーできませんでした。手動で選択してください',
    done: 'コピーしました',
  },

  /** The browser or the terminal cannot be used. An admin is told why; everyone else, whom to ask. */
  notReady: {
    off: { browser: 'ブラウザが有効になっていません', terminal: 'ターミナルが有効になっていません' },
    broken: { browser: 'ブラウザは現在使えません', terminal: 'ターミナルは現在使えません' },
    askAdmin: { off: '管理者に有効にしてもらってください。', broken: '管理者に対応を依頼してください。' },
    settings: { off: '有効にする', broken: '設定を見る' },
  },

  browser: {
    label: 'ブラウザ',
    openFor: (project: string) => `「${project}」のブラウザを開く`,
    loading: '読み込み中…',
    starting: 'ブラウザを開いています…',
    lost: '接続が切れました。再接続しています…',
    ended: 'このブラウザはもう見られません。',
    screen: (title: string) => `ブラウザの画面：${title || '空白のページ'}`,
    screenAlt: 'ブラウザの画面',
    crashed: 'ブラウザが終了しました。タブは残っています。開き直すと元に戻ります。',
    reopen: '開き直す',
    retired: 'このプロジェクトはアーカイブ済みのため、ブラウザは使えません。',

    tabs: 'タブ',
    untitled: '新しいタブ',
    closeTab: (title: string) => `タブ「${title}」を閉じる`,
    newTab: '新しいタブ',
    moveHint: 'ドラッグ、またはAlt、Shift、左右の矢印キーで順序を変えられます。',
    moveOf: (title: string) => `タブ「${title}」を移動（ドラッグまたは上下の矢印キー）`,
    moved: (title: string, at: number, of: number) => `「${title}」を移動しました。${of}件中${at}番目`,
    pictures: {
      label: '画質',
      auto: '自動',
      sharp: '高画質',
      light: '軽量',
      lowered: '通信が追いつかないため、解像度とコマ数を下げました',
      loweredElsewhere: '別のデバイスが軽量の画質を使っています',
    },
    tabMenu: {
      moveLeft: '左へ移動',
      moveRight: '右へ移動',
      label: 'タブのメニュー',
      reload: '再読み込み',
      duplicate: 'タブを複製',
      close: '閉じる',
      closeOthers: 'ほかのタブを閉じる',
      closeRight: '右側のタブを閉じる',
    },
    /** On the front of an agent's group of tabs. */
    group: {
      acting: '操作中',
      waiting: 'あなたの対応待ち',
      paused: '一時停止中',
      human: 'あなたが操作中',
      idle: '待機中',
    },
    groupLabel: (name: string, standing: string, count: number) => `${name}のタブ、${standing}、${count}件`,
    tabCount: (n: number) => `${n}件のタブ`,
    closeList: 'タブ一覧を閉じる',
    back: '戻る',
    forward: '進む',
    reload: '再読み込み',
    stop: '読み込みを中止',
    address: 'URL',
    addressHint: '検索またはURLを入力',
    suggestions: 'アドレスの候補',
    menu: {
      label: 'ページのメニュー',
      openLink: 'リンクを新しいタブで開く',
      copyLink: 'リンクのURLをコピー',
      openImage: '画像を新しいタブで開く',
      copyImage: '画像のURLをコピー',
      cut: '切り取り',
      copy: 'コピー',
      paste: '貼り付け',
      selectAll: 'すべて選択',
      search: (words: string) => `Googleで「${words}」を検索`,
      back: '戻る',
      forward: '進む',
      reload: '再読み込み',
      inspect: '検証',
      copyFailed: 'お使いのブラウザでは、ページからコピーできません。別のブラウザをお使いください',
      pasteByKeys: 'クリップボードを読み取れません。Ctrl+Vまたは⌘Vで貼り付けてください',
    },
    site: {
      label: 'サイトの情報',
      notSecure: '保護なし',
      secure: '接続は保護されています',
      secureBody: 'このサイトとの通信は暗号化されています。',
      open: '接続は保護されていません',
      openBody:
        '暗号化されていないため、内容を見られたり変えられたりする可能性があります。パスワードやカード番号を入力しないでください。',
      none: 'このページはサイトに接続していません',
      app: 'AIエージェントが作ったアプリです',
      appBody: 'テスト中だけ開けます。インターネット上にはありません。',
    },
    more: {
      label: 'その他',
      zoom: '表示倍率',
      zoomIn: '拡大',
      zoomOut: '縮小',
      zoomReset: '100%に戻す',
      find: '検索…',
      devtools: '開発者ツール',
      wide: 'パソコン版の表示',
      clear: '閲覧データを消去…',
    },
    find: {
      label: 'ページ内を検索',
      count: (at: number, count: number, most: number) => `${at}/${count >= most ? `${most}+` : count}`,
      none: '見つかりません',
      next: '次へ',
      previous: '前へ',
      close: '検索を閉じる',
    },
    trouble: {
      refused_address: { title: 'このURLは開けません', body: 'このサーバー自身のネットワーク内にあります。' },
      closed_address: {
        title: 'このURLはまだ許可されていません',
        body: '内部ネットワークにあるため、管理者が設定で許可する必要があります。',
      },
      stand_in_address: {
        title: 'このサイトの場所がわかりません',
        body: 'このサーバーが得たのは、プロキシツールが使う仮のアドレスです。管理者にサーバーのネットワーク設定を確認してもらってください。',
      },
      no_name: { title: 'このサイトは見つかりません', body: 'URLに間違いがないか確認してください。' },
      no_answer: {
        title: 'このサイトに接続できません',
        body: 'サイトが一時的に止まっているか、接続を拒否した可能性があります。',
      },
      timeout: {
        title: 'サイトからの応答がありません',
        body: 'サイトが混み合っている可能性があります。あとでもう一度お試しください。',
      },
      certificate: {
        title: 'この接続は安全ではありません',
        body: 'サイトの証明書に問題があり、だれかがなりすましている可能性があるため、開いていません。',
      },
      secure: { title: '安全な接続を確立できません', body: 'サイトの暗号化の設定に問題があります。' },
      crashed: { title: 'このページは異常終了しました', body: '通常は再読み込みすると直ります。' },
      other: { title: 'このページを開けません', body: 'あとでもう一度お試しください。' },
    },
    retry: '再読み込み',

    noAgent:
      'ここでブラウザを使えるAIエージェントがいません。エージェントがこのプロジェクトに書き込めて、エージェントのブラウザ設定がオンで、プロジェクト設定の「AIエージェントのブラウザ使用を許可」もオンになっている必要があります。',
    openSettings: '設定を開く',
    ownOnly: 'ブラウザは1人ずつ別々で、内容は本人にしか見えません。',

    status: {
      acting: (name: string) => `${name}が操作中`,
      waiting: (name: string) => `${name}があなたの対応を待っています`,
      idle: (name: string) => `${name}は操作していません`,
      paused: (name: string) => `${name}は一時停止中です。「再開」を押すと続けます`,
      human: (name: string) => `${name}のタブをあなたが操作中`,
    },
    statusHint: {
      human:
        'AIエージェントには今、画面が見えていません。操作を戻したあとも、あなたが入力したパスワードなどの内容は見えません。',
      paused: 'AIエージェントが行う操作は、今はすべて拒否されます。',
      appHuman:
        'この間、アプリは書き込みとダウンロードができません。操作を戻すと再読み込みされ、あなたが入力した内容は残りません。',
    },
    trying: (app: { title: string; number: number; preview: boolean }, name: string, control: boolean) => {
      const mode = app.preview ? '（未公開、読み取りのみ）' : control ? '（公開中）' : '（公開中、実際に書き込みます）'
      const who = control
        ? `アプリはあなたではなく${name}として扱います`
        : `アプリは${name}をログイン中の人として扱います`
      return `アプリ「${app.title}」のバージョン${app.number}をテスト中${mode}。${who}。`
    },
    pause: '一時停止',
    resume: '再開',
    take: '交代する',
    giveBack: '操作を戻す',
    pauseOf: (name: string) => `${name}を一時停止`,
    resumeOf: (name: string) => `${name}を再開`,
    takeOf: (name: string) => `${name}のタブの操作を交代する`,
    giveBackTo: (name: string) => `${name}に操作を戻す`,
    field: 'ページに入力',
    fieldHint: 'キー入力はページに送られます。F6で抜けます。',
    ownTabs: 'AIエージェントにあなたのタブは見えませんが、ログイン状態は共有します。',
    keyboard: 'キーボード',

    devtools: {
      label: '開発者ツール',
      open: '開発者ツール（F12）',
      close: '開発者ツールを閉じる',
      resize: '開発者ツールの高さを調整',
      console: 'コンソール',
      network: 'ネットワーク',
      errors: (n: number) => `${n}件のエラー`,
      clear: 'クリア',
      keep: '移動後も残す',
      filter: '絞り込み',
      level: 'レベル',
      levels: { debug: 'すべて', info: '情報以上', warning: '警告とエラー', error: 'エラーのみ' },
      levelOf: { debug: 'デバッグ', info: '情報', warning: '警告', error: 'エラー' },
      emptyConsole: 'このページにはまだメッセージがありません。',
      emptyNetwork:
        '開発者ツールを開いたあとのリクエストがここに並びます。再読み込みすると、読み込み時のリクエストを見られます。',
      noMatch: '一致するものはありません。',
      earlier: (n: number) => `以前の${n}件を表示`,
      flooded: 'このページのメッセージが多すぎるため、一部は残っていません。',
      cleared: 'ページがコンソールを消去しました',
      noResult: '結果がありません。実行に時間がかかりすぎたか、ページが移動しました。',
      times: (n: number) => `${n}回繰り返し`,
      stack: 'コールスタック',
      from: {
        frame: (name: string) => (name ? `iframe ${name}` : 'iframe'),
        worker: (name: string) => `worker ${name}`,
      },
      gone: 'このオブジェクトはもうありません。ページが移動した可能性があります。',
      moreProperties: (n: number) => `表示していないプロパティがほかに${n}件あります`,
      noProperties: 'プロパティなし',
      run: 'JavaScriptを実行',
      runHint: 'JavaScriptを入力し、Enterで実行します。意味のわからないコードは貼り付けないでください',
      runNotYours: '操作を交代すると、ここでJavaScriptを実行できます。',
      columns: { name: '名前', status: 'ステータス', type: '種類', size: 'サイズ', time: '時間' },
      pending: '待機中',
      failed: '失敗',
      cached: 'キャッシュ',
      back: '一覧に戻る',
      general: '全般',
      facts: {
        url: 'URL',
        method: 'メソッド',
        status: 'ステータス',
        type: '種類',
        from: '発生元',
        started: '開始',
        wait: '応答待ち',
        total: '合計時間',
      },
      requestHeaders: 'リクエストヘッダー',
      responseHeaders: 'レスポンスヘッダー',
      noHeaders: 'ヘッダーなし',
      content: '内容',
      showContent: '内容を読み込む',
      requestContent: 'リクエストの内容',
      responseContent: 'レスポンスの内容',
      noContent: '内容がないか、ブラウザに残っていません。',
      binary: (size: string) => `テキストではありません（${size}）`,
      cut: '長すぎるため、先頭の1 MBだけを表示しています。',
      ms: (n: number) => (n < 1000 ? `${Math.round(n)}ミリ秒` : `${(n / 1000).toFixed(2)}秒`),
    },

    /** For a screen reader: what the agents are doing, and what each waits for. */
    announced: (said: readonly string[]) => said.join('。'),
    needs: {
      help: (name: string) => `${name}が助けを求めています`,
      approval: (name: string) => `${name}があなたの承認を待っています`,
    },
    needsBody: (project: string, message: string) => `${project}：「${message}」`,
    helpAt: (host: string) => `タブは現在${host}を開いています。`,
    goSee: '見に行く',
    seeTab: '画面を見る',
    helpWhy: { login: 'ログインが必要', captcha: '人間かどうかの確認が必要', other: 'あなたの対応が必要' },
    dismiss: '対応せずに続けさせる',

    /** What the agent says it is, never shown as a fact. */
    approvalKind: {
      pay: '支払い',
      send: '送信',
      publish: '投稿',
      delete: '削除',
      other: 'その他',
    },
    fillTitle: (name: string) => `${name}がパスワードマネージャーの内容をサイトに入力する許可を待っています`,
    fillItem: '項目',
    fillFields: '非表示フィールド',
    fillRemember:
      '許可するとこのサイトは記憶され、この項目については次から確認しません。パスワードマネージャーで削除できます。',
    agree: '許可',
    contentsTitle: (name: string) => `${name}がサイトの応答の内容を読もうとしています`,
    contentsWarning:
      '応答にはログインのトークンや個人情報が含まれることがあります。許可すると、このタブを閉じるまで読めます。',
    approvalTitle: (name: string) => `${name}がページのボタンを押す承認を待っています`,
    approvalSite: 'サイト',
    approvalNoSite: 'URLのないページ',
    approvalApp: (title: string) => `テスト中のアプリ「${title}」`,
    approvalButton: 'ボタンの文字',
    approvalSays: (name: string) => `${name}の説明`,
    approvalDoes: '行うこと',
    approvalTarget: '対象',
    approvalAmount: '金額',
    approvalCheck:
      'サイトはAinaが調べたものです。ボタンの文字はページに書かれているもの、それ以外はAIエージェントが書いたものです。画面と見比べて決めてください。',
    approve: '今回だけ承認',
    reject: '拒否',
    takeInstead: '自分で操作',

    dialogTitle: (host: string) => `${host || 'ページ'}からのメッセージ`,
    dialogAnswer: '回答',
    ok: 'OK',
    cancel: 'キャンセル',

    chooserTitle: 'ページがファイルの選択を求めています',
    chooserHint:
      'このプロジェクトのファイルライブラリから選びます。パソコンのファイルを使うには、先にファイルライブラリにアップロードしてください。',
    chooserFilter: 'ファイルを検索',
    chooserEmpty: 'ファイルライブラリに一致するファイルはありません。',
    chooserSend: 'ページに渡す',

    others: (names: readonly string[]) =>
      `${names.map((n) => `${n}さん`).join('、')}のAIエージェントがブラウザを使用中です`,
    agents: 'ブラウザを使えるAIエージェント',
    log: '操作の記録',
    logEmpty: '操作はまだありません。',
    entry: {
      open: (l: string, h: string) => (l ? `「${l}」を開いてテスト` : `${h || 'ページ'}を開いた`),
      read: () => 'ページを読んだ',
      click: (l: string) => (l ? `「${l}」をクリック` : '画面の1か所をクリック'),
      type: (l: string) => (l ? `「${l}」に入力` : '入力欄に入力'),
      fill: (l: string) => (l ? `「${l}」をページに入力` : 'パスワードマネージャーの内容を入力'),
      select: (l: string) => (l ? `「${l}」で選択肢を選んだ` : '選択肢を選んだ'),
      scroll: () => 'ページをスクロール',
      press: (l: string) => (l ? `「${l}」でキーを押した` : 'キーを押した'),
      back: () => '前のページに戻った',
      reload: () => 'ページを再読み込み',
      resize: (l: string) => (l === 'phone' ? 'スマートフォンのサイズに変更' : 'パソコンのサイズに変更'),
      upload: (l: string) => `${l}をアップロード`,
      screenshot: () => '画面を見た',
      devtools: () => '開発者ツールを読んだ',
      held: (l: string) => `「${l}」を押そうとしたため、Ainaが止めた`,
      help: (l: string) => `あなたに助けを求めた：${l}`,
      asked: (l: string) => `「${l}」の承認を求めた`,
      approved: (l: string) => `あなたが「${l}」を承認`,
      site_agreed: (l: string, h: string) => `あなたが${h}への「${l}」の入力を許可`,
      contents_asked: (_l: string, h: string) => `${h}の応答の内容を読む許可を依頼`,
      contents_agreed: (_l: string, h: string) => `あなたが${h}の応答の読み取りを許可`,
      contents_rejected: (_l: string, h: string) => `あなたが${h}の応答の読み取りを拒否`,
      rejected: (l: string) => `あなたが「${l}」を拒否`,
      paused: () => 'あなたが一時停止',
      resumed: () => 'あなたが再開',
      taken: () => 'あなたが操作を交代',
      returned: () => 'あなたが操作を戻した',
      download: (l: string) => `${l}をダウンロードし、ファイルライブラリに保存`,
      download_failed: (l: string) => `ダウンロードに失敗：${l}`,
      refused_address: (_l: string, h: string) => `${h || 'ページ'}を開けなかった`,
      crashed: () => 'ブラウザが異常終了したため、閉じた',
      memory: () => 'ブラウザがメモリを使いすぎたため、閉じた',
      allowed: (l: string) => `あなたが${l}にブラウザの使用を許可`,
      disallowed: (l: string) => `あなたが${l}のブラウザの使用許可を取り消し`,
      wiped: () => 'あなたが閲覧データを消去',
    },
    guardNote:
      '支払い、送信、削除などのボタンは、押す前に止めてあなたに確認します。ただし、Ainaが見分けられるのはよくある書き方だけで、すべて止められるとは限りません。大切なアカウントでは画面をよく確認するか、自分で操作してください。',
    wipe: '閲覧データを消去',
    wipeTitle: 'このプロジェクトの閲覧データを消去しますか？',
    wipeBody:
      'すべてのタブを閉じ、このブラウザでログインしたサイトからログアウトして、閲覧履歴とよくアクセスするサイトも消去します。元には戻せません。影響があるのはあなたのブラウザだけで、操作の記録は残ります。',
    history: {
      title: '履歴',
      search: '履歴を検索',
      empty: '履歴はまだありません',
      none: '一致する履歴はありません',
      remove: (title: string) => `「${title}」を削除`,
      clear: 'すべて削除',
      clearTitle: '閲覧履歴をすべて削除しますか？',
      clearBody:
        '消去されるのは、このプロジェクトでのあなたの閲覧履歴だけです。ログアウトせず、タブも閉じません。元には戻せません。',
      more: 'さらに読み込む',
    },
    sites: {
      label: 'よくアクセスするサイト',
      add: 'サイトを追加',
      address: 'アドレス',
      confirm: '追加',
      invalid: 'example.com のようなアドレスを入力してください',
      options: (name: string) => `${name} のオプション`,
      pin: '固定',
      unpin: '固定を解除',
      remove: '削除',
    },
    wiped: '閲覧データを消去しました',

    badge: { needs: '対応待ち', acting: '操作中', others: '使用中' },
    badgeLabel: {
      needs: (name: string) => `${name}、AIエージェントがあなたの対応を待っています`,
      acting: (name: string) => `${name}、AIエージェントが操作中`,
      others: (name: string) => `${name}、ほかの人のAIエージェントが使用中`,
    },

    admin: {
      title: 'ブラウザ',
      lead: 'AIエージェントが使うChromiumは、このサーバーで動きます。',
      ready: (running: number) =>
        `使用できます。${running ? `現在${running}件開いています` : '現在開いているものはありません'}。`,
      drawing: (d: DrawnBy) => {
        const by = { unknown: '不明。最初にブラウザを開いたときに確認します', cpu: 'CPU', gpu: 'GPU' }[d.using]
        const note = {
          none: '',
          no_device: 'GPUが見つからないため、CPUを使っています。',
          not_used: 'GPUが使われていないため、CPUに切り替えました。ドライバーを確認してください。',
          not_sandboxed:
            'このGPUを使うと、Chromiumの描画プロセスをサンドボックスに入れられません。安全のためCPUに切り替えました。',
          gpu_crashed:
            'GPUのプロセスが何度も異常終了したため、CPUに切り替えました。ブラウザのサービスを再起動すると、もう一度試します。',
        }[d.note]
        return `ページの描画：${by}${d.device ? `（${d.device}）` : ''}。${note}これで速くなるのはページの描画だけです。あなたの画面に送る映像は、CPUで圧縮します。`
      },
    },
  },

  automation: {
    title: '自動化',
    card: (n: number, stuck: number) => (stuck ? `${n}件、${stuck}件は対応が必要` : `${n}件`),
    empty: '自動化はまだありません',
    loadFailed: '自動化を読み込めませんでした。',
    tryAgain: '再試行',
    add: '追加',
    pauseAll: 'すべて一時停止',
    resumeAll: 'すべて再開',
    pausedAll: 'このプロジェクトの自動化を一時停止しました',
    resumedAll: 'このプロジェクトの自動化を再開しました',
    allPaused: 'このプロジェクトの自動化はすべて一時停止中です。',
    readOnly: 'プロジェクトがアーカイブ済みのため、自動化はすべて止まっています。',
    enabledOf: (name: string) => `「${name}」をオンにする`,
    resumed: (name: string) => `「${name}」をオンにしました`,
    paused: (name: string) => `「${name}」を一時停止しました`,
    sources: { cron: 'スケジュール', webhook: 'Webhook' },
    schedule: {
      presets: { hourly: '毎時', daily: '毎日', weekdays: '平日', weekly: '毎週', custom: 'カスタム' },
      weekdays: ['日', '月', '火', '水', '木', '金', '土'],
      said: {
        hourly: () => '毎時',
        daily: (time: string) => `毎日${time}`,
        weekdays: (time: string) => `平日${time}`,
        weekly: (time: string, day: string) => `毎週${day}曜日${time}`,
        custom: (_time: string, _day: string, cron: string) => cron,
      } satisfies Record<string, (time: string, day: string, cron: string) => string>,
    },
    calls: (method: string, host: string) => `${method} ${host}`,
    runsApp: (title: string | null) => (title === null ? '削除済みのアプリを実行' : `「${title}」を実行`),
    next: (when: string) => `次回：${when}`,
    nextThree: '今後の予定',
    lastFailed: (when: string, why: string) => `${when}に失敗：${why}`,
    url: 'URL',
    secret: 'キー',
    savedBy: '最終更新者',
    setBy: (who: string) => `${who}が設定`,
    runsAs: '実行する権限',
    permissionsOf: (name: string) => `${name}さんの権限`,
    runNow: '今すぐ実行',
    started: '実行を開始しました',
    edit: '編集',
    remove: '削除',
    removeTitle: (name: string) => `「${name}」を削除しますか？`,
    removeBody: '実行履歴も一緒に削除され、WebhookのURLはすぐに使えなくなります。元には戻せません。',
    removed: (name: string) => `「${name}」を削除しました`,
    added: (name: string) => `「${name}」を追加しました`,
    changed: (name: string) => `「${name}」を保存しました`,
    allow: '許可',
    askSite: (site: string, names: readonly string[]) =>
      `${names.map((n) => `「${n}」`).join('、')}が新しいサイト${site}にデータを送ろうとしています。`,
    allowSiteOf: (site: string) => `${site}への送信を許可`,
    siteAllowed: (site: string) => `${site}への送信を許可しました`,
    afterArchive: 'アーカイブしたときに止めた自動化です。どれをオンにしますか？止まっていた間の分は実行しません。',
    afterRewind:
      'プロジェクトを巻き戻したため、止めてあります。同じことを繰り返さないか確認してから、オンにしてください。',
    reopen: (n: number) => (n ? `${n}件をオンにする` : 'オンにする'),
    reopened: (n: number) => `${n}件をオンにしました`,
    hookUrl: 'WebhookのURL',
    copyUrl: 'URLをコピー',
    hookHint:
      '相手のサービスのWebhook設定に貼り付けてください。URLを知っている人はだれでも実行できるため、公開しないでください。',
    renew: 'URLを変更',
    renewTitle: 'WebhookのURLを変更しますか？',
    renewBody: '以前のURLはすぐに使えなくなります。相手のサービスに新しいURLを設定してください。',
    renewed: 'URLを変更しました',
    startSigning: '署名を必須にする',
    stopSigning: '署名を不要にする',
    signingOn: '今後、正しい署名のないリクエストはすべて拒否します',
    signingOff: '署名を確認しないようにしました',
    signingKey: '署名キー',
    copyKey: 'キーをコピー',
    signingOnce: '相手のサービスのsecret欄に貼り付けてください。表示されるのは今回だけです。',
    signedBy: (header: string) => `リクエストにはHMAC-SHA256の署名を付け、${header}に入れる必要があります。`,
    runs: '実行履歴',
    runsOf: (name: string) => `「${name}」の実行履歴`,
    noRuns: 'まだ実行していません。',
    more: '以前の履歴を見る',
    states: {
      waiting: '待機中',
      sending: '実行中',
      done: '完了',
      failed: '失敗',
      skipped: 'スキップ',
      cancelled: 'キャンセル',
    },
    runSources: { cron: 'スケジュール', webhook: 'Webhook', manual: '手動', replay: '再送' },
    late: '遅れて実行',
    again: (n: number, when: string) => `${n}回試しました。${when}に再試行します`,
    received: '受信した内容',
    answered: '相手の応答',
    appAnswered: 'アプリの応答',
    appSaid: 'アプリのエラーメッセージ',
    notText: 'テキストではないか、消去済みです',
    nothingInIt: '内容はありません。',
    replay: '再送',
    sites: '送信できるサイト',
    sitesHint: '自動化が送信できるのは、ここにあるサイトと、キーが許可するサイトだけです。',
    keysAre: '自動化で使うキーの保存先：このプロジェクトの',
    siteRemove: '取り消す',
    siteRemoveOf: (site: string) => `${site}の許可を取り消す`,
    siteRemoved: (site: string) => `${site}への送信の許可を取り消しました`,
    form: {
      newTitle: '自動化を追加',
      editTitle: '自動化を編集',
      name: '名前',
      namePlaceholder: '例：毎朝チケットの値段を確認',
      when: 'いつ',
      webhookHint: 'ほかのサービスからデータが届いたとき。URLは保存すると表示されます。',
      repeat: '頻度',
      weekday: '曜日',
      weekdayName: (d: string) => `${d}曜日`,
      time: '時刻',
      timezone: 'タイムゾーン',
      cron: 'cron式',
      cronHint: '5つの項目：分 時 日 月 曜日。例：*/15 9-17 * * 1-5は、平日の9時から17時台まで15分ごと。',
      cronWrong: 'このスケジュールは読み取れないか、実行される時がありません。',
      nextTimes: (times: readonly string[]) => `今後の予定：${times.join('、')}`,
      what: '何をするか',
      does: { call: 'URLを呼び出す', app: 'アプリを実行' },
      app: 'アプリ',
      appHint: (webhook: boolean) =>
        `公開版のバックエンド${webhook ? '' : 'のscheduled()'}を、保存した人の権限で実行します。権限は「利用」を超えません。失敗しても自動では再試行しません。`,
      hook: '受信パス',
      hookHint:
        '/api/hooks/に続く名前です。アプリのコードと同じにしてください。使えるのは小文字の英字、数字、-だけです。',
      method: 'メソッド',
      noSecret: 'キーを使わない',
      addSecret: 'パスワードマネージャーでキーを追加',
      secretOf: (name: string, sites: readonly string[]) => `${name}（${sites.join('、')}）`,
      secretHint: 'Ainaがリクエストに入れます。許可したサイトにだけ送ります。',
      forward: 'Webhookで受信した内容をそのまま転送',
      body: '内容（任意）',
      headers: 'ヘッダー（任意）',
      headersHint: '1行に1つ。認証用のヘッダーにはキーを使ってください。ここに書くと全員に見えます。',
      headersWrong: '各行を「名前: 内容」の形で書いてください',
      save: '保存',
      cancel: 'キャンセル',
    },
  },

  about: {
    label: 'このAina',
    version: 'バージョン',
    commit: 'コミット',
    noCommit: '記録がありません。このAinaは自分でビルドしたか、ソースコードから実行しています',
    debug: 'デバッグ情報',
    debugLead: '問題を報告するときに、これを貼り付けてください。アドレス、名前、内容は含まれません。',
    copy: 'コピー',
    report: 'GitHubで問題を報告',
  },

  usage: {
    mine: '自分のプロジェクト',
    others: 'ほかの人のプロジェクト',
    free: 'ディスクの空き容量',
    none: '自分のプロジェクトはまだありません。',
    unknown: '今は計測できません',
    partial: '今は計測できない分があり、合計に含まれていません',
    parts: {
      content: 'コンテンツ（ドキュメント、スプレッドシート、データベース）',
      files: 'ファイルライブラリ（旧バージョンとゴミ箱を含む）',
      history: '変更履歴',
      points: '復元ポイント',
      apps: 'アプリ（コードとビルド結果）',
      terminal: 'ターミナルの作業フォルダー',
      browser: 'ブラウザ（ログイン状態とキャッシュ）',
      other: 'その他（エクスポートと更新前のバックアップ）',
    },
    clear: 'クリーンアップ',
    clearOf: (name: string) => `「${name}」のターミナルをクリーンアップ`,
    clearable: (size: string) =>
      `このうち${size}はインストール済みのパッケージで、削除できます。次にターミナルを使うときに自動で再インストールされます。`,
    cleared: (size: string) => `${size}を削除しました`,
    clearing: 'まだクリーンアップ中です。しばらくしてからもう一度確認してください',
    nothingToClear: '今は削除できるものがありません',
  },
  secrets: {
    title: 'パスワードマネージャー',
    myTitle: 'すべてのプロジェクト',
    myHint:
      '自分の項目と、自分がオーナーのプロジェクトの項目が、すべてここにあります。非表示フィールドの内容はAIエージェントにもアプリにも見えません。',
    projects: '使えるプロジェクト',
    allProjects: 'すべてのプロジェクト',
    allProjectsHint: 'あなたとあなたのAIエージェントが、どのプロジェクトでも使えます。',
    someProjects: '選んだプロジェクトだけ',
    someProjectsHint:
      'プロジェクトごとに別々に保存され、変更もそれぞれ行います。プロジェクトのアプリと、「開発」以上のメンバーのAIエージェントも使えます。',
    pickProject: 'プロジェクトを1つ以上選んでください',
    projectHint:
      'このプロジェクト専用です。アプリのサイトへのログイン、AIエージェントのブラウザでの入力に使います。キーは自動化と、AIエージェントが送るリクエスト用です。AIエージェントには「開発」権限が必要です。メンバーには名前だけが見えます。',
    memberHint: 'プロジェクトのオーナーが設定します。名前だけが見えます。',
    archived: 'プロジェクトはアーカイブ済みのため、変更できません。',
    empty: '項目はまだありません',
    howMany: (n: number) => (n ? `${count(n)}件` : '項目はまだありません'),
    risk: 'できるだけ権限の少ないキーを使ってください。このキーを使えるAIエージェントは、削除や支払いを含め、これらのサイトで何でもできます。相手がキーを書き換えて返した場合、Ainaは見分けられません。',
    kindLabel: '種類',
    kinds: { login: 'ログイン情報', identity: '本人情報', custom: 'カスタム', key: 'キー' },
    add: '追加',
    addTitle: '項目を追加',
    edit: '変更',
    editOf: (name: string) => `「${name}」を変更`,
    remove: '削除',
    removeOf: (name: string) => `「${name}」を削除`,
    removeTitle: (name: string) => `「${name}」を削除しますか？`,
    removeBody: {
      item: 'これを使うアプリとAIエージェントは、すぐに使えなくなります。',
      key: 'これを使う自動化とAIエージェントは、すぐに使えなくなります。',
    },
    removed: (name: string) => `「${name}」を削除しました`,
    saved: (name: string) => `「${name}」を保存しました`,
    save: '保存',
    cancel: 'キャンセル',
    name: '名前',
    namePlaceholder: {
      login: '例：ネットショップ',
      identity: '例：自分のパスポート',
      custom: '例：会員情報',
      key: '例：GitHub（読み取り専用）',
    },
    fields: 'フィールド',
    fieldsHint: '空のフィールドは保存されません。',
    /** What a new item's fields are called. Whoever saves it may rename them. */
    templates: {
      username: 'ユーザー名',
      password: 'パスワード',
      key: 'キー',
      legalName: '氏名',
      surname: 'パスポートの姓（ローマ字）',
      givenName: 'パスポートの名（ローマ字）',
      birthday: '生年月日',
      gender: '性別',
      nationality: '国籍',
      passport: 'パスポート番号',
      passportExpiry: 'パスポートの有効期限',
      nationalId: '身分証番号',
      phone: '電話番号',
      email: 'メールアドレス',
      address: '住所',
    },
    fieldName: 'フィールド名',
    contentOf: (name: string) => (name ? `「${name}」の内容` : 'フィールドの内容'),
    kindOf: (name: string) => (name ? `「${name}」はテキストか非表示か` : 'テキストか非表示か'),
    fieldKinds: { text: 'テキスト：AIに見える', hidden: '非表示：AIに見えない' },
    addField: 'フィールドを追加',
    removeField: (name: string) => (name ? `フィールド「${name}」を削除` : 'フィールドを削除'),
    kept: '保存済み。変えるときだけ入力',
    fillAgain: 'もう一度入力してください',
    again: {
      sites: '使えるサイトを変えたので、このフィールドをもう一度入力してください。',
      header: 'キーを入れる場所を変えたので、キーをもう一度入力してください。',
      text: 'テキストにするには、内容をもう一度入力してください。',
    },
    weak: '短いか、英数字と記号以外の文字があります。サイトがこれを表示した場合、隠せないことがあります。',
    refill: '非表示フィールドはほかの人が入力したものです。もう一度入力すると、新しいサイトで使えるようになります。',
    where: '使えるサイト',
    listed: '次のサイトだけ',
    anywhere: 'サイトを限定しない',
    anywhereHint: 'AIエージェントは、あるサイトで初めて非表示フィールドを入力する前に確認します。',
    sites: 'サイト',
    sitesHint: 'カンマで区切ります。*.example.comはすべてのサブドメインを含みます。',
    agreed: '許可したサイト',
    removeAgreed: (origin: string) => `${origin}を削除`,
    agents: 'AIエージェントが使える',
    agentsMay: 'AIエージェントが使えます',
    agentsMayNot: 'AIエージェントは使えません',
    place: '入れる場所',
    places: {
      bearer: 'Authorization: Bearer（一般的）',
      key: 'X-API-Key',
      custom: 'その他のヘッダー',
    },
    header: 'ヘッダー名',
    prefix: '前に付ける文字（任意）',
    account: (username: string) => `ユーザー名：${username}`,
    goesTo: (sites: readonly string[]) => `使えるサイト：${sites.join('、')}`,
    unreadable: 'もう一度入力が必要',
    neverUsed: 'まだ使われていません',
    lastUsed: (by: string, when: string) => `${when}に${by}が使用`,
    didNotArrive: '届きませんでした',
    /** One use in the list of them: what was done with which fields. */
    used: {
      fill: (fields: string, host: string) => `「${fields}」を${host}に入力`,
      notFilled: '入力できませんでした',
      read: (fields: string) => `「${fields}」を読み取り`,
      sent: (fields: string) => `「${fields}」を送信`,
    },
  },

  terminal: {
    label: 'ターミナル',
    openFor: (project: string) => `「${project}」のターミナルを開く`,
    loading: '読み込み中…',
    lost: '接続が切れました。再接続しています…',
    ended: 'このターミナルはもう見られません。',
    quiet: '実行中のコマンドはありません',
    runningBy: (names: readonly string[]) => `${names.join('、')}がコマンドを実行中`,
    developersOnly: 'コマンドと出力を見られるのは、「開発」の権限を持つメンバーだけです。',
    emptyTitle: 'コマンドはまだ実行されていません',
    emptyBody: 'AIエージェントが実行したコマンドと出力が、すぐにここに表示されます。自分でシェルを開くこともできます。',

    tabs: 'コマンドとシェル',
    openShell: 'シェルを開く',
    shell: '自分のシェル',
    /** Beside what is running: whose it is, how it goes and why. `status` is empty for an open shell. */
    bar: (c: { shell: boolean; by: string; status: string; reason: string | null }) => {
      const reason = c.reason && `「${c.reason}」`
      if (!c.shell) return [c.by, c.status, reason].filter(Boolean).join('、')
      const note =
        'ほかのメンバーには見えません。このプロジェクトのプログラムとあなたのシェルは、同じシステムアカウントで動きます。ここにパスワードを入力しないでください。'
      return [note, c.status, reason].filter(Boolean).join('')
    },
    closeShell: '閉じる',
    stop: '停止',
    tabName: (c: { kind: 'command' | 'shell'; text: string }) =>
      c.kind === 'shell' ? '自分のシェル' : firstLine(c.text).slice(0, 80),
    status: (c: { kind: 'command' | 'shell'; startedAt: string; end: CommandEnd | null }) => {
      const { startedAt, end } = c
      if (!end) return c.kind === 'shell' ? '' : `実行中、${span(startedAt, null)}`
      if (c.kind === 'shell') return '終了'
      const how = end.why === 'exited' ? (end.code === 0 ? '完了' : `失敗、コード${end.code}`) : commandEnded[end.why]
      return `${how}、${span(startedAt, end.at)}`
    },
    field: 'シェルへの入力。F6で抜けます',
    fieldHint: 'キー入力はシェルに送られます。F6で抜けます。',
    output: 'コマンドの出力',
    gap: '［途中の出力は長すぎるため残っていません］',
    readable: '画面読み上げで出力を読む',
    copyAll: '出力をコピー',
    copied: '出力をコピーしました',
    copyFailed: 'コピーできませんでした。ブラウザがクリップボードへの書き込みを許可していません。',
    copyNothing: 'コピーできる出力はまだありません',
    openLink: (address: string) => `このURLを新しいタブで開きますか？\n\n${address}`,
    keys: { label: '特殊キー', left: '左', up: '上', down: '下', right: '右' },

    blockedNow: (site: string, others: number) =>
      `コマンドが${site}に接続できません。許可したサイトに入っていないためです。${others ? `ほかにも${others}件に接続できません。` : ''}`,
    allowedNow: '許可しました',
    allow: '許可',
    allowOf: (site: string) => `${site}を許可`,
    seeAll: '一覧を見る',
    dismiss: '今はしない',

    row: {
      paused: (n: number) => `${n}件が一時停止`,
      blocked: (n: number) => `${n}件をブロック`,
      open: (n: number) => `${n}件がオン`,
      closed: 'すべてオフ',
      size: (mb: number) => megabytes(mb),
    },

    agents: 'AIエージェント',
    agentName: (name: string, owner: string | null) => (owner ? `${name}（${owner}さん）` : name),
    paused: '一時停止中。新しいコマンドは実行できません',
    pause: '一時停止',
    resume: '再開',
    pauseOf: (name: string) => `${name}を一時停止`,
    resumeOf: (name: string) => `${name}を再開`,

    sites: '許可したサイト',
    noSites: 'まだありません。コマンドはどのサイトにも接続できません。',
    addSite: 'サイトを許可',
    addSet: (name: string) => `${name}を追加`,
    commonSites: 'よく使うサイト',
    forbid: (site: string) => `${site}の許可を取り消す`,
    sitesNote: 'アップロードできるサイトを許可すると、作業フォルダの内容をそこへ送れるようになります。',
    ownerDecides: 'プロジェクトのオーナーが決めます。',

    blocked: 'ブロックした接続',
    blockedWhy: {
      not_listed: (n: number) => `許可した一覧にない、${n}回`,
      not_opened: (n: number) => `許可されていない内部アドレス、${n}回`,
      aina: (n: number) => `Aina自身のため接続不可、${n}回`,
      never: (n: number) => `許可できないアドレス、${n}回`,
      stand_in: (n: number) => `ネットワークが仮のアドレスに置き換えた（管理者がDNSを設定してください）、${n}回`,
    },

    addresses: '内部アドレス',
    address: (host: string, ports: readonly number[]) => (ports.length ? `${host}、ポート${ports.join('、')}` : host),

    folder: '作業フォルダ',
    usage: (u: { memoryMb: number; diskMb: number | null }, l: { memoryMb: number; diskMb: number }) =>
      `${u.diskMb === null ? '' : `${megabytes(u.diskMb)}使用中（上限${megabytes(l.diskMb)}）。`}メモリは${megabytes(u.memoryMb)}（上限${megabytes(l.memoryMb)}）。`,
    stopAll: 'すべて停止',
    stopAllTitle: 'このプロジェクトのプログラムをすべて停止しますか？',
    stopAllBody:
      '実行中のコマンド、全員のシェル、バックグラウンドのプログラムがすべて終了します。ファイルに影響はありません。',
    folderNote:
      'ここのファイルは復元ポイントに含まれず、プロジェクトを巻き戻しても変わりません。残したいものはファイルライブラリに保存してください。',
    otherShells: (n: number) => `ほかの人が${n}件のシェルを開いています。`,
    macNote:
      'このMacではsandbox-execで分離しています。Linuxのコンテナより弱く、コマンドはあなたのアカウントで動き、プロセス数の上限もありません。開発とお試しだけに使ってください。',
    older: '以前のコマンド',

    badge: '実行中',
    badgeLabel: (name: string) => `${name}、AIエージェントがコマンドを実行中`,

    admin: {
      title: 'ターミナル',
      lead: 'AIエージェントと「開発」の権限を持つメンバーが、このサーバーの分離された場所でコマンドを実行できます。',
      ready: (running: number) =>
        `使用できます。${running ? `現在${running}件のプロジェクトがコマンドを実行中です` : '実行中のコマンドはありません'}。`,
      limits: (l: { commands: number; memoryMb: number; diskMb: number; maxMinutes: number }) =>
        `プロジェクトごとに、同時に${l.commands}件のコマンド、メモリ${megabytes(l.memoryMb)}、作業フォルダ${megabytes(l.diskMb)}、1つのコマンドは最長${l.maxMinutes}分。`,
    },
  },
}
