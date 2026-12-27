/**
 * How much of the disk a project takes, part by part (docs/decisions/67-storage-usage.md). It only looks:
 * names and sizes, never what is in a file, so no database is opened beside whoever writes in it. A link is
 * counted as the link it is and never followed. Where the places are comes from belongings.ts.
 */
import { lstat, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { ProjectId } from '../core/ids'
import { namedPlaces, type PlaceName } from './belongings'
import type { DataPaths } from './paths'

export const usageParts = ['content', 'files', 'history', 'points', 'apps', 'terminal', 'browser', 'other'] as const
export type UsagePart = (typeof usageParts)[number]
/** Bytes on the disk. null: it cannot be measured now, which is not the same as nothing. */
export type Parts = Readonly<Record<UsagePart, number | null>>

type InProject = Exclude<keyof ReturnType<DataPaths['project']>, 'dir'>
/** What each thing in a project's folder is. A new one does not compile until it is named here. */
const inProject: Readonly<Record<InProject, UsagePart>> = {
  dataDb: 'content',
  logDb: 'history',
  snapshots: 'points',
  blobs: 'files',
  incoming: 'files',
  uploads: 'files',
  exports: 'other',
  appRepo: 'apps',
  appBuilds: 'apps',
}
/** The same for the places outside it. */
const elsewhere: Readonly<Record<Exclude<PlaceName, 'project'>, UsagePart>> = {
  ainaDb: 'other',
  masterKey: 'other',
  packages: 'other',
  cache: 'other',
  preMigration: 'other',
  users: 'browser',
  workspaces: 'terminal',
}
const sqliteBeside = ['-wal', '-shm', '-journal']

/** By the name an entry of the project's folder has. What nobody knows is 'other', so the total misses nothing. */
function partsByName(paths: DataPaths, id: ProjectId): ReadonlyMap<string, UsagePart> {
  const at = paths.project(id)
  return new Map(
    (Object.keys(inProject) as InProject[]).flatMap((key) => {
      const name = basename(at[key])
      const names = key === 'dataDb' || key === 'logDb' ? [name, ...sqliteBeside.map((end) => name + end)] : [name]
      return names.map((n) => [n, inProject[key]] as const)
    }),
  )
}

/** It went away while we looked, or a file stands where a folder on the way was. */
const isGone = (e: unknown) => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')
/** undefined: there is nothing there. */
async function orGone<T>(work: Promise<T>): Promise<T | undefined> {
  try {
    return await work
  } catch (e) {
    if (isGone(e)) return undefined
    throw e
  }
}

/** How many entries are looked at together. Between two such batches other requests have their turn. */
const together = 32

/** What `path` and everything under it take, as `du` counts: blocks, and a file with two names once. */
async function walk(path: string, seen: Set<string>): Promise<number> {
  let total = 0
  const left = [path]
  const look = async (at: string) => {
    const found = await orGone(lstat(at))
    if (!found) return
    if (found.nlink > 1 && !found.isDirectory()) {
      const file = `${found.dev}:${found.ino}`
      if (seen.has(file)) return
      seen.add(file)
    }
    total += found.blocks * 512
    if (!found.isDirectory()) return
    for (const name of (await orGone(readdir(at))) ?? []) left.push(join(at, name))
  }
  while (left.length > 0) await Promise.all(left.splice(-together).map(look))
  return total
}

/** null when something there may not be read. */
export async function diskBytes(path: string, seen: Set<string> = new Set()): Promise<number | null> {
  try {
    return await walk(path, seen)
  } catch {
    return null
  }
}

/**
 * `terminal` asks the terminal program for the working folder, which belongs to another system user. null:
 * there is no such program here, so the folder is aina's to read, the same rule as for deleting a project.
 */
export async function measureProject(
  paths: DataPaths,
  id: ProjectId,
  terminal: (() => Promise<number | null>) | null,
): Promise<Parts> {
  const parts = Object.fromEntries(usageParts.map((p) => [p, 0])) as Record<UsagePart, number | null>
  const add = (part: UsagePart, bytes: number | null) => {
    const had = parts[part]
    parts[part] = had === null || bytes === null ? null : had + bytes
  }
  const seen = new Set<string>()

  async function projectFolder(dir: string) {
    const byName = partsByName(paths, id)
    let names: string[]
    try {
      const found = await orGone(lstat(dir))
      if (!found) return
      add('other', found.blocks * 512)
      names = found.isDirectory() ? ((await orGone(readdir(dir))) ?? []) : []
    } catch {
      for (const part of [...byName.values(), 'other' as const]) add(part, null)
      return
    }
    for (const name of names) add(byName.get(name) ?? 'other', await diskBytes(join(dir, name), seen))
  }

  for (const { name, by, find } of namedPlaces(paths, id)) {
    if (by === 'terminal' && terminal) {
      add('terminal', await terminal())
      continue
    }
    let found: readonly string[]
    try {
      found = find()
    } catch {
      add(name === 'project' ? 'other' : elsewhere[name], null)
      continue
    }
    for (const path of found) {
      if (name === 'project') await projectFolder(path)
      else add(elsewhere[name], await diskBytes(path, seen))
    }
  }
  return parts
}
