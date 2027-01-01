/**
 * A page Aina made, as a PDF (docs/decisions/87). Each print has a Chromium of its own with an empty
 * profile, which ends and is deleted with it. The page holds what people wrote, so it runs no script and
 * reaches nothing: no name resolves and no proxy is used (`printFlags`), and every request is answered from
 * what came with the job or refused (`answerer`). Either alone keeps it in. Chromium's sandbox stays on.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { treeMemory } from '../programs/processes'
import { type Cdp, type CdpEvent, connectCdp, type Json } from './cdp'
import { chromiumEnv } from './launch'
import { BrowserFailure, type FailureCode } from './protocol'

export const printLimits = {
  /** The one being printed and those waiting for it. */
  jobs: 4,
  /** How long one waits for the others. With `printMs` it ends before aina stops waiting for an answer. */
  waitMs: 15_000,
  printMs: 25_000,
  maxMemoryMb: 2048,
  maxPdfBytes: 256 * 1024 * 1024,
  /** Everything one job may bring. */
  maxInputBytes: 512 * 1024 * 1024,
  /** A job nobody finished is dropped after this. */
  idleMs: 5 * 60_000,
} as const
export type PrintLimits = { readonly [K in keyof typeof printLimits]: number }

const chunk = 1024 * 1024

/** The page's own address. It is answered here and never looked up. */
export const printSite = 'http://print.invalid'
const policy = "default-src 'none'; img-src 'self'; font-src 'self'; style-src 'unsafe-inline'"
/** Loads every font the page declares, whatever it draws, and answers with those that do not load. */
const loadFonts =
  'Promise.all([...document.fonts].map((f) => f.load().then(() => 0, () => 1))).then((a) => a.filter(Boolean).length)'

export type PrintFile = { readonly path: string; readonly type: string }
/** The page, and what came with it by the name it asks for: `p/<number>` a picture, `f/<number>` a font. */
export type PrintContent = { readonly html: string; readonly files: ReadonlyMap<string, PrintFile> }

export const printFlags = (dir: string): string[] => [
  '--headless=new',
  '--remote-debugging-pipe',
  `--user-data-dir=${dir}`,
  // First fence: no proxy, not even the system's, and no name or address that can be resolved.
  '--no-proxy-server',
  '--host-resolver-rules=MAP * ~NOTFOUND',
  '--disable-quic',
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-domain-reliability',
  '--disable-client-side-phishing-detection',
  '--disable-sync',
  '--disable-extensions',
  '--disable-default-apps',
  '--disable-breakpad',
  '--metrics-recording-only',
  '--no-pings',
  '--no-first-run',
  '--no-default-browser-check',
  '--no-service-autorun',
  '--no-startup-window',
  '--mute-audio',
  '--password-store=basic',
  '--use-mock-keychain',
]

/** Second fence: what each paused request gets. Only the page and what came with it; all else fails. */
export function answerer(cdp: () => Cdp, content: PrintContent) {
  return (e: CdpEvent) => {
    if (e.method !== 'Fetch.requestPaused') return
    const { requestId, request } = e.params as { requestId: string; request: { url: string } }
    const name = request.url.startsWith(`${printSite}/`) ? request.url.slice(printSite.length + 1) : ''
    const file = content.files.get(name)
    const give = (type: string, path: string) => {
      const headers = [
        { name: 'content-type', value: type },
        { name: 'content-security-policy', value: policy },
        { name: 'x-content-type-options', value: 'nosniff' },
      ]
      const body = readFileSync(path).toString('base64')
      return cdp().send(
        'Fetch.fulfillRequest',
        { requestId, responseCode: 200, responseHeaders: headers, body },
        e.sessionId,
      )
    }
    const answered =
      request.url === `${printSite}/`
        ? give('text/html; charset=utf-8', content.html)
        : file
          ? give(file.type, file.path)
          : cdp().send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, e.sessionId)
    // The browser ended under it, which the print itself finds out.
    answered.catch(() => undefined)
  }
}

export type PrintJob = {
  readonly exe: string
  readonly content: PrintContent
  /** An empty folder for the profile; the caller removes it. */
  readonly profile: string
  readonly out: string
  readonly limits: Pick<PrintLimits, 'printMs' | 'maxMemoryMb' | 'maxPdfBytes'>
  readonly signal: AbortSignal
}

/**
 * A Chromium is many processes, and its helpers go on writing into the profile for a moment after the first one is
 * killed. So it gets a process group of its own, which is ended and waited for as a whole.
 */
