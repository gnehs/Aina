import { useCallback, useEffect, useState } from 'react'
import { toAinaError } from './api-error'
import type { Watched } from './basis'
import { get } from './client'
import { links, newRowId } from './data'
import { files, useFiles } from './files'
import { apiAddress, askBackend, fileAddress, mapAddress } from './host'
import { useMap, whenMap } from './maps'
import { page } from './page-data'
import { text } from './text'
import type { AinaError, Database, Me, NodeId, QueryOptions, QueryResult, RowsState, Sdk, Table } from './types'

export type * from './types'

const { versions } = page.basis
const pollMs = 2000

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

/** The same table, which also says when it changes. */
function watched(of: Omit<Table, 'watch'>, nodeId: NodeId): Table {
  return {
    ...of,
    watch(options, onChange, onError) {
      let stopped = false
      const failed = (e: unknown) => {
        if (!stopped) onError?.(toAinaError(e))
      }
      // A linked row's name is kept in the database it is in. One that goes stays watched: it may come back.
      const linked = new Set<NodeId>()
      const load = () =>
        of.query(options).then((r) => {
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

const table = (nodeId: NodeId, name?: string): Table => watched(page.table(nodeId, name), nodeId)

function database(nodeId: NodeId): Database {
  const whole = page.database(nodeId)
  return {
    ...watched(whole, nodeId),
    table: (name) => table(nodeId, name),
    tables: whole.tables,
    writeTables: whole.writeTables,
  }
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
  watch: (ids, onChange) =>
    follow(
      () => ({ ifThere: ids }),
      onChange,
      () => undefined,
    ),
  useRows,
  useFiles,
}

export const { me, sql, readDoc, readSheet, sheetTabs, writeSheet, listFiles, fileUrl, api, apiUrl, watch } = sdk
export const { mapUrl, openDoc } = sdk
export { database, files, links, newRowId, useFiles, useMap, useRows, whenMap }
