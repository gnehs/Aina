/**
 * What is left to do once a project is deleted (docs/decisions/36-delete-project.md). The transaction that
 * deleted it is over, so nobody can reach it any more; whatever still works on its files, and the files, go
 * here. aina.db names every project ever deleted, and this makes the disk agree with that. It can stop at
 * any point and run again: at start, and every few minutes for what could not be deleted then.
 */
import { lstatSync } from 'node:fs'
import type { ProjectId } from '../core/ids'
import type { AinaDb } from '../store/aina-db'
import { type Program, placesOf } from '../store/belongings'
import { failpoint } from '../store/failpoint'
import type { DataPaths } from '../store/paths'
import { removeWithin } from '../store/removal'
import type { ServiceDeps } from './services'

/** Ends everything a part does for a deleted project, whoever it does it for. Safe to repeat. `at`: where the files are. */
export type Forget = (id: ProjectId, at: ReturnType<DataPaths['project']>) => void | Promise<void>
/** For a part that holds on to no project between two calls. */
export const nothing: Forget = () => undefined

export type DeletionDeps = {
  readonly aina: AinaDb
  /** All of them: a deleted project's too. */
  readonly paths: DataPaths
  /** What each part of aina lets go of, in this order. A new part does not compile until it says. */
  readonly keepers: { readonly [part in Exclude<keyof ServiceDeps, 'deletion'>]: Forget }
  /** Whether this aina has that program, reachable now or not. Then its places are its to delete, in `keepers`. */
  readonly has: (program: Program) => boolean
  readonly log: (message: string, error?: unknown) => void
}

/** Whether something is there. A file where a folder on the way should be means that it is not. */
function there(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOTDIR') return false
    throw e
  }
}

export function createDeletion(deps: DeletionDeps) {
  const { aina, paths } = deps
  /** Deleted since this process started, and what lets go of them. */
  const held = new Map<ProjectId, Promise<void>>()
  let last: Promise<unknown> = Promise.resolve()
  let closed = false

  /** What stays for the same reason every few minutes is said once. */
  const said = new Set<string>()
  function tell(what: string, error?: unknown): void {
    const key = `${what} ${error}`
    if (said.has(key)) return
    said.add(key)
    deps.log(`deleting a project, ${what}:`, error)
  }

  const left = (id: ProjectId) => placesOf(paths, id).filter((p) => there(p.path))

  /** One part that fails is no reason to keep the rest. */
  async function attempt(what: string, work: () => void | Promise<void>): Promise<void> {
    if (closed) return
    try {
      await work()
    } catch (e) {
      tell(what, e)
    }
  }

  async function letGo(id: ProjectId): Promise<void> {
    for (const [part, forget] of Object.entries(deps.keepers)) {
      await attempt(`${part} of ${id}`, () => forget(id, paths.project(id)))
    }
  }

  async function clear(id: ProjectId): Promise<void> {
    await (held.get(id) ?? letGo(id))
    for (const { path, by } of left(id)) {
      if (by !== 'aina' && deps.has(by)) {
        tell(path, `still there, and the ${by} program's to delete`)
        continue
      }
      await attempt(path, async () => {
        await removeWithin(paths.root, path)
        failpoint('delete.first_place_gone')
      })
    }
    // The deleted rows are zeros in aina.db itself, but its -wal file has them as they were until this.
    await attempt('aina.db', () => aina.db.checkpoint())
    held.delete(id)
  }

  /** Clears what is left of every deleted project. One run at a time; resolves when this one is over. */
  function settle(): Promise<void> {
    const run = last.then(async () => {
      if (closed) return
      for (const id of aina.deletedProjects()) {
        await attempt(id, async () => {
          if (held.has(id) || left(id).length > 0) await clear(id)
        })
      }
    })
    last = run.catch(() => undefined)
    return run
  }

  return {
    settle,
    /**
     * The project is gone when this returns, and whoever is still busy in it is cut off right after. Its files
     * wait for those of another being deleted. Nobody waits for either.
     */
    delete(id: ProjectId, record: () => void): void {
      aina.deleteProject(id, new Date().toISOString(), record)
      held.set(
        id,
        Promise.resolve().then(() => letGo(id)),
      )
      settle().catch((e) => tell(id, e))
    },
    /** What is not done by now is done after the next start. */
    close(): void {
      closed = true
    },
  }
}
export type Deletion = ReturnType<typeof createDeletion>
