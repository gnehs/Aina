/**
 * What an app can do, as types with no imports: this file is also the declaration file each repo gets
 * (server/src/apps/template.ts), so it must read on its own. index.ts implements `Sdk`, and compiles
 * only while the server's actions still take and return what is written here.
 *
 * You don’t need the SDK to link to another site. Write a plain `<a href>`, and Aina asks the person before it
 * opens (“External links” in AGENTS.md).
 */

/** A node’s id, such as nd_01J…. An app can only read a node that is declared in aina.json. */
export type NodeId = string

export type ColumnType = 'text' | 'number' | 'date' | 'bool' | 'select' | 'multi' | 'url' | 'relation' | 'file'
/**
 * Dates are 2026-04-01 or 2026-04-01T09:30. Options are written by name, not by id.
 * Relations and files are read as an array of “name (id)”. Take them apart with links(). To write them, give the id
 * or the name. If several have the same name, you have to give the id.
 */
export type CellValue = string | number | boolean | string[]
/** Values to write. null clears the cell. */
export type Cells = { [column: string]: CellValue | null }
/** A column without a value isn’t in cells. */
export type Row = {
  rowId: string
  /** The document of this row. A row without one does not have this. Read it with readDoc, show it with openDoc. */
  docId?: NodeId
  cells: { [column: string]: CellValue | undefined }
  /**
   * Only for columns that show links from another table. A cell has at most 20 names. When there are more, this is the
   * total for that cell. To get all the rows, query that table.
   */
  totals?: { [column: string]: number }
}
export type ColumnInfo = {
  name: string
  type: ColumnType
  options?: string[]
  /** People have to fill it in when they add a row in Aina. Writes from an app aren’t held to it, so check it in your own form. */
  required?: boolean
  /**
   * The table a relation column links to: database(nodeId).table(tableId).
   * null means that table was deleted, or its database isn’t declared in aina.json. The cells are then empty.
   */
  database?: { nodeId: NodeId; title: string; table: string; tableId: string } | null
  /**
   * This column shows links from another table and is read-only. To change them, change the column named in writeTo, in
   * that table.
   */
  readOnly?: boolean
  writeTo?: string
}

/** One item in a relation or file cell. id is the id of that row or file. */
export type Link = { id: string; name: string }

export type FilterOp = 'eq' | 'neq' | 'contains' | 'not_contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'empty' | 'not_empty'

export type QueryOptions = {
  filter?: { column: string; op: FilterOp; value?: CellValue }[]
  /** Whether a row has to match all conditions (default) or any of them. */
  match?: 'all' | 'any'
  sort?: { column: string; direction?: 'asc' | 'desc' }[]
  /** Only return these columns. */
  columns?: string[]
  rowIds?: string[]
  /** At most 500. The default is 100. */
  limit?: number
  offset?: number
}
export type QueryResult = {
  /** The database’s title. */
  title: string
  /** The table’s name. */
  table: string
  columns: ColumnInfo[]
  rows: Row[]
  /** How many rows match the conditions. This can be more than the number of rows returned. */
  total: number
}

export type RowWrite = {
  /** With rowId, that row is changed. Without it, a row is added. */
  rowId?: string
  /** Adds a row with a rowId you made with newRowId(). Other rows in the same write can then link to it. */
  create?: boolean
  cells: Cells
}
export type TableWrite = {
  rows?: RowWrite[]
  /** The rowIds of the rows to delete. */
  deletes?: string[]
}
export type WriteOptions = {
  /**
   * Adds options that don’t exist yet when you write them to a select or multi-select column. Without this, the write is
   * refused.
   */
  addOptions?: boolean
}

