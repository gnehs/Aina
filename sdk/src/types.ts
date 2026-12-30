/**
 * What an app can do, as types with no imports: this file is also the declaration file each repo gets
 * (server/src/apps/template.ts), so it must read on its own. index.ts implements `Sdk`, and compiles
 * only while the server's actions still take and return what is written here.
 *
 * 連到別的網站不用 SDK：寫一般的 `<a href>`，Aina 問過人才打開（AGENTS.md「外部連結」）。
 */

/** 節點編號，例如 nd_01J…。要先寫進 aina.json 才讀得到。 */
export type NodeId = string

export type ColumnType = 'text' | 'number' | 'date' | 'bool' | 'select' | 'multi' | 'url' | 'relation' | 'file'
/**
 * 日期是 2026-04-01 或 2026-04-01T09:30。選項用名稱，不是編號。
 * 關聯和檔案讀到的是「名稱 (編號)」的陣列，用 links() 拆開；寫入時給編號或名稱，重名就要給編號。
 */
export type CellValue = string | number | boolean | string[]
/** 寫入時的值。null 是清空。 */
export type Cells = { [column: string]: CellValue | null }
/** 沒有值的欄位不會出現在 cells 裡。 */
export type Row = {
  rowId: string
  /** 這一列的內文（一份文件）。還沒有內文的列沒有這一項。用 readDoc 讀、openDoc 打開。 */
  docId?: NodeId
  cells: { [column: string]: CellValue | undefined }
  /** 別的表連過來的欄位，一格最多給 20 個名稱。超過時這裡是那一格的總數，全部的列，到那張表查。 */
  totals?: { [column: string]: number }
}
export type ColumnInfo = {
  name: string
  type: ColumnType
  options?: string[]
  /** 人在 Aina 按「新增資料」時必填。APP 寫入時不會擋，要自己在表單裡檢查。 */
  required?: boolean
  /**
   * 關聯欄位連到哪張表：database(nodeId).table(tableId)。
   * null 是那張表已刪除，或 aina.json 沒有宣告它的資料庫，這時格子裡什麼都沒有。
   */
  database?: { nodeId: NodeId; title: string; table: string; tableId: string } | null
  /** 別的表連過來的，只能讀。要改就改那張表的 writeTo 欄位。 */
  readOnly?: boolean
  writeTo?: string
}

/** 關聯或檔案格子裡的一筆。id 是那一列或那個檔案的編號。 */
export type Link = { id: string; name: string }

export type FilterOp = 'eq' | 'neq' | 'contains' | 'not_contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'empty' | 'not_empty'

export type QueryOptions = {
  filter?: { column: string; op: FilterOp; value?: CellValue }[]
  /** 條件要全部符合（預設）還是符合其中一個。 */
  match?: 'all' | 'any'
  sort?: { column: string; direction?: 'asc' | 'desc' }[]
  /** 只要這些欄位。 */
  columns?: string[]
  rowIds?: string[]
  /** 最多 500，預設 100。 */
  limit?: number
  offset?: number
}
export type QueryResult = {
  /** 資料庫的標題。 */
  title: string
  /** 資料表的名稱。 */
  table: string
  columns: ColumnInfo[]
  rows: Row[]
  /** 符合條件的總列數，可能比 rows 多。 */
  total: number
}

export type RowWrite = {
  /** 有 rowId 是改那一列，沒有是新增一列。 */
  rowId?: string
  /** 用自己給的 rowId 新增（newRowId()），同一次寫入的其他列才能關聯到它。 */
  create?: boolean
  cells: Cells
}
export type TableWrite = {
  rows?: RowWrite[]
  /** 要刪除的 rowId。 */
  deletes?: string[]
}
export type WriteOptions = {
  /** 單選、多選寫了沒有的選項時順便新增。不加就會退回。 */
  addOptions?: boolean
}

