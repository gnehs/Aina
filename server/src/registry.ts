import {
  addPasskey,
  dismissNotice,
  listLogins,
  logout,
  logoutOthers,
  me,
  passkeyOptions,
  removePasskey,
  removePassword,
  security,
  securityLog,
  setPassword,
  unlinkSso,
  updateProfile,
} from './account/actions'
import type { ActionDef } from './actions/define'
import { registerNodeInit } from './actions/kinds'
import {
  createInvite,
  createResetLink,
  issueScimToken,
  listUsers,
  revokeInvite,
  revokeResetLink,
  revokeScimToken,
  setAdmin,
  setDisabled,
  setSsoOnly,
  siteSettings,
  ssoStatus,
  updateSiteSettings,
} from './admin/actions'
import {
  createAgent,
  issueToken,
  listAgents,
  revokeAgent,
  revokeToken,
  setAgentGrant,
  updateAgent,
} from './agents/actions'
import { appRepoTable, appsTable } from './core/apps'
import { nodesTable } from './core/nodes'
import type { z } from './core/schema'
import { type AnyTable, eraseTable, type TableResolver } from './core/table'
import { runExport, saveExport } from './exports/actions'
import { listChanges, undo } from './history/actions'
import { importFile, importRows, importSource, previewImport, previewRows } from './imports/actions'
import { importsTable } from './imports/tables'
import { getApp, nodeVersions, publish, requestPublish } from './kinds/app/actions'
import { initApp } from './kinds/app/init'
import { changeSchemaAction, queryTable, setView, tableRows, writeRowsAction } from './kinds/database/actions'
import { initDatabase } from './kinds/database/load'
import { listTables, querySql } from './kinds/database/sql'
import { dbColumnsTable, dbRowsTable, dbViewsTable } from './kinds/database/tables'
import {
  deleteBlocks,
  docBlocks,
  insertBlocks,
  putBlocks,
  readDoc,
  replaceBlock,
  replaceSpan,
} from './kinds/doc/actions'
import { docBlocksTable } from './kinds/doc/tables'
import {
  cancelUpload,
  deleteFiles,
  downloadUrl,
  finishUpload,
  getFile,
  listFiles,
  moveFiles,
  moveFolder,
  renameFile,
  restoreFiles,
  restoreVersion,
  startUpload,
  tagFiles,
  uploadUrl,
} from './kinds/files/actions'
import { filesTable, versionsTable } from './kinds/files/tables'
import { applyMutations, editSheet, editStructure, loadWorkbook, readSheet, sheetVersion } from './kinds/sheet/actions'
import { initSheet } from './kinds/sheet/snapshot'
import { derivedSheetTables, sheetTables } from './kinds/sheet/tables'
import {
  addMember,
  dismissMemberNotice,
  leaveProject,
  listMembers,
  memberCandidates,
  memberNotices,
  removeMember,
  removeProjectAgent,
  setMemberAgents,
  setMemberRole,
  transferProject,
  unblockAgent,
} from './members/actions'
import {
  activateProject,
  createProject,
  getProject,
  listProjects,
  renameProject,
  retireDraft,
  retireProject,
  setProjectIcon,
} from './projects/actions'
import { search } from './search/actions'
import {
  createRestorePoint,
  deleteRestorePoint,
  listRestorePoints,
  rewind,
  treeAtRestorePoint,
} from './timemachine/actions'
import { createNode, deleteNode, moveNode, renameNode, restoreNode } from './tree/actions'
import { setNodeIcon } from './tree/icon-actions'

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
  setNodeIcon,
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
  updateProfile,
  security,
  setPassword,
  removePassword,
  passkeyOptions,
  addPasskey,
  removePasskey,
  unlinkSso,
  securityLog,
  dismissNotice,
  listUsers,
  createInvite,
  revokeInvite,
  createResetLink,
  revokeResetLink,
  setDisabled,
  setAdmin,
  siteSettings,
  updateSiteSettings,
  ssoStatus,
  setSsoOnly,
  issueScimToken,
  revokeScimToken,
  renameProject,
  setProjectIcon,
  retireDraft,
  listMembers,
  addMember,
  setMemberRole,
  removeMember,
  leaveProject,
  transferProject,
  removeProjectAgent,
  setMemberAgents,
  unblockAgent,
  memberNotices,
  dismissMemberNotice,
  memberCandidates,
  listAgents,
  createAgent,
  updateAgent,
  revokeAgent,
  setAgentGrant,
  issueToken,
  revokeToken,
  loadWorkbook,
  sheetVersion,
  applyMutations,
  readSheet,
  editSheet,
  editStructure,
  readDoc,
  replaceSpan,
  insertBlocks,
  replaceBlock,
  deleteBlocks,
  docBlocks,
  putBlocks,
  queryTable,
  listTables,
  querySql,
  writeRowsAction,
  changeSchemaAction,
  setView,
  tableRows,
  listFiles,
  getFile,
  downloadUrl,
  uploadUrl,
  startUpload,
  cancelUpload,
  finishUpload,
  restoreVersion,
  renameFile,
  moveFiles,
  moveFolder,
  tagFiles,
  deleteFiles,
  restoreFiles,
  previewImport,
  importFile,
  previewRows,
  importRows,
  importSource,
  runExport,
  saveExport,
  getApp,
  requestPublish,
  publish,
  nodeVersions,
]

