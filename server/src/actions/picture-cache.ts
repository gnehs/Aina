/**
 * Smaller copies of pictures (docs/decisions/80), in `<data>/cache/pictures/<project>/`, made when they are
 * first asked for. A file is named by what the original holds, so it is never out of date, and its mtime
 * says when it was last wanted. There are no rows: the whole folder may go and is made again.
 *
 * Who may see a picture is not asked here. Every caller has found the original for the one asking first.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProjectId } from '../core/ids'
import { makesSmaller, type PictureSize, pictureRecipe, pictureSizes } from '../core/pictures'
import type { ServedFile } from './files'

/** How one go at a picture ended. */
export type Attempt =
  /** It is at `to`. */
  | { readonly kind: 'made' }
  /** This file has none, now and every other time. */
  | { readonly kind: 'original' }
  /** Not now, and nothing is held against the file. */
  | { readonly kind: 'later' }
  /** The child was lost on the way, which may be the machine's doing: left alone for a while, then tried again. */
  | { readonly kind: 'lost'; readonly why: 'crashed' | 'timeout' }

/** `owner`: whose turn it takes among everyone's jobs. A child only ever works for one. */
export type MakeSmaller = (
  owner: string,
  job: { readonly from: string; readonly to: string; readonly side: number },
) => Promise<Attempt>

export type PictureTiming = {
  /** How long a request waits for a picture. It is still made. */
  readonly waitMs: number
  /** How long a file is left alone after its child was lost. */
  readonly retryMs: number
  /** One used this recently is not removed to make room: an answer may be about to read it. */
  readonly keptMs: number
  /** A use is written down on the file no more often than this. */
  readonly touchMs: number
}
const defaults: PictureTiming = { waitMs: 20_000, retryMs: 10 * 60_000, keptMs: 60_000, touchMs: 60_000 }
/** Made at once. The slots for children are shared, and an album must not keep a spreadsheet waiting. */
export const pictureAtOnce = 2
/** Files remembered as having none, or none for now. The oldest is forgotten first, and then tried once more. */
const maxRemembered = 10_000

export type PictureDeps = {
  /** `<data>/cache/pictures`. */
  readonly dir: string
  readonly make: MakeSmaller
  readonly maxBytes: () => number
  readonly freeBytes: (dir: string) => number
  readonly reserveBytes: number
  readonly exists: (project: ProjectId) => boolean
  readonly now: () => Date
  readonly log: (message: string, error: unknown) => void
  readonly timing?: Partial<PictureTiming> | undefined
}

export type Wanted = {
  readonly project: ProjectId
  /** Who is asking, for taking turns. */
  readonly asker: string
  /** Already found for them. */
  readonly original: Pick<ServedFile, 'path' | 'sha256' | 'size' | 'mime' | 'name'>
  readonly size: PictureSize
  /** Aborted when they stop waiting for good. */
  readonly left: AbortSignal
}

/** The smaller one, as a file to serve. Its `sha256` only names this answer in the ETag. */
export type Picture = Pick<ServedFile, 'path' | 'sha256' | 'size' | 'mime' | 'name'>

export type Answer =
  | { readonly kind: 'picture'; readonly picture: Picture }
  /** The wait is up and it is still to be made: ask again. */
  | { readonly kind: 'coming' }
  /** There is none, or none can be made now. */
  | { readonly kind: 'original' }

type Job = {
  readonly key: string
  readonly project: ProjectId
  readonly asker: string
  readonly from: string
  readonly side: number
  waiting: number
  started: boolean
  readonly over: Promise<void>
  readonly end: () => void
}

