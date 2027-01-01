import type { VisitorScope } from './apps'
import type { NodeId, ProjectId, UserId, ViewLinkId } from './ids'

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

/**
 * Whoever asked with the secret of a calendar subscription (docs/decisions/88): it stands for one person's
 * reading of one calendar. It is no Session and no Visitor, so the only thing that takes it is Gate.feed.
 */
export type FeedReader = Minted & {
  readonly kind: 'feed'
  readonly feedId: string
  readonly user: UserId
  /** null: the calendar of all projects. */
  readonly project: ProjectId | null
}

/** Reserved for auth/ (layers.ts). */
export function mintFeedReader(of: Omit<FeedReader, typeof visitorBrand | 'kind'>): FeedReader {
  const reader = Object.freeze({ kind: 'feed' as const, ...of }) as FeedReader
  minted.add(reader)
  return reader
}

export function assertFeedReader(reader: FeedReader): void {
  if (!minted.has(reader) || reader.kind !== 'feed') throw new Error('not a FeedReader minted by auth/')
}
