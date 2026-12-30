/**
 * What an app can do, as types with no imports: this file is also the declaration file each repo gets
 * (server/src/apps/template.ts), so it must read on its own. index.ts implements `Sdk`, and compiles
 * only while the server's actions still take and return what is written here.
 *
 * ほかのサイトへのリンクにSDKは不要です。普通の`<a href>`を書けば、Ainaが人に確認してから開きます（AGENTS.mdの「外部リンク」）。
 */

/** ノードのID。例：nd_01J…。aina.jsonに書いたノードだけを読み取れます。 */
export type NodeId = string

export type ColumnType = 'text' | 'number' | 'date' | 'bool' | 'select' | 'multi' | 'url' | 'relation' | 'file'
/**
 * 日付は2026-04-01または2026-04-01T09:30です。選択肢はIDではなく名前で書きます。
 * リレーションとファイルは「名前 (ID)」の配列で返ります。links()で分解してください。書き込むときはIDか名前を指定します。
 * 同じ名前が複数あるときは、IDを指定する必要があります。
 */
export type CellValue = string | number | boolean | string[]
/** 書き込む値。nullはセルを空にします。 */
export type Cells = { [column: string]: CellValue | null }
/** 値のない列はcellsに含まれません。 */
export type Row = {
  rowId: string
  /** この行の本文（文書）です。本文がない行にはこの項目がありません。readDocで読み、openDocで開きます。 */
  docId?: NodeId
  cells: { [column: string]: CellValue | undefined }
  /**
   * 別のテーブルからつながっている列だけに入ります。1つのセルに返る名前は最大20件です。それより多いとき、これがそのセルの総数です。
   * すべての行は、つながっている元のテーブルで検索してください。
   */
  totals?: { [column: string]: number }
}
export type ColumnInfo = {
  name: string
  type: ColumnType
  options?: string[]
  /** Ainaで人が行を追加するときに必須の列です。アプリからの書き込みでは拒否されないので、自分のフォームで確認します。 */
  required?: boolean
  /**
   * リレーションの列がつながるテーブル：database(nodeId).table(tableId)。
   * nullは、そのテーブルが削除されたか、そのデータベースがaina.jsonで宣言されていないことを表します。このときセルは空です。
   */
  database?: { nodeId: NodeId; title: string; table: string; tableId: string } | null
  /** 別のテーブルからつながっている列で、読み取りのみです。変更するには、そのテーブルの、writeToに書かれた列を変更します。 */
  readOnly?: boolean
  writeTo?: string
}

/** リレーションまたはファイルのセルにある1件。idはその行またはファイルのIDです。 */
export type Link = { id: string; name: string }

export type FilterOp = 'eq' | 'neq' | 'contains' | 'not_contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'empty' | 'not_empty'

export type QueryOptions = {
  filter?: { column: string; op: FilterOp; value?: CellValue }[]
  /** 条件をすべて満たす行（既定）か、どれか1つを満たす行か。 */
  match?: 'all' | 'any'
  sort?: { column: string; direction?: 'asc' | 'desc' }[]
  /** これらの列だけを返します。 */
  columns?: string[]
  rowIds?: string[]
  /** 最大500。既定は100。 */
  limit?: number
  offset?: number
}
export type QueryResult = {
  /** データベースのタイトル。 */
  title: string
  /** テーブルの名前。 */
  table: string
  columns: ColumnInfo[]
  rows: Row[]
  /** 条件に合う行の総数。rowsの数より多いことがあります。 */
  total: number
}

export type RowWrite = {
  /** rowIdがあればその行を変更し、なければ行を追加します。 */
  rowId?: string
  /** newRowId()で作ったrowIdを使って行を追加します。同じ書き込みのほかの行から、この行につなげられるようになります。 */
  create?: boolean
  cells: Cells
}
export type TableWrite = {
  rows?: RowWrite[]
  /** 削除する行のrowId。 */
  deletes?: string[]
}
export type WriteOptions = {
  /** 単一選択と複数選択に、まだない選択肢を書いたとき、その選択肢も追加します。指定しないと、書き込みは受け付けられません。 */
  addOptions?: boolean
}

