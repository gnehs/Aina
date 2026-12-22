/**
 * What an app can do, as types with no imports: this file is also the declaration file each repo gets
 * (server/src/apps/template.ts), so it must read on its own. index.ts implements `Sdk`, and compiles
 * only while the server's actions still take and return what is written here.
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
  cells: { [column: string]: CellValue | undefined }
  /** 別的資料庫連過來的欄位，一格最多給 20 個名稱。超過時這裡是那一格的總數，全部的列到那個資料庫查。 */
  totals?: { [column: string]: number }
}
export type ColumnInfo = {
  name: string
  type: ColumnType
  options?: string[]
  /** 關聯欄位連到的資料庫。null 是已刪除，或 aina.json 沒有宣告它，這時格子裡什麼都沒有。 */
  database?: { nodeId: NodeId; title: string } | null
  /** 別的資料庫連過來的，只能讀。要改就改那個資料庫的 writeTo 欄位。 */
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
  title: string
  columns: ColumnInfo[]
  rows: Row[]
  /** 符合條件的總列數，可能比 rows 多。 */
  total: number
}

export type RowWrite = {
  /** 有 rowId 是改那一列，沒有是新增一列。 */
  rowId?: string
  cells: Cells
}
export type Database = {
  query(options?: QueryOptions): Promise<QueryResult>
  /** 新增一列，回傳它的 rowId。 */
  insert(cells: Cells): Promise<string>
  /** 只改有寫到的欄位。讀取之後別人改過同一列時會丟出 code 是 conflict 的 AinaError。 */
  update(rowId: string, cells: Cells): Promise<void>
  remove(rowId: string): Promise<void>
  /** 一次寫很多列，全部成功或全部不寫。 */
  write(change: { rows?: RowWrite[]; deletes?: string[]; addOptions?: boolean }): Promise<void>
  /** 先查一次，之後資料有變就再查。回傳停止的函式。 */
  watch(options: QueryOptions, onChange: (result: QueryResult) => void, onError?: (e: AinaError) => void): () => void
}

export type FileInfo = {
  id: string
  name: string
  folder: string
  tags: string[]
  size: number
  mime: string
  version: number
  updatedAt: string
}

export type Me = {
  id: string
  name: string
  /** 預覽還沒上線的版本時是 true，這時只能讀。 */
  preview: boolean
  /** 這個人在這個專案能不能寫資料。 */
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
  refresh: () => void
}

export interface Sdk {
  me(): Promise<Me>
  database(id: NodeId): Database
  /** 關聯或檔案格子裡的每一筆，順序不變。沒有值時是空陣列。 */
  links(value: CellValue | undefined): Link[]
  /** 對宣告過的資料庫下 SELECT。表名是資料庫的標題或編號，每列的編號在 _row_id。關聯欄位是編號的 JSON 陣列，用 json_each 接。 */
  sql(query: string): Promise<{ columns: string[]; rows: (string | number | null)[][]; total: number; more: boolean }>
  readDoc(id: NodeId): Promise<{ title: string; markdown: string }>
  readSheet(id: NodeId, tab: string, range: string): Promise<{ values: (string | number | boolean | null)[][] }>
  /** aina.json 要有 "files": true。 */
  listFiles(options?: {
    folder?: string
    query?: string
    limit?: number
    offset?: number
  }): Promise<{ files: FileInfo[]; total: number }>
  /** 可以直接放在 <img src> 或 <a href>。 */
  fileUrl(file: Pick<FileInfo, 'id' | 'version'>, options?: { download?: boolean }): string
  /** 任何一個節點有變、被刪除或還原，就呼叫一次。 */
  watch(ids: NodeId[], onChange: () => void): () => void
  /** React hook：查一個資料庫，資料有變時自動更新。 */
  useRows(id: NodeId, options?: QueryOptions): RowsState
}
