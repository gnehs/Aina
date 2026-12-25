/**
 * How much of the disk each project takes, for its owner, and for an admin those of everyone else by name
 * and size (docs/decisions/67-storage-usage.md). It reads and keeps nothing: each question is measured anew.
 */
import { statfs } from 'node:fs/promises'
import { assertSession, type Session } from '../core/actor'
import { fail } from '../core/errors'
import type { ProjectId } from '../core/ids'
import type { ProjectLifecycle } from '../core/lifecycle'
import type { AinaDb } from '../store/aina-db'
import type { DataPaths } from '../store/paths'
import { measureProject, type Parts, usageParts } from '../store/usage'

export type ProjectUsage = {
  readonly id: ProjectId
  readonly name: string
  readonly icon: string | null
  readonly state: ProjectLifecycle
  /** What could be measured, added up. */
  readonly total: number
  readonly parts: Parts
}
/** `clearable`: how much of the terminal's folder is packages that come back by themselves. */
export type OwnUsage = ProjectUsage & { readonly clearable: number }
export type OthersUsage = ProjectUsage & { readonly owner: string }

export type UsageDeps = {
  readonly aina: AinaDb
  readonly paths: DataPaths
  /** What a project's working folder takes, asked of the terminal program. null: this aina has none. */
  readonly terminalFolder: ((id: ProjectId) => Promise<number | null>) | null
  /** How much of that can be cleared. */
  readonly clearable: (id: ProjectId) => Promise<number>
}

/** A smaller folder is not looked through for something to clear. */
const worthLooking = 1024 * 1024

export function createUsage(deps: UsageDeps) {
  const { aina, paths, terminalFolder, clearable } = deps
  /** Each project is measured once at a time: who asks meanwhile gets the same answer. */
  const measuring = new Map<ProjectId, Promise<Parts>>()

  function measure(id: ProjectId): Promise<Parts> {
    let found = measuring.get(id)
    if (!found) {
      found = measureProject(paths, id, terminalFolder && (() => terminalFolder(id))).finally(() =>
        measuring.delete(id),
      )
      measuring.set(id, found)
    }
    return found
  }

  const isAdmin = (userId: string) => {
    const user = aina.user(userId as Parameters<AinaDb['user']>[0])
    return user?.isAdmin === true && !user.disabled
  }

  const free = () =>
    statfs(paths.root).then(
      (s) => s.bavail * s.bsize,
      () => null,
    )

  return {
    async read(session: Session) {
      assertSession(session)
      if (session.actor.kind !== 'human') return fail.notFound()
      const me = session.actor.userId
      const all = isAdmin(me)
      const measured = new Map<ProjectId, Parts>()
      const toClear = new Map<ProjectId, number>()
      // One after the other: a disk, and the terminal program, have other things to do too.
      for (const p of aina.projectSummaries()) {
        if (!all && p.owner !== me) continue
        const parts = await measure(p.id)
        measured.set(p.id, parts)
        if (p.owner === me && (parts.terminal ?? 0) > worthLooking) toClear.set(p.id, await clearable(p.id))
      }
      const freeBytes = all ? await free() : null

      // It took a while: a project may be gone or be someone else's by now, and an admin no longer one.
      const admin = all && isAdmin(me)
      const mine: OwnUsage[] = []
      const others: OthersUsage[] = []
      for (const { id, owner } of aina.projectSummaries()) {
        const parts = measured.get(id)
        const facts = parts && aina.project(id)
        if (!parts || !facts || (owner !== me && !admin)) continue
        const usage: ProjectUsage = {
          id,
          name: facts.name,
          icon: facts.icon,
          state: facts.lifecycle,
          total: usageParts.reduce((n, part) => n + (parts[part] ?? 0), 0),
          parts,
        }
        if (owner === me) mine.push({ ...usage, clearable: toClear.get(id) ?? 0 })
        else others.push({ ...usage, owner: aina.user(owner)?.name ?? owner })
      }
      return { mine, others: admin ? others : null, freeBytes: admin ? freeBytes : null }
    },
  }
}
export type Usage = ReturnType<typeof createUsage>
