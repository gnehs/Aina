import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ProjectId } from '../core/ids'
import { appKeyRows } from './app-keys'
import { appLoginRows } from './app-logins'
import { appNoticeRows } from './app-notices'
import { appReachRows } from './app-reach'
import { appRows } from './apps'
import { automationRows } from './automation'
import { calendarFeedRows } from './calendar-feeds'
import { noticeRows } from './notices'
import type { DataPaths } from './paths'
import { pinRows } from './pins'
import { secretRows } from './secrets'
import { terminalRows } from './terminal'
import { viewLinkRows } from './view-links'

/**
 * Everything a project has outside its own databases, so that deleting it leaves nothing
 * (docs/decisions/36-delete-project.md). A feature that keeps something for a project says so here:
 * rows of aina.db in `projectRows`, files in `places`. belongings.test.ts reads the schema and fails on a
 * table nobody declared; a path of the data folder that `places` does not name does not compile. What a
 * feature holds while it runs (connections, programs) it lets go of in its own `forget`, listed in app.ts.
 */

/** The rows of one table of aina.db that belong to a project. `where` takes the project's id once. */
export type ProjectRows = { readonly table: string; readonly where: string }

/** Read by table and emptied in this order: rows that name another table's come before those they name. */
export const projectRows: readonly ProjectRows[] = [
  ...appRows,
  ...appReachRows,
  ...appNoticeRows,
  ...appKeyRows,
  ...appLoginRows,
  ...terminalRows,
  ...automationRows,
  ...secretRows,
  ...viewLinkRows,
  ...calendarFeedRows,
  ...noticeRows,
  ...pinRows,
  { table: 'browser_log', where: 'project_id = ?' },
  { table: 'agent_access', where: 'project_id = ?' },
  { table: 'agent_projects', where: 'project_id = ?' },
  { table: 'agent_controls', where: 'project_id = ?' },
  { table: 'token_projects', where: 'project_id = ?' },
  { table: 'members', where: 'project_id = ?' },
  { table: 'event_outbox', where: 'project_id = ?' },
  { table: 'project_places', where: 'project_id = ?' },
  { table: 'calendar_hidden', where: 'project_id = ?' },
  { table: 'projects', where: 'id = ?' },
]

/** The programs beside aina that write in the data folder themselves. */
export type Program = 'browser' | 'terminal'
type Places = {
  /**
   * Whose it is to delete. What runs there can put a link where a folder was, between a look and the delete
   * after it, so aina does not go in while there is such a program: it first ends what runs (actions/deletion.ts).
   */
  readonly by: 'aina' | Program
  of(paths: DataPaths, id: ProjectId): readonly string[]
}
/** Folders only: a NAS leaves files of its own anywhere, such as .DS_Store. */
const foldersIn = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((e) => !e.isFile())
        .map((e) => e.name)
    : []

/** Each place in the data folder, and what of one project is in it. */
const places: Readonly<Record<PlaceName, Places>> = {
  /** Its rows: `projectRows`. */
  ainaDb: { by: 'aina', of: () => [] },
  /** One key for the whole server. What it sealed for a project goes with its rows. */
  masterKey: { by: 'aina', of: () => [] },
  /** Copies of a project's databases from before an upgrade: `<time>-<project>-data` and `-log`. */
  preMigration: {
    by: 'aina',
    of: (paths, id) =>
      foldersIn(paths.preMigration)
        .filter((name) => name.includes(`-${id}-`))
        .map((name) => join(paths.preMigration, name)),
  },
  /** Each person's own browser in the project. */
  users: {
    by: 'browser',
    of: (paths, id) => foldersIn(paths.users).map((user) => join(paths.users, user, 'browser', id)),
  },
  /** The folder, and what the program notes about it (terminal/clearing.ts). */
  workspaces: {
    by: 'terminal',
    of: (paths, id) => [join(paths.workspaces, id), join(paths.workspaces, `.${id}.json`)],
  },
  /** Every project's, as npm publishes them. Nothing there says who uses which (apps/packages/store.ts). */
  packages: { by: 'aina', of: () => [] },
  /**
   * The project's smaller pictures (actions/picture-cache.ts). Maps are beside them, one copy for every
   * project that declares the same area (actions/map-cache.ts).
   */
  cache: { by: 'aina', of: (paths, id) => [join(paths.cache, 'pictures', id)] },
  /** Only aina writes here, and what it starts itself: git, builds, imports and exports. */
  project: { by: 'aina', of: (paths, id) => [paths.project(id).dir] },
}

/** Which entry of the data folder a place is. */
export type PlaceName = Exclude<keyof DataPaths, 'root'>

/**
 * Each place of one project by name, for who has to tell them apart (store/usage.ts). `find` reads the data
 * folder, so it can fail for one place without the others.
 */
export const namedPlaces = (paths: DataPaths, id: ProjectId) =>
  (Object.keys(places) as PlaceName[]).map((name) => ({
    name,
    by: places[name].by,
    find: () => places[name].of(paths, id),
  }))

/** Every path that can hold something of the project. Not all of them exist. */
export const placesOf = (paths: DataPaths, id: ProjectId): { readonly path: string; readonly by: Places['by'] }[] =>
  namedPlaces(paths, id).flatMap(({ by, find }) => find().map((path) => ({ path, by })))
