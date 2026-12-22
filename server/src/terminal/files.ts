/**
 * Reads or writes one file of a project. It runs inside the project's own place, as its user, so a link
 * or a trick with names leads nowhere the project could not go itself. The checks here are what makes the
 * answer clear, and keep a pipe or a device from holding the program up.
 *
 * In: one line of JSON, then the content. Out: one line of JSON, then the content.
 */
import { constants } from 'node:fs'
import { type FileHandle, lstat, mkdir, open, realpath, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'

export type FileJob =
  | { readonly do: 'read'; readonly path: string; readonly offset: number; readonly max: number | null }
  | { readonly do: 'write'; readonly path: string; readonly size: number }
export type FileAnswer =
  | { readonly ok: true; readonly path: string; readonly size: number }
  | {
      readonly ok: false
      readonly code: (typeof refusals)[number]
      readonly detail: string
    }

const refusals = ['no_file', 'outside', 'not_a_file', 'not_allowed', 'disk_full'] as const
/** More than the first line ever holds: a path is at most 4096 bytes. */
export const answerBytes = 64 * 1024
/**
 * The first line, or null when it is not one. The project's own user wrote it, and could have put anything
 * in the helper's place.
 */
export function readAnswer(line: string): FileAnswer | null {
  let a: unknown
  try {
    a = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof a !== 'object' || a === null) return null
  const { ok, path, size, code, detail } = a as Readonly<Record<string, unknown>>
  if (ok === true) {
    if (typeof path !== 'string' || !/^~(\/|$)/.test(path)) return null
    return typeof size === 'number' && Number.isSafeInteger(size) && size >= 0 ? { ok, path, size } : null
  }
  const refusal = refusals.find((r) => r === code)
  return ok === false && refusal && typeof detail === 'string' ? { ok, code: refusal, detail } : null
}

const codes: Record<string, Exclude<FileAnswer, { ok: true }>['code']> = {
  ENOENT: 'no_file',
  ENOTDIR: 'no_file',
  EISDIR: 'not_a_file',
  ENXIO: 'not_a_file',
  ELOOP: 'outside',
  ENOSPC: 'disk_full',
  EDQUOT: 'disk_full',
}
class Refused extends Error {
  constructor(readonly code: (typeof codes)[string]) {
    super(code)
  }
}

/** `home` as the system names it, without links. */
export async function fileJob(home: string, input: AsyncIterable<Uint8Array>, out: (b: Uint8Array) => Promise<void>) {
  const pieces = input[Symbol.asyncIterator]()
  let held = Buffer.alloc(0)
  let line = -1
  while (line < 0) {
    const { value, done } = await pieces.next()
    if (done) return
    held = Buffer.concat([held, value])
    line = held.indexOf(10)
  }
  const job = JSON.parse(held.toString('utf8', 0, line)) as FileJob
  const say = (a: FileAnswer) => out(Buffer.from(`${JSON.stringify(a)}\n`))
  // Given as the project writes it: `~/a`, `a`, or the whole path.
  const asked = job.path.replace(/^~(?=\/|$)/, home)
  const shown = (path: string) => (path === home ? '~' : `~${path.slice(home.length)}`)
  const inside = (path: string) => {
    if (path !== home && !path.startsWith(home + sep)) throw new Refused('outside')
    return path
  }

  let file: FileHandle | null = null
  try {
    if (job.do === 'read') {
      const path = inside(await realpath(resolve(home, asked)))
      // NONBLOCK: opening a pipe nobody writes to would wait forever.
      file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      const info = await file.stat()
      if (!info.isFile()) throw new Refused('not_a_file')
      await say({ ok: true, path: shown(path), size: info.size })
      const end = Math.min(info.size, job.max === null ? info.size : job.offset + job.max)
      const piece = Buffer.alloc(256 * 1024)
      for (let at = job.offset; at < end; ) {
        const { bytesRead } = await file.read(piece, 0, Math.min(piece.length, end - at), at)
        if (!bytesRead) break
        await out(piece.subarray(0, bytesRead))
        at += bytesRead
      }
      return
    }

    const target = resolve(home, asked)
    inside(target)
    await mkdir(dirname(target), { recursive: true })
    const folder = inside(await realpath(dirname(target)))
    const path = join(folder, basename(target))
    // Through a link the file it leads to is written, as an editor would.
    const linked = (await lstat(path).catch(() => null))?.isSymbolicLink()
    const final = linked ? inside(await realpath(path)) : path
    const there = await stat(final).catch(() => null)
    if (there && !there.isFile()) throw new Refused('not_a_file')
    const part = join(dirname(final), `.${basename(final)}.${crypto.randomUUID().slice(0, 8)}.part`)
    try {
      file = await open(part, 'wx', there ? there.mode & 0o777 : 0o644)
      let size = 0
      let piece: Uint8Array = held.subarray(line + 1)
      for (;;) {
        await file.write(piece)
        size += piece.length
        const next = await pieces.next()
        if (next.done) break
        piece = next.value
      }
      // Cut off on the way: the file that was there stays as it was.
      if (size !== job.size) throw new Refused('no_file')
      await file.close()
      file = null
      await rename(part, final)
      await say({ ok: true, path: shown(final), size })
    } finally {
      await rm(part, { force: true })
    }
  } catch (e) {
    const code = e instanceof Refused ? e.code : (codes[(e as NodeJS.ErrnoException).code ?? ''] ?? 'not_allowed')
    await say({ ok: false, code, detail: job.path })
  } finally {
    await file?.close()
  }
}
