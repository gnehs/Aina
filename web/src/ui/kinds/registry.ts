import { isNodeKind, type NodeId, type NodeKind, type ProjectId, type Tool } from '../../domain'
import { type Chunk, chunk } from '../OnDemand'
import { docWords } from './doc/words'
import { sheetWords } from './sheet/words'

/** An editor from a package, and that package's words in the language of the page. */
const withWords = async <T>(view: Promise<T>, words: { bring: () => Promise<void> }): Promise<T> =>
  (await Promise.all([view, words.bring()]))[0]

/**
 * One chunk per kind, loaded when a node of that kind opens. Heavy editors (the spreadsheet alone is
 * 1.4 MB compressed) must never land in the shell's own bundle: add them here, not as static imports.
 */
export const kindViews: Record<NodeKind, Chunk> = {
  doc: chunk(() => withWords(import('./doc'), docWords)),
  sheet: chunk(() => withWords(import('./sheet'), sheetWords)),
  database: chunk(() => import('./database')),
  app: chunk(() => import('./app')),
}

/** A row's columns, above its document. It comes with the database's chunk, so an ordinary doc pays nothing. */
export const rowPage = chunk<{
  projectId: ProjectId
  databaseId: NodeId
  id: string
  tableId: string
  /** Whether the page's title can be typed over, which the columns say. */
  onTitleShut: (shut: boolean) => void
}>(() => import('./database/RowPage'))

/** What a kind adds to the details column. Most add nothing. */
export const kindDetails: Partial<Record<NodeKind, Chunk>> = {
  doc: chunk(() => import('./doc/details')),
  app: chunk(() => import('./app/details')),
}

/** A project's terminal and browser are no nodes: each has a page of its own, with its own details. */
export const toolViews: Record<Tool, Chunk> = {
  terminal: chunk(() => import('./terminal')),
  browser: chunk(() => import('./browser')),
}
export const toolDetails: Record<Tool, Chunk> = {
  terminal: chunk(() => import('./terminal/details')),
  browser: chunk(() => import('./browser/details')),
}

/**
 * The details of these are their own from top to bottom: no kind, no icon (the node's menu has that one) and no
 * list of actions under them, which they draw themselves.
 */
export const ownDetails: ReadonlySet<string> = new Set<NodeKind>(['app'])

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
}

export const fillsMain = (kind: string) => isNodeKind(kind) && kindLayouts[kind] === 'fill'