/** データベースの中の1つのテーブル。 */
export type Table = {
  query(options?: QueryOptions): Promise<QueryResult>
  /**
   * 行に本文の文書を作り、docIdを返します。markdownは最初の内容です。1行につき1つで、すでにある場合はnot_allowedになります。
   * 先に行のdocIdを確認してください。aina.jsonのwriteにそのデータベースが必要です。作った後、アプリは読むことだけできます。
   */
  addDoc(rowId: string, markdown?: string): Promise<NodeId>
  /** 行を1つ追加し、そのrowIdを返します。 */
  insert(cells: Cells): Promise<string>
  /**
   * 書いた列だけを変更します。このアプリが最後に読み取ったあとに、ほかの人が同じ行を変更していると、codeがconflictのAinaErrorを
   * 投げ、何も書き込みません。queryで読み取り直してから書く内容を決めるか、changeを使ってください。
   */
  update(rowId: string, cells: Cells): Promise<void>
  /**
   * 今の値をもとに変更します。その行を読み取ってcellsをeditに渡し、editが返した列を書き込みます（nullなら変更しません）。
   * 途中でほかの人が変更したときは、読み取り直してeditをもう一度呼びます。最大3回です。1を足す、状態を切り替える、リストから1つ外す
   * ときは、これを使ってください。editは何度も呼ばれることがあります。
   */
  change(rowId: string, edit: (cells: Row['cells']) => Cells | null): Promise<void>
  remove(rowId: string): Promise<void>
  /** 多くの行を一度に書き込みます。すべて書き込むか、何も書き込まないかのどちらかです。rowIdsはrowsと同じ順番です。 */
  write(change: TableWrite & WriteOptions): Promise<{ rowIds: string[] }>
  /** まず1回検索し、そのあとはデータが変わるたびに検索し直します。停止するための関数を返します。 */
  watch(options: QueryOptions, onChange: (result: QueryResult) => void, onError?: (e: AinaError) => void): () => void
}

/** テーブルの構成。内容は含みません。列の詳しい情報は、queryが返すcolumnsを見てください。 */
export type TableInfo = {
  id: string
  name: string
  /** sql()で書く名前。引用符も含みます。 */
  sql: string
  rows: number
  columns: { name: string; type: ColumnType; options?: string[]; required?: boolean }[]
}

/**
 * データベースには1つ以上のテーブルがあります。queryやinsertなどを直接呼ぶと、データベースと一緒に作られた最初のテーブルを使います。
 * ほかのテーブルはtable('テーブル名')で指定します。テーブルの数がわからないときは、必ずtableを使ってください。
 */
export type Database = Table & {
  /** 名前かID（tbl_…）を指定します。名前は人が変えることがありますが、IDは変わりません。 */
  table(name: string): Table
  /** タブの順番で返します。 */
  tables(): Promise<TableInfo[]>
  /** 複数のテーブルに、順番どおりに一度に書き込みます。すべて書き込むか、何も書き込まないかのどちらかです。結果はwritesと同じ順番です。 */
  writeTables(writes: (TableWrite & { table: string })[], options?: WriteOptions): Promise<{ rowIds: string[] }[]>
}

export type FileInfo = {
  /** データベースのファイル列には、これを書き込みます。例：{ 写真: [file.id] } */
  id: string
  name: string
  /** サブフォルダ。/で区切り、空の文字列は一番上です。filesではこのアプリのフォルダから、listFilesではファイルライブラリの一番上から数えます。 */
  folder: string
  tags: string[]
  size: number
  mime: string
  version: number
  updatedAt: string
}

export type ListOptions = {
  /** このフォルダと、その中のものだけに絞ります。 */
  folder?: string
  /** ファイル名とタグを検索します。 */
  query?: string
  /** 最大1000。既定は200。 */
  limit?: number
  offset?: number
}

export type UploadOptions = {
  /** 入れるサブフォルダ。例：'写真/2026'。先に作る必要はありません。指定しないと一番上に入ります。 */
  folder?: string
  /** 保存するファイル名。指定しないと、元のファイル名になります。 */
  name?: string
  /**
   * 同じ名前のファイルがあるとき、その新しいバージョンとして保存します。指定しないかfalseのときは両方を残し、
   * あとのほうが「名前 (2)」になります。実際の名前は、返ってきたnameで確認してください。
   */
  replace?: boolean
  /** 送信したバイト数。<progress value max>にそのまま使えます。 */
  onProgress?: (sent: number, total: number) => void
  /** キャンセル用。controller.abort()を呼ぶと、uploadはnameがAbortErrorのエラーを投げます。 */
  signal?: AbortSignal
}

