/**
 * What a script that follows an agent and people around needs: a real server in a folder of its
 * own, a page that reports every console error, an MCP client, steps and the pictures they leave.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type BrowserType,
  type CDPSession,
  chromium,
  type Frame,
  type LaunchOptions,
  type Locator,
  type Page,
} from 'playwright'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
/**
 * Where the pictures chosen for the docs go. Only `bun run --cwd web verify --pictures <name>` puts them in the
 * docs; any other run would leave hundreds of changed pictures behind that nobody meant to change.
 */
export const ASSETS = process.env.VERIFY_PICTURES ? join(REPO, 'docs/decisions/assets') : join(WEB, 'out/for-docs')

// The scripts read what a server logs and answers, whatever language this machine is in.
process.env.AINA_LANGUAGE ??= 'zh-TW'

export function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

export type Server = { proc: ChildProcess; log: () => string; ready: Promise<void> }
/** `root` is the checkout to run; this one if left out. `entry`: a test server in place of the real one. */
export function startServer(
  dataDir: string,
  port: number,
  extra: Record<string, string>,
  root = REPO,
  entry = 'server/src/main.ts',
): Server {
  const proc = spawn('bun', [entry], {
    cwd: root,
    env: {
      ...process.env,
      AINA_DATA: dataDir,
      PORT: String(port),
      AINA_ORIGIN: `http://localhost:${port}`,
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the server did not start:\n${log}`)), 15000)
    const onData = (chunk: Buffer) => {
      log += chunk.toString()
      if (!log.includes('listening on')) return
      clearTimeout(timer)
      resolve()
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
  })
  return { proc, log: () => log, ready }
}

export const stopServer = (s: Server) =>
  new Promise<void>((resolve) => {
    if (s.proc.exitCode !== null || s.proc.signalCode !== null) return resolve()
    s.proc.once('exit', () => resolve())
    s.proc.kill()
  })

/** The link that makes the first administrator, out of the startup log. */
export async function setupLink(server: Server): Promise<string> {
  await server.ready
  const find = () => server.log().match(/https?:\/\/\S+\/auth\/setup\/\S+/)?.[0]
  for (let i = 0; i < 50 && !find(); i++) await new Promise((r) => setTimeout(r, 100))
  const link = find()
  assert(link, 'no setup link in the startup log')
  return link
}

/**
 * A new account starts with two sample projects (docs/decisions/40). A script about something else
 * takes them away, right after the account is made, and goes on from an empty workspace. The first
 * boot has finished once it has opened the welcome doc.
 */
export async function removeSamples(page: Page): Promise<void> {
  await page.waitForURL(/\/p\/[^/]+\/n\//, { timeout: 30_000 })
  const home = new URL('/', page.url()).href
  // Away from the app while they go, or the page still open on one of them asks for what is not there.
  await page.goto(new URL('/healthz', home).href)
  const { projects } = await call<{ projects: { id: string; name: string; role: string }[] }>(page, 'projects.list', {})
  const samples = projects.filter((p) => p.role === 'owner' && ['歡迎使用 Aina', '北海道旅遊'].includes(p.name))
  assert(samples.length === 2, `a new account has both samples, not ${samples.map((p) => p.name).join()}`)
  for (const { id, name } of samples) {
    await call(page, 'projects.retire', { projectId: id })
    await call(page, 'projects.delete', { projectId: id, name })
  }
  await page.goto(home)
}

/**
 * Someone beside 小安 in this context goes without the two sample projects, which take an app to be built and are
 * made one after the other for all who come. The app is told what it is told when they were made long ago.
 */
export const withoutSamples = (context: BrowserContext): Promise<unknown> =>
  context.route('**/api/actions/account.start', (route) => route.fulfill({ json: { ok: true, value: { open: null } } }))

/** Makes the first account, 小安, and leaves her in an empty workspace. */
export async function signUp(page: Page, setup: string): Promise<void> {
  await page.goto(setup)
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(page)
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
}

/**
 * Takes up an invite made for that username, without its page or the samples. Leaves whoever did signed in, in no
 * project, at an address with nothing of the app on it.
 */
export async function takeInvite(
  page: Page,
  invite: string,
  account: { username: string; displayName: string; password: string },
): Promise<void> {
  await withoutSamples(page.context())
  await page.goto(new URL('/healthz', invite).href)
  const refused = await page.evaluate(
    async ([to, account]) => {
      const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
      const body = new URLSearchParams({ ...account, timezone: timeZone })
      const res = await fetch(to, { method: 'POST', body, redirect: 'manual' })
      return res.type === 'opaqueredirect' ? null : `${res.status} ${await res.text()}`
    },
    [invite, account] as const,
  )
  assert(refused === null, `the invite was not taken: ${refused?.slice(0, 2000)}`)
}

/**
 * A server and a browser that a track has to itself, the clipboard included, so that it sees nothing of the
 * tracks beside it, in its pictures neither. Nobody is signed up yet, unless it starts from a copy of `data`, the
 * folder of one that was stopped: what every track needs is then made once. Both are there until the check ends.
 */
export async function startWorkspace(
  port: number,
  {
    env = {},
    launch = {},
    engine = chromium,
    data,
  }: { env?: Record<string, string>; launch?: LaunchOptions; engine?: BrowserType; data?: string } = {},
) {
  const dataDir = mkdtempSync(join(tmpdir(), 'aina-verify-'))
  if (data) cpSync(data, dataDir, { recursive: true })
  let server = startServer(dataDir, port, env)
  // Also when a track goes wrong between two steps, which ends the check at once. The browser ends by itself.
  process.on('exit', () => {
    server.proc.kill()
    rmSync(dataDir, { recursive: true, force: true })
  })
  const [setup, browser] = await Promise.all([
    data ? server.ready.then(() => '') : setupLink(server),
    engine.launch({ ...(engine === chromium && { args: ['--proxy-server=direct://'] }), ...launch }),
  ])
  const stop = () => stopServer(server)
  /** Once more on the same data, after a stop. `changed` is what is set otherwise than at first. */
  const start = async (changed: Record<string, string> = {}) => {
    server = startServer(dataDir, port, { ...env, ...changed })
    await server.ready
  }
  /** What the server has said since it was last started. */
  const log = () => server.log()
  return { base: `http://localhost:${port}`, setup, browser, dataDir, log, stop, start }
}

/**
 * 小安 in an empty workspace, for tracks that each start from a copy of `data`, with her logged in by `login`. Making
 * her takes an app to be built, which every track would wait for beside the others.
 */
export async function prepareAccount(port: number) {
  const { setup, browser, dataDir: data, stop } = await startWorkspace(port)
  const context = await browser.newContext({ locale: 'zh-TW' })
  await signUp(await context.newPage(), setup)
  const login = { cookies: (await context.storageState()).cookies, origins: [] }
  await browser.close()
  await stop()
  return { data, login }
}
export type Account = Awaited<ReturnType<typeof prepareAccount>>

/**
 * Types `words` in `field` at the worst moment there is. `does` has a table read again, and the answer is held back
 * until the browser has put the words in and React has not heard of it yet: what is drawn then must leave them be.
 * In WebKit it comes by itself about once in fifty times on a busy machine.
 */
export async function typeAsRead(page: Page, does: () => Promise<unknown>, field: Locator, words: string) {
  const held = page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const real = window.fetch
        const typed = new Promise<void>((go) => {
          const heard = () => {
            window.fetch = real
            go()
          }
          window.addEventListener('input', heard, { capture: true, once: true })
        })
        const holding = async (...[input, init]: Parameters<typeof fetch>) => {
          const answer = await real(input, init)
          if (!String(input).endsWith('/database.rows') || !String(init?.body).includes('"since":')) return answer
          const read = await answer.json()
          answer.json = async () => {
            if (read.value?.unchanged) return read
            resolve()
            await typed
            return read
          }
          return answer
        }
        window.fetch = Object.assign(holding, real)
      }),
  )
  await does()
  await field.waitFor()
  await held
  await field.fill(words)
  const left = await field.inputValue()
  assert(left === words, `"${words}" was typed as the table was read again, and "${left}" is left of it`)
}