/** 資料庫裡的一張資料表。 */
export type Table = {
  query(options?: QueryOptions): Promise<QueryResult>
  /**
   * 替一列開一份內文，回傳它的 docId。markdown 是開頭的內容。一列只有一份，已經有的會丟出 not_allowed：
   * 先看那一列的 docId，沒有才開。要在 aina.json 把這個資料庫寫在 write。開了之後 APP 只能讀，不能改。
   */
  addDoc(rowId: string, markdown?: string): Promise<NodeId>
  /** 新增一列，回傳它的 rowId。 */
  insert(cells: Cells): Promise<string>
  /**
   * 只改有寫到的欄位。這個 APP 最後一次讀取之後，別人改過同一列就會丟出 code 是 conflict 的 AinaError，
   * 什麼都不寫。重新 query 再決定要寫什麼，或改用 change。
   */
  update(rowId: string, cells: Cells): Promise<void>
  /**
   * 依現在的值來改：讀那一列，把 cells 交給 edit，寫入它回傳的欄位（null 是不改）。
   * 中間有人改過就重讀再算一次，最多三次。加一、換狀態、從清單拿掉一項都用這個。edit 可能被呼叫好幾次。
   */
  change(rowId: string, edit: (cells: Row['cells']) => Cells | null): Promise<void>
  remove(rowId: string): Promise<void>
  /** 一次寫很多列，全部成功或全部不寫。rowIds 照 rows 的順序。 */
  write(change: TableWrite & WriteOptions): Promise<{ rowIds: string[] }>
  /** 先查一次，之後資料有變就再查。回傳停止的函式。 */
  watch(options: QueryOptions, onChange: (result: QueryResult) => void, onError?: (e: AinaError) => void): () => void
}

/** 一張表有什麼，不含內容。欄位的詳細說明看 query 回傳的 columns。 */
export type TableInfo = {
  id: string
  name: string
  /** 在 sql() 裡要寫的名稱，引號也包括在內。 */
  sql: string
  rows: number
  columns: { name: string; type: ColumnType; options?: string[]; required?: boolean }[]
}

/**
 * 一個資料庫有一張或很多張資料表。直接用它的 query、insert 這些方法，是用建立資料庫時的第一張表；
 * 其他表用 table('表名')。不確定有幾張表時一律用 table。
 */
export type Database = Table & {
  /** 用名稱或編號（tbl_…）。名稱可能被人改掉，編號不會。 */
  table(name: string): Table
  /** 照分頁的順序。 */
  tables(): Promise<TableInfo[]>
  /** 一次寫好幾張表，照順序寫，全部成功或全部不寫。回傳的順序和 writes 一樣。 */
  writeTables(writes: (TableWrite & { table: string })[], options?: WriteOptions): Promise<{ rowIds: string[] }[]>
}

export type FileInfo = {
  /** 寫進資料庫的檔案欄就用它，例如 { 照片: [file.id] }。 */
  id: string
  name: string
  /** 子資料夾，用 / 分隔，空字串是最外層。files 的從這個 APP 的資料夾算起，listFiles 的從檔案庫最上層算起。 */
  folder: string
  tags: string[]
  size: number
  mime: string
  version: number
  updatedAt: string
}

export type ListOptions = {
  /** 只看這個資料夾和它裡面的。 */
  folder?: string
  /** 比對檔名和標籤。 */
  query?: string
  /** 最多 1000，預設 200。 */
  limit?: number
  offset?: number
}

export type UploadOptions = {
  /** 放進哪個子資料夾，例如 '照片/2026'。不用先建立。不給就放在最外層。 */
  folder?: string
  /** 存成什麼檔名。不給就用檔案原本的名稱。 */
  name?: string
  /** 同名時存成新版本。不給或 false 時兩個都留著，後來的叫「名稱 (2)」，以回傳的 name 為準。 */
  replace?: boolean
  /** 傳了多少位元組，可以直接放進 <progress value max>。 */
  onProgress?: (sent: number, total: number) => void
  /** 取消：controller.abort() 之後，upload 會丟出 name 是 AbortError 的錯誤。 */
  signal?: AbortSignal
}

