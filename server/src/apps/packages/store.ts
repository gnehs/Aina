import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { turns } from '../../core/flow'
import { text } from '../../core/text'
import { packageLimits } from '../limits'
import { digestOf, type Locked, tarballPath } from './names'
import { type NpmFor, Spent } from './npm'

/**
 * The npm packages apps were built with, as npm sent them: data/packages/, one file for each version. Every
 * project shares them, so what is in one is settled by its name: the package, the version and the SHA-512 a
 * lockfile gave, which was checked before the file got that name. A lockfile that gives lodash the hash of
 * something else finds no such file, asks npm for lodash, and gets what does not match.
 *
 * The image may bring some of them along (bundled.ts). One of those is taken in place of a download, under
 * the same check.
 *
 * Only downloads here. Files are unpacked in the child process that builds.
 */
const t = text.apps.packages
const MB = 1024 * 1024

export type Got =
  | { readonly ok: true; readonly tarballs: Readonly<Record<string, string>> }
  /**
   * `again`: nothing is wrong with the source, so the same one is worth another try later. `offline`: that is
   * because npm could not be reached.
   */
  | { readonly ok: false; readonly why: string; readonly again: boolean; readonly offline?: true }

class Refused extends Error {
  constructor(
    message: string,
    readonly again = false,
    readonly offline = false,
  ) {
    super(message)
  }
}

const diskFull = new Set(['ENOSPC', 'EDQUOT'])
const diskTrouble = new Set([...diskFull, 'EACCES', 'EPERM', 'EROFS', 'EIO', 'EMFILE'])
const codeOf = (e: unknown) => (e as { code?: string }).code ?? ''

/** Stops a build's downloads after `ms` in which at least one of them ran. Waiting for a turn is not their doing. */
function stopwatch(ms: number) {
  const stop = new AbortController()
  let running = 0
  let left = ms
  let since = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    signal: stop.signal,
    async while<T>(work: () => Promise<T>): Promise<T> {
      if (running++ === 0) {
        since = performance.now()
        timer = setTimeout(() => stop.abort(), left)
      }
      try {
        return await work()
      } finally {
        if (--running === 0) {
          clearTimeout(timer)
          left -= performance.now() - since
        }
      }
    },
  }
}

/** What one build has left of its limits. */
type Build = { readonly project: string; bytes: number; readonly watch: ReturnType<typeof stopwatch> }
type Sink = { write(piece: Uint8Array): number | Promise<number>; end(): number | Promise<number> }

