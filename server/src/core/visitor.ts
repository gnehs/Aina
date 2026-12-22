import type { VisitorScope } from './apps'
import type { NodeId, ProjectId } from './ids'

declare const visitorBrand: unique symbol

/**
 * Someone who opened an app with its link. Nobody knows who: there is no user, no login and no role, so
 * nothing that takes a Session can be called with one. Gate.visit takes it, and gives a view of `scope`.
 */
export type Visitor = {
  readonly [visitorBrand]: true
  readonly project: ProjectId
  readonly nodeId: NodeId
  /** The secret in the address they came with. It may have been changed since. */
  readonly link: string
  readonly scope: VisitorScope
}

const minted = new WeakSet<object>()

/** Reserved for auth/ (layers.ts), as mintSession is. */
export function mintVisitor(of: Pick<Visitor, 'project' | 'nodeId' | 'link' | 'scope'>): Visitor {
  const visitor = Object.freeze({ ...of }) as Visitor
  minted.add(visitor)
  return visitor
}

export function assertVisitor(visitor: Visitor): void {
  if (!minted.has(visitor)) throw new Error('not a Visitor minted by auth/')
}
