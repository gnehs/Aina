import type { WriteTx } from '../changes/committer'
import type { NodeId } from '../core/ids'
import type { NodeKind, RestorableKind } from '../core/kinds'
import { type Row, type RuleReader, rowKey, sameContent, type TableDef } from '../core/table'
import type { ReadView } from '../gate/view'
import type { PrepareContext, ReadAction } from './define'

/** Content a kind writes when one of its nodes is created, in the same transaction as the node row. */
export type NodeInit = (tx: WriteTx, nodeId: NodeId) => void

const inits = new Map<NodeKind, NodeInit>()

/**
 * Called once per kind by registry.ts. The tree may not import kinds/, so the kinds hand their
 * initializers over here instead of tree/actions.ts naming them.
 */
export function registerNodeInit(kind: NodeKind, init: NodeInit): void {
  if (inits.has(kind)) throw new Error(`registerNodeInit: ${kind} is already registered`)
  inits.set(kind, init)
}

export function initNode(tx: WriteTx, kind: NodeKind, nodeId: NodeId): void {
  inits.get(kind)?.(tx, nodeId)
}

/** What a part of a node is called for this reader, such as one table of a database; null when it is not there. */
export type PartName = (view: ReadView, nodeId: NodeId, partId: string) => string | null

const partNames = new Map<string, PartName>()

/** Called by registry.ts for kinds whose nodes have parts, so that one kind can name another's. */
export function registerPartName(kind: NodeKind, nameOf: PartName): void {
  if (partNames.has(kind)) throw new Error(`registerPartName: ${kind} is already registered`)
  partNames.set(kind, nameOf)
}

/** The title of a node, with the part of it that `partId` means, or null when the reader cannot see the node. */
export function titleWithPart(view: ReadView, nodeId: NodeId, partId: string): string | null {
  const node = view.findNode(nodeId)
  if (!node) return null
  const part = partId ? partNames.get(node.kind)?.(view, nodeId, partId) : null
  return part && part !== node.title ? `${node.title}・${part}` : node.title
}

/** A row's document that is there (gate/view.ts). */
export type RowDoc = { readonly databaseId: NodeId; readonly tableId: string; readonly rowId: string }

let renameDoc: ((tx: WriteTx, doc: RowDoc, title: string) => void) | null = null

/** The title of a row's document is a cell of the row, which the database kind writes. */
export function registerRowDocRename(rename: (tx: WriteTx, doc: RowDoc, title: string) => void): void {
  if (renameDoc) throw new Error('registerRowDocRename: already registered')
  renameDoc = rename
}

export function renameRowOf(tx: WriteTx, doc: RowDoc, title: string): void {
  renameDoc?.(tx, doc, title)
}

/** What a new document is given from Markdown, and what has been written in one: the doc kind's to say. */
export type DocContent = {
  prepare(view: ReadView, ctx: PrepareContext, markdown: string): Promise<NodeInit>
  /** Whether any of the text of this document was written at version `rev` or later. */
  writtenSince(read: RuleReader, nodeId: NodeId, rev: number): boolean
}

let docs: DocContent | null = null

/** Called once by registry.ts: the database kind makes documents for rows, and may not import the doc kind. */
export function registerDocContent(content: DocContent): void {
  if (docs) throw new Error('registerDocContent: already registered')
  docs = content
}

export function docContent(): DocContent {
  if (!docs) throw new Error('registerDocContent: nothing is registered')
  return docs
}

/** Takes what a node had out of a restore point, and gives back the write that makes the node have it again. */
export type Taken = (past: ReadView, nodeId: NodeId) => NodeInit

/** One tracked table a kind keeps its content in, each row under its node. */
export type NodeTable = { readonly name: string; readonly take: Taken }

/** Only rows that differ are written, so a sheet of which one row was changed costs one row. */
export function nodeTable<R extends Row & { readonly node_id: string }>(table: TableDef<R>): NodeTable {
  return {
    name: table.name,
    take(past, nodeId) {
      const then = past.listSince(table, nodeId, -1)
      return (tx) => {
        const now = new Map(tx.listSince(table, nodeId, -1).map((r) => [rowKey(table, r), r]))
        for (const row of then) {
          const key = rowKey(table, row)
          if (!sameContent(table, now.get(key) ?? null, row)) tx.put(table, row)
          now.delete(key)
        }
        for (const row of now.values()) tx.del(table, row)
      }
    },
  }
}

/** How one node of a kind is looked at and put back as a restore point has it (decision 35). */
export type KindHistory = {
  /** Every tracked table its content is in. They go back together, so what they say of each other still holds. */
  readonly tables: readonly NodeTable[]
  /** What its screen reads with. Each answers from a point as it does from now. */
  readonly reads: readonly ReadAction[]
  /** For a derived table that must not go back in time: takes from the point what the node may lack. */
  readonly carry?: Taken
}
export type KindHistories = { readonly [K in NodeKind]: K extends RestorableKind ? KindHistory : null }

let histories: KindHistories | null = null

/** Called once by registry.ts, for the same reason as registerNodeInit. */
export function registerKindHistories(all: KindHistories): void {
  if (histories) throw new Error('registerKindHistories: already registered')
  histories = all
}

export const historyOf = (kind: string): KindHistory | null =>
  histories && Object.hasOwn(histories, kind) ? histories[kind as NodeKind] : null

/** A screen's read by its name, or null for anything that is not one. */
export const screenRead = (name: string): ReadAction | null =>
  Object.values(histories ?? {})
    .flatMap((h) => h?.reads ?? [])
    .find((a) => a.name === name) ?? null