/**
 * How tall the area is that a finger on this button gets, which may reach beyond what is drawn. Undefined where
 * there is no button to see.
 */
export async function pressableHeight(target: Locator): Promise<number | undefined> {
  if (!(await target.boundingBox())) return
  return target.evaluate((el) => {
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
    const box = el.getBoundingClientRect()
    const x = box.x + box.width / 2
    const middle = box.y + box.height / 2
    const hits = (y: number) => el.contains(document.elementFromPoint(x, y))
    let above = 0
    while (above < 40 && hits(middle - above - 1)) above++
    let below = 0
    while (below < 40 && hits(middle + below + 1)) below++
    return above + below + 1
  })
}

/**
 * Waits until `target` has come to rest, `subtree` with everything in it. Only for what runs on the clock and
 * has an end: a sheet open on a phone keeps animations that follow its scrolling (@ui-sdk), and those, like a
 * spinner, never finish. One that should have ended within the time allowed is named with where it is.
 */
export async function atRest(target: Locator, { subtree = false, within = 10_000 } = {}): Promise<void> {
  const moving = await target.evaluate(
    async (el, { subtree, within }) => {
      const ending = el
        .getAnimations({ subtree })
        .filter((a) => a.timeline instanceof DocumentTimeline && a.effect?.getComputedTiming().endTime !== Infinity)
      // One that is cancelled rejects, and that is an end too.
      const ended = Promise.allSettled(ending.map((a) => a.finished))
      await Promise.race([ended, new Promise((r) => setTimeout(r, within))])
      return ending
        .filter((a) => a.playState === 'running' || a.playState === 'paused')
        .map((a) => {
          const effect = a.effect instanceof KeyframeEffect ? a.effect : null
          const name =
            a instanceof CSSTransition
              ? a.transitionProperty
              : a instanceof CSSAnimation
                ? a.animationName
                : Object.keys(effect?.getKeyframes()[0] ?? {})
                    .filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k))
                    .join()
          const on = effect?.target
          const where = `${on?.tagName.toLowerCase()}.${on?.getAttribute('class')}${effect?.pseudoElement ?? ''}`
          return `${a.constructor.name} ${name} on ${where} is ${a.playState} at ${a.currentTime} of ${effect?.getComputedTiming().endTime} ms`
        })
    },
    { subtree, within },
  )
  assert(moving.length === 0, `still moving after ${within} ms: ${moving.join('; ')}`)
}

