/**
 * The pictures of apps for the cards on a project's page (docs/decisions/52): a Chromium of its own for each
 * one, in a folder of its own, with no one's logins, that is ended as soon as the picture is taken. Nothing
 * the page asks for goes out: what it asks of its own address is answered by aina (app-requests.ts), and the
 * only way to the network it is given leads nowhere.
 */
import { rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { treeMemory } from '../programs/processes'
import { type AppAnswer, type AppRequest, type AppTicket, createAppRequests } from './app-requests'
import { type CdpEvent, connectCdp } from './cdp'
import { clearStaleLock, identityOf, launchChromium } from './launch'
import { BrowserFailure } from './protocol'

export const shotPolicy = {
  /** From the first switch to the picture. What is not done then is given up. */
  totalMs: 10_000,
  /** Loaded, and nothing asked for this long: the page is what it is going to be. */
  quietMs: 1_500,
  /** A page that keeps asking is taken as it is this long after it loaded. */
  settleMs: 4_000,
  /** Narrow, so that what is on the card can still be made out. The picture is 640 by 400. */
  window: { width: 800, height: 500 },
  scale: 0.8,
  quality: 60,
  /** Its own, and well under what a person's browser may hold: it opens one page. */
  maxMemoryMb: 1024,
} as const

export type ShotWish = { readonly app: AppTicket; readonly url: string; readonly dark: boolean }

export function createShooter(opts: {
  /** Apart for each program, and the same after a restart, so that what one cut off left is found. */
  readonly users: string
  readonly exe: string
  readonly graphics: () => readonly string[]
  readonly timeZone: () => string | null
  readonly log: (message: string) => void
  /** `shotPolicy.maxMemoryMb`, but for a test. */
  readonly maxMemoryMb?: () => number
  /** `shotPolicy.totalMs`, but for a test. */
  readonly totalMs?: number | undefined
  readonly asks: (ask: number, ticket: string, request: AppRequest, body: Buffer) => void
}) {
  const dir = join(tmpdir(), `aina-shot-${Bun.hash(opts.users).toString(36)}`)
  /** A step of ending that fails is said, and the rest are still taken. */
  const quietly = async (step: () => unknown) => {
    try {
      await step()
    } catch (e) {
      opts.log(`ending a picture's browser: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const clean = () =>
    quietly(() => {
      clearStaleLock(dir)
      rmSync(dir, { recursive: true, force: true })
    })
  void clean()
  const requests = createAppRequests({ own: opts.asks })
  let running: { readonly end: (why: BrowserFailure) => void; readonly done: Promise<void> } | null = null

  async function take(wish: ShotWish, gaveUp: Promise<never>, quit: Array<() => unknown>): Promise<Buffer> {
    const nowhere = createServer((socket) => socket.destroy())
    quit.push(() => nowhere.close())
    await new Promise<void>((done) => nowhere.listen(0, '127.0.0.1', done))
    const identity = identityOf(opts.exe)
    const proc = launchChromium(opts.exe, {
      dir,
      // What Chromium puts in the temporary folder goes with the rest of it.
      tmp: dir,
      proxyPort: (nowhere.address() as AddressInfo).port,
      graphics: opts.graphics(),
      timeZone: opts.timeZone(),
      userAgent: identity.userAgent,
    })
    proc.stderr?.resume()
    const exited = new Promise<void>((done) => {
      proc.once('exit', () => done())
      proc.once('error', () => done())
    })
    quit.push(() => {
      proc.kill('SIGKILL')
      return exited
    })

    const page = {}
    let open = true
    let loaded = 0
    let asked = Date.now()
    let session: string | null = null
    const send = (method: string, params = {}) => cdp.send(method, params, session, shotPolicy.totalMs)
    const cdp = connectCdp(proc.stdio[3] as Writable, proc.stdio[4] as Readable, ({ method, params }: CdpEvent) => {
      if (method === 'Page.loadEventFired') loaded = Date.now()
      // A question holds the page until it is answered.
      if (method === 'Page.javascriptDialogOpening') {
        void send('Page.handleJavaScriptDialog', { accept: false }).catch(() => undefined)
      }
      if (method === 'Fetch.requestPaused') {
        asked = Date.now()
        requests.paused(
          wish.app,
          page,
          () => open,
          params,
          (m, p) => send(m, p),
        )
      }
    })
    quit.push(() => {
      open = false
      requests.forget(page)
      cdp.end()
    })
    const watch = setInterval(() => {
      const used = treeMemory([proc.pid ?? 0]).get(proc.pid ?? 0) ?? 0
      if (used > (opts.maxMemoryMb?.() ?? shotPolicy.maxMemoryMb)) proc.kill('SIGKILL')
    }, 500)
    quit.push(() => clearInterval(watch))

    const work = async () => {
      const { browserContextId } = await cdp.send('Target.createBrowserContext', {})
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId })
      const { targetId } = await cdp.send('Target.createTarget', {
        url: 'about:blank',
        browserContextId,
        newWindow: true,
      })
      const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
      session = String(attached.sessionId)
      const { userAgent, hints } = identity
      await Promise.all([
        send('Page.enable'),
        send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }),
        send('Emulation.setUserAgentOverride', { userAgent, userAgentMetadata: hints }),
        send('Emulation.setDeviceMetricsOverride', { ...shotPolicy.window, deviceScaleFactor: 1, mobile: false }),
        send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-color-scheme', value: wish.dark ? 'dark' : 'light' }],
        }),
      ])
      await send('Page.navigate', { url: wish.url })
      for (;;) {
        const now = Date.now()
        const quiet = now - Math.max(loaded, asked) >= shotPolicy.quietMs
        if (loaded && (quiet || now - loaded >= shotPolicy.settleMs)) break
        await Bun.sleep(100)
        if (!open) throw new BrowserFailure('crashed')
      }
      const shot = await send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: shotPolicy.quality,
        clip: { x: 0, y: 0, ...shotPolicy.window, scale: shotPolicy.scale },
      })
      return Buffer.from(String(shot.data), 'base64')
    }
    return Promise.race([work(), gaveUp, exited.then(() => Promise.reject(new BrowserFailure('crashed')))])
  }

  return {
    get busy() {
      return running !== null
    },
    /** One at a time. Whatever becomes of it, nothing of it is left when this answers. */
    async shoot(wish: ShotWish): Promise<Buffer> {
      if (running) throw new BrowserFailure('busy')
      const gaveUp = Promise.withResolvers<never>()
      // Heard by the race; also given up when nothing races yet.
      gaveUp.promise.catch(() => undefined)
      const done = Promise.withResolvers<void>()
      running = { end: gaveUp.reject, done: done.promise }
      const timer = setTimeout(
        () => gaveUp.reject(new BrowserFailure('timeout', 'shot')),
        opts.totalMs ?? shotPolicy.totalMs,
      )
      const quit: Array<() => unknown> = []
      try {
        return await take(wish, gaveUp.promise, quit)
      } finally {
        clearTimeout(timer)
        try {
          for (const step of quit.reverse()) await quietly(step)
          await clean()
        } finally {
          // Whatever happened above: someone who needs a browser waits for this.
          running = null
          done.resolve()
        }
      }
    },
    answer(ask: number, head: AppAnswer | null, body: Buffer) {
      requests.answer(ask, head, body)
    },
    /** Someone needs a browser: the picture can wait. */
    async cancel() {
      const now = running
      if (!now) return
      now.end(new BrowserFailure('busy'))
      await now.done
    },
    /** For the last moment of the process. */
    kill() {
      running?.end(new BrowserFailure('crashed'))
    },
  }
}
