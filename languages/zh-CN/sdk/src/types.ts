/**
 * What an app can do, as types with no imports: this file is also the declaration file each repo gets
 * (server/src/apps/template.ts), so it must read on its own. index.ts implements `Sdk`, and compiles
 * only while the server's actions still take and return what is written here.
 *
 * 连到别的网站不用 SDK：写一般的 `<a href>`，Aina 问过人才打开（AGENTS.md“外部链接”）。
 */

/** 节点编号，例如 nd_01J…。要先写进 aina.json 才读得到。 */
export type NodeId = string

export type ColumnType = 'text' | 'number' | 'date' | 'bool' | 'select' | 'multi' | 'url' | 'relation' | 'file'
/**
 * 日期是 2026-04-01 或 2026-04-01T09:30。选项用名称，不是编号。
 * 关联和文件读到的是“名称 (编号)”的数组，用 links() 拆开；写入时给编号或名称，重名就要给编号。
 */
export type CellValue = string | number | boolean | string[]
/** 写入时的值。null 是清空。 */
export type Cells = { [column: string]: CellValue | null }
/** 没有值的字段不会出现在 cells 里。 */
export type Row = {
  rowId: string
  /** 这一行的正文（一份文档）。还没有正文的行没有这一项。用 readDoc 读、openDoc 打开。 */
  docId?: NodeId
  cells: { [column: string]: CellValue | undefined }
  /** 别的表连过来的字段，一格最多给 20 个名称。超过时这里是那一格的总数，全部的行，到那张表查。 */
  totals?: { [column: string]: number }
}
export type ColumnInfo = {
  name: string
  type: ColumnType
  options?: string[]
  /** 人在 Aina 按“添加数据”时必填。APP 写入时不会挡，要自己在表单里检查。 */
  required?: boolean
  /**
   * 关联字段连到哪张表：database(nodeId).table(tableId)。
   * null 是那张表已删除，或 aina.json 没有声明它的数据库，这时格子里什么都没有。
   */
  database?: { nodeId: NodeId; title: string; table: string; tableId: string } | null
  /** 别的表连过来的，只能读。要改就改那张表的 writeTo 字段。 */
  readOnly?: boolean
  writeTo?: string
}

/** 关联或文件格子里的一条。id 是那一行或那个文件的编号。 */
export type Link = { id: string; name: string }

export type FilterOp = 'eq' | 'neq' | 'contains' | 'not_contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'empty' | 'not_empty'

export type QueryOptions = {
  filter?: { column: string; op: FilterOp; value?: CellValue }[]
  /** 条件要全部符合（默认）还是符合其中一个。 */
  match?: 'all' | 'any'
  sort?: { column: string; direction?: 'asc' | 'desc' }[]
  /** 只要这些字段。 */
  columns?: string[]
  rowIds?: string[]
  /** 最多 500，默认 100。 */
  limit?: number
  offset?: number
}
export type QueryResult = {
  /** 数据库的标题。 */
  title: string
  /** 数据表的名称。 */
  table: string
  columns: ColumnInfo[]
  rows: Row[]
  /** 符合条件的总行数，可能比 rows 多。 */
  total: number
}

export type RowWrite = {
  /** 有 rowId 是改那一行，没有是添加一行。 */
  rowId?: string
  /** 用自己给的 rowId 添加（newRowId()），同一次写入的其他行才能关联到它。 */
  create?: boolean
  cells: Cells
}
export type TableWrite = {
  rows?: RowWrite[]
  /** 要删除的 rowId。 */
  deletes?: string[]
}
export type WriteOptions = {
  /** 单选、多选写了没有的选项时顺便添加。不加就会退回。 */
  addOptions?: boolean
}