/**
 * ファイルライブラリにある、このアプリ専用のフォルダ。aina.jsonでの宣言は不要で、最初のアップロードのときに自動で作られます。
 * 人はファイルライブラリで中を見て管理できます。ほかのアプリのファイルや、ファイルライブラリのほかの場所は、見ることも変更することもできません。
 */
export interface AppFiles {
  list(options?: ListOptions): Promise<{ files: FileInfo[]; total: number }>
  /**
   * ファイルを1件アップロードし、すべて保存し終わってから返ります。大きなファイルは自動で分割し、接続が切れても自動で続きを送ります。
   * Promise.allで一度に何件でもアップロードでき、SDKが順番に送ります。
   * 自分で作った内容にはnew Blob([文字列])を使います。このときはnameが必須です。
   */
  upload(file: File, options?: UploadOptions): Promise<FileInfo>
  upload(content: Blob, options: UploadOptions & { name: string }): Promise<FileInfo>
  rename(id: string, name: string): Promise<FileInfo>
  /** 「削除済みのファイル」に移します。人がファイルライブラリで復元できます。 */
  remove(ids: string | readonly string[]): Promise<void>
}

export type FilesState = {
  /** 最初の読み取りが終わるまではnullです。 */
  data: { files: FileInfo[]; total: number } | null
  error: AinaError | null
  /** すぐに読み取り直します。自分が書き込んだあとは不要です。 */
  refresh: () => void
}

/** スプレッドシートのセル。書き込むとき、'='で始まる文字列は数式になり、nullはセルを空にします。 */
export type SheetValue = string | number | boolean | null
export type SheetTab = {
  name: string
  rows: number
  columns: number
  /**
   * 内容のある範囲。例：'A1:D20'。シート全体が空ならnullです。最後に追加するには、この範囲のすぐ下の行に書き込みます。
   * rowsを超えることはできません。
   */
  used: string | null
}

export type Me = {
  /** 共有リンクで開いたゲストにはアカウントがなく、idもnameもnullです。 */
  id: string | null
  name: string | null
  /** まだ公開していないバージョンのプレビューではtrueです。このときは読み取りしかできません。 */
  preview: boolean
  /** この人がデータの書き込みとファイルのアップロードをできるかどうか。falseのときは、そのためのボタンを表示しないでください。 */
  canWrite: boolean
}

export type ErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'read_only'
  | 'conflict'
  | 'invalid'
  | 'not_allowed'
  | 'internal'
  | 'unauthenticated'
  | 'offline'
  /** env.<接続名>.fetch：このアドレスにはまだ接続できません。このバージョンが一度も公開されていないか、オーナーがオフにしました。 */
  | 'not_agreed'
  /** env.<接続名>.fetch：キーを貼り付けた人が「読み取りのみ」を選んだので、この書き込みは送れません。 */
  | 'read_only_key'
  /** env.<接続名>.fetch：内部アドレスで、管理者がまだ許可していません。 */
  | 'address_not_opened'
  /** env.<接続名>.fetch：この人がまだキーを貼り付けていないか、項目を選んでいないか、今は使えません。 */
  | 'not_connected'
  /** env.<接続名>.fetch：メソッド、パス、ヘッダー、本文のどれかが送れません。代わりの文字列を入れられない場所に入れた場合などです。 */
  | 'bad_request'
  /** env.<接続名>.fetch：この接続のfieldsに書いていないフィールドが本文にあるため、何も送っていません。 */
  | 'field_not_declared'
  /** env.<接続名>.fetch：AIエージェントのタブで、今は人が操作しているか一時停止中です。操作が戻ってから、もう一度試してください。 */
  | 'held'
  | (string & {})
/** messageは人に向けて書かれているので、そのまま表示できます。 */
export interface AinaError extends Error {
  readonly code: ErrorCode
  readonly issues: { path: string; message: string }[]
}

export type RowsState = {
  /** 最初の読み取りが終わるまではnullです。 */
  data: QueryResult | null
  error: AinaError | null
  /** すぐに読み取り直します。自分が書き込んだあとは不要です。 */
  refresh: () => void
}

export type MapState = {
  state: 'preparing' | 'ready' | 'failed'
  /** 0から1。まだわからないときはありません。 */
  progress?: number
  /** 失敗した理由。そのまま表示できます。 */
  message?: string
}
export type WhenMapOptions = { onProgress?: (progress: number) => void; signal?: AbortSignal }

