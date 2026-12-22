import { useCallback, useEffect, useState } from 'react'
import { ApiError, call, get, toAinaError } from './client'
import { fileAddress } from './host'
import type {
  AinaError,
  CellValue,
  Database,
  Link,
  Me,
  NodeId,
  QueryOptions,
  QueryResult,
  RowsState,
  Sdk,
  Table,
  TableWrite,
  WriteOptions,
} from './types'

export type * from './types'

const pollMs = 2000

/**
 * The version of the data this page has seen. A write carries it, so changing a row someone else
 * changed in between is refused instead of overwriting them.
 */
let basis = 0
const seen = (at: number) => {
  basis = Math.max(basis, at)
}

/** `ifThere` may be deleted or out of reach, and is null then. Any of `nodeIds` that is fails the call. */
type Watched = { readonly nodeIds?: readonly NodeId[]; readonly ifThere?: readonly NodeId[] }

async function versions({ nodeIds = [], ifThere = [] }: Watched) {
  const { value } = await call('apps.versions', { nodeIds: [...nodeIds], ifThere: [...ifThere] })
  return value
}

const visible = () => document.visibilityState === 'visible'

/** Calls back when any of the nodes changed after `from`, for as long as the page is on screen. */
function follow(watched: () => Watched, onChange: () => void, onError: (e: unknown) => void): () => void {
  const known = new Map<string, number | null>()
  let stopped = false
  let busy = false
  const tick = async () => {
    if (busy || stopped || !visible()) return
    busy = true
    try {
      const now = Object.entries((await versions(watched())).changedAt)
      const changed = now.some(([id, rev]) => known.has(id) && known.get(id) !== rev)
      for (const [id, rev] of now) known.set(id, rev)
      if (changed && !stopped) onChange()
    } catch (e) {
      if (!stopped) onError(e)
    } finally {
      busy = false
    }
  }
  const timer = setInterval(tick, pollMs)
  document.addEventListener('visibilitychange', tick)
  void tick()
  return () => {
    stopped = true
    clearInterval(timer)
    document.removeEventListener('visibilitychange', tick)
  }
}

/** Writes with what this page has seen so far of the database, or with `at` alone. */
async function writing<T>(
  nodeId: NodeId,
  send: (basis: number) => Promise<{ value: T; change?: { rev: number } }>,
  at?: number,
) {
  if (basis === 0) seen((await versions({ nodeIds: [nodeId] })).basis)
  const from = at ?? basis
  const { value, change } = await send(from)
  // Nobody wrote in between, so this page has now seen everything up to its own write.
  if (change && change.rev === from + 1) seen(change.rev)
  return { value, changed: change !== undefined }
}

const idsOf = ({ rows }: { readonly rows: readonly { readonly rowId: string }[] }) => ({
  rowIds: rows.map((r) => r.rowId),
})

/** `name` left out: the table the database started with. */
function table(nodeId: NodeId, name?: string): Table {
  const at = { nodeId, ...(name === undefined ? {} : { table: name }) }
  const read = async (options: QueryOptions) => {
    const { value } = await call('database.query', { ...options, ...at })
    seen(value.basis)
    return value
  }
  const query = async (options: QueryOptions = {}): Promise<QueryResult> => {
    const { title, table, columns, rows, total } = await read(options)
    return { title, table, columns, rows, total }
  }
  const send = ({ rows, deletes, addOptions }: TableWrite & WriteOptions, from?: number) =>
    writing(nodeId, (basis) => call('database.write_rows', { ...at, basis, rows, deletes, addOptions }), from)
  const write = async (change: TableWrite & WriteOptions) => idsOf((await send(change)).value)
  return {
    query,
    write,
    async insert(cells) {
      const { rowIds } = await write({ rows: [{ cells }] })
      return rowIds[0] ?? ''
    },
    async update(rowId, cells) {
      await write({ rows: [{ rowId, cells }] })
    },
    async remove(rowId) {
      await write({ deletes: [rowId] })
    },
    async change(rowId, edit) {
      let unchanged: string | null = null
      for (let left = 3; left > 0; left--) {
        // Another read of the page can have come back before this one and be newer than the row it is about.
        const { rows, basis } = await read({ rowIds: [rowId] })
        const row = rows[0]
        if (!row) throw new ApiError({ code: 'not_found', message: '這一列已經被刪除了' })
        const now = JSON.stringify(row.cells)
        if (now === unchanged) return
        const cells = edit(row.cells)
        if (!cells) return
        try {
          if ((await send({ rows: [{ rowId, cells }] }, basis)).changed) return
          // It says this already. Either it did before, or someone else counted to the same number meanwhile.
          unchanged = now
        } catch (e) {
          if (toAinaError(e).code !== 'conflict') throw e
        }
      }
      throw new ApiError({ code: 'conflict', message: '這一列一直有人在改，請再試一次' })
    },
    watch(options, onChange, onError) {
      let stopped = false
      const failed = (e: unknown) => {
        if (!stopped) onError?.(toAinaError(e))
      }
      // A linked row's name is kept in the database it is in. One that goes stays watched: it may come back.
      const linked = new Set<NodeId>()
      const load = () =>
        query(options).then((r) => {
          for (const { database } of r.columns) if (database && database.nodeId !== nodeId) linked.add(database.nodeId)
          if (!stopped) onChange(r)
        }, failed)
      void load()
      const stop = follow(() => ({ nodeIds: [nodeId], ifThere: [...linked].slice(0, 100) }), load, failed)
      return () => {
        stopped = true
        stop()
      }
    },
  }
}

