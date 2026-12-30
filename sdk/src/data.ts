/**
 * Reading and writing Aina's data, the same for an app's page (index.ts) and for the program of its server
 * (backend.ts). Only how a call gets to Aina differs.
 */
import { ApiError, toAinaError } from './api-error'
import { type Call, createBasis } from './basis'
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

export function createData(call: Call) {
  const basis = createBasis(call)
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
      writeAtBasis((basis) => call('database.write_rows', { ...at, basis, rows, deletes, addOptions }), from)
    const write = async (change: TableWrite & WriteOptions) => idsOf((await send(change)).value)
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
      async change(rowId, edit) {
        let unchanged: string | null = null
        for (let left = 3; left > 0; left--) {
          // Another read of the page can have come back before this one and be newer than the row it is about.
          const { rows, basis } = await read(at, { rowIds: [rowId] })
          const row = rows[0]
          if (!row) throw new ApiError({ code: 'not_found', message: text.rowDeleted })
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
        throw new ApiError({ code: 'conflict', message: text.rowBusy })
      },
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
          columns: t.columns.map(({ name, type, options }) => ({ name, type, ...(options ? { options } : {}) })),
        }))
      },
      async writeTables(writes, { addOptions } = {}) {
        const { value } = await writeAtBasis((basis) =>
          call('database.write_tables', { nodeId, basis, writes, addOptions }),
        )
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
