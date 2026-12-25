import { describe, expect, test } from 'bun:test'
import type { NodeId, TreeNode } from '../../../domain'
import { choicesOf, searched, viewCount } from './choices'

const node = (id: string, title: string, pos: string, parentId: string | null = null) =>
  ({ id: id as NodeId, title, pos, parentId: parentId as NodeId | null, kind: 'database' }) as TreeNode
const view = (id: string, name: string) => ({ id, name, type: 'table' as const })
const table = (nodeId: string, id: string, name: string, ...views: string[]) => ({
  nodeId,
  id,
  name,
  views: views.map((v) => view(`${id}_${v}`, v)),
})

const nodes = [node('b', '住宿', '2'), node('doc', '行程', '1'), node('a', '花費', '1', 'doc'), node('c', '空的', '3')]
const tables = [
  table('b', 'rooms', '房間', '全部'),
  table('a', 'spent', '支出', '全部', '行事曆'),
  table('a', 'budget', '預算', '總覽'),
  table('gone', 'x', '沒有節點', '全部'),
]
const names = (found: ReturnType<typeof searched>) =>
  found.map((c) => [c.node.title, c.tables.map((t) => [t.name, t.views.map((v) => v.name)])])

describe('what can be put in a doc', () => {
  test('databases come as the tree reads, and a table is named only beside another', () => {
    expect(names(choicesOf(nodes, tables))).toEqual([
      [
        '花費',
        [
          ['支出', ['全部', '行事曆']],
          ['預算', ['總覽']],
        ],
      ],
      ['住宿', [[null, ['全部']]]],
    ])
    expect(viewCount(choicesOf(nodes, tables))).toBe(4)
  })

  test('a search goes by the database, the table and the view', () => {
    const all = choicesOf(nodes, tables)
    const found = (q: string) => names(searched(all, tables, q))
    expect(found('住宿')).toEqual([['住宿', [[null, ['全部']]]]])
    expect(found('房間')).toEqual([['住宿', [[null, ['全部']]]]])
    expect(found('預算')).toEqual([['花費', [['預算', ['總覽']]]]])
    expect(found('花費 行事')).toEqual([['花費', [['支出', ['行事曆']]]]])
    expect(found('  ')).toEqual(names(all))
    expect(found('沒有')).toEqual([])
  })
})
