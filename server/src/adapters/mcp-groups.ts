/**
 * The groups of tools an MCP address may ask for, as in `/mcp?tools=data,app`, so a client that does
 * one kind of work reads a shorter list. A group only says what is listed. It is no permission: what a
 * session may do is decided where it always is (actions/invoke.ts).
 *
 * Every tool is in a group (testing/tool-list.test.ts). `core` comes with whatever else is asked for.
 */
const browser = [
  'browser_open',
  'browser_read',
  'browser_act',
  'browser_screenshot',
  'browser_devtools',
  'request_help',
  'request_approval',
  'list_secrets',
]
const terminal = ['run_command', 'check_command', 'read_file', 'write_file', 'edit_file', 'copy_file']
const exporting = ['export_node', 'save_export']
/** Where a file in the library comes from and is found: what a picture, an import or an avatar starts with. */
const library = ['list_files', 'create_upload_url']

export const toolGroups: Readonly<Record<string, readonly string[]>> = {
  core: [
    'list_projects',
    'get_project',
    'create_project',
    'search',
    'create_node',
    'rename_node',
    'move_node',
    'delete_node',
    'restore_node',
    'list_changes',
    'undo',
    'read_skill',
    'introduce',
    'whoami',
  ],
  docs: [
    'draw_picture',
    'read_doc',
    'edit_doc',
    'insert_doc',
    'replace_doc_block',
    'delete_doc_blocks',
    ...library,
    ...exporting,
  ],
  data: [
    'list_tables',
    'query_table',
    'query_sql',
    'list_events',
    'write_rows',
    'write_tables',
    'add_row_doc',
    'change_schema',
    'change_tables',
    'change_view',
    'read_sheet',
    'edit_sheet',
    'edit_sheet_structure',
    'preview_import',
    'import_file',
    'preview_import_rows',
    'import_rows',
    'import_tables',
    ...library,
    ...exporting,
  ],
  files: [
    'list_files',
    'get_file',
    'get_download_url',
    'create_upload_url',
    'draw_picture',
    'restore_file_version',
    'rename_file',
    'move_files',
    'move_folder',
    'tag_files',
    'delete_files',
    'restore_files',
    'preview_import',
    'import_file',
    ...exporting,
  ],
  app: ['get_app', 'get_app_logs', 'call_app', 'publish_app', 'suggest_login', ...terminal, ...browser],
  terminal,
  browser,
  automation: [
    'list_triggers',
    'save_trigger',
    'delete_trigger',
    'pause_triggers',
    'run_trigger',
    'list_runs',
    'get_run',
    'list_secrets',
    'send_request',
  ],
  manage: [
    'rename_project',
    'set_project_icon',
    'set_node_icon',
    'retire_draft',
    'retire_project',
    'activate_project',
    'create_restore_point',
    'list_restore_points',
    'tree_at_restore_point',
    'set_avatar',
  ],
}

export type Selection = { readonly groups: readonly string[]; readonly tools: ReadonlySet<string> }

/**
 * What the `tools` of an address ask for. null: nothing was asked, so everything is listed. A name
 * that is no group is refused rather than passed over: a typo would otherwise look like a short list.
 */
export function selectTools(asked: readonly string[]): { selection: Selection | null } | { unknown: string[] } {
  const names = [...new Set(asked.flatMap((v) => v.split(',')).map((v) => v.trim()))].filter(Boolean)
  if (!names.length) return { selection: null }
  const unknown = names.filter((n) => !Object.hasOwn(toolGroups, n))
  if (unknown.length) return { unknown }
  const groups = [...new Set(['core', ...names])]
  return { selection: { groups, tools: new Set(groups.flatMap((g) => toolGroups[g] ?? [])) } }
}

export const groupsWith = (tool: string): string[] =>
  Object.entries(toolGroups).flatMap(([group, tools]) => (tools.includes(tool) ? [group] : []))
