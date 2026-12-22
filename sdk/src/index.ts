import { useCallback, useEffect, useState } from 'react'
import { call, get, toAinaError } from './client'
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

function database(nodeId: NodeId): Database {
  const query = async (options: QueryOptions = {}): Promise<QueryResult> => {
    const { value } = await call('database.query', { nodeId, ...options })
    seen(value.basis)
    const { title, columns, rows, total } = value
    return { title, columns, rows, total }
  }
  const write = async (change: Parameters<Database['write']>[0]) => {
    if (basis === 0) seen((await versions({ nodeIds: [nodeId] })).basis)
    const from = basis
    const { value, change: receipt } = await call('database.write_rows', { nodeId, basis: from, ...change })
    // Nobody wrote in between, so this page has now seen everything up to its own write.
    if (receipt && receipt.rev === from + 1) seen(receipt.rev)
    return value
  }
  return {
    query,
    async insert(cells) {
      const { rows } = await write({ rows: [{ cells }] })
      return rows[0]?.rowId ?? ''
    },
    async update(rowId, cells) {
      await write({ rows: [{ rowId, cells }] })
    },
    async remove(rowId) {
      await write({ deletes: [rowId] })
    },
    async write(change) {
      await write(change)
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

function useRows(id: NodeId, options: QueryOptions = {}): RowsState {
  const [data, setData] = useState<QueryResult | null>(null)
  const [error, setError] = useState<AinaError | null>(null)
  const [round, setRound] = useState(0)
  // A new object every render is the same query as long as it says the same.
  const wanted = JSON.stringify(options)
  useEffect(() => {
    void round
    return database(id).watch(
      JSON.parse(wanted) as QueryOptions,
      (r) => {
        setData(r)
        setError(null)
      },
      setError,
    )
  }, [id, wanted, round])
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
  me: () => get<Me>('/_aina/me'),
  database,
  links,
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
  fileUrl: (file, options = {}) => `/_aina/files/${file.id}/${file.version}${options.download ? '?download' : ''}`,
  watch: (ids, onChange) =>
    follow(
      () => ({ ifThere: ids }),
      onChange,
      () => undefined,
    ),
  useRows,
}

export const { me, sql, readDoc, readSheet, listFiles, fileUrl, watch } = sdk
export { database, links, useRows }
