import { isNodeKind, type NodeId, type NodeKind, type ProjectId } from '../../domain'
import { type Chunk, chunk } from '../OnDemand'

/**
 * One chunk per kind, loaded when a node of that kind opens. Heavy editors (the spreadsheet alone is
 * 1.4 MB compressed) must never land in the shell's own bundle: add them here, not as static imports.
 */
export const kindViews: Record<NodeKind, Chunk> = {
  doc: chunk(() => import('./doc')),
  sheet: chunk(() => import('./sheet')),
  database: chunk(() => import('./database')),
  app: chunk(() => import('./app')),
  browser: chunk(() => import('./browser')),
  terminal: chunk(() => import('./terminal')),
}

/** What a kind adds to the details column. Most add nothing. */
export const kindDetails: Partial<Record<NodeKind, Chunk>> = {
  doc: chunk(() => import('./doc/details')),
  app: chunk(() => import('./app/details')),
  browser: chunk(() => import('./browser/details')),
  terminal: chunk(() => import('./terminal/details')),
}

/** What a kind shows in the title bar, for what must be seen without opening the details. */
export const kindMarks: Partial<Record<NodeKind, Chunk>> = {
  app: chunk(() => import('./app/mark')),
}

type Ahead = (projectId: ProjectId, nodeId: NodeId) => unknown
/** Reads what is in a node before it is on the screen. It comes with the kind's editor. */
export const kindAhead: Partial<Record<NodeKind, () => Promise<Ahead>>> = {
  doc: () => import('./doc').then((m) => m.ahead),
  sheet: () => import('./sheet').then((m) => m.ahead),
  database: () => import('./database').then((m) => m.ahead),
  app: () => import('./app').then((m) => m.ahead),
}

/**
 * How a kind sits in the main area: `page` reads top to bottom under a large title, `fill` takes
 * everything under the title bar, which then carries the name.
 */
export const kindLayouts: Record<NodeKind, 'page' | 'fill'> = {
  doc: 'page',
  sheet: 'fill',
  database: 'fill',
  app: 'fill',
  browser: 'fill',
  terminal: 'fill',
}

export const fillsMain = (kind: string) => isNodeKind(kind) && kindLayouts[kind] === 'fill'
