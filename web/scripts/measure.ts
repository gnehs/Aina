/**
 * How the built web app feels, in numbers: a real server, headless Chromium, and one or more checkouts
 * measured in turns so that a busy machine slows them all alike. Not a check: nothing here fails a build.
 *
 *   VERIFY_PORT=12800 bun web/scripts/measure.ts --rounds 5 before=../main-checkout after=.
 *   ... --profiles desktop,phone,far   desktop: as is. phone: 390 px, CPU 4x slower. far: 80 ms to the server
 *   ... --only open,switch,type,scroll,lists,drag,panels
 *                                     lists: every long list scrolled, flicked, dragged by its bar and scrolled back
 *   ... --data <folder>               keeps what is made to measure with there, for the next time
 *
 * Every checkout must have its web/dist built. Each round starts a new browser profile, so the first opening
 * of everything has nothing cached. Times are from the press to the frame that shows the content. Medians and
 * ranges are printed; each single number goes to web/out/measure/<name>.json.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { type Browser, type BrowserContext, type CDPSession, chromium, type Page } from 'playwright'
import { assert, call, setupLink, startServer, stopServer } from './harness'

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    rounds: { type: 'string', default: '5' },
    profiles: { type: 'string', default: 'desktop,phone' },
    only: { type: 'string', default: 'open,switch,type,scroll,lists,drag,panels' },
    name: { type: 'string', default: 'last' },
    data: { type: 'string' },
  },
})
const WEB = new URL('..', import.meta.url).pathname
const PORT = Number(process.env.VERIFY_PORT ?? 3990)
const sides = (positionals.length ? positionals : ['now=.']).map((s, i) => {
  const [name = '', dir = '.'] = s.split('=')
  return { name, root: resolve(dir), port: PORT + 1 + i }
})
const parts = new Set(flags.only.split(','))

/** `home` is the project's own page, which is there once it lists its pages. */
type Kind = 'doc' | 'database' | 'sheet' | 'app' | 'files' | 'home'
type Place = { readonly kind: Kind; readonly title: string; readonly mark: string }
type Seeded = { readonly projectId: string; readonly project: string; readonly at: Record<string, string> }

const TITLE = {
  overview: '行程總覽',
  docA: '文件甲',
  docB: '文件乙',
  long: '長文件',
  dbA: '資料庫甲',
  dbB: '資料庫乙',
  big: '一萬列',
  sheetA: '試算表甲',
  sheetB: '試算表乙',
  folder: '很多頁',
  gallery: '大圖庫',
  timeline: '大時間軸',
  leaves: '五百頁',
}
const place = (kind: Kind, title: string, mark: string): Place => ({ kind, title, mark })
const PLACES = {
  docA: place('doc', TITLE.docA, '甲的第 1 段'),
  docB: place('doc', TITLE.docB, '乙的第 1 段'),
  long: place('doc', TITLE.long, '長的第 1 段'),
  dbA: place('database', TITLE.dbA, '甲列 1'),
  dbB: place('database', TITLE.dbB, '乙列 1'),
  big: place('database', TITLE.big, '大列 1'),
  sheetA: place('sheet', TITLE.sheetA, ''),
  sheetB: place('sheet', TITLE.sheetB, ''),
}

/* ---------- the data ---------- */

