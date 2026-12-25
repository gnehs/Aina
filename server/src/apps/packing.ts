/**
 * Makes the versions of one app take less of the disk (docs/decisions/73): the maps of their code are gzipped,
 * and a file that is the same in several of them is on the disk once, under a name in each. A file with more names
 * goes only with the last of them, so cleaning up a version never takes something from another, and nobody has to
 * count. It also means that no file of a version may ever be written in place.
 *
 * New versions and those from before go through here alike. It can stop anywhere and be done again: every file is
 * whole under its name at every moment, and what is done already is left alone. Versions may be cleaned up while
 * it waits.
 */
import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import { link, lstat, open, readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'

const zip = promisify(gzip)

/** Files only aina reads. Browsers are never sent them. */
export const mapFiles = ['map.json', 'server.js.map'] as const
export const zipped = (name: string) => `${name}.gz`
/** Beside `files/`, so it is no file of the app. */
const halfway = '.packing'

const isGone = (e: unknown) => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')
async function orGone<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work
  } catch (e) {
    if (isGone(e)) return null
    throw e
  }
}

/** Puts a file at `path` in one step, however it is made: a whole one is there before and after. */
async function replace(dir: string, path: string, make: (at: string) => Promise<void>): Promise<void> {
  const at = join(dir, halfway)
  // What a stop left there may be another name of a file in use, so it is taken away and never written to.
  await rm(at, { force: true })
  try {
    await make(at)
    await rename(at, path)
  } finally {
    await rm(at, { force: true })
  }
}

async function zipMaps(dir: string): Promise<void> {
  for (const name of mapFiles) {
    const plain = await orGone(readFile(join(dir, name)))
    if (!plain) continue
    const small = await zip(plain)
    await replace(dir, join(dir, zipped(name)), async (at) => {
      const file = await open(at, 'wx')
      try {
        await file.writeFile(small)
        // On the disk before the only other copy goes.
        await file.sync()
      } finally {
        await file.close()
      }
    })
    await rm(join(dir, name), { force: true })
  }
}

class CannotShare extends Error {}

type Found = { readonly dir: string; readonly path: string; readonly stats: Stats }
async function filesIn(dir: string): Promise<Found[]> {
  const entries = (await orGone(readdir(dir, { recursive: true, withFileTypes: true }))) ?? []
  const found: Found[] = []
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name)
    if (!entry.isFile() || path === join(dir, halfway)) continue
    const stats = await orGone(lstat(path))
    if (stats) found.push({ dir, path, stats })
  }
  return found
}

const fileOf = ({ stats }: Found) => `${stats.dev}:${stats.ino}`

/** Only files as large as another one are read. */
async function share(dirs: readonly string[], linkTo: typeof link): Promise<void> {
  const all = (await Promise.all(dirs.map(filesIn))).flat()
  for (const sameSize of Map.groupBy(all, (f) => f.stats.size).values()) {
    // The one with the most names first, then the oldest: the others join it, so a new version moves only its own.
    const files = [...Map.groupBy(sameSize, fileOf).values()].sort((a, b) => b.length - a.length)
    if (files.length < 2) continue
    const byContent = new Map<string, Found[][]>()
    for (const names of files) {
      const content = names[0] && (await orGone(readFile(names[0].path)))
      if (!content) continue
      const hash = createHash('sha256').update(content).digest('hex')
      byContent.set(hash, [...(byContent.get(hash) ?? []), names])
    }
    for (const [most, ...others] of byContent.values()) {
      const kept = most?.[0]
      if (!kept) continue
      for (const { dir, path } of others.flat()) await orGone(replace(dir, path, (at) => linkTo(kept.path, at)))
    }
  }
}

/**
 * `dirs`: the folders of all versions of one app, the oldest first, so that a file that was there before is never
 * replaced by one just written, which a power cut could still take from both. Where the disk cannot give a file
 * two names, or no more of them, each version keeps its own, as it would without this.
 */
export async function pack(dirs: readonly string[], linkTo: typeof link = link): Promise<void> {
  for (const dir of dirs) await orGone(zipMaps(dir))
  try {
    await share(dirs, async (from, to) => {
      try {
        await linkTo(from, to)
      } catch (cause) {
        // Every file system refuses in its own words. Only a version that went meanwhile is something else.
        throw isGone(cause) ? cause : new CannotShare('no second name', { cause })
      }
    })
  } catch (e) {
    if (!(e instanceof CannotShare)) throw e
  }
}