/** One table in a database. */
export type Table = {
  query(options?: QueryOptions): Promise<QueryResult>
  /**
   * Gives a row a document of its own and returns its docId. markdown is what it starts with. A row has only one,
   * and asking again throws not_allowed: look at the row's docId first. The database has to be under write in
   * aina.json. After that the app can only read it, not change it.
   */
  addDoc(rowId: string, markdown?: string): Promise<NodeId>
  /** Adds a row and returns its rowId. */
  insert(cells: Cells): Promise<string>
  /**
   * Changes only the columns you include. If someone else changed the same row after this app last read it, this throws
   * an AinaError whose code is conflict and writes nothing. Call query again and decide what to write, or use change.
   */
  update(rowId: string, cells: Cells): Promise<void>
  /**
   * Changes a row based on its current values: reads the row, passes its cells to edit, and writes the columns edit
   * returns (null means no change). If someone changes the row in between, it reads the row and calls edit again, up to
   * three times. Use this to add one, switch a status or remove an item from a list. edit may be called several times.
   */
  change(rowId: string, edit: (cells: Row['cells']) => Cells | null): Promise<void>
  remove(rowId: string): Promise<void>
  /** Writes many rows at once. Either all of them are written or none. rowIds are in the same order as rows. */
  write(change: TableWrite & WriteOptions): Promise<{ rowIds: string[] }>
  /** Queries once, then again each time the data changes. Returns a function that stops it. */
  watch(options: QueryOptions, onChange: (result: QueryResult) => void, onError?: (e: AinaError) => void): () => void
}

/** What a table has, without its contents. For more about each column, see columns in what query returns. */
export type TableInfo = {
  id: string
  name: string
  /** The name to write in sql(), including its quotes. */
  sql: string
  rows: number
  columns: { name: string; type: ColumnType; options?: string[]; required?: boolean }[]
}

/**
 * A database has one or more tables. Its own methods, such as query and insert, use the first table, the one made with
 * the database. For other tables, use table('Table name'). If you’re not sure how many tables there are, always use table.
 */
export type Database = Table & {
  /** Takes a name or an id (tbl_…). People can change the name, but the id stays the same. */
  table(name: string): Table
  /** In the order of their tabs. */
  tables(): Promise<TableInfo[]>
  /**
   * Writes several tables at once, in order. Either everything is written or nothing. Results are in the same order as
   * writes.
   */
  writeTables(writes: (TableWrite & { table: string })[], options?: WriteOptions): Promise<{ rowIds: string[] }[]>
}

export type FileInfo = {
  /** Write this to a file column of a database, such as { Photo: [file.id] }. */
  id: string
  name: string
  /**
   * Subfolder, separated by /. An empty string is the top level. In files, it starts from this app’s folder. In listFiles,
   * it starts from the top of Files.
   */
  folder: string
  tags: string[]
  size: number
  mime: string
  version: number
  updatedAt: string
}

export type ListOptions = {
  /** Only this folder and everything inside it. */
  folder?: string
  /** Searches file names and tags. */
  query?: string
  /** At most 1000. The default is 200. */
  limit?: number
  offset?: number
}

export type UploadOptions = {
  /**
   * The subfolder to put it in, such as 'photos/2026'. You don’t have to create it first. Without this, it goes to the
   * top level.
   */
  folder?: string
  /** The file name to save it as. Without this, the file keeps its own name. */
  name?: string
  /**
   * If there is a file with the same name, saves this as a new version of it. Without this or with false, both are kept and
   * the later one is called “name (2)”. The name that is returned is the real one.
   */
  replace?: boolean
  /** How many bytes have been sent. You can put these straight into <progress value max>. */
  onProgress?: (sent: number, total: number) => void
  /** To cancel, call controller.abort(). upload then throws an error whose name is AbortError. */
  signal?: AbortSignal
}

/**
 * This app’s own folder in Files. It doesn’t have to be declared in aina.json, and is created at the first upload.
 * People can see and manage it in Files. The app can’t see or change files of other apps or anywhere else in Files.
 */
export interface AppFiles {
  list(options?: ListOptions): Promise<{ files: FileInfo[]; total: number }>
  /**
   * Uploads one file, and returns only after all of it is stored. Large files are sent in parts, and after a lost
   * connection the upload goes on by itself. You can upload many at once with Promise.all, and the SDK queues them.
   * For content you make yourself, use new Blob([text]). You then have to give a name.
   */
  upload(file: File, options?: UploadOptions): Promise<FileInfo>
  upload(content: Blob, options: UploadOptions & { name: string }): Promise<FileInfo>
  rename(id: string, name: string): Promise<FileInfo>
  /** Moves files to Deleted files. People can restore them in Files. */
  remove(ids: string | readonly string[]): Promise<void>
}

export type FilesState = {
  /** null until the first read is done. */
  data: { files: FileInfo[]; total: number } | null
  error: AinaError | null
  /** Reads again now. Not needed after your own writes. */
  refresh: () => void
}