async function seed(browser: Browser, root: string, dataDir: string) {
  const server = startServer(dataDir, PORT, {}, root)
  servers.push(server)
  const context = await browser.newContext({ locale: 'zh-TW', timezoneId: 'Asia/Taipei' })
  const page = await context.newPage()
  await page.goto(await setupLink(server))
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await page.waitForURL(/\/p\/[^/]+\/n\//, { timeout: 60_000 })
  type Named = { id: string; name: string }
  const { projects } = await call<{ projects: Named[] }>(page, 'projects.list', {})
  const project = projects.find((p) => p.name === '北海道旅遊')
  assert(project, 'the sample project is there')
  const projectId = project.id
  type Tree = { basis: number; tree: { id: string; title: string; kind: string }[] }
  const read = () => call<Tree>(page, 'projects.get', { projectId })
  const basis = async () => (await read()).basis
  const make = async (kind: string, title: string, parentId: string | null = null) =>
    (await call<{ id: string }>(page, 'tree.create_node', { projectId, basis: await basis(), parentId, kind, title }))
      .id

  const props = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' }
  const line = '早上從旅館出發，搭電車到車站再走十分鐘。中午在市場吃飯，下午把想買的東西買齊，晚上早點休息。'
  const doc = async (title: string, tag: string, says: string, blocks: number) => {
    const nodeId = await make('doc', title)
    let after: string | null = null
    for (let from = 0; from < blocks; from += 500) {
      const puts = Array.from({ length: Math.min(500, blocks - from) }, (_, i) => {
        const n = from + i + 1
        const id = `${tag}${n}`
        const heading = n % 12 === 0
        const content = [
          { type: 'text', text: heading ? `第 ${n / 12} 節` : `${says}的第 ${n} 段。${line}`, styles: {} },
        ]
        const type = heading ? 'heading' : n % 5 === 0 ? 'bulletListItem' : 'paragraph'
        const block = { id, type, props: heading ? { ...props, level: 2 } : props, content, children: [] }
        const put = { blockId: id, after, content: JSON.stringify(block) }
        after = id
        return put
      })
      await call(page, 'doc.put_blocks', { projectId, nodeId, basis: await basis(), puts, deletes: [] })
    }
  }
  await doc(TITLE.docA, 'a', '甲', 30)
  await doc(TITLE.docB, 'b', '乙', 30)
  await doc(TITLE.long, 'c', '長', 1200)

  const database = async (title: string, tag: string, rows: number) => {
    const nodeId = await make('database', title)
    const at = { projectId, nodeId }
    const ops = [
      { op: 'add', name: '日期', type: 'date' },
      { op: 'add', name: '金額', type: 'number' },
      { op: 'add', name: '備註', type: 'text' },
      { op: 'add', name: '店家', type: 'text' },
      { op: 'add', name: '完成', type: 'bool' },
    ]
    const { columns } = await call<{ columns: { name: string }[] }>(page, 'database.query', { ...at, limit: 1 })
    await call(page, 'database.change_schema', {
      ...at,
      basis: await basis(),
      ops: ops.filter((o) => !columns.some((c) => c.name === o.name)),
    })
    const first = columns[0]?.name ?? ''
    for (let from = 0; from < rows; from += 1000) {
      await call(page, 'database.write_rows', {
        ...at,
        basis: await basis(),
        rows: Array.from({ length: Math.min(1000, rows - from) }, (_, i) => {
          const n = from + i + 1
          const day = String((n % 28) + 1).padStart(2, '0')
          return {
            cells: {
              [first]: `${tag}列 ${n}`,
              日期: `2026-04-${day}`,
              金額: n * 7,
              備註: line.slice(0, 18),
              店家: `店 ${n % 40}`,
            },
          }
        }),
      })
    }
    return nodeId
  }
  await database(TITLE.dbA, '甲', 60)
  await database(TITLE.dbB, '乙', 60)
  await database(TITLE.big, '大', 10_000)
  for (const [title, type] of [
    [TITLE.gallery, 'gallery'],
    [TITLE.timeline, 'timeline'],
  ] as const) {
    const at = { projectId, nodeId: await database(title, '大', 10_000) }
    const change = { op: 'add', name: title, type }
    const { viewId } = await call<{ viewId: string }>(page, 'database.change_view', {
      ...at,
      basis: await basis(),
      change,
    })
    // The first view is the one a database opens on.
    const first = { op: 'move', viewId, after: null }
    await call(page, 'database.change_view', { ...at, basis: await basis(), change: first })
  }

  for (const title of [TITLE.sheetA, TITLE.sheetB]) {
    const nodeId = await make('sheet', title)
    const values = Array.from({ length: 200 }, (_, r) =>
      Array.from({ length: 10 }, (_, c) =>
        c === 9 ? `=SUM(B${r + 1}:I${r + 1})` : c === 0 ? `第 ${r + 1} 列` : r * c,
      ),
    )
    await call(page, 'sheet.edit_range', { projectId, nodeId, basis: await basis(), range: 'A1:J200', values })
  }
  const folder = await make('doc', TITLE.folder)
  for (let i = 1; i <= 40; i++) await make('doc', `頁 ${i}`, folder)

  const leaves = await make('doc', TITLE.leaves)
  for (let i = 1; i <= 500; i++) await make('doc', `葉 ${i}`, leaves)

  await page.goto(`http://localhost:${PORT}/p/${projectId}/files`)
  const receipts = 2000
  for (let from = 0; from < receipts; from += 500)
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles(
        Array.from({ length: 500 }, (_, i) => ({
          name: `收據 ${String(from + i + 1).padStart(4, '0')}.txt`,
          mimeType: 'text/plain',
          buffer: Buffer.from(`收據 ${from + i + 1}`),
        })),
      )
  const listed = () => call<{ files: unknown[] }>(page, 'files.list', { projectId, limit: 20_000 })
  while ((await listed()).files.length < receipts) await Bun.sleep(1000)
  await page.waitForTimeout(1500)
  const at = Object.fromEntries((await read()).tree.map((n) => [n.title, n.id]))
  const app = (await read()).tree.find((n) => n.kind === 'app')
  assert(app, 'the sample has an app')
  type Built = { live: { buildId: string } | null; building: boolean; versions: { buildId: string }[] }
  const built = () => call<Built>(page, 'apps.get', { projectId, nodeId: app.id })
  for (let i = 0; i < 100 && ((await built()).building || !(await built()).versions.length); i++) await Bun.sleep(200)
  const { live, versions } = await built()
  if (!live)
    await call(page, 'apps.publish', {
      projectId,
      nodeId: app.id,
      basis: await basis(),
      buildId: versions[0]?.buildId,
    })
  const state = await context.storageState()
  await context.close()
  await stopServer(server)
  return { state, app: app.title, seeded: { projectId, project: project.name, at } satisfies Seeded }
}

/* ---------- in the page ---------- */

declare global {
  interface Window {
    bench: {
      there(want: Place): boolean
      watch(want: Place): void
      stop(): Seen
      frames(on: boolean): number[]
      keys(on: boolean): number[]
      shifts(): { score: number; what: string }[]
    }
  }
}
/** What was on the screen, by milliseconds since the press. */
type Seen = {
  ms: number | null
  blank: number
  loading: number
  shift: number
  busy: number
  what: string[]
}

function instrument() {
  if (window.top !== window) {
    // Inside an app's frame: say when it shows something.
    const look = () => {
      if ((document.querySelector('#root')?.textContent ?? '').trim().length > 10)
        parent.postMessage({ measured: performance.timeOrigin + performance.now() }, '*')
      else requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
    return
  }
  let pressed = 0
  let inFrame: number | null = null
  addEventListener('pointerdown', (e) => (pressed = e.timeStamp), { capture: true })
  addEventListener('message', (e) => {
    const at = (e.data as { measured?: number } | null)?.measured
    if (typeof at === 'number') inFrame = at - performance.timeOrigin
  })
  const shifts: { at: number; score: number; what: string }[] = []
  const busy: { at: number; ms: number }[] = []
  new PerformanceObserver((l) => {
    for (const e of l.getEntries() as (PerformanceEntry & {
      value: number
      sources: { node: Element | null; previousRect: DOMRect; currentRect: DOMRect }[]
    })[]) {
      const what = e.sources
        .map((s) => {
          const el = s.node instanceof Element ? s.node : (s.node as Node | null)?.parentElement
          const box = (r: DOMRect) => [r.x, r.y, r.width, r.height].map(Math.round).join()
          return `${el?.tagName.toLowerCase()}.${el?.getAttribute('class')?.split(' ')[0]} ${box(s.previousRect)}→${box(s.currentRect)}`
        })
        .join(' + ')
      shifts.push({ at: e.startTime, score: e.value, what })
    }
  }).observe({ type: 'layout-shift', buffered: true })
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) busy.push({ at: e.startTime, ms: e.duration })
  }).observe({ type: 'longtask', buffered: true })

  const inked = document.createElement('canvas')
  inked.width = 24
  inked.height = 24
  const drawn = (c: HTMLCanvasElement) => {
    const g = inked.getContext('2d', { willReadFrequently: true })
    if (!g) return false
    g.clearRect(0, 0, 24, 24)
    g.drawImage(c, 0, 0, Math.min(400, c.width), Math.min(300, c.height), 0, 0, 24, 24)
    const px = g.getImageData(0, 0, 24, 24).data
    const colours = new Set<string>()
    for (let i = 0; i < px.length; i += 4) if ((px[i + 3] ?? 0) > 0) colours.add(`${px[i]},${px[i + 1]},${px[i + 2]}`)
    return colours.size > 3
  }
  const seen = (el: Element | null): el is HTMLElement =>
    !!el && el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  const titled = (want: Place) => document.querySelector('#page-title')?.textContent?.trim() === want.title
  const there = (want: Place): boolean => {
    if (want.kind === 'files') return !!document.querySelector('.files')?.textContent?.includes(want.mark)
    if (!titled(want)) return false
    const main = document.querySelector('.main-scroll')
    if (want.kind === 'home') return !!main?.querySelector('a[href*="/n/"]') && !!main.textContent?.includes(want.mark)
    if (want.kind === 'doc') {
      const el = main?.querySelector('.bn-editor')
      return seen(el ?? null) && !!el?.textContent?.includes(want.mark)
    }
    if (want.kind === 'database') return !!main?.querySelector('.db-body')?.textContent?.includes(want.mark)
    if (want.kind === 'app')
      return inFrame !== null && !main?.querySelector('.app-cover') && !!main?.querySelector('iframe')
    const host = main?.querySelector('.sheet-host[data-status=ready]')
    if (!host || !seen(host)) return false
    return [...host.querySelectorAll('canvas')].some((c) => c.clientWidth > 200 && c.clientHeight > 200 && drawn(c))
  }
  const spinner = () =>
    [...document.querySelectorAll('.main .muted, .main .aina-skeleton, .main .late, .main .app-note, .boot')].some(
      (e) => seen(e) && (e.matches('.aina-skeleton') || /載入|讀取中|正在打開/.test(e.textContent ?? '')),
    )
  const something = () => {
    const main = document.querySelector('.main-body')
    if (!main) return false
    if ([...main.querySelectorAll('canvas, iframe')].some((c) => c.clientHeight > 200 && seen(c))) return true
    return (main.textContent ?? '').trim().length > 40
  }

  let want: Place | null = null
  let said: { at: number; is: 'there' | 'loading' | 'blank' | 'old' }[] = []
  const tick = () => {
    if (!want) return
    const at = performance.now()
    const is = there(want) ? 'there' : spinner() ? 'loading' : something() ? 'old' : 'blank'
    said.push({ at, is })
    requestAnimationFrame(tick)
  }
  let framing = false
  let deltas: number[] = []
  let typed: number[] = []
  const onKey = (e: KeyboardEvent) => {
    const from = e.timeStamp
    requestAnimationFrame(() => {
      const c = new MessageChannel()
      c.port1.onmessage = () => typed.push(performance.now() - from)
      c.port2.postMessage(0)
    })
  }
  window.bench = {
    there,
    watch(w) {
      want = w
      said = []
      inFrame = null
      pressed = performance.now()
      requestAnimationFrame(tick)
    },
    stop() {
      want = null
      const span = (is: string) => {
        let ms = 0
        for (const [i, s] of said.entries()) {
          const next = said[i + 1]
          if (s.is === is && s.at >= pressed && next) ms += next.at - s.at
        }
        return ms
      }
      const first = said.find((s) => s.is === 'there' && s.at >= pressed)
      const moved = shifts.filter((s) => s.at >= pressed)
      return {
        ms: first ? Math.max(first.at, inFrame ?? 0) - pressed : null,
        blank: span('blank'),
        loading: span('loading'),
        shift: moved.reduce((n, s) => n + s.score, 0),
        busy: busy.filter((b) => b.at + b.ms >= pressed && (!first || b.at <= first.at)).reduce((n, b) => n + b.ms, 0),
        what: moved.filter((s) => s.score > 0.005).map((s) => `${s.score.toFixed(3)} ${s.what}`),
      }
    },
    frames(on) {
      if (!on) {
        framing = false
        return deltas
      }
      deltas = []
      framing = true
      let last = performance.now()
      const f = (now: number) => {
        deltas.push(now - last)
        last = now
        if (framing) requestAnimationFrame(f)
      }
      requestAnimationFrame((now) => {
        last = now
        requestAnimationFrame(f)
      })
      return deltas
    },
    keys(on) {
      if (on) {
        typed = []
        addEventListener('keydown', onKey, { capture: true })
      } else removeEventListener('keydown', onKey, { capture: true })
      return typed
    },
    shifts: () => shifts,
  }
}