/** 数据库里的一张数据表。 */
export type Table = {
  query(options?: QueryOptions): Promise<QueryResult>
  /**
   * 替一行开一份正文，返回它的 docId。markdown 是开头的内容。一行只有一份，已经有的会丢出 not_allowed：
   * 先看那一行的 docId，没有才开。要在 aina.json 把这个数据库写在 write。开了之后 APP 只能读，不能改。
   */
  addDoc(rowId: string, markdown?: string): Promise<NodeId>
  /** 添加一行，返回它的 rowId。 */
  insert(cells: Cells): Promise<string>
  /**
   * 只改有写到的字段。这个 APP 最后一次读取之后，别人改过同一行就会丢出 code 是 conflict 的 AinaError，
   * 什么都不写。重新 query 再决定要写什么，或改用 change。
   */
  update(rowId: string, cells: Cells): Promise<void>
  /**
   * 按现在的值来改：读那一行，把 cells 交给 edit，写入它返回的字段（null 是不改）。
   * 中间有人改过就重读再算一次，最多三次。加一、换状态、从列表拿掉一项都用这个。edit 可能被调用好几次。
   */
  change(rowId: string, edit: (cells: Row['cells']) => Cells | null): Promise<void>
  remove(rowId: string): Promise<void>
  /** 一次写很多行，全部成功或全部不写。rowIds 照 rows 的顺序。 */
  write(change: TableWrite & WriteOptions): Promise<{ rowIds: string[] }>
  /** 先查一次，之后数据有变就再查。返回停止的函数。 */
  watch(options: QueryOptions, onChange: (result: QueryResult) => void, onError?: (e: AinaError) => void): () => void
}

/** 一张表有什么，不含内容。字段的详细说明看 query 返回的 columns。 */
export type TableInfo = {
  id: string
  name: string
  /** 在 sql() 里要写的名称，引号也包括在内。 */
  sql: string
  rows: number
  columns: { name: string; type: ColumnType; options?: string[]; required?: boolean }[]
}

/**
 * 一个数据库有一张或很多张数据表。直接用它的 query、insert 这些方法，是用创建数据库时的第一张表；
 * 其他表用 table('表名')。不确定有几张表时一律用 table。
 */
export type Database = Table & {
  /** 用名称或编号（tbl_…）。名称可能被人改掉，编号不会。 */
  table(name: string): Table
  /** 照标签页的顺序。 */
  tables(): Promise<TableInfo[]>
  /** 一次写好几张表，照顺序写，全部成功或全部不写。返回的顺序和 writes 一样。 */
  writeTables(writes: (TableWrite & { table: string })[], options?: WriteOptions): Promise<{ rowIds: string[] }[]>
}

export type FileInfo = {
  /** 写进数据库的文件列就用它，例如 { 照片: [file.id] }。 */
  id: string
  name: string
  /** 子文件夹，用 / 分隔，空字符串是最外层。files 的从这个 APP 的文件夹算起，listFiles 的从文件库最上层算起。 */
  folder: string
  tags: string[]
  size: number
  mime: string
  version: number
  updatedAt: string
}

export type ListOptions = {
  /** 只看这个文件夹和它里面的。 */
  folder?: string
  /** 比对文件名和标签。 */
  query?: string
  /** 最多 1000，默认 200。 */
  limit?: number
  offset?: number
}

export type UploadOptions = {
  /** 放进哪个子文件夹，例如 '照片/2026'。不用先创建。不给就放在最外层。 */
  folder?: string
  /** 存成什么文件名。不给就用文件原本的名称。 */
  name?: string
  /** 同名时存成新版本。不给或 false 时两个都留着，后来的叫“名称 (2)”，以返回的 name 为准。 */
  replace?: boolean
  /** 传了多少字节，可以直接放进 <progress value max>。 */
  onProgress?: (sent: number, total: number) => void
  /** 取消：controller.abort() 之后，upload 会丢出 name 是 AbortError 的错误。 */
  signal?: AbortSignal
}

/**
 * 这个 APP 在文件库里自己的文件夹。不用在 aina.json 声明，第一次上传时自动创建，人在文件库里看得到也能管理。
 * 看不到、也改不了别的 APP 和文件库其他地方的文件。
 */
export interface AppFiles {
  list(options?: ListOptions): Promise<{ files: FileInfo[]; total: number }>
  /**
   * 上传一个文件，全部存好才返回。大文件会自动分段，断线会自动接着传。可以用 Promise.all 一次传很多个，SDK 会排队。
   * 自己生成的内容用 new Blob([文字])，这时一定要给 name。
   */
  upload(file: File, options?: UploadOptions): Promise<FileInfo>
  upload(content: Blob, options: UploadOptions & { name: string }): Promise<FileInfo>
  rename(id: string, name: string): Promise<FileInfo>
  /** 丢进垃圾桶，人可以在文件库恢复。 */
  remove(ids: string | readonly string[]): Promise<void>
}

