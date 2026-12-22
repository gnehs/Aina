import { type NodeId, ulid } from '../../core/ids'

export const newColumnId = () => `col_${ulid()}`
export const newOptionId = () => `opt_${ulid()}`
export const newViewId = () => `view_${ulid()}`
export const newRowId = () => `row_${ulid()}`

/** A relation of another table, as a column of the one it points at. */
export const inverseId = (source: NodeId, columnId: string) => `rev_${source}_${columnId}`
/** The table such a column comes from; null for any other column. */
export const inverseSource = (columnId: string) => (/^rev_(nd_[0-9A-Z]+)_/.exec(columnId)?.[1] ?? null) as NodeId | null
