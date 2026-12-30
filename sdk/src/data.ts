/**
 * Reading and writing Aina's data, the same for an app's page (index.ts) and for the program of its server
 * (backend.ts). Only how a call gets to Aina differs.
 */
import { ApiError, toAinaError } from './api-error'
import { type Basis, type Call, createBasis, type Written } from './basis'
import { text } from './text'
import type {
  BackendData,
  BackendDatabase,
  BackendTable,
  CellValue,
  Link,
  NodeId,
  QueryOptions,
  QueryResult,
  Row,
  TableWrite,
  WriteOptions,
} from './types'

export function links(value: CellValue | undefined): Link[] {
  if (!Array.isArray(value)) return []
  return value.map((said) => {
    const [, name = '', id = said] = said.match(/^([\s\S]*) \((\w+)\)$/) ?? []
    return { id, name }
  })
}

/** Sorted by time like the server's own, with the same 26 letters and digits (a ULID). */
export function newRowId(): string {
  const letters = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let time = ''
  for (let ms = Date.now(), n = 0; n < 10; n++, ms = Math.floor(ms / 32)) time = `${letters[ms % 32]}${time}`
  const random = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => letters[b % 32]).join('')
  return `row_${time}${random}`
}

/** One table. Without a name: the one its database started with. */
export type Place = { readonly nodeId: NodeId; readonly table?: string }
/** What an app is given of an answer. */
export const resultOf = ({ title, table, columns, rows, total }: QueryResult): QueryResult => {
  return { title, table, columns, rows, total }
}

export type RowsWrite<T> = {
  readonly nodeId: NodeId
  readonly parts: readonly (TableWrite & { readonly table?: string | undefined })[]
  send(basis: number, parts: RowsWrite<T>['parts']): Promise<Written<T>>
  /** The tables the answer says were written to. */
  tables(value: T): readonly string[]
  /** What the writer went by, when that is not all the page has seen. It has its turn with the row already. */
  readonly from?: number
}
/** What is done around writing rows: a page shows them at once (writes.ts), the program of a server just writes. */
export type Around = {
  write<T>(write: RowsWrite<T>): Promise<{ readonly value: T; readonly rev: number | null }>
  /** The row as the page shows it, if that is all there is to know of it, and the clock it is of. */
  known(at: Place, rowId: string): { readonly cells: Row['cells']; readonly basis: number } | null
  /** Work on the same row one after another. */
  inTurn<T>(rowIds: readonly string[], work: () => Promise<T>): Promise<T>
}
const plainly = ({ writeAtBasis }: Basis): Around => ({
  write: ({ parts, send, from }) => writeAtBasis((basis) => send(basis, parts), from),
  known: () => null,
  inTurn: (_, work) => work(),
})

export function createData(call: Call, basis = createBasis(call), around = plainly(basis)) {
  const { seen, writeAtBasis, sawSheet, writeSheetAt } = basis

  const idsOf = ({ rows }: { readonly rows: readonly { readonly rowId: string }[] }) => ({
    rowIds: rows.map((r) => r.rowId),
  })

  async function read(at: Place, options: QueryOptions) {
    const { value } = await call('database.query', { ...options, ...at })
    seen(value.basis)
    return value
  }

  function table(nodeId: NodeId, name?: string): BackendTable {
    const at: Place = { nodeId, ...(name === undefined ? {} : { table: name }) }
    const send = ({ rows, deletes, addOptions }: TableWrite & WriteOptions, from?: number) =>
      around.write({
        nodeId,
        parts: [{ table: name, rows, deletes }],
        send: (basis, [part]) =>
          call('database.write_rows', { ...at, basis, rows: part?.rows, deletes: part?.deletes, addOptions }),
        tables: ({ tableId }) => [tableId],
        ...(from !== undefined && { from }),
      })
    const write = async (change: TableWrite & WriteOptions) => idsOf((await send(change)).value)
    async function readRow(rowId: string) {
      const { rows, basis } = await read(at, { rowIds: [rowId] })
      if (!rows[0]) throw new ApiError({ code: 'not_found', message: text.rowDeleted })
      // Another read of the page can have come back before this one and be newer than the row it is about.
      return { cells: rows[0].cells, basis }
    }
    return {
      query: async (options = {}) => resultOf(await read(at, options)),
      write,
      async addDoc(rowId, markdown) {
        const { value } = await writeAtBasis((basis) => call('database.add_doc', { nodeId, basis, rowId, markdown }))
        return value.docId
      },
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
      change: (rowId, edit) =>
        around.inTurn([rowId], async () => {
          let unchanged: string | null = null
          // What the page shows already costs no reading, and is not one of the three tries.
          let shown = around.known(at, rowId)
          for (let left = 3; left > 0; ) {
            if (!shown) left--
            const guess = shown !== null
            const { cells: had, basis } = shown ?? (await readRow(rowId))
            shown = null
            const now = JSON.stringify(had)
            if (now === unchanged) return
            const cells = edit(had)
            // Nobody checks an answer that is not written, so that nothing is to be done is only true of the row as it is.
            if (!cells && guess) continue
            if (!cells) return
            try {
              if ((await send({ rows: [{ rowId, cells }] }, basis)).rev !== null) return
              // It says this already. Either it did before, or someone else counted to the same number meanwhile.
              unchanged = now
            } catch (e) {
              if (toAinaError(e).code !== 'conflict') throw e
            }
          }
          throw new ApiError({ code: 'conflict', message: text.rowBusy })
        }),
    }
  }

  function database(nodeId: NodeId): BackendDatabase {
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
          columns: t.columns.map(({ name, type, options, required }) => ({
            ...{ name, type },
            ...(options ? { options } : {}),
            ...(required ? { required } : {}),
          })),
        }))
      },
      async writeTables(writes, { addOptions } = {}) {
        const { value } = await around.write({
          nodeId,
          parts: writes,
          send: (basis, parts) => call('database.write_tables', { nodeId, basis, writes: [...parts], addOptions }),
          tables: ({ tables }) => tables.map((t) => t.tableId),
        })
        return value.tables.map(idsOf)
      },
    }
  }

  const data: Omit<BackendData, 'me' | 'readFile'> = {
    database,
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
      sawSheet(nodeId, value.basis)
      return { values: 'values' in value ? value.values : [] }
    },
    async sheetTabs(nodeId) {
      const { value } = await call('sheet.read', { nodeId })
      if (!('tabs' in value) || !value.tabs) return []
      sawSheet(nodeId, value.basis)
      return value.tabs.map(({ name, rows, columns, used }) => ({ name, rows, columns, used }))
    },
    async writeSheet(nodeId, tab, range, values) {
      await writeSheetAt(nodeId, (basis, own) => call('sheet.edit_range', { nodeId, basis, own, tab, range, values }))
    },
    async listFiles(options = {}) {
      const { value } = await call('files.list', options)
      return value.unchanged ? { files: [], total: 0 } : { files: value.files, total: value.total }
    },
  }
  return { ...data, table, database, read, basis }
}
