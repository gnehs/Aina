/**
 * Module layering as data. layers.test.ts reads every source file's imports and fails on a violation.
 * Paths are relative to server/src. A file belongs to the first layer whose `paths` entry prefixes it.
 */
export type Layer = {
  readonly name: string
  readonly paths: readonly string[]
  readonly mayImport: readonly string[] | 'all'
}

const actionFolders = [
  'account/',
  'admin/',
  'members/',
  'agents/',
  'tree/',
  'projects/',
  'history/',
  'timemachine/',
  'search/',
  'automation/',
  'skills/',
  'about/',
  'notices/',
  'kinds/',
]

const openers = [
  ...['store/', 'migrations/', 'auth/', 'gate/', 'fts/', 'changes/', 'snapshots/', 'actions/', 'testing/'],
  ...['app.ts', 'main.ts', 'cli.ts'],
]

export const layers: readonly Layer[] = [
  { name: 'testing', paths: ['testing/'], mayImport: 'all' },
  { name: 'core', paths: ['core/'], mayImport: [] },
  { name: 'isolate', paths: ['isolate/'], mayImport: ['core'] },
  { name: 'store', paths: ['store/'], mayImport: ['core'] },
  { name: 'migrations', paths: ['migrations/'], mayImport: ['core', 'store'] },
  { name: 'auth', paths: ['auth/'], mayImport: ['core', 'store'] },
  { name: 'gate', paths: ['gate/'], mayImport: ['core', 'store'] },
  { name: 'fts', paths: ['fts/'], mayImport: ['core', 'store', 'gate'] },
  { name: 'changes', paths: ['changes/'], mayImport: ['core', 'store', 'gate', 'fts'] },
  { name: 'snapshots', paths: ['snapshots/'], mayImport: ['core', 'store', 'gate', 'changes', 'migrations'] },
  // Agents' web pages: their git repo, their builds and what stands at each one's address (docs/decisions/13).
  { name: 'apps', paths: ['apps/'], mayImport: ['core', 'store', 'gate', 'changes', 'isolate'] },
  // What the programs beside aina share: the socket to aina and the only way out to the network.
  { name: 'programs', paths: ['programs/'], mayImport: ['core'] },
  // The browser program and aina's end of its socket. It runs web pages, so it never sees a database or a session.
  { name: 'browser', paths: ['browser/'], mayImport: ['core', 'programs'] },
  // The terminal program and aina's end of its socket. It runs what agents write, so it knows projects by id only.
  { name: 'terminal', paths: ['terminal/'], mayImport: ['core', 'programs'] },
  // The program that runs the server side of apps, and aina's end of its socket (docs/decisions/28). It
  // runs what agents write, so it knows an app and a person by name only.
  { name: 'backend', paths: ['backend/'], mayImport: ['core', 'programs'] },
  {
    name: 'actions',
    paths: ['actions/'],
    mayImport: [
      'core',
      'store',
      'gate',
      'fts',
      'changes',
      'snapshots',
      'apps',
      'browser',
      'terminal',
      'backend',
      'programs',
    ],
  },
  // Runs SQL agents write. It may open a database, but only one in memory (restrictedSymbols).
  { name: 'sql', paths: ['sql/'], mayImport: ['core', 'store', 'isolate'] },
  { name: 'features', paths: actionFolders, mayImport: ['core', 'actions', 'isolate', 'sql'] },
  // One file becomes a sheet, a database or a doc, so this is the one place that writes several kinds.
  { name: 'imports', paths: ['imports/'], mayImport: ['core', 'actions', 'isolate', 'features'] },
  // The way back out: reads several kinds. It takes from imports only the shape of what did not fit.
  { name: 'exports', paths: ['exports/'], mayImport: ['core', 'actions', 'isolate', 'features', 'imports'] },
  { name: 'registry', paths: ['registry.ts'], mayImport: ['core', 'actions', 'features', 'imports', 'exports'] },
  { name: 'adapters', paths: ['adapters/'], mayImport: ['core', 'actions', 'auth', 'registry', 'apps'] },
  { name: 'app', paths: ['app.ts', 'main.ts', 'cli.ts', 'layers.ts'], mayImport: 'all' },
]

/** Packages that may be imported only from the listed files or folders. */
export const packageHomes: Readonly<Record<string, readonly string[]>> = {
  'bun:sqlite': ['store/sqlite.ts'],
  // Calls into the system by hand: what a child locks itself in with, and what a program uses on a Mac.
  'bun:ffi': ['isolate/', 'programs/footprint.ts', 'testing/'],
  hono: ['adapters/http.ts'],
  '@hono/bun': ['main.ts'],
  '@modelcontextprotocol/sdk': ['adapters/mcp.ts', 'testing/'],
  '@blocknote/core': ['kinds/doc/markdown.ts'],
  jsdom: ['kinds/doc/markdown.ts'],
  // They open files other people made, which happens only in the importer's child process.
  exceljs: ['imports/xlsx.ts', 'imports/book.ts', 'exports/sheet.ts', 'exports/table.ts'],
  mammoth: ['imports/document.ts'],
  jszip: ['imports/zip.ts', 'imports/xlsx.ts', 'exports/doc.ts'],
  // Opens HEIC files people brought, which happens only in a child process.
  'libheif-js': ['kinds/files/smaller/child.ts'],
  // Files are built only in the exporter's child process.
  docx: ['exports/doc.ts'],
  // Only the child process that builds loads it, and nothing of an app's own code runs even there.
  'esbuild-wasm': ['apps/bundle.ts'],
  // Reads the package.json of npm packages, in that same child process.
  'resolve.exports': ['apps/bundle.ts', 'apps/packages/modules.ts'],
}

/** Exported names that only some layers may import, even from a layer they may otherwise use. */
export const restrictedSymbols: readonly {
  readonly from: string
  readonly name: string
  readonly allowed: readonly string[]
}[] = [
  { from: 'gate/gate.ts', name: 'storeOf', allowed: ['gate/', 'changes/', 'snapshots/', 'fts/', 'apps/', 'testing/'] },
  // Whoever runs SQL an agent wrote never holds a way to open a file.
  { from: 'store/sqlite.ts', name: 'openDb', allowed: openers },
  { from: 'core/actor.ts', name: 'mintSession', allowed: ['auth/'] },
  { from: 'core/visitor.ts', name: 'mintVisitor', allowed: ['auth/'] },
  // Formulas are other people's programs: the server reaches the engine only through the isolate.
  { from: 'kinds/sheet/engine.ts', name: 'openEngine', allowed: ['kinds/sheet/engine-child.ts', 'testing/'] },
]
