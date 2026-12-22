import * as components from './index'
import type { Ui } from './types'

/** Compiled, never imported: what types.ts describes is what there is, no more and no less. */
type Undescribed = Exclude<keyof typeof components, keyof Ui>
export const described: Ui & { readonly [K in Undescribed]: never } = components