registerNodeInit('sheet', initSheet)
registerNodeInit('database', initDatabase)
registerNodeInit('app', initApp)

const byName = new Map(actions.map((a) => [a.name, a]))
const byTool = new Map(actions.flatMap((a) => (a.mcp ? [[a.mcp.tool, a] as const] : [])))

export const registry = {
  actions,
  byName: (name: string): ActionDef | null => byName.get(name) ?? null,
  byTool: (tool: string): ActionDef | null => byTool.get(tool) ?? null,
}

export type Registry = typeof registry

/** Every tracked table, for undo and the schema test. Kinds add theirs here. */
export const trackedTables: readonly AnyTable[] = [
  eraseTable(nodesTable),
  ...sheetTables,
  eraseTable(docBlocksTable),
  eraseTable(dbColumnsTable),
  eraseTable(dbRowsTable),
  eraseTable(dbViewsTable),
  eraseTable(filesTable),
  eraseTable(versionsTable),
  eraseTable(importsTable),
  eraseTable(appsTable),
  eraseTable(appRepoTable),
]
/** Tables of computed values: no _rev, no log, no undo. The schema test checks them too. */
export const derivedTables: readonly AnyTable[] = derivedSheetTables
const tableByName = new Map(trackedTables.map((t) => [t.name, t]))
export const resolveTable: TableResolver = (name) => tableByName.get(name) ?? null

/**
 * The same actions keyed by name, for the web client's types (web/src/api/contract.ts imports them
 * with `import type`, so nothing here is bundled). contract.test.ts checks it matches `actions`.
 */