/** A cell in a spreadsheet. When you write, a string that starts with '=' is a formula, and null clears the cell. */
export type SheetValue = string | number | boolean | null
export type SheetTab = {
  name: string
  rows: number
  columns: number
  /**
   * The range that has contents, such as 'A1:D20'. null if the whole tab is empty. To add at the end, write to the row
   * right after it, but not past rows.
   */
  used: string | null
}

export type Me = {
  /** Visitors who open the app with its link have no account. Their id and name are both null. */
  id: string | null
  name: string | null
  /** true in a preview of a version that isn’t live yet. The app can then only read. */
  preview: boolean
  /** Whether this person can write data and upload files. When false, don’t show the buttons for that. */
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
  /**
   * env.<connection name>.fetch: this address can’t be connected to yet. This version has never been live, or the owner
   * turned the address off.
   */
  | 'not_agreed'
  /** env.<connection name>.fetch: the person who pasted the key chose “Only read”, so this write can’t be sent. */
  | 'read_only_key'
  /** env.<connection name>.fetch: this is an internal address, and an admin hasn’t allowed it yet. */
  | 'address_not_opened'
  /** env.<connection name>.fetch: this person hasn’t pasted a key or chosen an item yet, or it can’t be used right now. */
  | 'not_connected'
  /** env.<connection name>.fetch: the method, path, headers or body can’t be sent, for example a stand-in is where it can’t go. */
  | 'bad_request'
  /** env.<connection name>.fetch: the body uses a field that isn’t in this connection’s fields, so nothing was sent. */
  | 'field_not_declared'
  /**
   * env.<connection name>.fetch: this is an agent’s tab, and a person has taken it over or paused it. Try again after it’s
   * handed back.
   */
  | 'held'
  | (string & {})
/** message is written for people. You can show it as it is. */
export interface AinaError extends Error {
  readonly code: ErrorCode
  readonly issues: { path: string; message: string }[]
}

export type RowsState = {
  /** null until the first read is done. */
  data: QueryResult | null
  error: AinaError | null
  /** Reads again now. Not needed after your own writes. */
  refresh: () => void
}

export type MapState = {
  state: 'preparing' | 'ready' | 'failed'
  /** 0 to 1. Missing when it isn’t known yet. */
  progress?: number
  /** Why it failed. You can show it as it is. */
  message?: string
}
export type WhenMapOptions = { onProgress?: (progress: number) => void; signal?: AbortSignal }

export interface Sdk {
  me(): Promise<Me>
  database(id: NodeId): Database
  /** Every item in a relation or file cell, in the same order. An empty array if there is no value. */
  links(value: CellValue | undefined): Link[]
  /** A new row id, for create in RowWrite. */
  newRowId(): string
  /**
   * Runs a SELECT on the databases you declared. You can JOIN several tables. For table names, use sql from tables().
   * When several databases have a table with the same name, write "Database"."Table".
   * Each row’s id is in _row_id. A relation column is a JSON array of the other rows’ _row_id. Join it with json_each.
   */
  sql(query: string): Promise<{ columns: string[]; rows: (string | number | null)[][]; total: number; more: boolean }>
  readDoc(id: NodeId): Promise<{ title: string; markdown: string }>
  /**
   * Opens a row's document in Aina for the person to read and write; going back returns to the app. Only documents
   * of databases the app declared open, and any other id does nothing. Call it when the person presses something.
   * Visitors with a public link have no documents.
   */
  openDoc(id: NodeId): void
  /** The values of a block of cells. range is like 'A1:D20'. For formulas, you get the calculated results. */
  readSheet(id: NodeId, tab: string, range: string): Promise<{ values: SheetValue[][] }>
  /** Which tabs there are, and how far each one is used. */
  sheetTabs(id: NodeId): Promise<SheetTab[]>
  /**
   * Writes a block of cells. values has to have as many rows and columns as range. The spreadsheet has to be in write in
   * aina.json. If someone changed these cells after you read them, or inserted or deleted rows or columns, this throws an
   * AinaError whose code is conflict and writes nothing. Read again, then decide where to write.
   * You can keep writing if others only changed other cells, or if this page itself wrote these cells. Writes to the same
   * spreadsheet at the same time are queued automatically.
   */
  writeSheet(id: NodeId, tab: string, range: string, values: SheetValue[][]): Promise<void>
  /**
   * This app’s own files: list, upload, rename and delete.
   * Visitors who open the app with its link can only list them, and only if the owner allowed it. Otherwise they get
   * not_found.
   */
  files: AppFiles
  /**
   * Everything in Files, read-only. aina.json needs "files": true. For the app’s own files, use files.list, which doesn’t
   * have to be declared.
   */
  listFiles(options?: ListOptions): Promise<{ files: FileInfo[]; total: number }>
  /**
   * A file’s URL. You can put it straight into <img src>, <video src> or <a href>. Pass a FileInfo, or an item that links()
   * took from a file column. Images, video, audio and PDFs are shown. Everything else, including SVG and HTML, is always
   * downloaded. The URL expires, so call this each time you need it and don’t store the result.
   * For photos pass size: small is at most 640 on the long side (grids, lists), large at most 2560 (viewing one). You get
   * an upright WebP without the place it was taken, so an iPhone’s HEIC shows too. GIFs, moving pictures, ones already
   * small and ones that can’t be made come as they are. With download it is always the original.
   */
  fileUrl(file: { id: string; version?: number }, options?: { download?: boolean; size?: 'small' | 'large' }): string
  /**
   * Calls this app’s own backend (apps/<name>/server/index.ts) and returns a standard Response. path starts with /api/,
   * such as api('/api/albums?page=2'). There are no cookies. The only headers the backend gets are accept,
   * accept-language, content-type, range and a few that start with if-. Send anything else in the query string or the
   * body. The body can be at most 4 MB.
   * If the response has the header x-aina-error, it comes from Aina and not from your backend. Its values are
   * updated (the app has a new version, so ask the person to refresh the page), busy, timeout, crashed,
   * threw (the backend threw an error, and in a preview the message has the line number in the source),
   * bad_response (the status code or a header can’t be used, or the backend compressed the body itself),
   * bad_redirect (it redirected outside this app), unavailable and not_found.
   * The body is then { ok: false, error: { code, message } }, and you can show message as it is.
   */
  api(path: string, init?: RequestInit): Promise<Response>
  /**
   * The URL of a GET path of the backend. Put it straight into <img src>, <video src> or <a href>, such as
   * apiUrl('/api/photos/1'). It only works for GET and HEAD. The URL expires, so call this each time you need it and
   * don’t store the result.
   */
  apiUrl(path: string): string
  /**
   * The URL of the map file (.pmtiles) under that name in maps of aina.json. Send Range to read a part of it. Responses
   * carry an ETag, which differs once the map has been replaced. Before it is ready this URL is not_found (and it gets
   * prepared), so wait with useMap or whenMap first. The URL expires: call this again before each read, and don’t store
   * it. maps.md of the app-ui skill shows how to draw the map.
   */
  mapUrl(name: string): string
  /**
   * Waits until that map of maps can be read. While it is being prepared it asks every two seconds, and onProgress
   * gets 0 to 1 (once the download has started). It throws an AinaError when there is no map to be had, with a message
   * you can show as it is.
   */
  whenMap(name: string, options?: WhenMapOptions): Promise<void>
  /** Calls onChange each time any of these nodes is changed, deleted or restored. */
  watch(ids: NodeId[], onChange: () => void): () => void
  /**
   * React hook: queries a table and updates when the data changes. With only an id, it uses the database’s first table.
   * What this page writes shows at once and is taken back if it is refused. Components with the same query share one request.
   */
  useRows(from: NodeId | { database: NodeId; table: string }, options?: QueryOptions): RowsState
  /** React hook: this app’s own files. Updates when they change. Renaming and removing show at once. */
  useFiles(options?: ListOptions): FilesState
  /**
   * React hook: whether a map of maps is ready. It is preparing until the first answer. After a failure it stops
   * asking; reloading the page tries again.
   */
  useMap(name: string): MapState
}

/**
 * The backend is in apps/<name>/server/index.ts. An app has a backend if this file exists. Write it like a Cloudflare
 * Worker:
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
 * Treat every request as the first one: global variables and temporary files can disappear at any time. Write what you
 * need to keep to a database. Put work that goes on after the response in ctx.waitUntil().
 * There is no network, and the global fetch doesn’t work. The path the backend sees doesn’t include /app/<name>. It
 * always starts with /api/.
 * You can only write to os.tmpdir(), which is also where relative paths start. It holds 64 MB and 10,000 files. When it’s
 * full, you get ENOSPC. /dev/shm, file locks, fs.watch and servers on localhost don’t work.
 * On some hosts, the backend has no /proc: you can’t read /proc/self, the shell can’t use <( ) or /dev/fd, and
 * process.memoryUsage().rss is the highest memory use so far, not the current one.
 * In a shell you start, /dev/stdin, /dev/stdout and /dev/stderr can’t be opened. Use pipes and >&2 instead.
 * Use SQLite with its default journal mode. WAL can’t be opened. When you start another program, commands of other
 * projects can see its arguments, so pass personal data through stdin.
 * get_app_logs shows what console prints. Everyone who develops this app can see it, so don’t print personal data.
 * The code is only transpiled and bundled. Types aren’t checked. import '@aina/sdk' only has types, links and newRowId.
 * Use env for everything you ask Aina.
 * GET and HEAD requests can only read data. To write, use POST, PUT, PATCH or DELETE. A preview can only read.
 * Don’t compress responses yourself: for a response with content-encoding (other than identity), the frontend gets
 * 502 bad_response.
 */
export type Backend = {
  fetch?(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response>
  scheduled?(controller: ScheduledController, env: Env, ctx: ExecutionContext): void | Promise<void>
}
export type ExecutionContext = {
  /** Work can go on for at most 30 seconds after the response ends or the caller leaves. */
  waitUntil(work: Promise<unknown>): void
}
/** scheduledTime is when it should have run, in milliseconds. When a missed run is made up for, it’s earlier than now. */
export type ScheduledController = { readonly cron: string; readonly scheduledTime: number }
export type BackendTable = Omit<Table, 'watch'>
export type BackendDatabase = BackendTable & {
  table(name: string): BackendTable
  tables(): Promise<TableInfo[]>
  writeTables(writes: (TableWrite & { table: string })[], options?: WriteOptions): Promise<{ rowIds: string[] }[]>
}
/**
 * Functions with the same name as in the frontend SDK do the same thing. They use the permissions of the person who
 * opened the app, and only reach the nodes declared in aina.json.
 */
export type BackendData = {
  me(): Promise<Me>
  database(id: NodeId): BackendDatabase
  sql: Sdk['sql']
  readDoc: Sdk['readDoc']
  readSheet: Sdk['readSheet']
  sheetTabs: Sdk['sheetTabs']
  writeSheet: Sdk['writeSheet']
  /** aina.json needs "files": true. */
  listFiles: Sdk['listFiles']
  /**
   * The contents of one file in Files, as a Response that comes in pieces, with content-type and content-length. Give it
   * what you give fileUrl: a FileInfo, or one item from links(). Without a version it is the current one. It reads what
   * fileUrl can show: the app’s own folder, and all of Files when aina.json says "files": true. It throws not_found for
   * what it can’t read. GET requests and previews may read too.
   * Reading it all into memory (arrayBuffer()) counts towards the server’s memory limit, so work through a large file as
   * it comes.
   */
  readFile(file: { id: string; version?: number }): Promise<Response>
}
/**
 * One external site declared in connect in aina.json. path is only the path. Aina adds the key, and replaces the key and
 * the contents of hidden fields with * wherever they appear in the response.
 * With a key or an item of the password manager, partial responses to a Range request only work for video, audio and images (except SVG), and text has to be
 * in an encoding compatible with ASCII, such as UTF-8.
 */
export type Connection = {
  fetch(path: string, init?: RequestInit): Promise<Response>
  /**
   * Only for connections that have login in aina.json. What you read is a stand-in, not the real username. Aina puts
   * the real one into the body just before it sends the request.
   * It can only go into a body of application/json, application/x-www-form-urlencoded or multipart/form-data.
   * In a path, a header or a body of another type, fetch throws bad_request. The stand-ins are different in every run,
   * so there’s no use in storing them or giving them to a screen.
   */
  readonly username: string
  /** The stand-in for the password, with the same rules as username. */
  readonly password: string
  /**
   * The stand-in for any other field, with the same rules as username. name is the field’s name, for example
   * field('National ID number'); field('username') is username.
   * Every field you use has to be listed in this connection’s fields. If one that isn’t listed is put into the body,
   * fetch throws field_not_declared.
   * Without fields, it’s ["username", "password"]. For a site that only needs a password, write ["password"].
   */
  field(name: string): string
}
/** env.<connection name> is that Connection. */
export type Env = BackendData & { readonly [connection: string]: Connection }
