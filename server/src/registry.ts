import type { ActionDef } from './actions/define'
import { activateProject, createProject, getProject, listProjects, retireProject } from './projects/actions'
import { createNode, deleteNode, moveNode, renameNode, restoreNode } from './tree/actions'

/**
 * The single list of actions. HTTP routes and MCP tools are derived from it. registry.test.ts imports
 * every actions.ts under the action folders and fails if an exported action is missing here.
 */
export const actions: readonly ActionDef[] = [
  createProject,
  listProjects,
  getProject,
  retireProject,
  activateProject,
  createNode,
  renameNode,
  moveNode,
  deleteNode,
  restoreNode,
]

const byName = new Map(actions.map((a) => [a.name, a]))
const byTool = new Map(actions.flatMap((a) => (a.mcp ? [[a.mcp.tool, a] as const] : [])))

export const registry = {
  actions,
  byName: (name: string): ActionDef | null => byName.get(name) ?? null,
  byTool: (tool: string): ActionDef | null => byTool.get(tool) ?? null,
}

export type Registry = typeof registry
