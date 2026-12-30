import { get } from './client'
import { links, newRowId, type Place } from './data'
import { files, useFiles } from './files'
import { apiAddress, askBackend, fileAddress, mapAddress } from './host'
import { safely } from './live'
import { useMap, whenMap } from './maps'
import type { Asked, Rows } from './on-top'
import { page, poll, rows, rowsOf } from './page-data'
import { text } from './text'
import type { Database, Me, NodeId, QueryOptions, QueryResult, RowsState, Sdk, Table } from './types'
import { useAnswer } from './use-answer'

export type * from './types'

/** Calls back when any of the nodes changed after the first look at them, for as long as the page is on screen. */
function watch(ids: readonly NodeId[], onChange: () => void): () => void {
  const known = new Map<NodeId, number | null>()
  const wanted = [...ids]
  /** Whether that is news: an answer may have been on its way since before what this page wrote itself. */
  const isNews = (id: NodeId, at: number | null): boolean => {
    const had = known.get(id)
    if (had !== undefined && at !== null && had !== null && at <= had) return false
    known.set(id, at)
    return had !== undefined && had !== at
  }
  const leave = poll.join({
    nodes: () => wanted,
    saw({ changedAt }) {
      const changed = wanted.filter((id) => changedAt[id] !== undefined && isNews(id, changedAt[id]))
      if (changed.length) safely(onChange)
    },
    failed: () => undefined,
    wrote(nodeId, rev) {
      // Before the first look there is nothing it could have been told of, but this is new for certain.
      if (!wanted.includes(nodeId) || (known.get(nodeId) ?? -1) >= rev) return
      known.set(nodeId, rev)
      safely(onChange)
    },
  })
  const letGo = poll.hold()
  poll.now()
  return () => {
    leave()
    letGo()
  }
}

/** The same table, which also says when it changes. */
function watched(of: Omit<Table, 'watch'>, at: Place): Table {
  return {
    ...of,
    watch: (options, onChange, onError) =>
      rows.subscribe(rowsOf(at, options), {
        has: null,
        onData: (json) => onChange(JSON.parse(json) as QueryResult),
        onError: (e) => onError?.(e),
      }),
  }
}

const placeOf = (nodeId: NodeId, name?: string): Place => ({ nodeId, ...(name === undefined ? {} : { table: name }) })
const table = (nodeId: NodeId, name?: string): Table => watched(page.table(nodeId, name), placeOf(nodeId, name))

function database(nodeId: NodeId): Database {
  const whole = page.database(nodeId)
  return {
    ...watched(whole, { nodeId }),
    table: (name) => table(nodeId, name),
    tables: whole.tables,
    writeTables: whole.writeTables,
  }
}

const useRows = (from: NodeId | { database: NodeId; table: string }, options: QueryOptions = {}): RowsState =>
  useAnswer<Rows, Asked, QueryResult>(
    rows,
    rowsOf(typeof from === 'string' ? { nodeId: from } : placeOf(from.database, from.table), options),
  )

/**
 * Shows a row's document in Aina, over this app; going back returns to it. The page around the app checks
 * the id against what the app declared, and does nothing for any other (decision 81).
 */
function showRowDoc(id: string): void {
  if (window.parent === window) console.warn(text.linkAlone)
  else window.parent.postMessage({ aina: 'doc', id }, location.origin)
}

const sdk: Sdk = {
  me: () => get<Me>('me'),
  database,
  links,
  newRowId,
  sql: page.sql,
  readDoc: page.readDoc,
  openDoc: showRowDoc,
  readSheet: page.readSheet,
  sheetTabs: page.sheetTabs,
  writeSheet: page.writeSheet,
  files,
  listFiles: page.listFiles,
  fileUrl: (file, { download, size } = {}) =>
    `${fileAddress(file.id, file.version)}${download ? '?download' : size ? `?size=${size}` : ''}`,
  api: askBackend,
  apiUrl: apiAddress,
  mapUrl: mapAddress,
  whenMap,
  useMap,
  watch,
  useRows,
  useFiles,
}

export const { me, sql, readDoc, readSheet, sheetTabs, writeSheet, listFiles, fileUrl, api, apiUrl } = sdk
export const { mapUrl, openDoc } = sdk
export { database, files, links, newRowId, useFiles, useMap, useRows, watch, whenMap }