type Scrolled = { dropped: number; longest: number; work: number; over: number; bare: number }

/**
 * Watches one list while it scrolls. `edge` is how much of its top and bottom something else lies over, and
 * `budget` the milliseconds in one frame. A place without rows was seen when it was there as the list moved and the
 * rows were not drawn in time for that frame, or not even then.
 */
function watchList(of: { box: string; line: string | null; edge: number; budget: number }) {
  const { line, edge, budget } = of
  const el = document.querySelector(of.box)
  if (!el) throw new Error(`no ${of.box}`)
  const bare = () => {
    if (!line) return false
    const box = el.getBoundingClientRect()
    const rows = [...el.querySelectorAll(line)].map((r) => r.getBoundingClientRect())
    const there = rows.filter((r) => r.bottom > box.top && r.top < box.bottom)
    const low = Math.min(...there.map((r) => r.top))
    const high = Math.max(...there.map((r) => r.bottom))
    const ends = el.scrollTop + el.clientHeight > el.scrollHeight - 100
    return low - box.top - edge > 4 || (!ends && box.bottom - edge - high > 4)
  }
  const gaps: number[] = []
  const work: number[] = []
  let seen = 0
  let on = true
  let last = 0
  let from = 0
  let was = false
  const moved = () => {
    was = bare()
    from = performance.now()
  }
  addEventListener('scroll', moved, { capture: true })
  const frame = (now: number) => {
    if (last) gaps.push(now - last)
    last = now
    if (from) {
      const began = from
      from = 0
      const c = new MessageChannel()
      c.port1.onmessage = () => {
        const ms = performance.now() - began
        work.push(ms)
        if (bare() || (was && ms > budget)) seen++
      }
      c.port2.postMessage(0)
    }
    if (on) requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  const scrolled = (): Scrolled => {
    on = false
    removeEventListener('scroll', moved, { capture: true })
    work.sort((a, b) => a - b)
    const time = gaps.reduce((a, b) => a + b, 0)
    const part = (n: number) => (100 * n) / Math.max(1, work.length)
    return {
      dropped: Math.max(0, 100 - (100 * gaps.length * (1000 / 60)) / time),
      longest: Math.max(...gaps),
      work: work[Math.floor(work.length * 0.95)] ?? 0,
      over: part(work.filter((ms) => ms > budget).length),
      bare: part(seen),
    }
  }
  Object.assign(window, { scrolled })
}

/* ---------- one round ---------- */

type Profile = { name: string; mobile: boolean; cpu: number; delay: number }
const PROFILES: Record<string, Profile> = {
  desktop: { name: 'desktop', mobile: false, cpu: 1, delay: 0 },
  phone: { name: 'phone', mobile: true, cpu: 4, delay: 0 },
  far: { name: 'far', mobile: false, cpu: 1, delay: 80 },
}
type Sample = (metric: string, value: number | null) => void
type Seedling = Awaited<ReturnType<typeof seed>>

async function round(
  browser: Browser,
  base: string,
  p: Profile,
  data: Seedling,
  say: Sample,
  note: (s: string) => void,
) {
  const context: BrowserContext = await browser.newContext({
    viewport: p.mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 },
    isMobile: p.mobile,
    hasTouch: p.mobile,
    deviceScaleFactor: 1,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    storageState: data.state,
  })
  await context.addInitScript(instrument)
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (e) => note(`pageerror ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && note(`console ${m.text()}`))
  const cdp: CDPSession = await context.newCDPSession(page)
  if (p.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu })
  if (p.delay) {
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: p.delay,
      downloadThroughput: -1,
      uploadThroughput: -1,
    })
  }
  const { projectId, project, at } = data.seeded
  const app = place('app', data.app, '')
  const files = place('files', project, '收據 0001.txt')
  const home = place('home', project, TITLE.overview)
  const url = (title: string) => `${base}/p/${projectId}/n/${at[title]}`

  /** From typing the address to the content of `to`. */
  const land = async (metric: string, to: Place, go: () => Promise<unknown>) => {
    await go()
    const start = await page.evaluate(async (w) => {
      while (!window.bench.there(w)) {
        if (performance.now() > 60_000) return null
        await new Promise(requestAnimationFrame)
      }
      return performance.now()
    }, to)
    if (start === null) {
      await page.screenshot({ path: join(out, 'stuck.png') })
      throw new Error(`${metric}: ${to.title} does not show`)
    }
    say(`${metric} ms`, start)
    await page.waitForTimeout(700)
    const shift = await page.evaluate(() => window.bench.shifts().reduce((n, s) => n + s.score, 0))
    say(`${metric} 跳動`, shift)
  }
  const row = (title: string) => page.getByRole('treeitem', { name: title, exact: true }).first()
  const drawer = async () => {
    if (!p.mobile) return
    await page.getByRole('button', { name: '打開側邊欄' }).click()
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await page.waitForTimeout(450)
  }
  /** A press as a hand makes it: the pointer is over the row for a moment, and the button is down for one too. */
  const press = async (x: number, y: number) => {
    if (p.mobile) {
      await page.touchscreen.tap(x, y)
      return
    }
    await page.mouse.move(x, y, { steps: 3 })
    await page.waitForTimeout(120)
    await page.mouse.down()
    await page.waitForTimeout(60)
    await page.mouse.up()
  }
  const centre = async (title: string) => {
    const r = row(title)
    await r.scrollIntoViewIfNeeded()
    const box = await r.locator('.tree-label').first().boundingBox()
    assert(box, `${title} has a place`)
    return [box.x + Math.min(30, box.width / 2), box.y + box.height / 2] as const
  }
  const go = async (metric: string | null, to: Place) => {
    await drawer()
    const [x, y] =
      to.kind === 'files'
        ? await (async () => {
            const r = row(project)
            await r.scrollIntoViewIfNeeded()
            await r.hover()
            const box = await r.locator('.tree-action-files').boundingBox()
            assert(box, 'the files button has a place')
            return [box.x + box.width / 2, box.y + box.height / 2] as const
          })()
        : await centre(to.title)
    await page.evaluate((w) => window.bench.watch(w), to)
    await press(x, y)
    // Long enough for what comes late to be seen moving.
    const until = Date.now() + 25_000
    while (Date.now() < until) {
      const ok = await page.evaluate((w) => {
        const main = document.querySelector('.main-body')
        return (
          !!main &&
          (w.kind === 'files'
            ? !!main.querySelector('.files')
            : document.querySelector('#page-title')?.textContent?.trim() === w.title)
        )
      }, to)
      if (ok) break
      await page.waitForTimeout(20)
    }
    let s: Seen | null = null
    await page.waitForTimeout(p.cpu > 1 ? 900 : 500)
    for (let i = 0; i < 40; i++) {
      const has = await ready(to)
      if (has) break
      if (i === 39) await page.screenshot({ path: join(out, `stuck-${to.kind}.png`) })
      await page.waitForTimeout(250)
    }
    await page.waitForTimeout(250)
    s = await page.evaluate(() => window.bench.stop())
    if (metric === null) return
    say(`${metric} ms`, s.ms)
    say(`${metric} 空白 ms`, s.blank)
    say(`${metric} 載入中 ms`, s.loading)
    say(`${metric} 跳動`, s.shift)
    say(`${metric} 主執行緒忙 ms`, s.busy)
    for (const w of s.what) note(`${p.name} ${metric} 跳動 ${w}`)
  }
  const ready = (to: Place) =>
    page.evaluate((w) => {
      const main = document.querySelector('.main-body')
      if (w.kind === 'sheet') return !!main?.querySelector('.sheet-host[data-status=ready]')
      if (w.kind === 'app') return !!main?.querySelector('iframe') && !main.querySelector('.app-cover')
      return !!main?.textContent?.includes(w.mark)
    }, to)

  await page.goto(`${base}/healthz`)
  if (parts.has('open')) {
    await land('首次打開文件', PLACES.docA, () => page.goto(url(TITLE.docA), { waitUntil: 'commit' }))
    const size = await page.evaluate(() => {
      const all = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
      const of = (re: RegExp) => all.filter((r) => re.test(r.name)).reduce((n, r) => n + r.encodedBodySize, 0) / 1024
      return { js: of(/\.js$/), css: of(/\.css$/), files: all.filter((r) => /\/assets\//.test(r.name)).length }
    })
    say('首次打開文件 JS KB', size.js)
    say('首次打開文件 CSS KB', size.css)
    await page.waitForTimeout(1500)
    await land('重新整理文件', PLACES.docA, () => page.reload({ waitUntil: 'commit' }))
    await land('重新整理專案首頁', home, () => page.goto(`${base}/p/${projectId}`, { waitUntil: 'commit' }))
    await land('重新整理資料庫', PLACES.dbA, () => page.goto(url(TITLE.dbA), { waitUntil: 'commit' }))
    await land('重新整理試算表（沒開過）', PLACES.sheetA, () => page.goto(url(TITLE.sheetA), { waitUntil: 'commit' }))
    await land('重新整理試算表', PLACES.sheetA, () => page.reload({ waitUntil: 'commit' }))
  }

  if (parts.has('switch')) {
    // From the project's own page, as after opening Aina and looking around for a moment.
    await context.clearCookies()
    await context.addCookies(data.state.cookies)
    await cdp.send('Network.clearBrowserCache')
    await page.goto(`${base}/p/${projectId}`)
    await row(TITLE.docA)
      .or(page.getByRole('button', { name: '打開側邊欄' }))
      .first()
      .waitFor()
    await page.waitForTimeout(2500)
    const tour: [string, Place][] = [
      ['文件', PLACES.docA],
      ['資料庫', PLACES.dbA],
      ['試算表', PLACES.sheetA],
      ['APP', app],
      // A phone has no button for it on the project's row.
      ...(p.mobile ? [] : [['檔案庫', files] as [string, Place]]),
      ['專案首頁', home],
      ['另一份文件', PLACES.docB],
      ['另一個資料庫', PLACES.dbB],
      ['另一份試算表', PLACES.sheetB],
      ['長文件', PLACES.long],
      ['一萬列', PLACES.big],
    ]
    for (const [name, to] of tour) await go(`第一次 ${name}`, to)
    for (const [name, to] of tour) await go(`第二次 ${name}`, to)
  }

  const keys = async (metric: string, text: string) => {
    await page.evaluate(() => window.bench.keys(true))
    for (const c of text) {
      await page.keyboard.press(c)
      await page.waitForTimeout(55)
    }
    await page.waitForTimeout(400)
    const ms = (await page.evaluate(() => window.bench.keys(false))).sort((a, b) => a - b)
    assert(ms.length >= text.length - 1, `${metric}: ${ms.length} keys were seen`)
    say(`${metric} 中位 ms`, ms[Math.floor(ms.length / 2)] ?? null)
    say(`${metric} 最慢 ms`, ms.at(-1) ?? null)
  }
  const words = 'abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrst'
  const frames = async (metric: string, act: () => Promise<unknown>) => {
    await page.evaluate(() => void window.bench.frames(true))
    await act()
    const d = await page.evaluate(() => window.bench.frames(false))
    const total = d.reduce((a, b) => a + b, 0)
    // How many of the frames the time had room for were not drawn.
    say(`${metric} 掉幀 %`, total ? Math.max(0, 100 - (100 * d.length * (1000 / 60)) / total) : null)
    say(`${metric} 最長一幀 ms`, Math.max(0, ...d))
  }
  const fling = (x: number, y: number, distance: number) =>
    cdp.send('Input.synthesizeScrollGesture', {
      x,
      y,
      yDistance: -distance,
      speed: 4000,
      gestureSourceType: p.mobile ? 'touch' : 'mouse',
    })

  if (parts.has('type') || parts.has('scroll')) {
    if (!parts.has('switch')) await page.goto(`${base}/p/${projectId}`)
    await page.waitForTimeout(800)
    for (const [name, to] of [
      ['文件', PLACES.docA],
      ['長文件', PLACES.long],
    ] as const) {
      await go(null, to)
      if (parts.has('scroll') && to === PLACES.long) {
        await frames('捲動長文件', () => fling(p.mobile ? 195 : 800, 400, 14_000))
        await page.evaluate(() => {
          document.querySelector('.main-scroll')?.scrollTo(0, 0)
        })
        await page.waitForTimeout(300)
      }
      if (!parts.has('type')) continue
      const box = await page.locator('.bn-block-content').nth(2).boundingBox()
      assert(box, 'a paragraph to type in')
      if (p.mobile) await page.touchscreen.tap(box.x + 40, box.y + 10)
      else await page.mouse.click(box.x + 40, box.y + 10)
      await page.waitForTimeout(300)
      await keys(`打字 ${name}`, words)
      await page.waitForTimeout(1200)
    }
    await go(null, PLACES.big)
    if (parts.has('scroll')) {
      let blank = 0
      await page.evaluate(() => {
        const el = document.querySelector('.db-scroll')
        const w = window as unknown as { gaps: number[]; gapping: boolean }
        w.gaps = []
        w.gapping = true
        const f = () => {
          if (!el || !w.gapping) return
          const box = el.getBoundingClientRect()
          const rows = [...el.querySelectorAll('.db-body .db-row')].map((r) => r.getBoundingClientRect())
          const low = Math.min(...rows.map((r) => r.top))
          const high = Math.max(...rows.map((r) => r.bottom))
          w.gaps.push(Math.max(0, low - box.top - 40) + Math.max(0, box.bottom - 40 - high))
          requestAnimationFrame(f)
        }
        requestAnimationFrame(f)
      })
      await frames('捲動一萬列', () => fling(p.mobile ? 195 : 800, 450, 14_000))
      blank = await page.evaluate(() => {
        const w = window as unknown as { gaps: number[]; gapping: boolean }
        w.gapping = false
        return (100 * w.gaps.filter((g) => g > 4).length) / Math.max(1, w.gaps.length)
      })
      say('捲動一萬列 有空白的幀 %', blank)
    }
    if (parts.has('type')) {
      for (const [name, to] of [
        ['資料庫格子', PLACES.dbA],
        ['一萬列的格子', PLACES.big],
      ] as const) {
        await go(null, to)
        await page.evaluate(() => document.querySelector('.db-scroll')?.scrollTo(0, 0))
        await page.waitForTimeout(200)
        const cell = page.locator('.db-body .db-row').nth(2).locator('.db-cell[data-type=text]').first()
        const box = await cell.boundingBox()
        assert(box, 'a cell to type in')
        if (p.mobile) await page.touchscreen.tap(box.x + 20, box.y + 10)
        else await page.mouse.click(box.x + 20, box.y + 10)
        await page.waitForTimeout(400)
        await keys(`打字 ${name}`, words.slice(0, 24))
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
        await page.waitForTimeout(300)
      }
      if (!p.mobile) {
        await go(null, PLACES.sheetA)
        const canvas = await page.locator('.sheet-host canvas').last().boundingBox()
        assert(canvas, 'a sheet to type in')
        await page.mouse.click(canvas.x + 300, canvas.y + 200)
        await page.waitForTimeout(300)
        await keys('打字 試算表', words.slice(0, 24))
        await page.keyboard.press('Escape')
        await page.waitForTimeout(300)
      }
    }
  }

  if (parts.has('lists')) {
    const lists = [
      { name: '表格', to: `n/${at[TITLE.big]}`, box: '.db-scroll', row: '.db-body .db-row', edge: 40 },
      { name: '圖庫', to: `n/${at[TITLE.gallery]}`, box: '.db-gallery', row: '.db-cards > li', edge: 18 },
      { name: '時間軸', to: `n/${at[TITLE.timeline]}`, box: '.db-lines-scroll', row: '.db-line', edge: 54 },
      { name: '檔案庫', to: 'files', box: '.files-scroll', row: '.files-row', edge: 0 },
      { name: '五百頁的樹', to: `n/${at[TITLE.docA]}`, box: '.sidebar-scroll', row: null, edge: 0 },
      { name: '長文件', to: `n/${at[TITLE.long]}`, box: '.main-scroll', row: null, edge: 0 },
    ]
    for (const { name, to, box, row: line, edge } of lists) {
      await page.goto(`${base}/p/${projectId}/${to}`)
      if (name === '五百頁的樹') {
        await drawer()
        await row(TITLE.leaves).locator('.tree-chevron').click()
      }
      if (line) await page.locator(`${box} ${line}`).first().waitFor()
      // What is fetched ahead of its use comes a moment after opening.
      await page.waitForTimeout(p.cpu > 1 ? 6000 : 3500)
      const area = await page.locator(box).boundingBox()
      assert(area, `${name} has a place`)
      const [x, y] = [area.x + area.width / 2, area.y + area.height / 2]
      const go = (distance: number, speed: number, flick = false) =>
        cdp.send('Input.synthesizeScrollGesture', {
          x,
          y,
          yDistance: -distance,
          speed,
          preventFling: !flick,
          gestureSourceType: p.mobile ? 'touch' : 'mouse',
        })
      const measure = async (how: string, act: () => Promise<unknown>) => {
        await page.evaluate(watchList, { box, line, edge, budget: p.mobile ? 1000 / 60 : 1000 / 120 })
        await act()
        await page.waitForTimeout(150)
        const r = await page.evaluate(() => (window as unknown as { scrolled: () => Scrolled }).scrolled())
        const metric = `${how} ${name}`
        say(`${metric} 掉幀 %`, r.dropped)
        say(`${metric} 最長一幀 ms`, r.longest)
        say(`${metric} 每次捲動做的事 95% ms`, r.work)
        say(`${metric} 做超過一幀 %`, r.over)
        if (line) say(`${metric} 看得到空白 %`, r.bare)
      }
      await measure('捲動', () => go(8000, 2500))
      await measure('往回捲', () => go(-5000, 4000))
      await measure('甩動', () => go(24_000, 12_000, true))
      await measure('拖捲軸', () =>
        page.locator(box).evaluate(async (el) => {
          const end = el.scrollHeight - el.clientHeight
          for (const [from, till] of [
            [el.scrollTop, end / 2],
            [end / 2, end],
          ] as const)
            for (let i = 1; i <= 20; i++) {
              // Between two frames, as the browser does it: the page hears of it at the start of the next one.
              await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 3)))
              el.scrollTop = from + ((till - from) * i) / 20
            }
        }),
      )
    }
  }

  /** From the press to the frame in which `selector` is, or is no longer, on the screen. */
  const shows = async (metric: string, selector: string, on: boolean, act: () => Promise<unknown>) => {
    await page.evaluate(
      ([sel, wanted]) => {
        const w = window as unknown as { shown: Promise<number> }
        let from = 0
        const start = (e: Event) => {
          from ||= e.timeStamp
        }
        addEventListener('pointerdown', start, { capture: true, once: true })
        addEventListener('keydown', start, { capture: true, once: true })
        addEventListener('beforeinput', start, { capture: true, once: true })
        w.shown = new Promise((done) => {
          const f = () => {
            const el = document.querySelector(sel as string)
            if (from && !!el?.checkVisibility() === wanted) done(performance.now() - from)
            else if (from && performance.now() - from > 10_000) done(NaN)
            else requestAnimationFrame(f)
          }
          requestAnimationFrame(f)
        })
      },
      [selector, on] as const,
    )
    await act()
    const ms = await page.evaluate(() => (window as unknown as { shown: Promise<number> }).shown)
    if (Number.isNaN(ms)) await page.screenshot({ path: join(out, `stuck-${metric}.png`) })
    say(`${metric} ms`, Number.isNaN(ms) ? null : ms)
    await page.waitForTimeout(450)
  }
  const pressOn = async (l: ReturnType<Page['locator']>) => {
    const box = await l.boundingBox()
    assert(box, 'something to press')
    await press(box.x + box.width / 2, box.y + box.height / 2)
  }

  if (parts.has('drag')) {
    if (!p.mobile) {
      await go(null, PLACES.docA)
      const chevron = row(TITLE.folder).locator('.tree-chevron')
      await chevron.scrollIntoViewIfNeeded()
      const first = '[role=treeitem][aria-label="頁 1"]'
      await shows('展開 40 頁', first, true, () => pressOn(chevron))
      await shows('收合 40 頁', first, false, () => pressOn(chevron))
      await pressOn(chevron)
      await page.waitForTimeout(300)
      const [x, y] = await centre('頁 12')
      await page.mouse.move(x, y)
      await page.mouse.down()
      await frames('拖曳排序', async () => {
        for (let i = 1; i <= 50; i++) {
          await page.mouse.move(x + (i % 7), y - i * 3)
          await page.waitForTimeout(12)
        }
      })
      await page.keyboard.press('Escape')
      await page.mouse.up()
      await page.waitForTimeout(400)
      await pressOn(chevron)
    }
  }

  if (parts.has('panels')) {
    await page.goto(url(TITLE.docA))
    await page.getByText(PLACES.docA.mark).first().waitFor()
    await page.waitForTimeout(2500)
    const details = page.locator('.titlebar').getByRole('button', { name: '詳細資訊' })
    if (await page.locator('#node-details').isVisible()) {
      await details.click()
      await page.waitForTimeout(500)
    }
    await shows('打開詳細資訊', '#node-details', true, () => pressOn(details))
    if (p.mobile) await page.keyboard.press('Escape')
    else await shows('關閉詳細資訊', '#node-details', false, () => pressOn(details))
    await page.waitForTimeout(500)
    for (const time of ['第一次', '第二次']) {
      const key = process.platform === 'darwin' ? 'Meta+k' : 'Control+k'
      await shows(`${time}打開搜尋`, '.palette input', true, () => page.keyboard.press(key))
      await shows(`${time}搜尋有結果`, '.command-item[data-value^="block|"], .command-passage', true, () =>
        page.keyboard.type('旅館', { delay: 30 }),
      )
      if (time === '第一次') await keys('打字 搜尋框', 'abcdefghijkl')
      // The first takes away what was typed.
      await page.keyboard.press('Escape')
      if (await page.locator('.palette').isVisible()) await page.keyboard.press('Escape')
      await page.waitForTimeout(600)
    }
    await drawer()
    for (const time of ['第一次', '第二次']) {
      const more = row(TITLE.docB).locator('.tree-action').last()
      if (!p.mobile) await row(TITLE.docB).hover()
      await shows(`${time}打開選單`, '[role=menu]', true, () => pressOn(more))
      await page.keyboard.press('Escape')
      await page.waitForTimeout(400)
    }
    if (!p.mobile)
      for (const time of ['第一次', '第二次']) {
        await page.locator('.account-button').click()
        await page.waitForTimeout(300)
        await shows(`${time}打開設定`, '.settings, .settings-dialog, [role=dialog] nav', true, () =>
          pressOn(page.getByRole('menuitem', { name: '設定' })),
        )
        await page.keyboard.press('Escape')
        await page.waitForTimeout(500)
      }
  }
  await context.close()
}

/* ---------- all of it ---------- */

const work = mkdtempSync(join(tmpdir(), 'aina-measure-'))
const out = join(WEB, 'out', 'measure')
mkdirSync(out, { recursive: true })
const samples = new Map<string, Map<string, (number | null)[]>>()
const notes = new Map<string, number>()
const browser = await chromium.launch()
const servers: Awaited<ReturnType<typeof startServer>>[] = []
try {
  const [first] = sides
  assert(first, 'something to measure')
  const kept = flags.data ? resolve(flags.data) : join(work, 'seed')
  const about = join(kept, '..', `${basename(kept)}.json`)
  if (!existsSync(about)) writeFileSync(about, JSON.stringify(await seed(browser, first.root, kept)))
  const data = JSON.parse(readFileSync(about, 'utf8')) as Seedling
  for (const s of sides) {
    cpSync(kept, join(work, s.name), { recursive: true })
    const server = startServer(join(work, s.name), s.port, {}, s.root)
    servers.push(server)
    await server.ready
  }
  for (const name of flags.profiles.split(',')) {
    const profile = PROFILES[name]
    assert(profile, `no profile ${name}`)
    for (let i = 0; i < Number(flags.rounds); i++) {
      for (const s of i % 2 ? [...sides].reverse() : sides) {
        const say: Sample = (metric, value) => {
          const key = `${name}｜${metric}`
          const of = samples.get(key) ?? new Map<string, (number | null)[]>()
          samples.set(key, of.set(s.name, [...(of.get(s.name) ?? []), value]))
        }
        const note = (n: string) => notes.set(`${s.name}: ${n}`, (notes.get(`${s.name}: ${n}`) ?? 0) + 1)
        const began = Date.now()
        await round(browser, `http://localhost:${s.port}`, profile, data, say, note)
        console.error(`${name} ${i + 1} ${s.name}: ${Math.round((Date.now() - began) / 1000)} s`)
      }
    }
  }
} finally {
  await browser.close()
  await Promise.all(servers.map(stopServer))
  rmSync(work, { recursive: true, force: true })
  const show = (all: (number | null)[]) => {
    const known = all.filter((v) => v !== null).sort((a, b) => a - b)
    const digits = (known.at(-1) ?? 0) < 3 ? 3 : 0
    const mid = known[Math.floor(known.length / 2)]
    const missing = all.length - known.length
    if (mid === undefined) return '沒有'
    return `${mid.toFixed(digits)}（${known[0]?.toFixed(digits)}–${known.at(-1)?.toFixed(digits)}）${missing ? `，${missing} 次沒有` : ''}`
  }
  console.log(`| | ${sides.map((s) => s.name).join(' | ')} |\n|---|${sides.map(() => '---|').join('')}`)
  for (const [metric, of] of samples)
    console.log(`| ${metric} | ${sides.map((s) => show(of.get(s.name) ?? [])).join(' | ')} |`)
  for (const [n, times] of [...notes].sort()) console.log(`${times}× ${n}`)
  writeFileSync(
    join(out, `${flags.name}.json`),
    JSON.stringify(Object.fromEntries([...samples].map(([k, v]) => [k, Object.fromEntries(v)])), null, 1),
  )
}
process.exit(0)