/**
 * 這個 APP 在檔案庫裡自己的資料夾。不用在 aina.json 宣告，第一次上傳時自動建立，人在檔案庫裡看得到也能管理。
 * 看不到、也改不了別的 APP 和檔案庫其他地方的檔案。
 */
export interface AppFiles {
  list(options?: ListOptions): Promise<{ files: FileInfo[]; total: number }>
  /**
   * 上傳一個檔案，全部存好才回傳。大檔案會自動分段，斷線會自動接著傳。可以用 Promise.all 一次傳很多個，SDK 會排隊。
   * 自己產生的內容用 new Blob([文字])，這時一定要給 name。
   */
  upload(file: File, options?: UploadOptions): Promise<FileInfo>
  upload(content: Blob, options: UploadOptions & { name: string }): Promise<FileInfo>
  rename(id: string, name: string): Promise<FileInfo>
  /** 丟進垃圾桶，人可以在檔案庫復原。 */
  remove(ids: string | readonly string[]): Promise<void>
}

export type FilesState = {
  /** 第一次讀到之前是 null。 */
  data: { files: FileInfo[]; total: number } | null
  error: AinaError | null
  /** 馬上重讀。自己寫入後不用呼叫。 */
  refresh: () => void
}

/** 試算表的格子。寫入時 '=' 開頭的字串是公式，null 是清空。 */
export type SheetValue = string | number | boolean | null
export type SheetTab = {
  name: string
  rows: number
  columns: number
  /** 有內容的範圍，例如 'A1:D20'。整張空白時是 null。要加在最後面就寫到它的下一列，不能超過 rows。 */
  used: string | null
}

