import { defineAction } from '../actions/define'
import { idPrefix } from '../core/ids'
import { nodesTable } from '../core/nodes'
import { BasisSchema, IconSchema, NodeIdSchema, ProjectIdSchema, z } from '../core/schema'
import { text } from '../core/text'

/** The node's icon: one of the set, shown before its title. null puts back the kind's default. */
export const setNodeIcon = defineAction({
  name: 'tree.set_icon',
  summary: text.actions.setNodeIcon,
  mcp: { tool: 'set_node_icon' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    projectId: ProjectIdSchema,
    basis: BasisSchema,
    nodeId: NodeIdSchema,
    icon: IconSchema,
  }),
  example: {
    projectId: `${idPrefix.project}01JEXAMPLE0000000000000000`,
    basis: 0,
    nodeId: `${idPrefix.node}01JEXAMPLE0000000000000000`,
    icon: 'map-point',
  },
  run(tx, input) {
    const node = tx.node(input.nodeId)
    tx.put(nodesTable, { ...node, icon: input.icon })
    return { id: node.id, icon: input.icon }
  },
})