export interface Sdk {
  me(): Promise<Me>
  database(id: NodeId): Database
  /** リレーションまたはファイルのセルにある項目を、同じ順番ですべて返します。値がないときは空の配列です。 */
  links(value: CellValue | undefined): Link[]
  /** 新しい行のID。RowWriteのcreateと一緒に使います。 */
  newRowId(): string
  /**
   * 宣言したデータベースに対してSELECTを実行します。複数のテーブルをJOINできます。テーブル名にはtables()のsqlを使います。
   * 複数のデータベースに同じ名前のテーブルがあるときは、"データベース"."テーブル"と書きます。
   * 各行のIDは_row_idにあります。リレーションの列は、相手の_row_idのJSON配列です。json_eachで結合してください。
   */
  sql(query: string): Promise<{ columns: string[]; rows: (string | number | null)[][]; total: number; more: boolean }>
  readDoc(id: NodeId): Promise<{ title: string; markdown: string }>
  /**
   * Ainaで本文を開き、人が読み書きできるようにします。戻るとアプリに戻ります。開けるのは宣言したデータベースの本文だけで、
   * ほかのidでは何も起きません。人がボタンを押したときに呼んでください。公開リンクの訪問者には本文がありません。
   */
  openDoc(id: NodeId): void
  /** ひとまとまりのセルの値。rangeは'A1:D20'のように書きます。数式のセルでは、計算結果が返ります。 */
  readSheet(id: NodeId, tab: string, range: string): Promise<{ values: SheetValue[][] }>
  /** どのシートがあり、それぞれどこまで使っているか。 */
  sheetTabs(id: NodeId): Promise<SheetTab[]>
  /**
   * ひとまとまりのセルに書き込みます。valuesの行数と列数は、rangeと同じにしてください。スプレッドシートはaina.jsonのwriteに書く必要があります。
   * 読み取ったあとに、ほかの人がこれらのセルを変更したか、行や列を挿入または削除していると、codeがconflictのAinaErrorを投げ、
   * 何も書き込みません。読み取り直してから、どこに書くかを決めてください。
   * ほかの人が変更したのが関係のないセルのときや、これらのセルをこのページ自身が書いたときは、そのまま書き込みを続けられます。
   * 同じスプレッドシートへの同時の書き込みは、自動で順番に処理されます。
   */
  writeSheet(id: NodeId, tab: string, range: string, values: SheetValue[][]): Promise<void>
  /**
   * このアプリ専用のファイル。一覧、アップロード、名前の変更、削除ができます。
   * 共有リンクで開いたゲストは一覧しかできません。それにもオーナーの同意が必要で、同意がなければnot_foundになります。
   */
  files: AppFiles
  /** ファイルライブラリ全体。読み取りのみです。aina.jsonに"files": trueが必要です。このアプリのファイルだけならfiles.listを使います。宣言は不要です。 */
  listFiles(options?: ListOptions): Promise<{ files: FileInfo[]; total: number }>
  /**
   * ファイルのURL。<img src>、<video src>、<a href>にそのまま使えます。FileInfoか、ファイル列をlinks()で分解した1件を渡します。
   * 画像、動画、音声、PDFはそのまま表示されます。それ以外（SVGとHTMLを含む）は必ずダウンロードになります。
   * URLには期限があります。使うたびに呼び、保存しないでください。
   * 写真にはsizeを指定します。smallは長辺640まで（グリッドや一覧）、largeは2560まで（1枚を見るとき）。向きを直し、
   * 撮影場所を含まないWebPになるので、iPhoneのHEICも表示できます。GIF、動く画像、もともと小さいものと作れないものは
   * 元のファイルのままです。downloadはいつも元のファイルです。
   */
  fileUrl(file: { id: string; version?: number }, options?: { download?: boolean; size?: 'small' | 'large' }): string
  /**
   * このアプリのバックエンド（apps/<名前>/server/index.ts）を呼び出し、標準のResponseを返します。pathは/api/で始まるパスです。
   * 例：api('/api/albums?page=2')。Cookieはありません。バックエンドに届くヘッダーは、accept、accept-language、content-type、range、
   * if-で始まるいくつかだけです。ほかに渡すものは、クエリ文字列か本文に入れてください。本文は最大4 MBです。
   * 応答にx-aina-errorヘッダーがあるときは、バックエンドではなくAinaが返した応答です。値は次のとおりです。
   * updated（アプリが新しいバージョンになったので、人に再読み込みしてもらう）、busy、timeout、crashed、
   * threw（バックエンドがエラーを投げた。プレビューでは、messageにソースコードの行番号が入る）、
   * bad_response（ステータスコードかヘッダーが使えない、またはバックエンドが自分で本文を圧縮した）、
   * bad_redirect（このアプリの外にリダイレクトした）、unavailable、not_found。
   * このとき本文は{ ok: false, error: { code, message } }で、messageはそのまま表示できます。
   */
  api(path: string, init?: RequestInit): Promise<Response>
  /**
   * バックエンドのGETのパスのURL。<img src>、<video src>、<a href>にそのまま使えます。例：apiUrl('/api/photos/1')。
   * GETとHEADでしか使えません。URLには期限があります。使うたびに呼び、保存しないでください。
   */
  apiUrl(path: string): string
  /**
   * aina.json の maps にあるその名前の地図ファイル（.pmtiles）の URL です。Range を付けると一部だけ読めます。応答には
   * ETag があり、地図が新しくなると変わります。準備ができる前のこの URL は not_found です（準備も始まります）。先に useMap か
   * whenMap で待ってください。URL には期限があるので、読むたびに呼び直し、保存しないでください。地図の表示方法は
   * skill app-ui の maps.md にあります。
   */
  mapUrl(name: string): string
  /**
   * maps のその地図が読めるようになるまで待ちます。準備中は2秒ごとに確認し、onProgress には0から1が渡ります（ダウンロードが
   * 始まってから）。地図が用意できないときは AinaError を投げます。message はそのまま表示できます。
   */
  whenMap(name: string, options?: WhenMapOptions): Promise<void>
  /** どれか1つのノードが変更、削除、復元されるたびに、onChangeを1回呼びます。 */
  watch(ids: NodeId[], onChange: () => void): () => void
  /**
   * React hook：テーブルを検索し、データが変わると自動で更新します。IDだけを渡すと、データベースの最初のテーブルを使います。
   * このページからの書き込みはすぐ反映され、拒否されると元に戻ります。同じ問い合わせは、いくつのコンポーネントで使っても1回だけです。
   */
  useRows(from: NodeId | { database: NodeId; table: string }, options?: QueryOptions): RowsState
  /** React hook：このアプリ専用のファイル。変わると自動で更新します。名前の変更と削除はすぐ反映されます。 */
  useFiles(options?: ListOptions): FilesState
  /**
   * React hook：maps の地図の準備ができたかどうか。最初の返事が来るまでは preparing です。失敗するとそれ以上確認しません。
   * ページを読み込み直すともう一度試します。
   */
  useMap(name: string): MapState
}