function database(nodeId: NodeId): Database {
  return {
    ...table(nodeId),
    table: (name) => table(nodeId, name),
    async tables() {
      const { value } = await call('database.tables', {})
      seen(value.basis)
      const own = value.databases.find((d) => d.nodeId === nodeId)?.tables ?? []
      return own.map((t) => ({
        id: t.tableId,
        name: t.table,
        sql: t.sql,
        rows: t.rows,
        columns: t.columns.map(({ name, type, options }) => ({ name, type, ...(options ? { options } : {}) })),
      }))
    },
    async writeTables(writes, { addOptions } = {}) {
      const { value } = await writing(nodeId, (basis) =>
        call('database.write_tables', { nodeId, basis, writes, addOptions }),
      )
      return value.tables.map(idsOf)
    },
  }
}

/** Sorted by time like the server's own, with the same 26 letters and digits (a ULID). */
function newRowId(): string {
  const letters = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let time = ''
  for (let ms = Date.now(), n = 0; n < 10; n++, ms = Math.floor(ms / 32)) time = `${letters[ms % 32]}${time}`
  const random = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => letters[b % 32]).join('')
  return `row_${time}${random}`
}

function useRows(from: NodeId | { database: NodeId; table: string }, options: QueryOptions = {}): RowsState {
  const [id, name] = typeof from === 'string' ? [from, undefined] : [from.database, from.table]
  const [data, setData] = useState<QueryResult | null>(null)
  const [error, setError] = useState<AinaError | null>(null)
  const [round, setRound] = useState(0)
  // A new object every render is the same query as long as it says the same.
  const wanted = JSON.stringify(options)
  useEffect(() => {
    void round
    return table(id, name).watch(
      JSON.parse(wanted) as QueryOptions,
      (r) => {
        setData(r)
        setError(null)
      },
      setError,
    )
  }, [id, name, wanted, round])
  return { data, error, refresh: useCallback(() => setRound((n) => n + 1), []) }
}

function links(value: CellValue | undefined): Link[] {
  if (!Array.isArray(value)) return []
  return value.map((said) => {
    const [, name = '', id = said] = said.match(/^([\s\S]*) \((\w+)\)$/) ?? []
    return { id, name }
  })
}

const sdk: Sdk = {
  me: () => get<Me>('me'),
  database,
  links,
  newRowId,
  async sql(query) {
    const { value } = await call('database.sql', { sql: query, limit: 500 })
    const { columns, rows, total, more } = value
    return { columns: [...columns], rows: rows.map((r) => [...r]), total, more }
  },
  async readDoc(nodeId) {
    const { value } = await call('doc.read', { nodeId })
    return { title: value.title, markdown: value.markdown }
  },
  async readSheet(nodeId, tab, range) {
    const { value } = await call('sheet.read', { nodeId, tab, range })
    return { values: 'values' in value ? value.values : [] }
  },
  async listFiles(options = {}) {
    const { value } = await call('files.list', options)
    return value.unchanged ? { files: [], total: 0 } : { files: value.files, total: value.total }
  },
  fileUrl: (file, options = {}) => `${fileAddress(file.id, file.version)}${options.download ? '?download' : ''}`,
  watch: (ids, onChange) =>
    follow(
      () => ({ ifThere: ids }),
      onChange,
      () => undefined,
    ),
  useRows,
}

export const { me, sql, readDoc, readSheet, listFiles, fileUrl, watch } = sdk
export { database, links, newRowId, useRows }
