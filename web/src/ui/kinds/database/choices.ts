/** Which views of which databases can be put in a doc, in the order the tree has the databases. */
import { childrenOf, type NodeId, type TreeNode } from '../../../domain'
import type { NamedTable, NamedView } from './embedded'

export type Choice = {
  readonly node: TreeNode
  /** `name` is how the table is told from the others; null when the database has only one. */
  readonly tables: readonly {
    readonly id: string
    readonly name: string | null
    readonly views: readonly NamedView[]
  }[]
}

/** `tables` as `database.table_names` answers for a whole project; a database not in `nodes` is left out. */
export function choicesOf(nodes: readonly TreeNode[], tables: readonly (NamedTable & { nodeId: string })[]): Choice[] {
  const under = (parentId: NodeId | null): TreeNode[] => childrenOf(nodes, parentId).flatMap((n) => [n, ...under(n.id)])
  return under(null).flatMap((node) => {
    const own = tables.filter((t) => t.nodeId === node.id)
    if (!own.length) return []
    return [{ node, tables: own.map((t) => ({ id: t.id, name: own.length > 1 ? t.name : null, views: t.views })) }]
  })
}

const folded = (words: string) => words.normalize('NFKC').toLowerCase()

/**
 * What every word typed is found in: the name of the database, of the table or of the view. A table's name
 * counts also where it is not shown.
 */
export function searched(
  choices: readonly Choice[],
  tables: readonly { readonly id: string; readonly name: string }[],
  query: string,
): readonly Choice[] {
  const words = folded(query).split(/\s+/).filter(Boolean)
  if (!words.length) return choices
  const tableName = new Map(tables.map((t) => [t.id, t.name]))
  return choices.flatMap((choice) => {
    const kept = choice.tables.flatMap((table) => {
      const views = table.views.filter((v) => {
        const said = folded(`${choice.node.title}\n${tableName.get(table.id) ?? ''}\n${v.name}`)
        return words.every((w) => said.includes(w))
      })
      return views.length ? [{ ...table, views }] : []
    })
    return kept.length ? [{ node: choice.node, tables: kept }] : []
  })
}

export const viewCount = (choices: readonly Choice[]) =>
  choices.reduce((n, c) => n + c.tables.reduce((m, t) => m + t.views.length, 0), 0)
