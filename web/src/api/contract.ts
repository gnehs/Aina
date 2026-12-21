/**
 * The server's action contract, as types only. `import type` is erased at build time, so none of the
 * server's runtime code reaches the bundle; tsc checks the web app against the server's own schemas.
 */
import type { ActionContract, ActionError, ChangeReceipt } from '../../../server/src/registry'

export type { ActionError, ChangeReceipt }
export type ActionName = keyof ActionContract
export type Input<A extends ActionName> = ActionContract[A]['input']
export type Output<A extends ActionName> = ActionContract[A]['output']
