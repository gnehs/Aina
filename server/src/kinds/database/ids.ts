import { ulid } from '../../core/ids'

export const newColumnId = () => `col_${ulid()}`
export const newOptionId = () => `opt_${ulid()}`
export const newViewId = () => `view_${ulid()}`
export const newRowId = () => `row_${ulid()}`