function killAll(pid: number | undefined, signal: 'SIGKILL' | 0 = 'SIGKILL'): boolean {
  if (pid === undefined) return false
  try {
    process.kill(-pid, signal)
    return true
  } catch {
    return false
  }
}

/**
 * Chromium makes folders of its own in TMPDIR and HOME, which one that is killed never takes away, and a crash of
 * it writes a dump there. On Linux, where the browser service runs, both are the print's own folder and go with it.
 * The font cache stays where it was, so it is made once. Elsewhere such a path can be too long for its sockets.
 */
function homeFor(profile: string): Record<string, string> {
  const env = chromiumEnv(null)
  if (process.platform !== 'linux') return env
  const cache = join(env.HOME ?? profile, '.cache')
  return { ...env, HOME: profile, TMPDIR: profile, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: cache }
}

/** Starts a Chromium, prints, and returns only once that Chromium is gone, however it went. */
export async function printOnce({ exe, content, profile, out, limits, signal }: PrintJob): Promise<void> {
  if (signal.aborted) throw new BrowserFailure('interrupted')
  const child: ChildProcess = spawn(exe, printFlags(profile), {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
    env: homeFor(profile),
    detached: true,
  })
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve())
    child.once('error', () => child.pid === undefined && resolve())
  })
  let why: FailureCode = 'crashed'
  let detail: string | undefined
  const end = (code: FailureCode) => {
    why = code
    killAll(child.pid)
  }
  const timer = setTimeout(() => end('timeout'), limits.printMs)
  const watch = setInterval(() => {
    const used = child.pid === undefined ? 0 : (treeMemory([child.pid]).get(child.pid) ?? 0)
    if (used > limits.maxMemoryMb) end('too_large')
  }, 250)
  const aborted = () => end('interrupted')
  signal.addEventListener('abort', aborted, { once: true })

  const loaded = Promise.withResolvers<void>()
  let cdp: Cdp | null = null
  const answer = answerer(() => cdp as Cdp, content)
  cdp = connectCdp(child.stdio[3] as never, child.stdio[4] as never, (e) => {
    if (e.method === 'Page.loadEventFired') loaded.resolve()
    else answer(e)
  })
  void exited.then(() => {
    cdp?.end()
    loaded.reject(new BrowserFailure(why))
  })
  loaded.promise.catch(() => undefined)
  try {
    const send = <T = Json>(method: string, params: Json = {}, session: string | null = null) =>
      (cdp as Cdp).send(method, params, session, limits.printMs) as Promise<T>
    const { targetId } = await send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
    await send('Page.enable', {}, sessionId)
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId)
    await send('Emulation.setScriptExecutionDisabled', { value: true }, sessionId)
    await send('Page.navigate', { url: `${printSite}/` }, sessionId)
    await loaded.promise
    // A font that did not come, or is broken, would leave the words to a font of this machine without a sign.
    const { result } = await send<{ result: { value: number } }>(
      'Runtime.evaluate',
      { expression: loadFonts, awaitPromise: true, returnByValue: true },
      sessionId,
    )
    if (result.value !== 0) {
      detail = `${result.value} fonts of the page did not load`
      why = 'internal'
      throw new BrowserFailure(why)
    }
    const { stream } = await send<{ stream: string }>(
      'Page.printToPDF',
      {
        preferCSSPageSize: true,
        printBackground: true,
        transferMode: 'ReturnAsStream',
        generateTaggedPDF: true,
        generateDocumentOutline: true,
      },
      sessionId,
    )
    let size = 0
    for (;;) {
      const part = await send<{ data: string; base64Encoded?: boolean; eof: boolean }>(
        'IO.read',
        { handle: stream, size: chunk },
        sessionId,
      )
      const bytes = Buffer.from(part.data, part.base64Encoded ? 'base64' : 'utf8')
      size += bytes.length
      if (size > limits.maxPdfBytes) {
        why = 'too_large'
        throw new BrowserFailure(why)
      }
      appendFileSync(out, bytes, { mode: 0o600 })
      if (part.eof) break
    }
  } catch {
    throw new BrowserFailure(why, detail)
  } finally {
    clearTimeout(timer)
    clearInterval(watch)
    signal.removeEventListener('abort', aborted)
    killAll(child.pid)
    await exited
    for (let i = 0; i < 100 && killAll(child.pid, 0); i++) await Bun.sleep(20)
  }
}

type Job = {
  readonly dir: string
  readonly files: Map<string, PrintFile>
  readonly stop: AbortController
  bytes: number
  /** Resolves when the print that was asked for is over. */
  printing: Promise<void> | null
  printed: boolean
  idle: ReturnType<typeof setTimeout>
}

