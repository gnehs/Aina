/** The page's own reading and writing: one for as long as it is open, so it knows what it has seen. */
import { type Call, createBasis } from './basis'
import { call } from './client'
import { createData, type Place, resultOf } from './data'
import { createShelf, type Question } from './live'
import type { Asked, Rows } from './on-top'
import { createPoll } from './poll'
import type { NodeId, QueryOptions } from './types'
import { createWrites } from './writes'

/** Rows are told of by who writes them (writes.ts), with what is known of them. */
const telling: Call = async (action, input) => {
  const done = await call(action, input)
  const { change } = done
  if (change && (action === 'sheet.edit_range' || action === 'database.add_doc') && 'nodeId' in input) {
    poll.wrote(String(input.nodeId), change.rev)
  }
  return done
}

const basis = createBasis(telling)
/** What is there no more is told as such, and does not fail the question for everything else. */
export const poll = createPoll((ids) => basis.versions({ ifThere: ids }))
export const rows = createShelf<Rows, Asked>(poll)
export const page = createData(telling, basis, createWrites(basis, poll, rows))

export function rowsOf(at: Place, options: QueryOptions): Question<Rows, Asked> {
  // As it is now: the app may go on with the object it gave.
  const json = JSON.stringify(options)
  const asked: Asked = { at, options: JSON.parse(json) as QueryOptions }
  return {
    key: JSON.stringify([at.nodeId, at.table ?? null, json]),
    asked,
    // A linked row's name is kept in the database it is in.
    nodes: (said) => [
      at.nodeId,
      ...(said?.columns ?? []).flatMap((c) => ('database' in c && c.database ? [c.database.nodeId as NodeId] : [])),
    ],
    async ask() {
      const value = await page.read(at, asked.options)
      return { basis: value.basis, value }
    },
    shown: resultOf,
    // The name of a linked row can come from a table further on.
    isAbout: (said, tables) => tables.includes(said.tableId) || said.columns.some((c) => c.type === 'relation'),
  }
}