export const contracted = {
  'projects.create': createProject,
  'projects.list': listProjects,
  'projects.get': getProject,
  'projects.retire': retireProject,
  'projects.activate': activateProject,
  'tree.create_node': createNode,
  'tree.rename_node': renameNode,
  'tree.move_node': moveNode,
  'tree.delete_node': deleteNode,
  'tree.restore_node': restoreNode,
  'tree.set_icon': setNodeIcon,
  'history.list_changes': listChanges,
  'history.undo': undo,
  'timemachine.create_restore_point': createRestorePoint,
  'timemachine.list_restore_points': listRestorePoints,
  'timemachine.tree_at': treeAtRestorePoint,
  'timemachine.rewind': rewind,
  'timemachine.delete_restore_point': deleteRestorePoint,
  'search.query': search,
  'account.me': me,
  'account.logout': logout,
  'account.list_logins': listLogins,
  'account.logout_others': logoutOthers,
  'account.update_profile': updateProfile,
  'account.security': security,
  'account.set_password': setPassword,
  'account.remove_password': removePassword,
  'account.passkey_options': passkeyOptions,
  'account.add_passkey': addPasskey,
  'account.remove_passkey': removePasskey,
  'account.unlink_sso': unlinkSso,
  'account.security_log': securityLog,
  'account.dismiss_notice': dismissNotice,
  'admin.list_users': listUsers,
  'admin.create_invite': createInvite,
  'admin.revoke_invite': revokeInvite,
  'admin.create_reset_link': createResetLink,
  'admin.revoke_reset_link': revokeResetLink,
  'admin.set_disabled': setDisabled,
  'admin.set_admin': setAdmin,
  'admin.settings': siteSettings,
  'admin.update_settings': updateSiteSettings,
  'admin.sso': ssoStatus,
  'admin.set_sso_only': setSsoOnly,
  'admin.issue_scim_token': issueScimToken,
  'admin.revoke_scim_token': revokeScimToken,
  'projects.rename': renameProject,
  'projects.set_icon': setProjectIcon,
  'projects.retire_draft': retireDraft,
  'members.list': listMembers,
  'members.add': addMember,
  'members.set_role': setMemberRole,
  'members.remove': removeMember,
  'members.leave': leaveProject,
  'members.transfer': transferProject,
  'members.remove_agent': removeProjectAgent,
  'members.candidates': memberCandidates,
  'members.set_member_agents': setMemberAgents,
  'members.unblock_agent': unblockAgent,
  'members.notices': memberNotices,
  'members.dismiss_notice': dismissMemberNotice,
  'agents.list': listAgents,
  'agents.create': createAgent,
  'agents.update': updateAgent,
  'agents.revoke': revokeAgent,
  'agents.set_grant': setAgentGrant,
  'agents.issue_token': issueToken,
  'agents.revoke_token': revokeToken,
  'sheet.load': loadWorkbook,
  'sheet.version': sheetVersion,
  'sheet.apply': applyMutations,
  'sheet.read': readSheet,
  'sheet.edit_range': editSheet,
  'sheet.edit_structure': editStructure,
  'doc.read': readDoc,
  'doc.replace_span': replaceSpan,
  'doc.insert_blocks': insertBlocks,
  'doc.replace_block': replaceBlock,
  'doc.delete_blocks': deleteBlocks,
  'doc.blocks': docBlocks,
  'doc.put_blocks': putBlocks,
  'database.query': queryTable,
  'database.tables': listTables,
  'database.sql': querySql,
  'database.write_rows': writeRowsAction,
  'database.change_schema': changeSchemaAction,
  'database.set_view': setView,
  'database.rows': tableRows,
  'files.list': listFiles,
  'files.get': getFile,
  'files.download_url': downloadUrl,
  'files.upload_url': uploadUrl,
  'files.start_upload': startUpload,
  'files.cancel_upload': cancelUpload,
  'files.upload': finishUpload,
  'files.restore_version': restoreVersion,
  'files.rename': renameFile,
  'files.move': moveFiles,
  'files.move_folder': moveFolder,
  'files.tag': tagFiles,
  'files.delete': deleteFiles,
  'files.restore': restoreFiles,
  'import.preview': previewImport,
  'import.run': importFile,
  'import.preview_rows': previewRows,
  'import.rows': importRows,
  'import.source': importSource,
  'export.run': runExport,
  'export.save': saveExport,
  'apps.get': getApp,
  'apps.request_publish': requestPublish,
  'apps.publish': publish,
  'apps.versions': nodeVersions,
} as const

type Contracted = typeof contracted

/** What each action takes on the wire and what its `value` is on success. */
export type ActionContract = {
  readonly [K in keyof Contracted]: {
    readonly input: z.input<Contracted[K]['input']>
    readonly output: Awaited<ReturnType<Contracted[K]['run']>>
  }
}

export type { ActionError, ChangeReceipt, Outcome } from './core/errors'