export function createPackageStore(o: {
  readonly dir: string
  readonly npm: NpmFor
  readonly downloadMs?: number
  /** A folder of packages that came with Aina, when there is one. Only read. */
  readonly bundled?: string
  /** Where a download is written. Another one only in tests. */
  readonly sink?: (path: string) => Sink
}) {
  const downloadMs = o.downloadMs ?? packageLimits.downloadMs
  const sinkAt = o.sink ?? ((path) => Bun.file(path).writer())
  const incoming = join(o.dir, 'incoming')
  // Half a download from before a stop is worth nothing.
  rmSync(incoming, { recursive: true, force: true })
  const inTurn = turns(packageLimits.atOnce)
  const arriving = new Map<string, Promise<void>>()

  const fileOf = (p: Locked) => {
    const digest = digestOf(p.integrity)
    if (!digest) throw new Refused(t.weakIntegrity(p.id))
    return join(o.dir, `${p.id.replaceAll('/', '+')}-${digest}.tgz`)
  }

  async function download(p: Locked, file: string, build: Build): Promise<void> {
    const { signal } = build.watch
    const slow = () => new Refused(t.slow(downloadMs / 1000), true)
    let res: Response
    try {
      res = await o.npm(build.project, tarballPath(p.name, p.version), { signal })
    } catch (e) {
      if (e instanceof Spent) throw new Refused(t.spent[e.why](Math.ceil(e.seconds / 60)), true)
      throw signal.aborted ? slow() : new Refused(t.unreachable(p.id), true, true)
    }
    if (res.status === 404 || res.status === 410) throw new Refused(t.notOnNpm(p.id))
    if (!res.ok || !res.body) throw new Refused(t.unreachable(p.id), true, true)
    mkdirSync(incoming, { recursive: true })
    const part = join(incoming, crypto.randomUUID())
    const sink = sinkAt(part)
    const hash = createHash('sha512')
    let size = 0
    try {
      for await (const piece of res.body) {
        size += piece.length
        build.bytes -= piece.length
        if (size > packageLimits.tarballBytes) throw new Refused(t.tooBig(p.id, packageLimits.tarballBytes / MB))
        if (build.bytes < 0) throw new Refused(t.allTooBig(packageLimits.totalBytes / MB))
        hash.update(piece)
        await sink.write(piece)
      }
      await sink.end()
      if (hash.digest('hex') !== digestOf(p.integrity)) throw new Refused(t.mismatch(p.id))
      renameSync(part, file)
    } catch (e) {
      if (e instanceof Refused) throw e
      if (diskTrouble.has(codeOf(e))) throw e
      if (signal.aborted) throw slow()
      throw new Refused(t.unreachable(p.id), true, true)
    } finally {
      await Promise.resolve()
        .then(() => sink.end())
        .catch(() => undefined)
      rmSync(part, { force: true })
    }
  }

  /** Copies the one that came with Aina, if there is one and its bytes are what the lockfile says. */
  function takeBundled(p: Locked, file: string, build: Build): boolean {
    if (!o.bundled) return false
    const from = join(o.bundled, basename(file))
    if (!existsSync(from)) return false
    const bytes = readFileSync(from)
    if (createHash('sha512').update(bytes).digest('hex') !== digestOf(p.integrity)) return false
    build.bytes -= bytes.length
    if (build.bytes < 0) throw new Refused(t.allTooBig(packageLimits.totalBytes / MB))
    mkdirSync(incoming, { recursive: true })
    const part = join(incoming, crypto.randomUUID())
    try {
      writeFileSync(part, bytes)
      renameSync(part, file)
    } finally {
      rmSync(part, { force: true })
    }
    return true
  }

  /** Two builds that miss the same file wait for one download. What stopped the other build does not stop this one. */
  async function arrive(p: Locked, file: string, build: Build): Promise<void> {
    for (let other = arriving.get(file); other; other = arriving.get(file)) await other.catch(() => undefined)
    if (existsSync(file) || takeBundled(p, file, build)) return
    const mine = inTurn(() => build.watch.while(() => download(p, file, build))).finally(() => arriving.delete(file))
    arriving.set(file, mine)
    return mine
  }

  function prune(): void {
    const kept = readdirSync(o.dir)
      .filter((f) => f.endsWith('.tgz'))
      .map((f) => ({ path: join(o.dir, f), stat: statSync(join(o.dir, f), { throwIfNoEntry: false }) }))
      .flatMap(({ path, stat }) => (stat ? [{ path, size: stat.size, at: stat.mtimeMs }] : []))
      .toSorted((a, b) => b.at - a.at)
    let total = 0
    for (const { path, size } of kept) {
      total += size
      if (total > packageLimits.keptBytes) rmSync(path, { force: true })
    }
  }

  return (project: string) => ({
    /** Every package of the list as a file, from npm where it is not here yet. */
    async get(packages: readonly Locked[]): Promise<Got> {
      const build: Build = { project, bytes: packageLimits.totalBytes, watch: stopwatch(downloadMs) }
      const now = new Date()
      try {
        mkdirSync(o.dir, { recursive: true })
        const files = packages.map((p) => [p, fileOf(p)] as const)
        const missing = files.filter(([, file]) => {
          if (!existsSync(file)) return true
          build.bytes -= statSync(file).size
          utimesSync(file, now, now)
          return false
        })
        if (build.bytes < 0) throw new Refused(t.allTooBig(packageLimits.totalBytes / MB))
        const done = await Promise.allSettled(missing.map(([p, file]) => arrive(p, file, build)))
        const failed = done.flatMap((d) => (d.status === 'rejected' ? [d.reason] : []))
        // What will not change by itself comes first: trying again would only find it again.
        const worst = failed.find((e) => !(e instanceof Refused && e.again)) ?? failed[0]
        if (worst) throw worst
        if (missing.length) prune()
        return { ok: true, tarballs: Object.fromEntries(files.map(([p, file]) => [p.id, file])) }
      } catch (e) {
        if (e instanceof Refused)
          return { ok: false, why: e.message, again: e.again, ...(e.offline && { offline: true as const }) }
        console.error('packages: could not keep what npm sent', e)
        return { ok: false, why: diskFull.has(codeOf(e)) ? t.diskFull : t.notKept, again: true }
      }
    },
    /** A file that is no longer what it was when it was checked. */
    drop(p: Locked): void {
      rmSync(fileOf(p), { force: true })
    },
  })
}
/** The packages, as one project gets them. */
export type PackageStore = ReturnType<ReturnType<typeof createPackageStore>>