export type Me = {
  /** 用公開連結打開的訪客沒有帳號，id 和 name 都是 null。 */
  id: string | null
  name: string | null
  /** 預覽還沒上線的版本時是 true，這時只能讀。 */
  preview: boolean
  /** 這個人能不能寫資料和上傳檔案。false 時不要顯示那些按鈕。 */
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
  /** env.<連接名稱>.fetch：這個位址還不能連。版本還沒上線過，或擁有者關掉了。 */
  | 'not_agreed'
  /** env.<連接名稱>.fetch：貼金鑰的人選了只能讀取，所以不能送出這個寫入。 */
  | 'read_only_key'
  /** env.<連接名稱>.fetch：內網位址，管理員還沒開放。 */
  | 'address_not_opened'
  /** env.<連接名稱>.fetch：這個人還沒貼金鑰或選項目，或現在不能用。 */
  | 'not_connected'
  /** env.<連接名稱>.fetch：方法、路徑、標頭或內容不能送出，例如替身放錯地方。 */
  | 'bad_request'
  /** env.<連接名稱>.fetch：內文裡用了這個連接的 fields 沒有寫的欄位，什麼都沒送出。 */
  | 'field_not_declared'
  /** env.<連接名稱>.fetch：這是 AI 夥伴的分頁，現在由人接手或暫停。交還之後再試。 */
  | 'held'
  | (string & {})
/** message 是可以直接顯示給人看的中文。 */
export interface AinaError extends Error {
  readonly code: ErrorCode
  readonly issues: { path: string; message: string }[]
}

export type RowsState = {
  /** 第一次讀到之前是 null。 */
  data: QueryResult | null
  error: AinaError | null
  /** 馬上重讀。自己寫入後不用呼叫。 */
  refresh: () => void
}

export type MapState = {
  state: 'preparing' | 'ready' | 'failed'
  /** 0 到 1。還不知道時沒有。 */
  progress?: number
  /** 失敗的原因，可以直接顯示。 */
  message?: string
}
export type WhenMapOptions = { onProgress?: (progress: number) => void; signal?: AbortSignal }

export interface Sdk {
  me(): Promise<Me>
  database(id: NodeId): Database
  /** 關聯或檔案格子裡的每一筆，順序不變。沒有值時是空陣列。 */
  links(value: CellValue | undefined): Link[]
  /** 新的列編號，給 RowWrite 的 create 用。 */
  newRowId(): string
  /**
   * 對宣告過的資料庫下 SELECT，好幾張表可以 JOIN。表名用 tables() 的 sql，好幾個資料庫有同名的表時寫 "資料庫"."表"。
   * 每列的編號在 _row_id。關聯欄位是對方 _row_id 的 JSON 陣列，用 json_each 接。
   */
  sql(query: string): Promise<{ columns: string[]; rows: (string | number | null)[][]; total: number; more: boolean }>
  readDoc(id: NodeId): Promise<{ title: string; markdown: string }>
  /**
   * 在 Aina 打開一份內文讓人讀和寫，按上一頁回到 APP。只能開宣告過的資料庫裡的內文，其他的 id 不會有任何反應。
   * 要在人按下按鈕時呼叫。用公開連結打開的訪客沒有內文。
   */
  openDoc(id: NodeId): void
  /** 一塊格子的值，range 例如 'A1:D20'。公式讀到的是算好的結果。 */
  readSheet(id: NodeId, tab: string, range: string): Promise<{ values: SheetValue[][] }>
  /** 有哪些工作表，各用到哪裡。 */
  sheetTabs(id: NodeId): Promise<SheetTab[]>
  /**
   * 寫入一塊格子。values 的列數和欄數要和 range 一樣。試算表要寫在 aina.json 的 write。
   * 讀取之後別人改過這些格子，或插入、刪除過列和欄，會丟出 code 是 conflict 的 AinaError，什麼都沒寫。這時重新讀取，再決定寫到哪裡。
   * 別人改的是不相干的格子，或這些格子是這個頁面自己寫的，就能一直寫下去。同時寫同一張試算表會自動排隊。
   */
  writeSheet(id: NodeId, tab: string, range: string, values: SheetValue[][]): Promise<void>
  /**
   * 這個 APP 自己的檔案：列出、上傳、改名、刪除。
   * 用公開連結打開的訪客只能列出，而且要擁有者同意過，不然是 not_found。
   */
  files: AppFiles
  /** 整個檔案庫，只能讀。aina.json 要有 "files": true。只要自己的檔案就用 files.list，不用宣告。 */
  listFiles(options?: ListOptions): Promise<{ files: FileInfo[]; total: number }>
  /**
   * 檔案的網址，可以直接放在 <img src>、<video src> 或 <a href>。可以給 FileInfo，也可以給檔案欄 links() 拆開的一筆。
   * 圖片、影片、聲音和 PDF 會直接顯示，其他的（包括 SVG 和 HTML）一律下載。網址會過期，要用時再呼叫，不要存起來。
   * 照片給 size：small 長邊最多 640（格子、清單），large 最多 2560（看大圖）。拿到的是轉正、不帶拍攝地點的 WebP，
   * iPhone 的 HEIC 也看得到。GIF、會動的圖、本來就很小和做不出來的給原檔。download 一律是原檔。
   */
  fileUrl(file: { id: string; version?: number }, options?: { download?: boolean; size?: 'small' | 'large' }): string
  /**
   * 呼叫這個 APP 自己的後端（apps/<名稱>/server/index.ts），回傳標準的 Response。path 是 /api/ 開頭的路徑，
   * 例如 api('/api/albums?page=2')。沒有 cookie；送給後端的標頭只留 accept、accept-language、content-type、range 和 if- 開頭的幾個，
   * 其他要傳的東西放在查詢字串或內容裡。內容最多 4 MB。
   * 回應帶 x-aina-error 標頭時是平台回的，不是你的後端：updated（APP 換版了，請人重新整理）、busy、timeout、
   * crashed、threw（後端丟出錯誤，預覽時訊息裡有原始碼的行號）、bad_response（狀態碼或標頭不能用，或後端自己壓縮了內容）、
   * bad_redirect（轉址到這個 APP 外面）、unavailable、not_found。
   * 內容是 { ok: false, error: { code, message } }，message 可以直接顯示。
   */
  api(path: string, init?: RequestInit): Promise<Response>
  /**
   * 後端某個 GET 路徑的網址，直接放進 <img src>、<video src> 或 <a href>，例如 apiUrl('/api/photos/1')。
   * 只能用在 GET 和 HEAD。網址會過期，要用時再呼叫，不要存起來。
   */
  apiUrl(path: string): string
  /**
   * aina.json 的 maps 裡那個名稱的地圖檔（.pmtiles）的網址。可以帶 Range 只讀一段，回應有 ETag；地圖換新時 ETag 會不同。
   * 還沒準備好時這個網址是 not_found（也會開始準備），所以先用 useMap 或 whenMap 等它好。網址會過期，每次讀之前重新呼叫，不要存起來。
   * 顯示地圖的寫法見 skill app-ui 的 maps.md。
   */
  mapUrl(name: string): string
  /**
   * 等到 maps 裡的那一塊可以讀。正在準備時每兩秒問一次，onProgress 拿到 0 到 1（下載開始後才有）。
   * 拿不到時丟出 AinaError，message 可以直接顯示。
   */
  whenMap(name: string, options?: WhenMapOptions): Promise<void>
  /** 任何一個節點有變、被刪除或還原，就呼叫一次。 */
  watch(ids: NodeId[], onChange: () => void): () => void
  /**
   * React hook：查一張表，資料有變時自動更新。只給編號就是資料庫的第一張表。
   * 這個頁面自己的寫入馬上顯示，被拒絕就退回去。同樣的查詢用在好幾個元件裡，只會問一次。
   */
  useRows(from: NodeId | { database: NodeId; table: string }, options?: QueryOptions): RowsState
  /** React hook：這個 APP 自己的檔案，有變時自動更新。改名和刪除馬上顯示。 */
  useFiles(options?: ListOptions): FilesState
  /** React hook：maps 裡的一塊準備好了沒。第一次問到之前是 preparing。失敗後不再問，重新整理頁面會再試。 */
  useMap(name: string): MapState
}

/**
 * 後端寫在 apps/<名稱>/server/index.ts，有這個檔案就有後端。寫法和 Cloudflare Workers 一樣：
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
 * 每個請求都當成第一次執行：全域變數和暫存檔隨時會消失，要留的寫進資料庫。回應之後還要做的事放進 ctx.waitUntil()。
 * 沒有網路，全域的 fetch 不能用。後端看到的路徑沒有 /app/<名稱>，一定是 /api/ 開頭。
 * 能寫的只有 os.tmpdir()（相對路徑也從這裡開始），64 MB、1 萬個檔案，滿了會得到 ENOSPC。/dev/shm、檔案鎖、fs.watch 和在 localhost 開伺服器都不能用。
 * 有些主機的後端沒有 /proc：讀不到 /proc/self，shell 不能用 <( ) 和 /dev/fd，process.memoryUsage().rss 是最高用量，不是現在的用量。
 * 啟動的 shell 裡打不開 /dev/stdin、/dev/stdout 和 /dev/stderr，用管線和 >&2 代替。
 * SQLite 要用預設的 journal 模式，WAL 打不開。啟動別的程式時，參數會被其他專案的指令看到，個人資料改用 stdin 傳。
 * console 的輸出可以用 get_app_logs 看，開發這個 APP 的人都看得到，不要印個人資料。
 * 只轉譯和打包，不做型別檢查。import '@aina/sdk' 只有型別、links 和 newRowId；要問 Aina 的事都用 env。
 * GET 和 HEAD 的請求只能讀資料，要寫入就用 POST、PUT、PATCH 或 DELETE。預覽版只能讀。
 * 回應不要自己壓縮：帶 content-encoding（identity 除外）的回應，前端會收到 502 bad_response。
 */
export type Backend = {
  fetch?(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response>
  scheduled?(controller: ScheduledController, env: Env, ctx: ExecutionContext): void | Promise<void>
}
export type ExecutionContext = {
  /** 回應結束或對方離開之後，還可以做最多 30 秒。 */
  waitUntil(work: Promise<unknown>): void
}
/** scheduledTime 是原本該執行的時間，毫秒。補跑時會比現在早。 */
export type ScheduledController = { readonly cron: string; readonly scheduledTime: number }
export type BackendTable = Omit<Table, 'watch'>
export type BackendDatabase = BackendTable & {
  table(name: string): BackendTable
  tables(): Promise<TableInfo[]>
  writeTables(writes: (TableWrite & { table: string })[], options?: WriteOptions): Promise<{ rowIds: string[] }[]>
}
/** 和前端 SDK 同名的函式做同一件事。權限是打開 APP 的那個人，範圍是 aina.json 宣告的節點。 */
export type BackendData = {
  me(): Promise<Me>
  database(id: NodeId): BackendDatabase
  sql: Sdk['sql']
  readDoc: Sdk['readDoc']
  readSheet: Sdk['readSheet']
  sheetTabs: Sdk['sheetTabs']
  writeSheet: Sdk['writeSheet']
  /** aina.json 要有 "files": true。 */
  listFiles: Sdk['listFiles']
  /**
   * 檔案庫裡一個檔案的內容，一塊一塊傳的 Response，帶 content-type 和 content-length。給的東西和 fileUrl 一樣：FileInfo 或
   * links() 拆開的一筆，沒有 version 就是目前的版本。讀得到的範圍也和 fileUrl 一樣：APP 自己的資料夾，aina.json 有
   * "files": true 時是整個檔案庫。讀不到時丟出 not_found。GET 的請求和預覽版也能讀。
   * 整個讀進記憶體（arrayBuffer()）要算進後端的記憶體上限，大檔案邊讀邊處理。
   */
  readFile(file: { id: string; version?: number }): Promise<Response>
}
/**
 * aina.json 的 connect 裡宣告的一個外部網站。path 只寫路徑，金鑰由 Aina 加上，回應裡出現的金鑰和隱藏欄位的內容會換成 *。
 * 用金鑰或密碼管理器的項目時，帶 Range 的分段回應只收影片、聲音和圖片（SVG 除外），文字要是 UTF-8 這類和 ASCII 相容的編碼。
 */
export type Connection = {
  fetch(path: string, init?: RequestInit): Promise<Response>
  /**
   * 只有 aina.json 寫了 login 的連接用得到。讀到的是替身，不是真的帳號；Aina 送出前才在內文換成真的。
   * 只能放進 application/json、application/x-www-form-urlencoded 和 multipart/form-data 的內文。
   * 放進路徑、標頭或其他類型的內文，fetch 會丟出 bad_request。每次執行的替身都不同，存起來或給畫面都沒用。
   */
  readonly username: string
  /** 密碼的替身，規則和 username 相同。 */
  readonly password: string
  /**
   * 別的欄位的替身，規則和 username 相同。name 是欄位的名稱，例如 field('身分證字號')；field('username') 就是 username。
   * 用到的欄位都要寫在這個連接的 fields，沒寫的放進內文，fetch 會丟出 field_not_declared。
   * 不寫 fields 是 ["username", "password"]，只要密碼的網站寫 ["password"]。
   */
  field(name: string): string
}
/** env.<連接名稱> 就是那個 Connection。 */
export type Env = BackendData & { readonly [connection: string]: Connection }
