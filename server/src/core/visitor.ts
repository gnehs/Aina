import type { VisitorScope } from './apps'
import type { NodeId, ProjectId, ViewLinkId } from './ids'

declare const visitorBrand: unique symbol
type Minted = { readonly [visitorBrand]: true }

/** Someone who opened an app with its link. */
export type AppVisitor = Minted & {
  readonly kind: 'app'
  readonly project: ProjectId
  readonly nodeId: NodeId
  /** The secret in the address they came with. It may have been changed since. */
  readonly link: string
  readonly scope: VisitorScope
}

/** Someone who opened a view link (docs/decisions/34). What it shows is asked of the link each time. */
export type LinkVisitor = Minted & {
  readonly kind: 'link'
  readonly project: ProjectId
  readonly linkId: ViewLinkId
}

/**
 * Someone without an account. Nobody knows who: there is no user, no login and no role, so nothing that
 * takes a Session can be called with one. Gate.visit takes it, and gives a view of what their link opens.
 * What the two kinds may ask for is two lists (registry.ts), and neither link opens the other's addresses.
 */
export type Visitor = AppVisitor | LinkVisitor

/** What a view link shows. */
export type LinkScope = {
  /** This node and everything under it; null: the whole tree. */
  readonly root: NodeId | null
  /** The file library too, not only the files that what is shown uses. */
  readonly library: boolean
}

const minted = new WeakSet<object>()

/** Reserved for auth/ (layers.ts), as mintSession is. */
export function mintVisitor<V extends Visitor>(of: Omit<V, typeof visitorBrand>): V {
  const visitor = Object.freeze({ ...of }) as V
  minted.add(visitor)
  return visitor
}

export function assertVisitor(visitor: Visitor): void {
  if (!minted.has(visitor)) throw new Error('not a Visitor minted by auth/')
}
