import { join } from 'node:path'
import type { ProjectId } from '../core/ids'

/**
 * Disk layout, decision 01 §1. Two roots per project:
 *   projects/<id>/    only the aina service touches it: data.db, log.db, snapshots/, blobs/, uploads/, exports/,
 *                     app.git, app-builds/
 *   workspaces/<id>/  the only thing the runner mounts (M3): app/, files/, tmp/
 *
 *   users/<id>/browser/<project>/  the only thing the browser program mounts: one person's logins in one
 *                                  project. Never in a restore point, an export or a search.
 */
export type DataPaths = ReturnType<typeof dataPaths>

export function dataPaths(root: string) {
  return {
    root,
    ainaDb: join(root, 'aina.db'),
    preMigration: join(root, 'pre-migration'),
    users: join(root, 'users'),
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
    workspace(id: ProjectId) {
      const dir = join(root, 'workspaces', id)
      return { dir, app: join(dir, 'app'), files: join(dir, 'files'), tmp: join(dir, 'tmp') }
    },
  }
}