export function createPictureCache(deps: PictureDeps) {
  const { dir } = deps
  const timing = { ...defaults, ...deps.timing }
  /** What is on the disk, by `<project>/<file>`. */
  const kept = new Map<string, { size: number; usedAt: number }>()
  let bytes = 0
  const jobs = new Map<string, Job>()
  /** Jobs not started, by who asked. Map order is whose turn is next. */
  const turns = new Map<string, Job[]>()
  const running = new Set<Promise<void>>()
  const none = new Set<string>()
  /** Until when, by key. */
  const lost = new Map<string, number>()
  let closed = false
  const atMost = (set: Set<string> | Map<string, number>) => {
    if (set.size > maxRemembered) set.delete(set.keys().next().value as string)
  }

  const nameOf = (sha256: string, size: PictureSize) => `${sha256}.${size}.${pictureRecipe}.webp`

  function note(key: string, size: number, usedAt: number) {
    bytes += size - (kept.get(key)?.size ?? 0)
    kept.set(key, { size, usedAt })
  }
  function unnote(key: string) {
    bytes -= kept.get(key)?.size ?? 0
    kept.delete(key)
  }

  function trim() {
    const max = deps.maxBytes()
    if (bytes <= max) return
    const spare = deps.now().getTime() - timing.keptMs
    for (const [key, file] of [...kept].sort((a, b) => a[1].usedAt - b[1].usedAt)) {
      if (bytes <= max || file.usedAt > spare) return
      rmSync(join(dir, key), { force: true })
      unnote(key)
    }
  }

  // What a stop left half made.
  mkdirSync(dir, { recursive: true })
  for (const name of readdirSync(dir)) if (name.endsWith('.part')) rmSync(join(dir, name), { force: true })

  /** What is there is counted behind the start, which does not wait for a large folder. */
  async function count(): Promise<void> {
    for (const project of await readdir(dir, { withFileTypes: true })) {
      if (!project.isDirectory()) continue
      for (const name of await readdir(join(dir, project.name)).catch(() => [])) {
        const key = `${project.name}/${name}`
        const found = await stat(join(dir, key)).catch(() => null)
        // Made or used since the start: what is noted is newer.
        if (found?.isFile() && !kept.has(key)) note(key, found.size, found.mtimeMs)
      }
    }
    if (!closed) trim()
  }
  const counted = count().catch((e) => deps.log('pictures: the cache could not be counted', e))

  /** The file, noted as used; null when it is not there. */
  function find(key: string): { path: string; size: number } | null {
    const path = join(dir, key)
    const found = statSync(path, { throwIfNoEntry: false })
    if (!found) {
      unnote(key)
      return null
    }
    const now = deps.now()
    if (now.getTime() - found.mtimeMs >= timing.touchMs) utimesSync(path, now, now)
    note(key, found.size, now.getTime())
    return { path, size: found.size }
  }

  async function make(job: Job): Promise<void> {
    // Somebody may have deleted the whole folder, and the room on a folder that is not there cannot be asked.
    mkdirSync(dir, { recursive: true })
    // Looked at before the work, and again before anything is put there.
    if (!deps.exists(job.project) || deps.freeBytes(dir) < deps.reserveBytes) return
    // Outside the project's folder, so a job under way never makes that again once it is deleted.
    const part = join(dir, `${randomUUID()}.part`)
    try {
      const attempt = await deps.make(job.project, { from: job.from, to: part, side: job.side })
      if (attempt.kind === 'original') {
        none.add(job.key)
        atMost(none)
      }
      if (attempt.kind === 'lost') {
        deps.log('pictures: one could not be made, to be tried again later', attempt.why)
        lost.set(job.key, deps.now().getTime() + timing.retryMs)
        atMost(lost)
      }
      if (attempt.kind !== 'made' || closed) return
      const { size } = statSync(part)
      // From here to the rename nothing else runs, so the project cannot be deleted in between.
      if (!deps.exists(job.project) || deps.freeBytes(dir) < deps.reserveBytes) return
      mkdirSync(join(dir, job.project), { recursive: true })
      renameSync(part, join(dir, job.key))
      note(job.key, size, deps.now().getTime())
      trim()
    } finally {
      await rm(part, { force: true })
    }
  }

  function pump() {
    while (running.size < pictureAtOnce) {
      const turn = turns.entries().next().value
      if (!turn) return
      const [asker, queue] = turn
      const job = queue.shift() as Job
      turns.delete(asker)
      if (queue.length) turns.set(asker, queue)
      job.started = true
      const run: Promise<void> = make(job)
        .catch((e) => deps.log('pictures: one could not be made', e))
        .finally(() => {
          jobs.delete(job.key)
          running.delete(run)
          job.end()
          pump()
        })
      running.add(run)
    }
  }

  /** Nobody wants it any more, and it has not begun. */
  function drop(job: Job) {
    if (jobs.get(job.key) !== job) return
    const queue = turns.get(job.asker)
    queue?.splice(queue.indexOf(job), 1)
    if (queue?.length === 0) turns.delete(job.asker)
    jobs.delete(job.key)
    job.end()
  }

  function queued(key: string, { project, asker, original, size }: Wanted): Job {
    const there = jobs.get(key)
    if (there) return there
    let end = () => {}
    const over = new Promise<void>((resolve) => {
      end = resolve
    })
    const job = { key, project, asker, from: original.path, side: pictureSizes[size], over, end }
    const made: Job = { ...job, waiting: 0, started: false }
    jobs.set(key, made)
    const queue = turns.get(asker) ?? []
    // A picture opened large is looked at now; the small ones of the same person are a page filling up.
    const small = size === 'large' ? queue.findIndex((j) => j.side === pictureSizes.small) : -1
    queue.splice(small < 0 ? queue.length : small, 0, made)
    turns.set(asker, queue)
    return made
  }

  /** Until it is over, the wait is up or they left. */
  async function wait(job: Job, left: AbortSignal): Promise<void> {
    job.waiting++
    const stop = Promise.withResolvers<void>()
    const timer = setTimeout(stop.resolve, timing.waitMs)
    const gone = () => {
      // The last one who wanted it left.
      if (job.waiting === 1 && !job.started) drop(job)
      stop.resolve()
    }
    left.addEventListener('abort', gone, { once: true })
    try {
      await Promise.race([job.over, stop.promise])
    } finally {
      clearTimeout(timer)
      left.removeEventListener('abort', gone)
      job.waiting--
    }
  }

  const original: Answer = { kind: 'original' }

  return {
    /** The smaller picture of a file, made now if need be. */
    async get(wanted: Wanted): Promise<Answer> {
      const { project, original: file, size, left } = wanted
      if (closed || !makesSmaller(file)) return original
      const key = `${project}/${nameOf(file.sha256, size)}`
      const there = (): Answer | null => {
        const found = find(key)
        if (!found) return null
        const name = `${file.name.replace(/\.[^.]*$/, '')}.webp`
        const sha256 = `${file.sha256}.${size}.${pictureRecipe}`
        return { kind: 'picture', picture: { ...found, name, mime: 'image/webp', sha256 } }
      }
      const hit = there()
      if (hit) return hit
      if (none.has(key) || (lost.get(key) ?? 0) > deps.now().getTime() || left.aborted) return original
      lost.delete(key)
      const job = queued(key, wanted)
      const waited = wait(job, left)
      pump()
      await waited
      if (closed) return original
      // Still listed: neither over nor given up.
      return there() ?? (jobs.get(key) === job ? { kind: 'coming' } : original)
    },
    settingsChanged: trim,
    /** The project was deleted: its pictures go, and what waits for it is not made. */
    forget(project: ProjectId): void {
      for (const job of [...jobs.values()]) if (job.project === project && !job.started) drop(job)
      for (const key of [...kept.keys()]) if (key.startsWith(`${project}/`)) unnote(key)
      for (const set of [none, lost]) {
        for (const key of [...set.keys()]) if (key.startsWith(`${project}/`)) set.delete(key)
      }
      rmSync(join(dir, project), { recursive: true, force: true })
    },
    /** Resolves once what the start found is counted. */
    counted,
    /**
     * Takes no more work and lets everyone who waits have the original. Resolves when what was under way is
     * over, which nothing has to wait for: a half made file is thrown away at the next start.
     */
    async stop(): Promise<void> {
      closed = true
      for (const job of [...jobs.values()]) job.end()
      turns.clear()
      await Promise.all(running)
    },
  }
}
export type PictureCache = ReturnType<typeof createPictureCache>