export type FilesState = {
  /** 第一次读到之前是 null。 */
  data: { files: FileInfo[]; total: number } | null
  error: AinaError | null
  /** 马上重读。自己写入后不用调用。 */
  refresh: () => void
}

/** 电子表格的格子。写入时 '=' 开头的字符串是公式，null 是清空。 */
export type SheetValue = string | number | boolean | null
export type SheetTab = {
  name: string
  rows: number
  columns: number
  /** 有内容的范围，例如 'A1:D20'。整张空白时是 null。要加在最后面就写到它的下一行，不能超过 rows。 */
  used: string | null
}

export type Me = {
  /** 用公开链接打开的访客没有账号，id 和 name 都是 null。 */
  id: string | null
  name: string | null
  /** 预览还没上线的版本时是 true，这时只能读。 */
  preview: boolean
  /** 这个人能不能写数据和上传文件。false 时不要显示那些按钮。 */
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
  /** env.<连接名称>.fetch：这个地址还不能连。版本还没上线过，或所有者关掉了。 */
  | 'not_agreed'
  /** env.<连接名称>.fetch：贴密钥的人选了只能读取，所以不能送出这个写入。 */
  | 'read_only_key'
  /** env.<连接名称>.fetch：内网地址，管理员还没开放。 */
  | 'address_not_opened'
  /** env.<连接名称>.fetch：这个人还没贴密钥或选条目，或现在不能用。 */
  | 'not_connected'
  /** env.<连接名称>.fetch：方法、路径、标头或内容不能送出，例如替身放错地方。 */
  | 'bad_request'
  /** env.<连接名称>.fetch：正文里用了这个连接的 fields 没有写的字段，什么都没送出。 */
  | 'field_not_declared'
  /** env.<连接名称>.fetch：这是 AI 伙伴的标签页，现在由人接手或暂停。交还之后再试。 */
  | 'held'
  | (string & {})
/** message 是可以直接显示给人看的中文。 */
export interface AinaError extends Error {
  readonly code: ErrorCode
  readonly issues: { path: string; message: string }[]
}

export type RowsState = {
  /** 第一次读到之前是 null。 */
  data: QueryResult | null
  error: AinaError | null
  /** 马上重读。自己写入后不用调用。 */
  refresh: () => void
}

export type MapState = {
  state: 'preparing' | 'ready' | 'failed'
  /** 0 到 1。还不知道时没有。 */
  progress?: number
  /** 失败的原因，可以直接显示。 */
  message?: string
}
export type WhenMapOptions = { onProgress?: (progress: number) => void; signal?: AbortSignal }

export interface Sdk {
  me(): Promise<Me>
  database(id: NodeId): Database
  /** 关联或文件格子里的每一条，顺序不变。没有值时是空数组。 */
  links(value: CellValue | undefined): Link[]
  /** 新的行编号，给 RowWrite 的 create 用。 */
  newRowId(): string
  /**
   * 对声明过的数据库下 SELECT，好几张表可以 JOIN。表名用 tables() 的 sql，好几个数据库有同名的表时写 "数据库"."表"。
   * 每行的编号在 _row_id。关联字段是对方 _row_id 的 JSON 数组，用 json_each 接。
   */
  sql(query: string): Promise<{ columns: string[]; rows: (string | number | null)[][]; total: number; more: boolean }>
  readDoc(id: NodeId): Promise<{ title: string; markdown: string }>
  /**
   * 在 Aina 打开一份正文让人读和写，按上一页回到 APP。只能开声明过的数据库里的正文，其他的 id 不会有任何反应。
   * 要在人按下按钮时调用。用公开链接打开的访客没有正文。
   */
  openDoc(id: NodeId): void
  /** 一块格子的值，range 例如 'A1:D20'。公式读到的是算好的结果。 */
  readSheet(id: NodeId, tab: string, range: string): Promise<{ values: SheetValue[][] }>
  /** 有哪些工作表，各用到哪里。 */
  sheetTabs(id: NodeId): Promise<SheetTab[]>
  /**
   * 写入一块格子。values 的行数和列数要和 range 一样。电子表格要写在 aina.json 的 write。
   * 读取之后别人改过这些格子，或插入、删除过行和列，会丢出 code 是 conflict 的 AinaError，什么都没写。这时重新读取，再决定写到哪里。
   * 别人改的是不相干的格子，或这些格子是这个页面自己写的，就能一直写下去。同时写同一张电子表格会自动排队。
   */
  writeSheet(id: NodeId, tab: string, range: string, values: SheetValue[][]): Promise<void>
  /**
   * 这个 APP 自己的文件：列出、上传、改名、删除。
   * 用公开链接打开的访客只能列出，而且要所有者同意过，不然是 not_found。
   */
  files: AppFiles
  /** 整个文件库，只能读。aina.json 要有 "files": true。只要自己的文件就用 files.list，不用声明。 */
  listFiles(options?: ListOptions): Promise<{ files: FileInfo[]; total: number }>
  /**
   * 文件的网址，可以直接放在 <img src>、<video src> 或 <a href>。可以给 FileInfo，也可以给文件列 links() 拆开的一条。
   * 图片、视频、声音和 PDF 会直接显示，其他的（包括 SVG 和 HTML）一律下载。网址会过期，要用时再调用，不要存起来。
   * 照片给 size：small 长边最多 640（格子、列表），large 最多 2560（看大图）。拿到的是转正、不带拍摄地点的 WebP，
   * iPhone 的 HEIC 也看得到。GIF、会动的图、本来就很小和做不出来的给原文件。download 一律是原文件。
   */
  fileUrl(file: { id: string; version?: number }, options?: { download?: boolean; size?: 'small' | 'large' }): string
  /**
   * 调用这个 APP 自己的后端（apps/<名称>/server/index.ts），返回标准的 Response。path 是 /api/ 开头的路径，
   * 例如 api('/api/albums?page=2')。没有 cookie；送给后端的标头只留 accept、accept-language、content-type、range 和 if- 开头的几个，
   * 其他要传的东西放在查询字符串或内容里。内容最多 4 MB。
   * 响应带 x-aina-error 标头时是平台回的，不是你的后端：updated（APP 换版了，请人刷新）、busy、timeout、
   * crashed、threw（后端丢出错误，预览时消息里有源代码的行号）、bad_response（状态码或标头不能用，或后端自己压缩了内容）、
   * bad_redirect（重定向到这个 APP 外面）、unavailable、not_found。
   * 内容是 { ok: false, error: { code, message } }，message 可以直接显示。
   */
  api(path: string, init?: RequestInit): Promise<Response>
  /**
   * 后端某个 GET 路径的网址，直接放进 <img src>、<video src> 或 <a href>，例如 apiUrl('/api/photos/1')。
   * 只能用在 GET 和 HEAD。网址会过期，要用时再调用，不要存起来。
   */
  apiUrl(path: string): string
  /**
   * aina.json 的 maps 里那个名称的地图文件（.pmtiles）的网址。可以带 Range 只读一段，响应有 ETag；地图换新时 ETag 会不同。
   * 还没准备好时这个网址是 not_found（也会开始准备），所以先用 useMap 或 whenMap 等它好。网址会过期，每次读之前重新调用，不要存起来。
   * 显示地图的写法见 skill app-ui 的 maps.md。
   */
  mapUrl(name: string): string
  /**
   * 等到 maps 里的那一块可以读。正在准备时每两秒问一次，onProgress 拿到 0 到 1（下载开始后才有）。
   * 拿不到时丢出 AinaError，message 可以直接显示。
   */
  whenMap(name: string, options?: WhenMapOptions): Promise<void>
  /** 任何一个节点有变、被删除或还原，就调用一次。 */
  watch(ids: NodeId[], onChange: () => void): () => void
  /**
   * React hook：查一张表，数据有变时自动更新。只给编号就是数据库的第一张表。
   * 这个页面自己的写入马上显示，被拒绝就退回去。同样的查询用在好几个组件里，只会问一次。
   */
  useRows(from: NodeId | { database: NodeId; table: string }, options?: QueryOptions): RowsState
  /** React hook：这个 APP 自己的文件，有变时自动更新。改名和删除马上显示。 */
  useFiles(options?: ListOptions): FilesState
  /** React hook：maps 里的一块准备好了没。第一次问到之前是 preparing。失败后不再问，刷新页面会再试。 */
  useMap(name: string): MapState
}

/**
 * 后端写在 apps/<名称>/server/index.ts，有这个文件就有后端。写法和 Cloudflare Workers 一样：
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
 * 每个请求都当成第一次运行：全局变量和临时文件随时会消失，要留的写进数据库。响应之后还要做的事放进 ctx.waitUntil()。
 * 没有网络，全局的 fetch 不能用。后端看到的路径没有 /app/<名称>，一定是 /api/ 开头。
 * 能写的只有 os.tmpdir()（相对路径也从这里开始），64 MB、1 万个文件，满了会得到 ENOSPC。/dev/shm、文件锁、fs.watch 和在 localhost 开服务器都不能用。
 * 有些主机的后端没有 /proc：读不到 /proc/self，shell 不能用 <( ) 和 /dev/fd，process.memoryUsage().rss 是最高用量，不是现在的用量。
 * 启动的 shell 里打不开 /dev/stdin、/dev/stdout 和 /dev/stderr，用管线和 >&2 代替。
 * SQLite 要用默认的 journal 模式，WAL 打不开。启动别的程序时，参数会被其他项目的命令看到，个人资料改用 stdin 传。
 * console 的输出可以用 get_app_logs 看，开发这个 APP 的人都看得到，不要印个人资料。
 * 只转译和打包，不做类型检查。import '@aina/sdk' 只有类型、links 和 newRowId；要问 Aina 的事都用 env。
 * GET 和 HEAD 的请求只能读数据，要写入就用 POST、PUT、PATCH 或 DELETE。预览版只能读。
 * 响应不要自己压缩：带 content-encoding（identity 除外）的响应，前端会收到 502 bad_response。
 */
export type Backend = {
  fetch?(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response>
  scheduled?(controller: ScheduledController, env: Env, ctx: ExecutionContext): void | Promise<void>
}
export type ExecutionContext = {
  /** 响应结束或对方离开之后，还可以做最多 30 秒。 */
  waitUntil(work: Promise<unknown>): void
}
/** scheduledTime 是原本该运行的时间，毫秒。补跑时会比现在早。 */
export type ScheduledController = { readonly cron: string; readonly scheduledTime: number }
export type BackendTable = Omit<Table, 'watch'>
export type BackendDatabase = BackendTable & {
  table(name: string): BackendTable
  tables(): Promise<TableInfo[]>
  writeTables(writes: (TableWrite & { table: string })[], options?: WriteOptions): Promise<{ rowIds: string[] }[]>
}
/** 和前端 SDK 同名的函数做同一件事。权限是打开 APP 的那个人，范围是 aina.json 声明的节点。 */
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
   * 文件库里一个文件的内容，一块一块传的 Response，带 content-type 和 content-length。给的东西和 fileUrl 一样：FileInfo 或
   * links() 拆开的一条，没有 version 就是目前的版本。读得到的范围也和 fileUrl 一样：APP 自己的文件夹，aina.json 有
   * "files": true 时是整个文件库。读不到时丢出 not_found。GET 的请求和预览版也能读。
   * 整个读进内存（arrayBuffer()）要算进后端的内存上限，大文件边读边处理。
   */
  readFile(file: { id: string; version?: number }): Promise<Response>
}
/**
 * aina.json 的 connect 里声明的一个外部网站。path 只写路径，密钥由 Aina 加上，响应里出现的密钥和隐藏字段的内容会换成 *。
 * 用密钥或密码管理器的条目时，带 Range 的分段响应只收视频、声音和图片（SVG 除外），文字要是 UTF-8 这类和 ASCII 兼容的编码。
 */
export type Connection = {
  fetch(path: string, init?: RequestInit): Promise<Response>
  /**
   * 只有 aina.json 写了 login 的连接用得到。读到的是替身，不是真的账号；Aina 送出前才在正文换成真的。
   * 只能放进 application/json、application/x-www-form-urlencoded 和 multipart/form-data 的正文。
   * 放进路径、标头或其他类型的正文，fetch 会丢出 bad_request。每次运行的替身都不同，存起来或给画面都没用。
   */
  readonly username: string
  /** 密码的替身，规则和 username 相同。 */
  readonly password: string
  /**
   * 别的字段的替身，规则和 username 相同。name 是字段的名称，例如 field('身份证字号')；field('username') 就是 username。
   * 用到的字段都要写在这个连接的 fields，没写的放进正文，fetch 会丢出 field_not_declared。
   * 不写 fields 是 ["username", "password"]，只要密码的网站写 ["password"]。
   */
  field(name: string): string
}
/** env.<连接名称> 就是那个 Connection。 */
export type Env = BackendData & { readonly [connection: string]: Connection }
