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

/**
 * Of each sheet, the version its cells were last read at. A cell is named by where it is, so reading
 * something else since must not pass for having seen the rows that moved here.
 */
const sheets = new Map<NodeId, number>()
export const sawSheet = (id: NodeId, at: number) => void sheets.set(id, at)

export async function writeSheetAt<T>(id: NodeId, write: (basis: number) => Promise<Written<T>>): Promise<T> {
  const now = await versions({ nodeIds: [id] })
  const read = sheets.get(id)
  const from = read === undefined || (now.changedAt[id] ?? 0) <= read ? now.basis : read
  const { value, change } = await write(from)
  sheets.set(id, change && change.rev === from + 1 ? change.rev : from)
  return value
}
