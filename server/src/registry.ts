import { listLogins, logout, logoutOthers, me } from './account/actions'
import type { ActionDef } from './actions/define'
import { nodesTable } from './core/nodes'
import { type AnyTable, eraseTable, type TableResolver } from './core/table'
import { listChanges, undo } from './history/actions'
import { activateProject, createProject, getProject, listProjects, retireProject } from './projects/actions'
import { search } from './search/actions'
import {
  createRestorePoint,
  deleteRestorePoint,
  listRestorePoints,
  rewind,
  treeAtRestorePoint,
} from './timemachine/actions'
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
  listChanges,
  undo,
  createRestorePoint,
  listRestorePoints,
  treeAtRestorePoint,
  rewind,
  deleteRestorePoint,
  search,
  me,
  logout,
  listLogins,
  logoutOthers,
]

const byName = new Map(actions.map((a) => [a.name, a]))
const byTool = new Map(actions.flatMap((a) => (a.mcp ? [[a.mcp.tool, a] as const] : [])))

export const registry = {
  actions,
  byName: (name: string): ActionDef | null => byName.get(name) ?? null,
  byTool: (tool: string): ActionDef | null => byTool.get(tool) ?? null,
}

export type Registry = typeof registry

/** Every tracked table, for undo and the schema test. Kinds add theirs here. */
export const trackedTables: readonly AnyTable[] = [eraseTable(nodesTable)]
const tableByName = new Map(trackedTables.map((t) => [t.name, t]))
export const resolveTable: TableResolver = (name) => tableByName.get(name) ?? null