/**
 * バックエンドはapps/<名前>/server/index.tsに書きます。このファイルがあれば、バックエンドのあるアプリになります。書き方はCloudflare Workersと同じです。
 *
 *   import type { Backend } from '@aina/sdk'
 *
 *   export default {
 *     async fetch(request, env, ctx) {
 *       const { pathname } = new URL(request.url)
 *       if (pathname === '/api/count') return Response.json({ rows: (await env.database('nd_…').query()).total })
 *       return new Response('not found', { status: 404 })
 *     },
 *   } satisfies Backend
 *
 * どのリクエストも、初めて実行されるものとして書いてください。グローバル変数と一時ファイルは、いつ消えるかわかりません。
 * 残すものはデータベースに書き込みます。応答のあとに続ける処理は、ctx.waitUntil()に渡します。
 * ネットワークはなく、グローバルのfetchは使えません。バックエンドから見えるパスに/app/<名前>は付かず、必ず/api/で始まります。
 * 書き込めるのはos.tmpdir()だけです。相対パスもここから始まります。64 MB、1万ファイルまでで、いっぱいになるとENOSPCになります。
 * /dev/shm、ファイルロック、fs.watch、localhostでのサーバーの起動は使えません。
 * ホストによっては、バックエンドに/procがありません。その場合、/proc/selfは読めず、シェルで<( )と/dev/fdは使えません。
 * process.memoryUsage().rssは、今の使用量ではなく最大使用量です。
 * 起動したシェルの中では、/dev/stdin、/dev/stdout、/dev/stderrを開けません。代わりにパイプと>&2を使ってください。
 * SQLiteは既定のjournalモードで使ってください。WALは開けません。別のプログラムを起動すると、その引数はほかのプロジェクトのコマンドから
 * 見えます。個人情報はstdinで渡してください。
 * consoleの出力はget_app_logsで見られます。このアプリを開発する人全員に見えるので、個人情報を出力しないでください。
 * 行われるのはトランスパイルとバンドルだけで、型チェックはありません。import '@aina/sdk'にあるのは、型、links、newRowIdだけです。
 * Ainaへの問い合わせには、すべてenvを使います。
 * GETとHEADのリクエストでは、データの読み取りしかできません。書き込みには、POST、PUT、PATCH、DELETEを使ってください。
 * プレビューでは読み取りしかできません。
 * 応答を自分で圧縮しないでください。content-encoding（identityを除く）が付いた応答は、フロントエンドでは502 bad_responseになります。
 */
