/**
 * Built-in maps (docs/decisions/79): one copy on the server of each piece of the world any app declares, in
 * `<data>/cache/maps/`, with a row each in aina.db. Nothing else writes either. A file is named by the area and
 * by what is in it, so one that is replaced is a new file and a read under way is left alone.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { open, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { assertSession, type Session } from '../core/actor'
import { fail } from '../core/errors'
import type { ProjectId } from '../core/ids'
import { type MapArea, mapLimits } from '../core/maps'
import { text } from '../core/text'
import { activeAdmin } from '../store/account-state'
import type { AinaDb } from '../store/aina-db'
import type { MapRow } from '../store/map-cache'
import type { ServedFile } from './files'
import { CutterFailed, estimate, extract } from './map-cutter'
import type { MapSource } from './map-source'

export type MapTiming = {
  /** The longest one download may take. */
  readonly runMs: number
  /** Older than this, a map that is used is made again behind it. */
  readonly staleMs: number
  /** After a remake failed. */
  readonly retryMs: number
  /** How long a first making that failed is remembered, so that reloading a page does not start it again. */
  readonly failedMs: number
  /** A use is written down no more often than this. */
  readonly touchMs: number
  /** How long a file stays after its row went, for an answer that names it and has not opened it yet. */
  readonly graceMs: number
}
const day = 24 * 60 * 60_000
const defaults: MapTiming = {
  runMs: 30 * 60_000,
  staleMs: 30 * day,
  retryMs: day,
  failedMs: 30_000,
  touchMs: 60_000,
  graceMs: 30_000,
}
export const mapPolicy = { atOnce: 2, perProject: 2 } as const

/** Where a page's map stands. `message` is in the language of whoever asked. */
export type MapState =
  | { readonly state: 'ready' }
  | { readonly state: 'preparing'; readonly progress?: number }
  | { readonly state: 'failed'; readonly message: string }

export type MapUsage = { readonly bytes: number; readonly maps: number; readonly maxBytes: number }

export type MapCacheDeps = {
  readonly aina: AinaDb
  /** `<data>/cache/maps`. */
  readonly dir: string
  /** The settings, asked at each use. Switched off, nothing is downloaded and what is there still works. */
  readonly on: () => boolean
  readonly maxBytes: () => number
  /** go-pmtiles: a name looked for on PATH, or a path. */
  readonly program: string
  readonly source: MapSource
  /** What the live versions of apps declare: the last to make room. */
  readonly live: () => readonly MapArea[]
  readonly freeBytes: (dir: string) => number
  readonly reserveBytes: number
  readonly now: () => Date
  readonly log: (message: string, error: unknown) => void
  readonly timing?: Partial<MapTiming> | undefined
}

export const mapKey = ({ bbox, maxzoom }: MapArea): string =>
  createHash('sha256')
    .update(JSON.stringify([bbox, maxzoom]))
    .digest('hex')

const fileName = (row: Pick<MapRow, 'key' | 'sha256'>) => `${row.key}.${row.sha256}.pmtiles`

/** Why there is no map, in words read when somebody asks. */
class NotMade extends Error {
  constructor(
    readonly words: () => string,
    /** What the log should have of it. */
    readonly detail?: unknown,
  ) {
    super('no map')
  }
}

/** The first bytes of the format, and then its whole content's hash. */
async function hashOfMap(path: string): Promise<string> {
  const file = await open(path, 'r')
  try {
    const hash = createHash('sha256')
    let first = true
    for await (const piece of file.createReadStream({ autoClose: false })) {
      const bytes = piece as Buffer
      if (first && !bytes.subarray(0, 8).equals(Buffer.from('PMTiles\x03'))) {
        throw new NotMade(() => text.apps.maps.unreadable, 'the file made is no map')
      }
      first = false
      hash.update(bytes)
    }
    if (first) throw new NotMade(() => text.apps.maps.unreadable, 'the file made is empty')
    return hash.digest('hex')
  } finally {
    await file.close()
  }
}

type Making = {
  readonly project: ProjectId
  readonly stop: AbortController
  progress: number | null
  over: Promise<void>
}
type Wanted = { readonly project: ProjectId; readonly area: MapArea }

