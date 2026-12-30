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

/** As many as sheet.edit_range takes. */
const ownKept = 1000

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

  /**
   * Of each sheet, the version its cells were last read at, and the versions this page wrote itself, which
   * do not stand in its way. A cell is named by where it is, so reading something else since must not pass
   * for having seen the rows that moved here.
   */
  const sheets = new Map<NodeId, { readonly at?: number; readonly own: readonly number[] }>()
  const sawSheet = (id: NodeId, at: number) => void sheets.set(id, { at, own: sheets.get(id)?.own ?? [] })

  const writeSheetAt = <T>(id: NodeId, write: (basis: number, own: number[]) => Promise<Written<T>>) =>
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

  return { versions, seen, now: () => basis, writeAtBasis, inLine, sawSheet, writeSheetAt }
}
export type Basis = ReturnType<typeof createBasis>
