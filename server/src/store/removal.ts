import { constants } from 'node:fs'
import { lstat, open, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { failpoint } from './failpoint'

const unlessGone = <T>(work: Promise<T>): Promise<T | null> =>
  work.catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null
    throw e
  })

/**
 * Deletes a file or folder inside `root`, and nothing a link leads to: a link in the way to it is an error,
 * and one found on the way down is deleted itself. Tries everything, then throws what could not be deleted.
 */
export async function removeWithin(root: string, path: string): Promise<void> {
  const below = relative(root, path)
  if (!below || below.startsWith('..') || isAbsolute(below)) throw new Error(`${path} is not inside ${root}`)
  const folder = await unlessGone(realpath(dirname(path)))
  if (folder === null) return
  if (folder !== join(await realpath(root), dirname(below))) {
    throw new Error(`${path}: a link on the way leads to ${folder}`)
  }
  const failed: unknown[] = []
  if (!(await remove(path, failed))) throw new AggregateError(failed, `${path} is not all gone: ${failed[0]}`)
}

/** Enough to see what is wrong. A folder of a hundred thousand files can fail for each of them. */
const told = 10

/**
 * Whether it is gone. One thing that cannot go (a NAS keeps folders of root's in everybody's, such as
 * @eaDir) is no reason to keep what is beside it.
 */
async function remove(path: string, failed: unknown[]): Promise<boolean> {
  try {
    const found = await unlessGone(lstat(path))
    if (!found) return true
    if (found.isDirectory()) {
      let all = true
      for (const name of (await unlessGone(readdir(path))) ?? []) all = (await remove(join(path, name), failed)) && all
      if (all) await unlessGone(rmdir(path))
      return all
    }
    // A file with another name elsewhere is in somebody's backup.
    if (found.isFile() && found.nlink === 1) await empty(path).catch(() => undefined)
    await unlessGone(unlink(path))
    failpoint('delete.first_file_gone')
    return true
  } catch (e) {
    if (failed.length < told) failed.push(e)
    return false
  }
}

/** A download holds its file open and would go on giving out what is deleted. An empty file has nothing left to give. */
async function empty(path: string): Promise<void> {
  // Stored files are read-only, also for the one who owns them. By its handle, so never through a link.
  const found = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  await found.chmod(0o600).finally(() => found.close())
  const file = await open(path, constants.O_WRONLY | constants.O_NOFOLLOW)
  await file.truncate(0).finally(() => file.close())
}