/** A finger put down at `x` and the first of `ys`, drawn slowly through the others, held still and let go. */
export async function drawFinger(page: Page, x: number, ys: readonly number[]): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x, y }] })
  const [first = 0, ...rest] = ys
  await touch('touchStart', first)
  let from = first
  for (const to of rest) {
    for (let i = 1; i <= 16; i++) {
      await touch('touchMove', from + ((to - from) * i) / 16)
      await page.waitForTimeout(16)
    }
    from = to
  }
  // Still for long enough that the browser does not take it for a flick.
  for (let i = 0; i < 8; i++) {
    await touch('touchMove', from + (i % 2) / 2)
    await page.waitForTimeout(16)
  }
  await touch('touchEnd')
  await cdp.detach()
}

/** Waits until a sheet lies on the foot of the screen and stays there, open and whole. */
export async function sheetRests(sheet: Locator): Promise<void> {
  const rests = await sheet.evaluate(async (el) => {
    const end = performance.now() + 5000
    for (let still = 0; still < 8; ) {
      if (performance.now() > end) return false
      await new Promise(requestAnimationFrame)
      const { bottom, height } = el.getBoundingClientRect()
      still = height > 0 && Math.abs(bottom - innerHeight) < 1 ? still + 1 : 0
    }
    return true
  })
  assert(rests, 'the sheet is not at rest on the foot of the screen')
}

/** Pulls a sheet down by a part of its height, from a point `at` below its top, back to `back` of it, and lets go. */
export async function pullSheet(
  page: Page,
  sheet: Locator,
  by: number,
  { at = 30, back }: { at?: number; back?: number } = {},
): Promise<void> {
  await sheetRests(sheet)
  const box = await sheet.boundingBox()
  assert(box, 'no sheet')
  const y = box.y + at
  // The browser keeps the first few pixels to tell a drag from a press.
  const slack = 16
  const to = (part: number) => y + slack + box.height * part
  await drawFinger(page, box.x + 100, [y, to(by), ...(back === undefined ? [] : [to(back)])])
}

/** This long without a change is taken for the end of one. Several frames, and more than an answer from this machine. */
const CALM_MS = 100

/**
 * Waits until the page has stopped changing: its elements, its pictures and every animation that has an end.
 * Never longer than `within`, so what goes on for ever, a spinner or a page on its way out, takes just that.
 * Only for what follows from something that is already there; wait for a thing itself where it has a name.
 */