/** Helpers of a Chromium that was killed may still write for a moment. */
const remove = (dir: string) => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })

export function createPrinter(opts: {
  readonly exe: string | null
  readonly temp?: string | undefined
  readonly limits?: Partial<PrintLimits> | undefined
  readonly log: (message: string) => void
}) {
  const limits = { ...printLimits, ...opts.limits }
  const jobs = new Map<string, Job>()
  /** One at a time: the end of the line. */
  let line = Promise.resolve()

  const jobOf = (id: string) => {
    const job = jobs.get(id)
    if (!job) throw new BrowserFailure('interrupted')
    return job
  }
  const out = (job: Job) => join(job.dir, 'out.pdf')

  async function drop(id: string): Promise<void> {
    const job = jobs.get(id)
    if (!job) return
    jobs.delete(id)
    clearTimeout(job.idle)
    job.stop.abort()
    await job.printing
    remove(job.dir)
  }

  const touch = (id: string) => {
    const job = jobs.get(id)
    if (!job) return
    clearTimeout(job.idle)
    job.idle = setTimeout(() => void drop(id), limits.idleMs)
    job.idle.unref()
  }

  return {
    start(): string {
      if (!opts.exe) throw new BrowserFailure('no_chromium')
      if (jobs.size >= limits.jobs) throw new BrowserFailure('busy')
      const id = randomUUID()
      const dir = mkdtempSync(join(opts.temp ?? tmpdir(), 'aina-print-'))
      const idle = setTimeout(() => {}, 0)
      jobs.set(id, {
        dir,
        files: new Map(),
        stop: new AbortController(),
        bytes: 0,
        printing: null,
        printed: false,
        idle,
      })
      touch(id)
      return id
    },
    put(id: string, at: string | null, type: string, body: Uint8Array): void {
      const job = jobOf(id)
      if (job.printing) throw new BrowserFailure('internal', 'print')
      // It names the file on the disk too.
      if (at !== null && !/^[pf]\/\d{1,9}$/.test(at)) throw new BrowserFailure('internal', 'file')
      job.bytes += body.length
      if (job.bytes > limits.maxInputBytes) throw new BrowserFailure('too_large')
      const path = join(job.dir, at === null ? 'page' : at.replace('/', ''))
      if (at !== null) job.files.set(at, { path, type })
      appendFileSync(path, body, { mode: 0o600 })
      touch(id)
    },
    /** Waits its turn, prints, and answers with the size of the PDF. */
    async run(id: string): Promise<number> {
      const job = jobOf(id)
      const exe = opts.exe
      if (!exe || job.printing) throw new BrowserFailure('internal', 'print')
      clearTimeout(job.idle)
      const before = line
      const done = Promise.withResolvers<void>()
      job.printing = done.promise
      // The next one waits for this one, and for whoever this one was still waiting for.
      line = Promise.all([before, done.promise]).then(() => undefined)
      try {
        const late = Bun.sleep(limits.waitMs).then(() => 'late' as const)
        if ((await Promise.race([before, late])) === 'late') throw new BrowserFailure('busy')
        const profile = join(job.dir, 'profile')
        mkdirSync(profile, { mode: 0o700 })
        const content = { html: join(job.dir, 'page'), files: job.files }
        await printOnce({ exe, content, profile, out: out(job), limits, signal: job.stop.signal })
        remove(profile)
        job.printed = true
        return statSync(out(job)).size
      } catch (e) {
        opts.log(`browser print: ${e instanceof Error ? e.message : String(e)}`)
        throw e
      } finally {
        done.resolve()
        touch(id)
      }
    },
    take(id: string, offset: number): Buffer {
      const job = jobOf(id)
      if (!job.printed) throw new BrowserFailure('internal', 'print')
      touch(id)
      const buffer = Buffer.alloc(chunk)
      const fd = openSync(out(job), 'r')
      try {
        return buffer.subarray(0, readSync(fd, buffer, 0, chunk, offset))
      } finally {
        closeSync(fd)
      }
    },
    drop,
    /** aina is gone, or this program is stopping: nothing is left running or on the disk. */
    async reset(): Promise<void> {
      await Promise.all([...jobs.keys()].map(drop))
    },
    /** For the last moment of the process, when nothing can be waited for. */
    kill(): void {
      for (const job of jobs.values()) {
        job.stop.abort()
        remove(job.dir)
      }
    },
  }
}
