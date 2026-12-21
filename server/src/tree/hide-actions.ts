import { defineAction } from '../actions/define'
import { idPrefix } from '../core/ids'
import { nodesTable } from '../core/nodes'
import { BasisSchema, NodeIdSchema, ProjectIdSchema, z } from '../core/schema'
import { text } from '../core/text'

/**
 * Marks a node hidden from every agent, or shows it again. Hidden nodes and everything under them
 * are left out of every agent read, search and error (gate/view.ts). People only: an agent could not
 * see a node to show it again, and hiding is a person's call about their own content.
 */
export const setAgentHidden = defineAction({
  name: 'tree.set_agent_hidden',
  summary: text.actions.setAgentHidden,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ projectId: ProjectIdSchema, basis: BasisSchema, nodeId: NodeIdSchema, hidden: z.boolean() }),
  example: {
    projectId: `${idPrefix.project}01JEXAMPLE0000000000000000`,
    basis: 0,
    nodeId: `${idPrefix.node}01JEXAMPLE0000000000000000`,
    hidden: true,
  },
  run(tx, input) {
    const node = tx.node(input.nodeId)
    tx.put(nodesTable, { ...node, agent_hidden: input.hidden ? 1 : 0 })
    return { id: node.id, agentHidden: input.hidden }
  },
})