export async function calm(page: Page | Frame, within: number): Promise<void> {
  const watched = page.evaluate(
    (calmMs) =>
      new Promise<void>((resolve) => {
        let last = performance.now()
        const changed = () => {
          last = performance.now()
        }
        const watch = new MutationObserver(changed)
        watch.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
        const moves = (a: Animation) =>
          a.playState === 'running' &&
          a.timeline instanceof DocumentTimeline &&
          a.effect?.getComputedTiming().endTime !== Infinity
        const look = () => {
          const loading = [...document.images].some((i) => !i.complete && i.loading !== 'lazy')
          if (loading || document.getAnimations().some(moves)) changed()
          if (performance.now() - last < calmMs) return void setTimeout(look, 16)
          watch.disconnect()
          resolve()
        }
        look()
      }),
    CALM_MS,
  )
  // A page that leaves, or whose clock a check has stopped, never says so.
  await Promise.race([page.waitForTimeout(within), watched.catch(() => new Promise<never>(() => {}))])
}

/**
 * Keeps a picture of the page at rest. Two in a row have to be the same, which also covers what `calm` does
 * not see: a canvas, a frame, a list still scrolling. One that never rests is taken after `within`.
 */
export async function takePicture(page: Page, path: string, within = 350): Promise<void> {
  const end = Date.now() + within
  await calm(page, within)
  let picture = await page.screenshot()
  while (Date.now() < end) {
    const next = await page.screenshot()
    const same = next.equals(picture)
    picture = next
    if (same) break
  }
  writeFileSync(path, picture)
}

/** Has the page look for others' changes now, as when someone comes back to its tab, not at its next turn. */
export const lookAgain = (page: Page): Promise<void> =>
  page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))

/** Waits until the page has asked for `action` once more and shows what it was told. */
export async function readAgain(page: Page, action: string): Promise<void> {
  const asked = page.waitForRequest(`**/api/actions/${action}`)
  await lookAgain(page)
  await (await asked).response()
  await calm(page, 500)
}

export async function checkIconsOpaque(page: Page | Frame): Promise<string[]> {
  await calm(page, 700)
  return page.evaluate(() => {
    const bad: string[] = []
    const alphaOf = (color: string) => {
      const m = color.match(/rgba?\(([^)]+)\)/)
      if (m?.[1]) {
        const parts = m[1].split(/[ ,/]+/).filter(Boolean)
        return parts.length === 4 ? Number(parts[3]) : 1
      }
      const c = color.match(/color\([^)]*\/\s*([\d.]+)\)/)
      return c?.[1] ? Number(c[1]) : 1
    }
    for (const svg of document.querySelectorAll('svg')) {
      const rect = svg.getBoundingClientRect()
      if (!rect.width || !svg.checkVisibility({ opacityProperty: true })) continue
      let el: Element | null = svg
      while (el && el !== document.documentElement) {
        const cs = getComputedStyle(el)
        if (Number(cs.opacity) < 1 && !el.matches('[data-starting-style],[data-ending-style]')) {
          bad.push(`opacity ${cs.opacity} on ${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}`)
          break
        }
        el = el.parentElement
      }
      const color = getComputedStyle(svg).color
      if (alphaOf(color) < 1) bad.push(`translucent icon color ${color} in .${svg.parentElement?.className}`)
    }
    return [...new Set(bad)]
  })
}

export async function checkNoOverflow(page: Page | Frame, selector: string): Promise<void> {
  const over = await page.evaluate((sel) => {
    const out: string[] = []
    for (const root of document.querySelectorAll(sel)) {
      for (const el of root.querySelectorAll('*')) {
        const r = el.getBoundingClientRect()
        if (r.width && r.right > window.innerWidth + 1) out.push(`${el.tagName.toLowerCase()}.${el.className}`)
      }
    }
    return out.slice(0, 5)
  }, selector)
  assert(over.length === 0, `overflows the viewport: ${over.join(', ')}`)
}

/**
 * The tab in front, or in the hand, is one piece with the toolbar under it: no strip of the tab row between.
 * A screen with no tab row, a phone's, has nothing to check.
 */
export async function checkTabJoined(page: Page): Promise<void> {
  const gaps = await page.evaluate(() => {
    const tools = document.querySelector('.browser-tools')?.getBoundingClientRect()
    if (!tools) return []
    return [...document.querySelectorAll('.browser-tab:is([data-shown], [data-lifted])')].map(
      (tab) => tools.top - tab.getBoundingClientRect().bottom,
    )
  })
  const apart = gaps.filter((g) => Math.abs(g) >= 0.5)
  assert(apart.length === 0, `the tab stands ${apart.join()}px off the toolbar`)
}

