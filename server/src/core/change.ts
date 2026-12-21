import type { ActorSnapshot, Via } from './actor'
import type { ChangeId } from './ids'
import type { Row } from './table'

/** One tracked row as it was before and after a change. null before = inserted, null after = deleted. */
export type RowChange = {
  readonly table: string
  readonly key: string
  readonly node: string | null
  readonly before: Row | null
  readonly after: Row | null
}

/**
 * The record of one write transaction (kind 'content') or one platform event such as a rewind or a
 * lifecycle change (kind 'event'). Written to an outbox in the same transaction as the change itself,
 * then moved into log.db, where `id` is the primary key, so moving twice never duplicates it.
 */
export type ChangeRecord = {
  readonly id: ChangeId
  readonly kind: 'content' | 'event'
  /** The clock value the content change was stamped with. Events from aina.db carry 0. */
  readonly rev: number
  readonly at: string
  readonly actor: ActorSnapshot
  readonly actorKey: string
  readonly via: Via
  readonly action: string
  readonly reason: string | null
  /** True when the reason is the agent's own words; the UI must label it as such. */
  readonly reasonIsClaim: boolean
  readonly model: string | null
  readonly taskId: string | null
  readonly undoes: readonly ChangeId[]
  readonly detail: unknown
  readonly rows: readonly RowChange[]
}
