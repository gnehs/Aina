import type { ActionContract, ChangeReceipt } from '../../server/src/registry'
import type { NodeId } from './types'

type Name = keyof ActionContract
/** One of Aina's actions, however it gets there. The server fills in the project: an app belongs to exactly one. */
export type Call = <A extends Name>(
  action: A,
  input: Omit<ActionContract[A]['input'], 'projectId'>,
) => Promise<{ value: ActionContract[A]['output']; change?: ChangeReceipt }>

/** `ifThere` may be deleted or out of reach, and is null then. Any of `nodeIds` that is fails the call. */
export type Watched = { readonly nodeIds?: readonly NodeId[]; readonly ifThere?: readonly NodeId[] }

export type Written<T> = { value: T; change?: ChangeReceipt }

/**
 * What one reader has seen and so may overwrite. A page has one for as long as it is open; the program of
 * a server has one for each request.
 */
export function createBasis(call: Call) {
  async function versions({ nodeIds = [], ifThere = [] }: Watched) {
    const { value } = await call('apps.versions', { nodeIds: [...nodeIds], ifThere: [...ifThere] })
    return value
  }

  /**
   * The version of the data this page has seen. A write carries it, so changing a row someone else
   * changed in between is refused instead of overwriting them.
   */
  let basis = 0
  const seen = (at: number) => {
    basis = Math.max(basis, at)
  }

  /** With what this page has seen so far, or with `at` alone. */
  async function writeAtBasis<T>(write: (basis: number) => Promise<Written<T>>, at?: number) {
    if (basis === 0) seen((await versions({})).basis)
    const from = at ?? basis
    const { value, change } = await write(from)
    // Nobody wrote in between, so this page has now seen everything up to its own write.
    if (change && change.rev === from + 1) seen(change.rev)
    // null: everything was so already.
    return { value, rev: change?.rev ?? null }
  }

  const lines = new Map<string, Promise<unknown>>()
  /** One after another among those of one name, so each knows what the one before it wrote. */
  function inLine<T>(name: string, work: () => Promise<T>): Promise<T> {
    const turn = (lines.get(name) ?? Promise.resolve()).then(work, work)
    lines.set(name, turn)
    return turn
  }

  return { versions, seen, now: () => basis, writeAtBasis, inLine }
}
export type Basis = ReturnType<typeof createBasis>
