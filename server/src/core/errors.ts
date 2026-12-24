import type { Role } from './access'
import type { ChangeId, NodeId, Rev } from './ids'
import type { Row } from './table'
import { text } from './text'

/** A row that moved past the caller's basis, with what it holds now, so the caller can re-read just that. */
export type ConflictRow = {
  readonly table: string
  readonly key: readonly unknown[]
  readonly node: NodeId | null
  readonly rev: number
  /** null when the row no longer exists. */
  readonly current: Row | null
}

export type UndoConflict = {
  readonly table: string
  readonly key: readonly unknown[]
  readonly node: NodeId | null
  /** What the undone change left behind, and what is there now. */
  readonly expected: Row | null
  readonly current: Row | null
  /** Set when the row was not changed since, but putting it back would break a table rule. */
  readonly rule?: string
}

export type Issue = { readonly path: string; readonly message: string }

/**
 * Every failure an action reports. `not_found` carries nothing beyond its message on purpose:
 * "does not exist" and "you may not know it exists" must serialize identically (spec §11).
 */
export type ActionError =
  | { readonly code: 'not_found'; readonly message: string }
  | { readonly code: 'forbidden'; readonly message: string; readonly need: Role }
  | { readonly code: 'read_only'; readonly message: string }
  | { readonly code: 'not_allowed'; readonly message: string }
  | {
      readonly code: 'invalid'
      readonly message: string
      readonly issues: readonly Issue[]
      readonly example?: unknown
    }
  | { readonly code: 'conflict'; readonly message: string; readonly basis: Rev; readonly rows: readonly ConflictRow[] }
  | { readonly code: 'undo_conflict'; readonly message: string; readonly conflicts: readonly UndoConflict[] }
  /** Anything unexpected. The details go to the server log, never to the caller. */
  | { readonly code: 'internal'; readonly message: string }

export const receiptRowsMax = 200

/** Returned with every write so the caller can check what actually changed (spec §12). */
export type ChangeReceipt = {
  readonly changeId: ChangeId
  readonly rev: Rev
  readonly dryRun: boolean
  /** How many rows changed. `rows` stops at the first `receiptRowsMax`: an import changes tens of thousands. */
  readonly total: number
  readonly rows: readonly {
    readonly table: string
    readonly key: readonly unknown[]
    readonly op: 'insert' | 'update' | 'delete'
  }[]
}

/** Whom a write counts for: a persona, or the connection itself. */
export type ActingAs = { readonly id: string; readonly name: string }

export type Outcome<T> = (
  | { readonly ok: true; readonly value: T; readonly change?: ChangeReceipt }
  | { readonly ok: false; readonly error: ActionError }
) & {
  /** On what an agent writes, over any surface, so it can see it did not sign with another's name. */
  readonly as?: ActingAs
}

/** Thrown inside action bodies and transactions to stop them. invoke() turns it into an Outcome. */
export class Abort extends Error {
  constructor(readonly error: ActionError) {
    super(error.code)
  }
}

/** A table rule (core/table.ts RowRule) a write would break. */
export type BrokenRule = { readonly table: string; readonly key: readonly unknown[]; readonly message: string }

/** Thrown by the committer when a write breaks table rules; reaches callers as not_allowed. */
export class RuleViolation extends Abort {
  constructor(
    first: BrokenRule,
    readonly broken: readonly BrokenRule[],
  ) {
    super({ code: 'not_allowed', message: first.message })
  }
}

/** One object for everyone; its message is in the language of whoever it is read out to. */
export const notFound: ActionError = Object.freeze({
  code: 'not_found',
  get message() {
    return text.errors.notFound
  },
})
export const internalError: ActionError = Object.freeze({
  code: 'internal',
  get message() {
    return text.errors.internal
  },
})

export const fail = {
  notFound: (): never => {
    throw new Abort(notFound)
  },
  notAllowed: (message: string): never => {
    throw new Abort({ code: 'not_allowed', message })
  },
  /** What the caller read is no longer what is there, whichever rows it is about. */
  outdated: (basis: Rev): never => {
    throw new Abort({ code: 'conflict', message: text.errors.conflict, basis, rows: [] })
  },
  invalid: (issues: readonly Issue[], example?: unknown): never => {
    throw new Abort(invalid(issues, example))
  },
}

export function invalid(issues: readonly Issue[], example?: unknown): ActionError {
  return example === undefined
    ? { code: 'invalid', message: text.errors.invalid, issues }
    : { code: 'invalid', message: text.errors.invalid, issues, example }
}
