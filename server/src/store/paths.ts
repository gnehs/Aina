import { join } from 'node:path'
import { fail } from '../core/errors'
import type { ProjectId } from '../core/ids'

/**
 * Disk layout, decision 01 §1. Two roots per project:
 *   projects/<id>/    only the aina service touches it: data.db, log.db, snapshots/, blobs/, uploads/, exports/,
 *                     app.git, app-builds/
 *   workspaces/<id>/  the only thing the terminal program mounts: the home of a project's commands
 *
 *   packages/         npm packages apps were built with, as npm sent them. Only a cache: aina gets them again.
 *   cache/            maps/ holds the pieces of the world apps declare (docs/decisions/79), pictures/<project>/
 *                     the smaller copies of pictures (docs/decisions/80). Only a cache.
 *
 *   users/<id>/browser/<project>/  the only thing the browser program mounts: one person's logins in one
 *                                  project. Never in a restore point, an export or a search.
 */
/** For folders with a database in them: who may write there may put another in its place. UMASK only takes away. */
export const folderMode = 0o755

export type DataPaths = ReturnType<typeof dataPaths>

export function dataPaths(root: string) {
  return {
    root,
    ainaDb: join(root, 'aina.db'),
    /** What other services' keys in aina.db are encrypted with (store/vault.ts). */
    masterKey: join(root, 'master.key'),
    preMigration: join(root, 'pre-migration'),
    users: join(root, 'users'),
    workspaces: join(root, 'workspaces'),
    packages: join(root, 'packages'),
    cache: join(root, 'cache'),
    project(id: ProjectId) {
      const dir = join(root, 'projects', id)
      return {
        dir,
        dataDb: join(dir, 'data.db'),
        logDb: join(dir, 'log.db'),
        snapshots: join(dir, 'snapshots'),
        blobs: join(dir, 'blobs'),
        incoming: join(dir, 'incoming'),
        uploads: join(dir, 'uploads'),
        exports: join(dir, 'exports'),
        /** The bare git repo of the project's web pages, and what was built from it. */
        appRepo: join(dir, 'app.git'),
        appBuilds: join(dir, 'app-builds'),
      }
    },
  }
}

/**
 * The same, for everything that serves projects: a project that is not there has no paths. Work that was
 * waiting while its project was deleted ends here, instead of making the folder again.
 */
export function pathsOfExisting(paths: DataPaths, exists: (id: ProjectId) => boolean): DataPaths {
  return { ...paths, project: (id) => (exists(id) ? paths.project(id) : fail.notFound()) }
}
