/** The page's own reading and writing: one for as long as it is open, so it knows what it has seen. */
import { call } from './client'
import { createData, type Place, resultOf } from './data'
import { createShelf, type Question } from './live'
import { createPoll } from './poll'
import type { NodeId, QueryOptions } from './types'

export const page = createData(call)
/** What is there no more is told as such, and does not fail the question for everything else. */
export const poll = createPoll((ids) => page.basis.versions({ ifThere: ids }))

export type Rows = Awaited<ReturnType<typeof page.read>>
export const rows = createShelf<Rows>(poll)

export function rowsOf(at: Place, options: QueryOptions): Question<Rows> {
  // As it is now: the app may go on with the object it gave.
  const asked = JSON.stringify(options)
  return {
    key: JSON.stringify([at.nodeId, at.table ?? null, asked]),
    // A linked row's name is kept in the database it is in.
    nodes: (said) => [
      ...new Set<NodeId>([
        at.nodeId,
        ...(said?.columns ?? []).flatMap((c) => ('database' in c && c.database ? [c.database.nodeId] : [])),
      ]),
    ],
    async ask() {
      const value = await page.read(at, JSON.parse(asked) as QueryOptions)
      return { basis: value.basis, value }
    },
    shown: resultOf,
  }
}
