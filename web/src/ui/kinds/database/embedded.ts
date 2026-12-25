/** What a doc that shows a database works out before anything is drawn: which view, and when to read again. */
import type { ViewType } from '../../../../../server/src/kinds/database/model'

export type NamedView = { readonly id: string; readonly name: string; readonly type: ViewType }
export type NamedTable = { readonly id: string; readonly name: string; readonly views: readonly NamedView[] }

/** `viewId` null: the first view of the table, whichever that is. */
export type Place = { readonly tableId: string; readonly viewId: string | null }

/**
 * Where the `view` of an embed's address leads: nothing for the first table, a table's id, or a view's.
 * Null when what it names is not there.
 */
export function placeOf(tables: readonly NamedTable[], asked: string): Place | null {
  if (asked.startsWith('view_')) {
    const table = tables.find((t) => t.views.some((v) => v.id === asked))
    return table ? { tableId: table.id, viewId: asked } : null
  }
  const table = asked ? tables.find((t) => t.id === asked) : tables[0]
  return table ? { tableId: table.id, viewId: null } : null
}

/** A table as what follows the project's clock sees it. */
export type Followed = {
  readonly ready: boolean
  open(): Promise<unknown>
  sync(): Promise<boolean>
}

/**
 * Asks a table for what is new when the clock of its project has moved, once however many places show it.
 * False when the asking got no answer; the next call with the same clock asks again.
 */
export function createFollower() {
  const asked = new WeakMap<Followed, number>()
  return async (table: Followed, clock: number): Promise<boolean> => {
    if (table.ready && asked.get(table) === clock) return true
    asked.set(table, clock)
    let answered = true
    if (table.ready) answered = await table.sync()
    else await table.open()
    if (!answered && asked.get(table) === clock) asked.delete(table)
    return answered
  }
}

export const follow = createFollower()