/** One action through the same endpoint the app uses, as the signed-in person. */
export async function call<T>(page: Page, name: string, input: unknown): Promise<T> {
  const r = await page.evaluate(
    async ([n, i]) => {
      const res = await fetch(`/api/actions/${n}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(i),
      })
      return res.text()
    },
    [name, input] as const,
  )
  const out = JSON.parse(r) as Outcome<T>
  if (!out.ok) throw new Error(`${name}: ${out.error.code} ${out.error.message}`)
  return out.value
}

export async function connect(url: string, token: string): Promise<Client> {
  const client = new Client({ name: 'aina-verify', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'aina-verify/1.0' } },
  })
  await client.connect(transport)
  return client
}

/** One at a time: closing a toast brings out the one behind it. One on its way out has no button to press. */
export async function dismissToasts(page: Page) {
  const toasts = page.locator('.aina-toast')
  const close = page.locator('.aina-toast:not([data-ending-style]) > .aina-icon-button').first()
  const end = Date.now() + 10000
  while ((await toasts.count()) > 0) {
    assert(Date.now() < end, 'the toasts do not close')
    if (await close.count()) await close.click({ timeout: 500 }).catch(() => {})
    else await page.waitForTimeout(20)
  }
}

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }
export type ToolText = { content: { type: string; text: string }[] }

export async function tool<T>(client: Client, name: string, args: Record<string, unknown>): Promise<Outcome<T>> {
  const r = (await client.callTool({ name, arguments: args })) as ToolText
  return JSON.parse(r.content.map((c) => c.text).join('')) as Outcome<T>
}
export const must = <T>(o: Outcome<T>): T => {
  if (!o.ok) throw new Error(`${o.error.code} ${o.error.message}`)
  return o.value
}

export type Viewer = { page: Page; context: BrowserContext; cdp: CDPSession }
/** One script: `name` is where its pictures go, `pictures` those that belong in the decisions. */
export function createScript(script: {
  readonly name: string
  readonly expected: RegExp
  /** The addresses that may fail to load, where what the browser says of it does not tell them apart. */
  readonly expectedFrom?: RegExp
  readonly pictures: Record<string, string>
}) {
  const out = join(WEB, 'out', script.name)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const consoleErrors: string[] = []
  let expectedHttp = 0
  type StepResult = { step: string; ok: boolean; detail?: string; ms?: number }
  const measured: string[] = []
  const tracks: StepResult[][] = []
  type Step = (page: Page, name: string, fn: () => Promise<void>) => Promise<void>
  /**
   * A row of steps that build on each other. Those of another track need nothing of them and may run at the
   * same time. One that fails leaves out the rest of its own track only. Reported in the order they are made.
   */
  function track(): Step {
    const steps: StepResult[] = []
    const failure = tracks.length ? `failure-${tracks.length + 1}` : 'failure'
    tracks.push(steps)
    let broken = false
    return async (page, name, fn) => {
      if (broken) {
        steps.push({ step: name, ok: false, detail: 'skipped after an earlier failure' })
        return
      }
      const start = Date.now()
      try {
        await fn()
        steps.push({ step: name, ok: true, ms: Date.now() - start })
      } catch (e) {
        broken = true
        await shot(page, failure).catch(() => undefined)
        const detail = (e as Error).message.replace(/\s+/g, ' ').slice(0, 400)
        steps.push({ step: name, ok: false, detail, ms: Date.now() - start })
      }
    }
  }
  const step = track()

  /** One more tab for the same person. */
  async function openTab(context: BrowserContext): Promise<Page> {
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('console', (m) => {
      if (m.type() !== 'error' && m.type() !== 'warning') return
      if (script.expected.test(m.text()) || script.expectedFrom?.test(m.location().url)) expectedHttp++
      else consoleErrors.push(`${m.type()}: ${m.text()} ${m.location().url}`.trim())
    })
    page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
    return page
  }

  async function open(
    browser: Browser,
    opts: {
      mobile?: boolean
      dark?: boolean
      state?: Awaited<ReturnType<BrowserContext['storageState']>>
      /** Over the above, for a screen of another size or kind. */
      screen?: Pick<BrowserContextOptions, 'viewport' | 'deviceScaleFactor' | 'hasTouch' | 'isMobile' | 'locale'>
    } = {},
  ): Promise<Viewer> {
    const mobile = opts.mobile ?? false
    const context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 },
      colorScheme: opts.dark ? 'dark' : 'light',
      isMobile: mobile,
      hasTouch: mobile,
      deviceScaleFactor: 1,
      locale: 'zh-TW',
      timezoneId: 'Asia/Taipei',
      ...(opts.state ? { storageState: opts.state } : {}),
      ...opts.screen,
    })
    await context.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        console.error(
          `CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} at ${e.sourceFile}:${e.lineNumber}`,
        )
      })
    })
    const page = await openTab(context)
    return { page, context, cdp: await context.newCDPSession(page) }
  }

  async function shot(page: Page, name: string) {
    await takePicture(page, join(out, `${name}.png`))
  }

  /** Says how it went, keeps the pictures and ends the process. */
  function finish(): never {
    let failed = false
    const steps = tracks.flat()
    const okCount = steps.filter((s) => s.ok).length
    console.log(
      `\n${script.name}: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors, ${expectedHttp} expected`,
    )
    for (const s of steps) {
      const took = s.ms === undefined ? '' : ` ${(s.ms / 1000).toFixed(1)}s`
      console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${took}${s.detail ? ` (${s.detail})` : ''}`)
    }
    for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
    for (const m of measured) console.log(`  MEASURE ${m}`)
    if (okCount !== steps.length || consoleErrors.length) failed = true
    mkdirSync(ASSETS, { recursive: true })
    for (const [from, to] of Object.entries(script.pictures)) {
      const src = join(out, `${from}.png`)
      try {
        statSync(src)
      } catch {
        console.log(`  ASSET missing ${from}.png`)
        failed = true
        continue
      }
      const dest = join(ASSETS, `${to}.png`)
      copyFileSync(src, dest)
      const kb = statSync(dest).size / 1024
      if (kb > 200) {
        console.log(`  ASSET ${to}.png is ${kb.toFixed(0)} KB, over the 200 KB limit`)
        failed = true
      }
    }
    process.exit(failed ? 1 : 0)
  }
  return { out, step, track, open, openTab, shot, measured, finish }
}