export function createMapCache(deps: MapCacheDeps) {
  const { aina, dir } = deps
  const table = aina.mapCache
  const timing = { ...defaults, ...deps.timing }
  const time = () => deps.now().getTime()
  const makings = new Map<string, Making>()
  /** While as many are under way as may be, in the order asked. */
  const waiting = new Map<string, Wanted>()
  const failures = new Map<string, { readonly words: () => string; readonly until: number }>()
  /** Files without a row that are still to be deleted. */
  const doomed = new Map<string, ReturnType<typeof setTimeout>>()
  let closed = false

  const pathOf = (row: Pick<MapRow, 'key' | 'sha256'>) => join(dir, fileName(row))
  const sizeOf = (path: string) => {
    try {
      return statSync(path).size
    } catch {
      return null
    }
  }

  // What a stop left behind: files nothing names, half-made ones among them, and rows whose file is gone.
  mkdirSync(dir, { recursive: true })
  const kept = new Set<string>()
  for (const row of table.all()) {
    if (sizeOf(pathOf(row)) === row.size) kept.add(fileName(row))
    else table.remove(row.key)
  }
  for (const name of readdirSync(dir)) if (!kept.has(name)) rmSync(join(dir, name), { recursive: true, force: true })

  function doom(path: string) {
    clearTimeout(doomed.get(path))
    const timer = setTimeout(() => {
      doomed.delete(path)
      rmSync(path, { force: true })
    }, timing.graceMs)
    timer.unref()
    doomed.set(path, timer)
  }
  function drop(row: MapRow) {
    table.remove(row.key)
    doom(pathOf(row))
  }

  function trim(spared?: string) {
    const max = deps.maxBytes()
    let { bytes } = table.total()
    if (bytes <= max) return
    const live = new Set(deps.live().map(mapKey))
    // Longest unused first, and what a live app asks for after everything else.
    const rows = table.all().sort((a, b) => Number(live.has(a.key)) - Number(live.has(b.key)))
    for (const row of rows) {
      if (bytes <= max) return
      if (row.key === spared) continue
      drop(row)
      bytes -= row.size
    }
  }

  /** Cuts the area into `part`. Every way it cannot be done is a `NotMade`. */
  async function cutInto(part: string, area: MapArea, making: Making): Promise<void> {
    const say = () => text.apps.maps
    // The size rounded up and the limit down, so the one never reads as within the other.
    const tooLarge = (bytes: number, max: number) =>
      new NotMade(() => say().tooLarge(Math.ceil(bytes / 1e6), Math.floor(max / 1e6)))
    if (!deps.on()) throw new NotMade(() => say().off)
    const program = Bun.which(deps.program)
    if (!program) throw new NotMade(() => say().noTool, `${deps.program} is not there`)
    const late = AbortSignal.timeout(timing.runMs)
    const run = { signal: AbortSignal.any([making.stop.signal, late]), folder: dir }
    try {
      const source = await deps.source().catch((e: unknown) => {
        throw new NotMade(() => say().unreachable, e)
      })
      const cut = { ...area, source }
      const expected = await estimate(program, cut, run)
      const max = Math.min(mapLimits.maxBytes, deps.maxBytes())
      if (expected > max) throw tooLarge(expected, max)
      if (deps.freeBytes(dir) - expected < deps.reserveBytes) throw new NotMade(() => say().diskFull)
      await extract(program, cut, part, run, (done) => {
        making.progress = done
      })
      // The estimate is the program's own word; what is on the disk is what counts.
      const { size } = await stat(part)
      if (size > max) throw tooLarge(size, max)
    } catch (e) {
      if (late.aborted) throw new NotMade(() => say().tooLong)
      if (making.stop.signal.aborted) throw new NotMade(() => (deps.on() ? say().stopped : say().off))
      if (!(e instanceof CutterFailed)) throw e
      throw new NotMade(() => (e.why === 'network' ? say().unreachable : say().unreadable), e.message)
    }
  }

  async function make(key: string, area: MapArea, making: Making): Promise<void> {
    // Somebody may have deleted the whole folder.
    mkdirSync(dir, { recursive: true })
    const part = join(dir, `${key}.${randomUUID()}.part`)
    try {
      await cutInto(part, area, making)
      const sha256 = await hashOfMap(part)
      const { size } = await stat(part)
      // aina.db may be shut by now; the next start throws the file away.
      if (closed) return
      const path = pathOf({ key, sha256 })
      // The same content as before, or as was just cleared: that file is wanted again.
      clearTimeout(doomed.get(path))
      doomed.delete(path)
      await rename(part, path)
      if (closed) return
      const old = table.get(key)
      const at = deps.now().toISOString()
      table.put({ key, size, sha256, madeAt: at, usedAt: old?.usedAt ?? at, retryAt: null })
      if (old && old.sha256 !== sha256) doom(pathOf(old))
      trim(key)
    } finally {
      await rm(part, { force: true })
    }
  }

  function failed(key: string, e: unknown) {
    if (closed) return
    const notMade = e instanceof NotMade ? e : null
    if (!notMade) deps.log('maps: a map could not be made', e)
    else if (notMade.detail !== undefined) deps.log('maps: a map could not be made', notMade.detail)
    // With an old one there, that stays and is what everybody gets.
    if (table.get(key)) table.retryAfter(key, new Date(time() + timing.retryMs).toISOString())
    else {
      const words = notMade?.words ?? (() => text.errors.internal)
      failures.set(key, { words, until: time() + timing.failedMs })
    }
  }

  const room = (project: ProjectId) =>
    makings.size < mapPolicy.atOnce &&
    [...makings.values()].filter((m) => m.project === project).length < mapPolicy.perProject

  /** Makes it, unless somebody is at it already; later, when as many are under way as may be. */
  function start(key: string, wanted: Wanted) {
    if (closed || !deps.on() || makings.has(key)) return
    if (!room(wanted.project)) {
      if (!waiting.has(key)) waiting.set(key, wanted)
      return
    }
    waiting.delete(key)
    failures.delete(key)
    const making: Making = {
      project: wanted.project,
      stop: new AbortController(),
      progress: null,
      over: Promise.resolve(),
    }
    makings.set(key, making)
    making.over = make(key, wanted.area, making)
      .catch((e) => failed(key, e))
      .finally(() => {
        makings.delete(key)
        for (const [next, w] of waiting) if (room(w.project)) start(next, w)
      })
  }

  /** The row of a map that is there, noted as used; an old one is made again behind it. */
  function use(key: string, wanted: Wanted): MapRow | null {
    const row = table.get(key)
    if (!row) return null
    if (sizeOf(pathOf(row)) !== row.size) {
      table.remove(key)
      return null
    }
    const now = time()
    if (now - Date.parse(row.usedAt) >= timing.touchMs) table.used(key, new Date(now).toISOString())
    const old = now - Date.parse(row.madeAt) >= timing.staleMs
    if (old && !(row.retryAt && now < Date.parse(row.retryAt))) start(key, wanted)
    return row
  }

  /** Where it stands, and on its way if it is not there. */
  function state(project: ProjectId, area: MapArea): MapState {
    const key = mapKey(area)
    if (use(key, { project, area })) return { state: 'ready' }
    const preparing = () => {
      const progress = makings.get(key)?.progress ?? null
      return { state: 'preparing' as const, ...(progress !== null && { progress }) }
    }
    if (makings.has(key) || waiting.has(key)) return preparing()
    if (!deps.on()) return { state: 'failed', message: text.apps.maps.off }
    const failure = failures.get(key)
    if (failure && time() < failure.until) return { state: 'failed', message: failure.words() }
    start(key, { project, area })
    return preparing()
  }

  const usage = (): MapUsage => ({ ...table.total(), maxBytes: deps.maxBytes() })
  const adminOnly = (session: Session) => {
    assertSession(session)
    if (session.actor.kind !== 'human' || !activeAdmin(aina, session.actor.userId)) fail.notFound()
  }

  return {
    state,
    /** The file to serve, or null and on its way. */
    file(project: ProjectId, area: MapArea): Omit<ServedFile, 'fileId' | 'version'> | null {
      const row = use(mapKey(area), { project, area })
      if (!row) {
        state(project, area)
        return null
      }
      const { size, sha256 } = row
      return { name: 'map.pmtiles', size, sha256, mime: 'application/octet-stream', path: pathOf(row) }
    },
    /** After a build: what the version declares starts on its way. */
    prepare(project: ProjectId, maps: Readonly<Record<string, MapArea>>): void {
      for (const area of Object.values(maps)) state(project, area)
    },
    /** After the settings changed: a lower limit makes room now, and switched off nothing goes on downloading. */
    settingsChanged() {
      if (!deps.on()) {
        waiting.clear()
        for (const making of makings.values()) making.stop.abort()
      }
      failures.clear()
      trim()
    },
    account: {
      usage(session: Session): MapUsage {
        adminOnly(session)
        return usage()
      },
      clear(session: Session): MapUsage {
        adminOnly(session)
        for (const row of table.all()) drop(row)
        failures.clear()
        return usage()
      },
    },
    /** Takes no more work and ends what there is. */
    async stop() {
      closed = true
      waiting.clear()
      for (const making of makings.values()) making.stop.abort()
      await Promise.all([...makings.values()].map((m) => m.over))
      for (const [path, timer] of doomed) {
        clearTimeout(timer)
        rmSync(path, { force: true })
      }
      doomed.clear()
    },
  }
}
export type MapCache = ReturnType<typeof createMapCache>
