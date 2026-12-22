import { describe, expect, test } from 'bun:test'
import type { NodeId, ProjectId, TreeNode } from '../../domain'
import { placeFor, zoneAt } from './file-drop'

const node = (id: string, pos: string, parentId: string | null = null): TreeNode => ({
  id: id as NodeId,
  projectId: 'p' as ProjectId,
  parentId: parentId as NodeId | null,
  kind: 'doc',
  title: id,
  icon: null,
  pos,
})
const a = node('a', '1')
const b = node('b', '2')
const child = node('c', '1', 'b')
const nodes = [a, b, child]

describe('a file over a tree row', () => {
  test('the edges of a row are between, the middle is into', () => {
    expect([zoneAt(0.1), zoneAt(0.5), zoneAt(0.9)]).toEqual(['before', 'into', 'after'])
  })

  test('a project row means last at the top', () => {
    expect(placeFor('into', undefined, nodes, true)).toEqual({ parentId: null })
  })

  test('before the first node is first, before another is after its neighbour', () => {
    expect(placeFor('before', a, nodes, false)).toEqual({ parentId: null, afterId: null })
    expect(placeFor('before', b, nodes, false)).toEqual({ parentId: null, afterId: a.id })
  })

  test('after an open branch is its first child, after a closed one is its next sibling', () => {
    expect(placeFor('after', b, nodes, true)).toEqual({ parentId: b.id, afterId: null })
    expect(placeFor('after', b, nodes, false)).toEqual({ parentId: null, afterId: b.id })
  })
})
