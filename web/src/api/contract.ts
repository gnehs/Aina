/**
 * The server's action contract, as types only. `import type` is erased at build time, so none of the
 * server's runtime code reaches the bundle; tsc checks the web app against the server's own schemas.
 */
import type { ActionContract, ActionError, ChangeReceipt, LinkContract } from '../../../server/src/registry'

export type { ActionError, ChangeReceipt }
/** The same screens stand in a page opened with a view link, so an answer is what either of the two gives. */
export type ActionName = keyof ActionContract | keyof LinkContract
type Part<C, A, P extends 'input' | 'output'> = A extends keyof C
  ? C[A] extends Record<P, infer T>
    ? T
    : never
  : never
export type Input<A extends ActionName> = A extends keyof ActionContract
  ? ActionContract[A]['input']
  : Part<LinkContract, A, 'input'>
export type Output<A extends ActionName> = Part<ActionContract, A, 'output'> | Part<LinkContract, A, 'output'>
