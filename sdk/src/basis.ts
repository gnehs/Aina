import type { ChangeReceipt } from '../../server/src/registry'
import { call } from './client'
import type { NodeId } from './types'

/** `ifThere` may be deleted or out of reach, and is null then. Any of `nodeIds` that is fails the call. */
export type Watched = { readonly nodeIds?: readonly NodeId[]; readonly ifThere?: readonly NodeId[] }

export async function versions({ nodeIds = [], ifThere = [] }: Watched) {
  const { value } = await call('apps.versions', { nodeIds: [...nodeIds], ifThere: [...ifThere] })
  return value
}

/**
 * The version of the data this page has seen. A write carries it, so changing a row someone else
 * changed in between is refused instead of overwriting them.
 */
let basis = 0
export const seen = (at: number) => {
  basis = Math.max(basis, at)
}

type Written<T> = { value: T; change?: ChangeReceipt }

/** With what this page has seen so far, or with `at` alone. */
export async function writeAtBasis<T>(write: (basis: number) => Promise<Written<T>>, at?: number) {
  if (basis === 0) seen((await versions({})).basis)
  const from = at ?? basis
  const { value, change } = await write(from)
  // Nobody wrote in between, so this page has now seen everything up to its own write.
  if (change && change.rev === from + 1) seen(change.rev)
  return { value, changed: change !== undefined }
}

const lines = new Map<string, Promise<unknown>>()
/** One after another among those of one name, so each knows what the one before it wrote. */
export function inLine<T>(name: string, work: () => Promise<T>): Promise<T> {
  const turn = (lines.get(name) ?? Promise.resolve()).then(work, work)
  lines.set(name, turn)
  return turn
}

/**
 * Of each sheet, the version its cells were last read at, and the versions this page wrote itself, which
 * do not stand in its way. A cell is named by where it is, so reading something else since must not pass
 * for having seen the rows that moved here.
 */
const sheets = new Map<NodeId, { readonly at?: number; readonly own: readonly number[] }>()
export const sawSheet = (id: NodeId, at: number) => void sheets.set(id, { at, own: sheets.get(id)?.own ?? [] })

/** As many as sheet.edit_range takes. */
const ownKept = 1000

export const writeSheetAt = <T>(id: NodeId, write: (basis: number, own: number[]) => Promise<Written<T>>) =>
  inLine(id, async (): Promise<T> => {
    const now = await versions({ nodeIds: [id] })
    const { at, own = [] } = sheets.get(id) ?? {}
    const from = at === undefined || (now.changedAt[id] ?? 0) <= at ? now.basis : at
    const { value, change } = await write(
      from,
      own.filter((rev) => rev > from),
    )
    const read = sheets.get(id)?.at
    // Nobody wrote in between, so this page has now seen everything up to its own write.
    const seen = change?.rev === from + 1 ? change.rev : from
    sheets.set(id, { at: read === at ? seen : read, own: change ? [...own, change.rev].slice(-ownKept) : own })
    return value
  })