/** 「連接」is taken only once the confirm page has been in front for a moment (web/src/state/settled.ts). */
export async function pressConnect(page: Page, name = '連接'): Promise<void> {
  await page.locator('[data-settled]').waitFor()
  await page.getByRole('button', { name, exact: true }).click()
}

/** The details of an APP: their column or drawer, opened if it is not. It opens at its first page. */
export async function openDetails(page: Page): Promise<Locator> {
  const button = page.getByRole('button', { name: '詳細資訊', exact: true })
  const details = page.locator('#node-details')
  await button.waitFor()
  if (!(await details.isVisible())) await button.click()
  await details.waitFor()
  return details
}

export type DetailsPage = 'first' | 'access' | 'reach' | 'versions' | 'automation' | 'dev' | 'errors'

/** Goes to a page of an APP's details, from whichever one is shown, by the way a person would. */
export async function toPage(details: Locator, to: DetailsPage): Promise<void> {
  const head = details.locator('.panel-head')
  await head.waitFor()
  const at = async () => (await head.getAttribute('data-page')) ?? 'first'
  if ((await at()) === to) return
  while ((await at()) !== 'first') await head.locator('.panel-back').click()
  if (to === 'first') return
  if (to === 'errors') await details.locator('[data-row="dev"]').click()
  await details.locator(`[data-row="${to}"]`).click()
  await details.locator(`.panel-head[data-page="${to}"]`).waitFor()
}

/**
 * Picks from the ⋯ of one version in an APP's details, opening whatever the version is folded into.
 * `item` left out: the menu is left open.
 */
export async function fromVersion(details: Locator, n: number, item?: string): Promise<void> {
  await toPage(details, 'versions')
  const row = details.locator(`.app-version[data-version="${n}"]`)
  await row.evaluate((el) => {
    for (let at = el.closest('details'); at; at = at.parentElement?.closest('details') ?? null) at.open = true
  })
  await row.getByRole('button', { name: `第 ${n} 版的動作`, exact: true }).click()
  if (item) await details.page().getByRole('menuitem', { name: item, exact: true }).click()
}

/** The 「開放」 choice of an APP's details. */
export const access = (details: Locator) => ({
  /** The choice that holds, once it has the focus. */
  held: details.locator('.app-levels input:checked'),
  choose: async (label: string) => {
    await toPage(details, 'access')
    await details.getByRole('radio', { name: label, exact: true }).click()
  },
  /** Waits until this is what is chosen. */
  is: async (level: 'private' | 'members' | 'link') => {
    await toPage(details, 'access')
    await details.locator(`.app-levels input[value="${level}"]:checked`).waitFor()
  },
})