export type Backend = {
  fetch?(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response>
  scheduled?(controller: ScheduledController, env: Env, ctx: ExecutionContext): void | Promise<void>
}
export type ExecutionContext = {
  /** 応答が終わるか、相手が離れたあとも、最大30秒続けられます。 */
  waitUntil(work: Promise<unknown>): void
}
/** scheduledTimeは本来実行するはずだった時刻で、単位はミリ秒です。実行できなかった分をあとから実行するときは、今より前の時刻になります。 */
export type ScheduledController = { readonly cron: string; readonly scheduledTime: number }
export type BackendTable = Omit<Table, 'watch'>
export type BackendDatabase = BackendTable & {
  table(name: string): BackendTable
  tables(): Promise<TableInfo[]>
  writeTables(writes: (TableWrite & { table: string })[], options?: WriteOptions): Promise<{ rowIds: string[] }[]>
}
/** フロントエンドのSDKと同じ名前の関数は、同じことをします。権限はアプリを開いた人のもので、範囲はaina.jsonで宣言したノードです。 */
export type BackendData = {
  me(): Promise<Me>
  database(id: NodeId): BackendDatabase
  sql: Sdk['sql']
  readDoc: Sdk['readDoc']
  readSheet: Sdk['readSheet']
  sheetTabs: Sdk['sheetTabs']
  writeSheet: Sdk['writeSheet']
  /** aina.jsonに"files": trueが必要です。 */
  listFiles: Sdk['listFiles']
  /**
   * ファイルライブラリのファイル1つの中身。少しずつ届くResponseで、content-typeとcontent-lengthが付きます。渡すものはfileUrlと同じで、
   * FileInfoか、links()で分解した1件です。versionがなければ現在の版です。読める範囲もfileUrlと同じで、このアプリのフォルダー、
   * aina.jsonに"files": trueがあればファイルライブラリ全体です。読めないときはnot_foundを投げます。GETのリクエストとプレビューでも読めます。
   * 全部をメモリーに読み込む（arrayBuffer()）とバックエンドのメモリー上限に含まれるので、大きいファイルは届いた分から処理します。
   */
  readFile(file: { id: string; version?: number }): Promise<Response>
}
/**
 * aina.jsonのconnectで宣言した1つの外部サイト。pathにはパスだけを書きます。キーはAinaが付け、応答に出てきたキーと非表示フィールドの内容は*に置き換えます。
 * キーかパスワードマネージャーの項目を使うとき、Rangeを付けた部分的な応答を受け取れるのは、動画、音声、画像（SVGを除く）だけです。テキストは、UTF-8のように
 * ASCIIと互換性のある文字コードである必要があります。
 */
export type Connection = {
  fetch(path: string, init?: RequestInit): Promise<Response>
  /**
   * aina.jsonでloginを指定した接続だけで使えます。読み取れるのは代わりの文字列で、本物のユーザー名ではありません。
   * Ainaが送信の直前に、本文の中で本物に置き換えます。
   * 入れられるのは、application/json、application/x-www-form-urlencoded、multipart/form-dataの本文だけです。
   * パス、ヘッダー、ほかの種類の本文に入れると、fetchはbad_requestを投げます。代わりの文字列は実行のたびに変わるので、
   * 保存しても画面に渡しても使えません。
   */
  readonly username: string
  /** パスワードの代わりの文字列。決まりはusernameと同じです。 */
  readonly password: string
  /**
   * ほかのフィールドの代わりの文字列。決まりはusernameと同じです。nameはフィールドの名前で、たとえばfield('身分証番号')です。
   * field('username')はusernameと同じです。
   * 使うフィールドは、すべてこの接続のfieldsに書きます。書いていないものを本文に入れると、fetchはfield_not_declaredを投げます。
   * fieldsを書かないと["username", "password"]です。パスワードだけのサイトは["password"]と書きます。
   */
  field(name: string): string
}
/** env.<接続名>が、そのConnectionです。 */
export type Env = BackendData & { readonly [connection: string]: Connection }
