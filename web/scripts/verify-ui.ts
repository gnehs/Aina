/**
 * @aina/ui in headless Chromium, twice. First its gallery (ui/gallery), built and served under the policy apps
 * run in and inside an <iframe sandbox> without allow-same-origin: every page is photographed in light and
 * dark, on a desktop and a phone, and the overlays, forms and charts are used with the keyboard alone. Then
 * the example in ui/examples and the page a new app starts with, pushed to a real server by an agent, built,
 * published and opened there with rows from a real database.
 *
 * Screenshots go to web/out/ui/, the chosen ones to docs/decisions/assets/ui-*.png. Exits non-zero on any
 * failed step, console error or CSP violation.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-ui.ts    when the default port is taken
 */
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Browser, type BrowserContext, chromium, type Frame, type Locator, type Page } from 'playwright'
import { build } from 'vite'
import { calm, drawFinger, pullSheet, removeSamples, sheetRests } from './harness'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'ui')
const ASSETS = process.env.VERIFY_PICTURES ? join(REPO, 'docs/decisions/assets') : join(REPO, 'web/out/for-docs')
mkdirSync(ASSETS, { recursive: true })
const PORT = Number(process.env.VERIFY_PORT ?? 3990)
const BASE = `http://localhost:${PORT}`
const PUBLISH = [
  'light-buttons',
  'light-fields',
  'light-data',
  'dark-charts',
  'light-charts',
  'phone-dark-budget',
  'app-start',
  'app-budget',
  'app-looks',
]

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

const work = mkdtempSync(join(tmpdir(), 'aina-verify-ui-'))
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const problems: string[] = []
/** 401 before the first login. The other is about apps' own `sandbox` policy, settled in docs/decisions/13. */
const expected = /status of 401|^An iframe which has both allow-scripts and allow-same-origin/
const steps: { step: string; ok: boolean; detail?: string }[] = []

const views = {
  light: { viewport: { width: 1280, height: 900 }, colorScheme: 'light' },
  dark: { viewport: { width: 1280, height: 900 }, colorScheme: 'dark' },
  'phone-light': { viewport: { width: 390, height: 844 }, colorScheme: 'light', isMobile: true, hasTouch: true },
  'phone-dark': { viewport: { width: 390, height: 844 }, colorScheme: 'dark', isMobile: true, hasTouch: true },
} as const
type View = keyof typeof views

async function open(
  browser: Browser,
  view: View,
  state?: Awaited<ReturnType<BrowserContext['storageState']>>,
  scheme: 'light' | null | undefined = undefined,
) {
  const context = await browser.newContext({
    ...views[view],
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    storageState: state,
    ...(scheme === undefined ? {} : { colorScheme: scheme }),
  })
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'}`)
    })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !expected.test(m.text())) problems.push(m.text())
  })
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  return page
}

async function step(page: Page, name: string, fn: () => Promise<void>) {
  try {
    await fn()
    steps.push({ step: name, ok: true })
  } catch (e) {
    const failure = steps.push({
      step: name,
      ok: false,
      detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 500),
    })
    await page.screenshot({ path: join(OUT, `failure-${failure}.png`) }).catch(() => {})
  }
}

/** Strokes drawn with alpha darken where they cross. Says which icons are, and what sticks out sideways. */
const untidy = (frame: Frame) =>
  frame.evaluate(() => {
    const found: string[] = []
    for (const svg of document.querySelectorAll('svg')) {
      if (!svg.checkVisibility()) continue
      if (/rgba\(.*,\s*0?\.\d+\)|\/\s*0?\.\d+\)/.test(getComputedStyle(svg).color)) found.push('translucent icon')
      for (let el: Element | null = svg; el; el = el.parentElement)
        if (Number(getComputedStyle(el).opacity) < 1) found.push(`opacity on ${el.className}`)
    }
    const wide = document.documentElement.scrollWidth - innerWidth
    if (wide > 0) found.push(`${wide}px wider than the page`)
    return [...new Set(found)]
  })

/** How far apart two colours are, as WCAG counts it. The browser resolves them, so they may be written in any way. */
const apart = (frame: Frame, one: string, other: string) =>
  frame.evaluate(
    (colors) => {
      const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      if (!pen) throw new Error('no canvas')
      const [a = 0, b = 0] = colors
        .map((color) => {
          pen.fillStyle = color
          pen.fillRect(0, 0, 1, 1)
          const [r = 0, g = 0, bl = 0] = [...pen.getImageData(0, 0, 1, 1).data].map((v) =>
            v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
          )
          return 0.2126 * r + 0.7152 * g + 0.0722 * bl
        })
        .sort((x, y) => y - x)
      return (a + 0.05) / (b + 0.05)
    },
    [one, other],
  )
const styled = (at: Locator, name: 'fill' | 'backgroundColor') => at.evaluate((el, n) => getComputedStyle(el)[n], name)

const focused = (frame: Frame) =>
  frame.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '')

const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
/** What server/src/adapters/app-policy.ts lets an app load. */
const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ')

async function gallery(browser: Browser) {
  const dist = join(work, 'gallery')
  await build({
    configFile: join(REPO, 'ui/gallery/vite.config.ts'),
    logLevel: 'error',
    build: { outDir: dist, chunkSizeWarningLimit: 2000 },
  })
  const site = Bun.serve({
    port: PORT + 1,
    fetch(req) {
      const { pathname, searchParams } = new URL(req.url)
      if (pathname === '/frame') {
        const scheme = searchParams.get('scheme')
        const html = `<!doctype html><html lang="zh-Hant"><meta name="viewport" content="width=device-width,initial-scale=1"><title>frame</title><style>html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0${scheme ? `;color-scheme:${scheme}` : ''}}:root{color-scheme:light dark}</style><iframe sandbox="allow-scripts allow-forms" src="/index.html?${searchParams.get('look') ?? ''}#${searchParams.get('at')}"></iframe>`
        return new Response(html, { headers: { 'content-type': 'text/html' } })
      }
      const file = join(dist, pathname)
      if (!existsSync(file)) return new Response(null, { status: 404 })
      return new Response(readFileSync(file), {
        headers: {
          'content-type': types[extname(file)] ?? 'application/octet-stream',
          'content-security-policy': policy,
          // A page without an origin of its own asks for its scripts from another one.
          'access-control-allow-origin': '*',
        },
      })
    },
  })
  const show = async (page: Page, at: string, scheme?: string, look?: string) => {
    const asked = new URLSearchParams({ at, ...(scheme && { scheme }), ...(look && { look }) })
    await page.goto(`${site.url}frame?${asked}`)
    const frame = page.frames()[1]
    assert(frame, 'no frame')
    await frame.locator('h1').waitFor()
    return frame
  }

  /** Each has a page to itself and starts from an address, so any of them may run beside any other. */
  const alone: (() => Promise<void>)[] = []
  const onItsOwn = (name: string, fn: (page: Page, keys: Page['keyboard']) => Promise<void>, view: View = 'light') =>
    alone.push(async () => {
      const page = await open(browser, view)
      await step(page, name, () => fn(page, page.keyboard))
      await page.context().close()
    })

  onItsOwn('捲動時側邊選單留在原位，放不下時自己捲，手機上照樣跟著頁面走', async (page) => {
    await page.setViewportSize({ width: 1280, height: 320 })
    for (const look of ['tool', 'story', 'poster']) {
      const app = await show(page, 'buttons', undefined, look)
      const nav = app.getByRole('navigation', { name: '元件' })
      const top = () => nav.evaluate((el) => Math.round(el.getBoundingClientRect().top))
      await app.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
      assert((await app.evaluate(() => scrollY)) > 100, `${look}: the page did not scroll`)
      assert((await top()) === 0, `${look}: the menu went to ${await top()}px with the page`)
      const last = nav.getByRole('button').last()
      await last.scrollIntoViewIfNeeded()
      const seen = await last.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight)
      assert(seen && (await top()) === 0, `${look}: the end of a long menu is out of reach`)
    }
    await page.setViewportSize({ width: 390, height: 320 })
    const app = await show(page, 'buttons', undefined, 'tool')
    await app.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    const bottom = await app.locator('.aina-nav').evaluate((el) => el.getBoundingClientRect().bottom)
    assert(bottom < 0, 'the menu covers the page of a phone')
  })

  for (const view of Object.keys(views) as View[]) {
    onItsOwn(
      `展示頁 ${view}：每一頁都畫得出來，圖示不透明，沒有東西超出畫面`,
      async (page) => {
        for (const at of [
          'buttons',
          'fields',
          'dates',
          'data',
          'first',
          'layouts',
          'controls',
          'search',
          'charts',
          'budget',
          'looks',
          'cases',
          'shows',
          'trip',
          'money',
          'receipts',
          'parts',
          'fit',
        ]) {
          const frame = await show(page, at)
          await calm(frame, 600)
          const found = await untidy(frame)
          assert(!found.length, `${at}: ${found.join(', ')}`)
          const wide = await frame.locator('.aina-badge').evaluateAll((all) =>
            all
              .filter((b) => {
                const words = document.createRange()
                words.selectNodeContents(b)
                const { right } = b.getBoundingClientRect()
                const box = b.parentElement?.getBoundingClientRect().right ?? 0
                return words.getBoundingClientRect().right > right + 1 || right > box + 1
              })
              .map((b) => b.textContent),
          )
          assert(!wide.length, `${at}: words out of their badge: ${wide.join(', ')}`)
          if (at === 'budget') assert(!(await frame.getByText('找不到欄位').count()), 'the example misses a column')
          const tall = await frame.evaluate(() => document.documentElement.scrollHeight)
          const size = views[view].viewport
          await page.setViewportSize({ width: size.width, height: Math.max(size.height, tall) })
          await calm(frame, 250)
          await page.screenshot({ path: join(OUT, `${view}-${at}.png`), animations: 'disabled' })
          await page.setViewportSize(size)
        }
      },
      view,
    )
  }

  for (const view of Object.keys(views) as View[]) {
    onItsOwn(
      `風格 ${view}：三種風格都畫得出來，圖示不透明，沒有東西超出畫面，明細在旁邊或在對話框裡`,
      async (page) => {
        for (const [look, asked] of [
          ['tool', 'look=tool&color=teal&density=compact'],
          ['story', 'look=story&color=orange'],
          ['poster', 'look=poster&color=pink&density=roomy'],
        ] as const) {
          const frame = await show(page, 'looks', undefined, asked)
          await calm(frame, 600)
          const found = await untidy(frame)
          assert(!found.length, `${look}: ${found.join(', ')}`)
          await page.screenshot({ path: join(OUT, `${view}-look-${look}.png`), animations: 'disabled' })
          const row = frame.getByRole('button', { name: '機場特急' })
          if (view.startsWith('phone')) {
            const shown = await frame
              .locator('td[data-label="誰付的"]')
              .first()
              .evaluate((el) => {
                const said = el.textContent
                el.dataset.number = ''
                el.textContent = ''
                const { display } = getComputedStyle(el)
                el.textContent = said
                delete el.dataset.number
                return display
              })
            assert(shown === 'none', `${look}: a cell with nothing in it still says its label`)
          }
          await row.click()
          const beside = look !== 'poster' && !view.startsWith('phone')
          const detail = beside
            ? frame.getByRole('region', { name: '機場特急' })
            : frame.getByRole('dialog', { name: '機場特急' })
          await detail.getByText('阿哲').waitFor()
          const note = detail.getByLabel('備註')
          await note.fill('打到一半')
          if (beside) {
            // A tablet that is turned keeps what was typed, and the end of a word half typed closes nothing.
            const size = page.viewportSize() ?? { width: 1280, height: 900 }
            await page.setViewportSize({ width: 820, height: 1180 })
            assert((await note.inputValue()) === '打到一半', `${look}: what was typed is gone`)
            await page.setViewportSize(size)
            await note.evaluate((el) =>
              el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true })),
            )
            // Looked at one after another: the focus goes back to the last.
            await frame.getByRole('button', { name: '烏龍麵' }).click()
            const next = frame.getByRole('region', { name: '烏龍麵' })
            await next.getByLabel('備註').focus()
            await page.keyboard.press('Escape')
            await next.waitFor({ state: 'hidden' })
            assert((await focused(frame)) === '烏龍麵', `${look}: focus went to ${await focused(frame)}`)
          } else {
            await page.keyboard.press('Escape')
            await detail.waitFor({ state: 'hidden' })
          }
          // Opened from the head, which on a poster has colours of its own.
          await frame.getByRole('button', { name: '記一筆' }).click()
          const form = frame.getByRole('dialog', { name: '記一筆花費' })
          const cancel = form.getByRole('button', { name: '取消' })
          await cancel.waitFor()
          const [ink, ground] = await cancel.evaluate((el) => {
            const box = el.closest('[role="dialog"]') ?? el
            return [getComputedStyle(el).color, getComputedStyle(box).backgroundColor]
          })
          assert(ink !== ground, `${look}: 取消 is ${ink} on ${ground}`)
          await cancel.click()
          await form.waitFor({ state: 'hidden' })
          await frame.getByRole('button', { name: '伏見稻荷大社' }).click()
          await frame.getByRole('button', { name: '京都旅行' }).click()
          await row.waitFor()
        }
      },
      view,
    )
  }

  for (const view of Object.keys(views) as View[]) {
    onItsOwn(
      `好掃視的範例 ${view}：四頁和每種重點在三種風格、三種疏密都畫得出來，沒有東西超出畫面`,
      async (page) => {
        for (const asked of [
          'look=tool&color=amber',
          'look=tool&color=gray&density=compact',
          'look=story&color=orange&density=roomy',
          'look=poster&color=purple',
        ])
          for (const at of ['cases', 'shows', 'trip', 'money', 'receipts', 'fit']) {
            const frame = await show(page, at, undefined, asked)
            await calm(frame, 600)
            const found = await untidy(frame)
            assert(!found.length, `${asked} ${at}: ${found.join(', ')}`)
            const biggest = await frame.evaluate(() => {
              const main = document.querySelector('.aina-main [data-main]:is(.aina-stat, .aina-card)')
              const sizes = (all: Iterable<Element>) =>
                [...all].map((el) => Number.parseFloat(getComputedStyle(el).fontSize))
              if (!main) return 'nothing is the main one'
              const own = Math.max(...sizes(main.querySelectorAll('*')))
              const others = Math.max(
                0,
                ...sizes(document.querySelectorAll('.aina-main .aina-stat:not([data-main]) *')),
              )
              return own >= others ? '' : `${own}px beside ${others}px`
            })
            assert(!biggest, `${asked} ${at}: ${biggest}`)
          }
      },
      view,
    )
  }

  onItsOwn('內容比畫面短時，每一段照自己的高度排，不會被撐開', async (page) => {
    for (const look of ['', 'look=tool&color=teal', 'look=story&color=teal', 'look=poster&color=teal'])
      for (const at of ['search', 'receipts', 'trip']) {
        const app = await show(page, at, undefined, look)
        await calm(app, 400)
        const heights = () =>
          app
            .locator('.aina-main > *')
            .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().height)))
        await page.setViewportSize({ width: 1280, height: 700 })
        const short = await heights()
        await page.setViewportSize({ width: 1280, height: 4000 })
        const tall = await heights()
        await page.setViewportSize({ width: 1280, height: 900 })
        // The head of a poster is as high as the page on purpose.
        const own = (all: number[]) => (look.includes('poster') ? all.slice(1) : all).join()
        assert(own(short) === own(tall), `${look} ${at}: ${short} became ${tall}`)
      }
  })

  onItsOwn('數字和單位之間的空格一致，「1 小時 17 分」不會黏在一起', async (page) => {
    const app = await show(page, 'cases', undefined, 'look=tool&color=teal')
    const stat = app.locator('.aina-stat', { hasText: '走了' })
    assert((await stat.innerText()).replace(/\s+/g, ' ').includes('1 小時 17 分'), await stat.innerText())
    const gaps = await stat.locator('.aina-stat-value').evaluate((el) => {
      const found: number[] = []
      let last: DOMRect | undefined
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const words = node.textContent ?? ''
        if (!words.trim()) continue
        const range = document.createRange()
        range.setStart(node, words.length - words.trimStart().length)
        range.setEnd(node, words.trimEnd().length)
        const box = range.getBoundingClientRect()
        if (last) found.push(box.left - last.right)
        last = box
      }
      return found
    })
    assert(gaps.length === 3 && gaps.every((g) => g > 1.5), `gaps of ${gaps}`)
  })

  onItsOwn('表格有一欄很長時，第一欄的名稱照樣讀得到', async (page) => {
    for (const look of ['look=tool&color=teal', 'look=story&color=teal']) {
      await page.setViewportSize({ width: 800, height: 900 })
      const app = await show(page, 'cases', undefined, look)
      const name = app.getByRole('table', { name: '長備註' }).getByText('伏見稻荷大社')
      const lines = await name.evaluate((el) => {
        const words = document.createRange()
        words.selectNodeContents(el)
        return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size
      })
      assert(lines === 1, `${look}: the name takes ${lines} lines`)
    }
  })

  onItsOwn(
    '手機上表格的長欄位會換行，不會超出畫面',
    async (page) => {
      for (const look of ['look=tool&color=teal', 'look=story&color=teal']) {
        const app = await show(page, 'cases', undefined, look)
        const out = await app
          .getByRole('table', { name: '長備註' })
          .locator('td, th')
          .evaluateAll((all) => all.filter((el) => el.getBoundingClientRect().right > innerWidth).length)
        assert(out === 0, `${look}: ${out} cells past the edge`)
        const note = await app
          .getByRole('cell', { name: /清水寺和三年坂/ })
          .first()
          .boundingBox()
        assert(note && note.width > 280, `${look}: a long note is squeezed into ${note?.width}px`)
      }
    },
    'phone-light',
  )

  onItsOwn('很長的對話框從最上面開始，下面的「再列出」不搶焦點，短的照樣先到第一欄', async (page, keys) => {
    let app = await show(page, 'cases')
    await app.getByRole('button', { name: '全部紀錄' }).focus()
    await keys.press('Enter')
    const dialog = app.getByRole('dialog', { name: '全部紀錄' })
    await dialog.waitFor()
    await calm(app, 300)
    assert(await dialog.evaluate((el) => el === document.activeElement), `focus went to ${await focused(app)}`)
    const top = await dialog.evaluate((el) => {
      let most = 0
      for (let at: Element | null = el; at && at !== document.documentElement; at = at.parentElement)
        most = Math.max(most, at.scrollTop)
      return most
    })
    assert(top === 0, `opened ${top}px down`)
    await keys.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      app = await show(page, 'fit', undefined, 'look=tool&color=teal')
      await app.getByRole('button', { name: '在對話框裡' }).click()
      const narrow = app.getByRole('dialog', { name: '不換行的名稱' })
      await narrow.waitFor()
      const over = await narrow.evaluate((el) => el.scrollWidth - el.clientWidth)
      assert(over <= 0, `a name on one line makes the dialog ${over}px wider at ${width}px`)
    }
    app = await show(page, 'buttons')
    await app.getByRole('button', { name: '對話框', exact: true }).click()
    await app.getByRole('dialog', { name: '新增花費' }).waitFor()
    assert(
      await app.getByLabel('名稱').evaluate((el) => el === document.activeElement),
      'the first field is not focused',
    )
  })

  onItsOwn('按得到的長條：滑鼠、方向鍵和讀屏都知道是哪一條，沒給 onPick 時不能按', async (page, keys) => {
    const app = await show(page, 'receipts', undefined, 'look=tool&color=gray')
    const chart = app.getByRole('figure', { name: '每個月' })
    const bars = chart.locator('.aina-picks').getByRole('button')
    assert((await bars.count()) === 12, `${await bars.count()} bars to press`)
    const june = bars.nth(5)
    assert(
      /6月.*\$/.test((await june.getAttribute('aria-label')) ?? ''),
      `says ${await june.getAttribute('aria-label')}`,
    )
    await june.click()
    await app.getByText('6 月花了').waitFor()
    assert((await june.getAttribute('aria-pressed')) === 'true', 'the bar picked does not say so')
    await keys.press('ArrowRight')
    await keys.press('Enter')
    await app.getByText('7 月花了').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await calm(app, 400)
    assert((await bars.count()) === 12, 'on a phone the months were added up')
    const box = await bars.first().boundingBox()
    assert(box && box.width >= 24 && box.height >= 44, `on a phone a bar is ${box?.width} by ${box?.height}`)
    const cases = await show(page, 'cases', undefined, 'look=tool&color=gray')
    const kinds = cases.getByRole('figure', { name: /各類/ })
    await kinds.getByRole('button', { name: /門票/ }).click()
    await cases.getByText('各類：門票').waitFor()
    const still = cases.getByRole('figure', { name: '只標出來，不能按' })
    assert(
      !(await still.getByRole('button', { name: /住宿|餐飲|門票/ }).count()),
      'a chart without onPick can be pressed',
    )
    await page.setViewportSize({ width: 1280, height: 900 })
    for (const scheme of ['light', 'dark'] as const)
      for (const look of ['tool', 'story', 'poster']) {
        await page.emulateMedia({ colorScheme: scheme })
        const fit = await show(page, 'fit', undefined, `look=${look}&color=orange`)
        const column = (chart: string, which: string) =>
          styled(fit.getByRole('figure', { name: chart }).locator(`.aina-column${which}`).first(), 'fill')
        const on = async (chart: string) =>
          fit
            .getByRole('figure', { name: chart })
            .evaluate((el) => getComputedStyle(el).getPropertyValue('--aina-on'))
            .then((value) =>
              fit.evaluate((v) => {
                const swatch = document.body.appendChild(document.createElement('i'))
                swatch.style.color = v
                const { color } = getComputedStyle(swatch)
                swatch.remove()
                return color
              }, value),
            )
        for (const [chart, most, rest, least] of [
          ['每月，選一個', ':not([data-pale])', '[data-pale]', 3],
          ['每月，兩年', '[data-series="1"]', '[data-series="2"]', 3],
          ['主色塊上選一個', ':not([data-pale])', '[data-pale]', look === 'poster' ? 3 : 1.9],
          ['主色塊上兩組', '[data-series="1"]', '[data-series="2"]', look === 'poster' ? 3 : 1.9],
        ] as const) {
          const [strong, pale, ground] = [await column(chart, most), await column(chart, rest), await on(chart)]
          const seen = await apart(fit, pale, ground)
          const told = await apart(fit, strong, pale)
          assert(seen >= least && told >= 1.9, `${look} ${scheme} ${chart}: ${seen} on its ground, ${told} apart`)
        }
        const grey = await fit
          .getByRole('figure', { name: '每月，兩年' })
          .locator('.aina-key')
          .evaluateAll((all) =>
            all.map((el) => {
              const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
              if (!pen) return 255
              pen.fillStyle = getComputedStyle(el).backgroundColor
              pen.fillRect(0, 0, 1, 1)
              const rgb = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3)
              return Math.max(...rgb) - Math.min(...rgb)
            }),
          )
        assert(grey.length === 2 && grey.every((n) => n < 16), `${look} ${scheme}: two sets are coloured, by ${grey}`)
        const table = fit.getByRole('figure', { name: '每月，兩年' }).getByRole('button', { name: '看表格' })
        assert((await table.getAttribute('title')) === '看表格', 'the way to the table does not say what it is')
      }
  })

  onItsOwn('12 種顏色在分類方塊、篩選的色點和比例條都是同一個顏色', async (page) => {
    const cases = await show(page, 'cases', undefined, 'look=tool&color=gray')
    const painted = (at: Locator) => at.evaluateAll((all) => all.map((el) => getComputedStyle(el).backgroundColor))
    const tiles = await painted(cases.getByRole('list', { name: '每種顏色' }).locator('.aina-tile'))
    const dots = await painted(cases.getByRole('group', { name: '全部的顏色' }).locator('.aina-chip-dot'))
    const shares = await painted(cases.getByRole('list', { name: '全部的顏色' }).locator('.aina-part'))
    assert(new Set(tiles).size === 12, `${new Set(tiles).size} colours of tiles`)
    assert(dots.join() === tiles.join(), `dots are ${dots}, tiles ${tiles}`)
    assert(shares.join() === tiles.join(), `parts are ${shares}, tiles ${tiles}`)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      const fit = await show(page, 'fit', undefined, 'look=tool&color=teal')
      const chips = fit.getByRole('group', { name: '灰色的分類' }).locator('.aina-chip')
      for (const name of ['書店', '其他']) {
        const chip = chips.filter({ hasText: name })
        const [dot, ground] = [
          await styled(chip.locator('.aina-chip-dot'), 'backgroundColor'),
          await styled(chip, 'backgroundColor'),
        ]
        const seen = await apart(fit, dot, ground)
        assert(seen >= 3, `${scheme}: the grey dot of ${name} is ${seen} on ${ground}`)
      }
      const tile = fit.locator('.aina-tile').first()
      const words = await tile.evaluate((el) => getComputedStyle(el).color)
      const read = await apart(fit, words, await styled(tile, 'backgroundColor'))
      assert(read >= 4.5, `${scheme}: the word on a grey tile is ${read}`)
    }
  })

  onItsOwn('時間和後面的字念得到，跨夜的寫隔天，標籤到名稱下面時按鈕不會變小', async (page) => {
    const cases = await show(page, 'cases', undefined, 'look=tool&color=teal')
    await page.setViewportSize({ width: 320, height: 800 })
    await calm(cases, 400)
    const day = cases.getByRole('list', { name: '一天的時間' })
    await day.getByText('到隔天 00:20').waitFor()
    const row = cases.getByRole('list', { name: '預約' }).getByRole('listitem').nth(1)
    const [press, badge, all] = [
      await row.getByRole('button', { name: '取消' }).boundingBox(),
      await row.locator('.aina-badge').boundingBox(),
      await row.boundingBox(),
    ]
    assert(press && badge && all, 'the row misses its badge or its button')
    assert(press.width >= 32 && press.x + press.width <= all.x + all.width, `the button is ${press.width}px wide`)
    assert(badge.x + badge.width <= press.x, 'the badge is under the button')
    const flat = cases.getByRole('list', { name: '預約' }).getByRole('listitem').filter({ hasText: '2 樓之 2' })
    const lines = (at: Locator) =>
      at.evaluate((el) => {
        const words = document.createRange()
        words.selectNodeContents(el)
        return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size
      })
    assert((await lines(flat.locator('.aina-item-title'))) === 1, 'a short name beside a button is broken in two')
    const [value, claim] = [
      await flat.locator('.aina-item-value').boundingBox(),
      await flat.getByRole('button', { name: '領走了' }).boundingBox(),
    ]
    assert(value && claim && value.y + value.height <= claim.y, 'the button is not on the line below')
    // A part with a long name is as high as its words, and lies over no other.
    const boxes = await cases
      .getByRole('list', { name: '有零和很長的名稱' })
      .getByRole('listitem')
      .evaluateAll((all) =>
        all.map((li) => {
          const inside = [...li.children].map((el) => el.getBoundingClientRect())
          return { top: Math.min(...inside.map((r) => r.top)), bottom: Math.max(...inside.map((r) => r.bottom)) }
        }),
      )
    assert(
      boxes.every((b, i) => !i || b.top >= (boxes[i - 1]?.bottom ?? 0) - 1),
      'the words of two parts overlap',
    )
    const sizes = await cases
      .locator('.aina-stat', { hasText: '字在前面' })
      .locator('small')
      .evaluateAll((all) => all.map((el) => getComputedStyle(el).fontSize))
    assert(sizes.length === 2 && sizes[0] === sizes[1], `第 and 章 are ${sizes}`)
    for (const look of ['tool', 'story', 'poster'])
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 800 })
        const fit = await show(page, 'fit', undefined, `look=${look}&color=teal`)
        const rows = fit.locator('.aina-card .aina-details > div')
        const odd = await rows.evaluateAll((all) =>
          all.flatMap((row) => {
            const [name, value] = [...row.children].map((el) => el.getBoundingClientRect())
            if (!name || !value) return ['a row without a name or a value']
            const beside = name.right <= value.left && value.top < name.bottom && name.top < value.bottom
            const ends = Math.abs(value.right - row.getBoundingClientRect().right) < 1
            return beside && ends ? [] : [row.textContent ?? '']
          }),
        )
        assert(!odd.length, `${look} at ${width}px, a value not beside its name: ${odd.join(', ')}`)
        const amount = rows.locator('dd').filter({ hasText: '$1,234,567' })
        for (const one of await amount.all())
          assert((await lines(one)) === 1, `${look} at ${width}px: an amount is broken in two`)
      }
    const trip = await show(page, 'trip', undefined, 'look=tool&color=teal')
    const next = trip.locator('.aina-stat', { hasText: '接下來' })
    assert(/18:00\s*車站拉麵街/.test(await next.innerText()), await next.innerText())
  })

  onItsOwn('依日期分段、清單的數字和正在看的那一列，讀屏念得到', async (page) => {
    const app = await show(page, 'cases', undefined, 'look=tool&color=gray')
    const heading = app.getByRole('heading', { name: /2 ?月.*28/ })
    await heading.waitFor()
    const row = app.getByRole('listitem').filter({ hasText: '別的月份' })
    const [day, list] = [await heading.boundingBox(), await row.boundingBox()]
    assert(day && list && day.x + day.width <= list.x && day.y < list.y + list.height, 'the day is not beside its list')
    assert((await app.locator('.aina-item [aria-current="true"]').count()) === 1, 'the row being read does not say so')
    for (const look of ['tool', 'story', 'poster']) {
      await page.setViewportSize({ width: 390, height: 844 })
      const fit = await show(page, 'fit', undefined, `look=${look}&color=teal`)
      const [when, what] = [
        await fit.getByRole('heading', { name: /2 ?月.*28/ }).boundingBox(),
        await fit.getByRole('list', { name: '2 月 28 日' }).boundingBox(),
      ]
      assert(when && what && when.y + when.height <= what.y, `${look}: on a phone the day is not above its list`)
      assert(when.height < 60 && what.width === 358, `${look}: ${when.height}px high, over a list of ${what.width}px`)
      // As wide as it takes for two in each look: a poster has only half the page.
      await page.setViewportSize({ width: 2000, height: 900 })
      const tops = await fit
        .locator('.aina-grid > .aina-section')
        .evaluateAll((all) =>
          all.map((el) => [...el.querySelectorAll('h2, ul')].map((part) => part.getBoundingClientRect().top)),
        )
      const off = (tops[0] ?? []).map((top, i) => Math.abs(top - (tops[1]?.[i] ?? 0)))
      const columns = await fit
        .locator('.aina-grid > .aina-section')
        .evaluateAll((all) => new Set(all.map((el) => el.getBoundingClientRect().left)).size)
      if (columns === 2)
        assert(off.length === 2 && off.every((d) => d < 1), `${look}: headings and blocks are ${off}px off`)
      else assert(look !== 'tool', 'the two sections are not side by side')
    }
  })

  const says = (frame: Frame, text: string) => frame.locator('[data-last]', { hasText: text }).waitFor()

  onItsOwn('在 sandbox 裡沒有來源、不能讀 localStorage，表單照樣送得出去', async (page, keys) => {
    const frame = await show(page, 'buttons')
    const origin = await frame.evaluate(() => {
      try {
        return `${window.origin} ${localStorage.length}`
      } catch {
        return window.origin
      }
    })
    assert(origin === 'null', origin)
    await frame.getByRole('button', { name: '對話框', exact: true }).focus()
    await keys.press('Enter')
    const dialog = frame.getByRole('dialog', { name: '新增花費' })
    await dialog.waitFor()
    await keys.type('午餐')
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(OUT, 'light-dialog.png') })
    await keys.press('Enter')
    await says(frame, '記下 午餐')
    await frame.getByText('已新增', { exact: true }).waitFor()
    await keys.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert((await focused(frame)) === '對話框', `focus went to ${await focused(frame)}`)
  })

  onItsOwn(
    '手機上慢慢往下拖對話框：過了四分之一放開就關，不到或又推回去的留著',
    async (page) => {
      const frame = await show(page, 'buttons')
      const open = frame.getByRole('button', { name: '對話框', exact: true })
      const dialog = frame.getByRole('dialog', { name: '新增花費' })
      await open.tap()
      await pullSheet(page, dialog, 0.15)
      await sheetRests(dialog)
      await pullSheet(page, dialog, 0.6, { back: 0.35 })
      await sheetRests(dialog)
      await pullSheet(page, dialog, 0.3)
      await dialog.waitFor({ state: 'hidden' })
    },
    'phone-light',
  )

  onItsOwn(
    '手機上比畫面長的對話框：捲到一半往下滑是捲內容，從最上面才拖得下來，輸入欄裡的字不會不見',
    async (page) => {
      await page.setViewportSize({ width: 390, height: 300 })
      const frame = await show(page, 'buttons')
      await frame.getByRole('button', { name: '對話框', exact: true }).tap()
      const dialog = frame.getByRole('dialog', { name: '新增花費' })
      await dialog.getByLabel('名稱').fill('午餐')
      const scrolled = () => dialog.evaluate((el) => el.scrollTop)
      await dialog.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      const from = await scrolled()
      assert(from > 40, `it scrolls only ${from}px`)
      await sheetRests(dialog)
      await drawFinger(page, 100, [90, 230])
      await sheetRests(dialog)
      assert((await scrolled()) < from, 'the content did not scroll')
      assert((await dialog.getByLabel('名稱').inputValue()) === '午餐', 'what was typed is gone')
      await dialog.evaluate((el) => el.scrollTo(0, 0))
      await pullSheet(page, dialog, 0.4)
      await dialog.waitFor({ state: 'hidden' })
    },
    'phone-light',
  )

  onItsOwn(
    '手機上減少動態效果時，對話框照樣拖得掉',
    async (page) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const frame = await show(page, 'buttons')
      await frame.getByRole('button', { name: '對話框', exact: true }).tap()
      const dialog = frame.getByRole('dialog', { name: '新增花費' })
      await pullSheet(page, dialog, 0.15)
      await sheetRests(dialog)
      await pullSheet(page, dialog, 0.3)
      await dialog.waitFor({ state: 'hidden' })
    },
    'phone-light',
  )

  onItsOwn('必填沒填時，錯誤寫在欄位下面，焦點在那個欄位', async (page) => {
    const frame = await show(page, 'fields')
    await frame.getByRole('button', { name: '儲存' }).click()
    const name = frame.getByLabel('名稱')
    assert(await name.evaluate((el) => el === document.activeElement), 'the empty field is not focused')
    const described = await name.evaluate((el) =>
      (el.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent)
        .join(' '),
    )
    assert(described.includes('給一起去的人看'), `the hint is not tied to it: ${described}`)
    assert((await name.getAttribute('aria-invalid')) === 'true', 'not marked invalid')
    await page.screenshot({ path: join(OUT, 'light-field-error.png') })
  })

  onItsOwn('確認對話框：焦點先在取消，Escape 關掉，按了才算', async (page, keys) => {
    const frame = await show(page, 'buttons')
    const open = frame.getByRole('button', { name: '確認對話框' })
    await open.focus()
    await keys.press('Enter')
    const dialog = frame.getByRole('alertdialog', { name: '刪除「午餐」？' })
    await dialog.waitFor()
    assert((await focused(frame)) === '取消', `focus starts on ${await focused(frame)}`)
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(OUT, 'light-confirm.png') })
    const tops = await dialog.getByRole('button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top))
    assert(tops.length === 2 && tops[0] === tops[1], `the two buttons are not in line: ${tops}`)
    await keys.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert(!(await frame.locator('[data-last]').textContent()), 'Escape did it anyway')
    await keys.press('Enter')
    await dialog.waitFor()
    await keys.press('Tab')
    await keys.press('Enter')
    await says(frame, '刪除了午餐')
  })

  onItsOwn('選單：上下鍵移動、跳過不能選的、Enter 選、焦點回到按鈕', async (page, keys) => {
    const frame = await show(page, 'buttons')
    await frame.getByRole('button', { name: '選單' }).focus()
    await keys.press('ArrowDown')
    await frame.getByRole('menu').waitFor()
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(OUT, 'light-menu.png') })
    await keys.press('End')
    await keys.press('Enter')
    await says(frame, '選單刪除')
    assert((await focused(frame)) === '選單', `focus went to ${await focused(frame)}`)
  })

  onItsOwn('浮出面板、分頁和提示訊息的按鈕都能用鍵盤', async (page, keys) => {
    let frame = await show(page, 'buttons')
    await frame.getByRole('button', { name: '浮出面板' }).focus()
    await keys.press('Enter')
    const panel = frame.getByRole('dialog', { name: '篩選' })
    await panel.waitFor()
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(OUT, 'light-popover.png') })
    await keys.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await frame.getByRole('button', { name: '提示訊息' }).click()
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(OUT, 'light-toast.png') })
    await frame.getByRole('button', { name: '再試一次' }).focus()
    await keys.press('Enter')
    await says(frame, '再試')
    frame = await show(page, 'fit', undefined, 'look=tool&color=teal')
    const opens = frame.getByRole('button', { name: '付款資訊' })
    await opens.focus()
    await keys.press('Enter')
    const facts = frame.getByRole('dialog', { name: '付款資訊' })
    await facts.waitFor()
    const own = await facts.locator('.aina-details').evaluate((el) => {
      const { backgroundColor, paddingLeft } = getComputedStyle(el)
      return `${backgroundColor} ${paddingLeft}`
    })
    assert(own === 'rgba(0, 0, 0, 0) 0px', `a card inside the panel: ${own}`)
    await keys.press('Tab')
    const next = await frame.evaluate(() => document.activeElement?.closest('fieldset, [role="group"]')?.textContent)
    assert(next?.includes('書店'), `Tab goes from the panel to ${next ?? (await focused(frame))}`)
    frame = await show(page, 'data')
    await frame.getByRole('tab', { name: '清單' }).focus()
    await keys.press('ArrowRight')
    await frame.getByText('地圖的內容').waitFor()
  })

  onItsOwn('篩選列和日期列：方向鍵選、一行不換、日期列自己選一天', async () => {
    const phone = await open(browser, 'phone-light')
    const frame = await show(phone, 'first')
    const said = (at: string) => frame.locator(`p[${at}]`).textContent()
    assert((await said('data-day')) === '2026-03-29', `DateBar picked ${await said('data-day')}`)
    await frame.getByRole('radio', { name: /^全部/ }).first().focus()
    await phone.keyboard.press('ArrowRight')
    await frame.getByText('景點／待訂').waitFor()
    await frame.getByRole('checkbox', { name: '取消' }).focus()
    await phone.keyboard.press('Space')
    await frame.getByText('景點／待訂、取消').waitFor()
    await frame.getByRole('radio', { name: '3 月 29 日 星期日' }).focus()
    await phone.keyboard.press('ArrowRight')
    assert((await said('data-day')) === '2026-03-30', `ArrowRight gave ${await said('data-day')}`)
    for (const strip of await frame.locator('.aina-strip').all()) {
      const tops = await strip
        .locator('.aina-chip')
        .evaluateAll((all) => new Set(all.map((e) => (e as HTMLElement).offsetTop)).size)
      assert(tops <= 1, 'a strip wrapped')
    }
    await phone.context().close()
  })

  onItsOwn('圖片格：手機一排兩張，看大圖用鍵盤和滑動換張，Escape 關掉回到原本那張', async () => {
    const phone = await open(browser, 'phone-dark')
    const frame = await show(phone, 'first')
    const thumbs = frame.getByRole('list', { name: '旅行照片' }).getByRole('button')
    const [a, b] = [await thumbs.nth(0).boundingBox(), await thumbs.nth(1).boundingBox()]
    assert(a && b && a.y === b.y && b.x > a.x, 'not two to a row')
    await thumbs.nth(1).focus()
    await phone.keyboard.press('Enter')
    const dialog = frame.getByRole('dialog', { name: '旅行照片' })
    await dialog.getByText('2 / 6').waitFor()
    await phone.keyboard.press('ArrowRight')
    await dialog.getByText('3 / 6').waitFor()
    await dialog.locator('.aina-lightbox-track').evaluate((el) => el.scrollTo({ left: el.clientWidth * 3 }))
    await dialog.getByText('4 / 6').waitFor()
    await dialog.getByText('讀不到圖片：讀不到的照片').waitFor()
    await dialog.locator('.aina-lightbox-track').evaluate((el) => el.scrollTo({ left: el.clientWidth }))
    await dialog.getByText('2 / 6').waitFor()
    await phone.screenshot({ path: join(OUT, 'phone-dark-lightbox.png') })
    await phone.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert((await focused(frame)) === '看大圖：竹林', `focus went to ${await focused(frame)}`)
    await phone.context().close()
  })

  onItsOwn('分段、評分、日期範圍和數字加減：鍵盤改得了，進 FormData，重填回到原樣', async (page, keys) => {
    const frame = await show(page, 'controls')
    const form = frame.locator('#controls-form')
    await form.getByRole('radio', { name: '地圖' }).focus()
    await keys.press('ArrowLeft')
    await form.getByRole('button', { name: '增加' }).click()
    await form.getByRole('radio', { name: '1 顆星' }).focus()
    await keys.press('ArrowRight')
    await form.getByLabel('開始').fill('2026-04-03')
    await form.getByLabel('結束').fill('2026-04-06')
    await form.getByRole('button', { name: '送出' }).click()
    const sent = async () => Object.fromEntries(JSON.parse((await form.locator('output').textContent()) || '[]'))
    await form.locator('output', { hasText: 'view' }).waitFor()
    const got = JSON.stringify(await sent())
    const wanted = { view: 'list', people: '3', score: '2', from: '2026-04-03', to: '2026-04-06' }
    assert(got === JSON.stringify(wanted), got)
    await form.getByRole('button', { name: '重填' }).click()
    assert(await form.getByRole('radio', { name: '地圖' }).isChecked(), 'the reset kept the choice')
    assert((await form.getByLabel('開始').inputValue()) === '', 'the reset kept the date')
  })

  onItsOwn('清單上的數字加減和評分：停下來就存，存不進去會回到原樣並說原因', async (page) => {
    const frame = await show(page, 'controls')
    const row = (name: string) => frame.getByRole('listitem').filter({ hasText: name })
    const saved = frame.locator('#stock-saved')
    const battery = row('電池')
    await battery.getByRole('button', { name: '減少' }).click({ clickCount: 2 })
    await saved.filter({ hasText: /^電池 10$/ }).waitFor()
    // While that is being written on: what comes next waits for it.
    await battery.getByRole('button', { name: '減少' }).click()
    await page.waitForTimeout(700)
    await battery.getByRole('button', { name: '減少' }).click()
    await saved.filter({ hasText: /^電池 10、電池 9、電池 8$/ }).waitFor()
    const field = battery.getByRole('spinbutton')
    await field.fill('')
    await field.pressSequentially('30', { delay: 200 })
    await saved.filter({ hasText: /^電池 10、電池 9、電池 8、電池 30$/ }).waitFor()
    assert((await field.inputValue()) === '30', 'the number went back')
    await row('紙杯').getByRole('button', { name: '增加' }).click()
    await row('紙杯').getByRole('alert').filter({ hasText: '你只能看，不能改' }).waitFor()
    assert((await row('紙杯').getByRole('spinbutton').inputValue()) === '5', 'what was not saved stayed')
    const stars = (label: string, n: number) =>
      frame.getByRole('radiogroup', { name: label }).getByRole('radio', { name: `${n} 顆星`, exact: true })
    await stars('電池的評分，按了就存', 5).click()
    assert(await stars('電池的評分，按了就存', 5).isChecked(), 'the star waited for the write')
    await page.waitForTimeout(900)
    assert(await stars('電池的評分，按了就存', 5).isChecked(), 'the star went back')
    await stars('存不進去的評分', 4).click()
    await frame.getByRole('radiogroup', { name: '存不進去的評分' }).getByRole('alert').waitFor()
    assert(await stars('存不進去的評分', 2).isChecked(), 'the score that was not saved stayed')
  })

  onItsOwn('可搜尋的選單：打字選、多選進 FormData、重複的選項只列一次，對話框裡 Esc 先關清單', async (page, keys) => {
    const frame = await show(page, 'search')
    const box = (name: string) => frame.getByRole('combobox', { name, exact: true })
    await box('集合地點').pressSequentially('奈良')
    await keys.press('Enter')
    await box('同行的人').pressSequentially('阿明')
    await keys.press('Enter')
    await keys.press('Escape')
    await frame.getByRole('button', { name: '送出', exact: true }).click()
    await frame.locator('#search-sent', { hasText: '{"place":"nara","who":["小美","阿明"]}' }).waitFor()
    await box('重複的選項').pressSequentially('住')
    const found = await frame.getByRole('option').allTextContents()
    assert(found.join() === '住宿', `found ${found.join()}`)
    await keys.press('Escape')
    await frame.getByRole('button', { name: '在對話框裡選' }).click()
    const dialog = frame.getByRole('dialog', { name: '新增行程' })
    await dialog.getByRole('combobox').pressSequentially('小')
    await frame.getByRole('option', { name: '小美' }).waitFor()
    await keys.press('Escape')
    await frame.getByRole('option', { name: '小美' }).waitFor({ state: 'hidden' })
    assert(await dialog.isVisible(), 'Escape closed the dialog with the list')
  })

  onItsOwn('收著的區塊裡有必填欄位時，按送出會打開並停在那一格', async (page) => {
    const frame = await show(page, 'layouts')
    await frame.getByRole('button', { name: '送出電話' }).click()
    const field = frame.getByRole('textbox', { name: '電話' })
    await field.waitFor()
    await page.waitForTimeout(300)
    assert(await field.evaluate((el) => el === document.activeElement), 'the field did not get the focus')
  })

  onItsOwn('核取和單選：Tab、空白鍵、方向鍵，焦點看得到，停用的改不了，三種狀態畫得不一樣', async (page, keys) => {
    const frame = await show(page, 'fields')
    const box = (name: string) => frame.getByRole('checkbox', { name, exact: true })
    const radio = (name: string) => frame.getByRole('radio', { name, exact: true }).first()
    const drawn = (at: Locator) => at.screenshot({ animations: 'disabled' })

    await box('沒勾').scrollIntoViewIfNeeded()
    await page.mouse.move(0, 0)
    const [none, ticked, some] = [await drawn(box('沒勾')), await drawn(box('勾了')), await drawn(box('勾了一部分'))]
    assert(!none.equals(ticked) && !none.equals(some) && !ticked.equals(some), 'two states look the same')
    const [off, offTicked] = [await drawn(box('停用')), await drawn(box('停用，勾了'))]
    assert(!off.equals(offTicked), 'a disabled box does not say whether it is ticked')

    await box('沒勾').focus()
    await keys.press('Shift+Tab')
    await keys.press('Tab')
    const ring = await box('沒勾').evaluate((el) => getComputedStyle(el).outlineStyle)
    assert(ring !== 'none', 'no focus ring on the checkbox')
    await keys.press('Space')
    assert(await box('沒勾').isChecked(), 'Space did not tick')
    await keys.press('Space')
    assert(!(await box('沒勾').isChecked()), 'Space did not untick')
    await keys.press('Tab')
    assert(await box('勾了').evaluate((el) => el === document.activeElement), 'Tab did not move on')

    await radio('選了').focus()
    await keys.press('ArrowDown')
    assert(await frame.getByRole('radio', { name: /^字很長/ }).isChecked(), 'ArrowDown did not move the choice')
    await keys.press('ArrowUp')
    assert(await radio('選了').isChecked(), 'ArrowUp did not move it back')
    const around = await radio('選了').evaluate((el) => getComputedStyle(el).outlineStyle)
    assert(around !== 'none', 'no focus ring on the radio')
    await page.screenshot({ path: join(OUT, 'light-radio-focus.png') })

    await box('停用').click({ force: true })
    assert(!(await box('停用').isChecked()), 'a disabled box was ticked')
    await box('停用，勾了').click({ force: true })
    assert(await box('停用，勾了').isChecked(), 'a disabled box was unticked')
  })

  onItsOwn('手機上核取和單選按得到的範圍有 32px', async () => {
    const phone = await open(browser, 'phone-light')
    const frame = await show(phone, 'fields')
    for (const at of [
      frame.getByRole('checkbox', { name: '沒勾' }),
      frame.getByRole('radio', { name: '沒選' }).first(),
    ]) {
      await at.scrollIntoViewIfNeeded()
      const missed = await at.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
        return [
          [-15, 0],
          [15, 0],
          [0, -15],
          [0, 15],
        ].filter(([dx = 0, dy = 0]) => {
          const hit = document.elementFromPoint(x + dx, y + dy)
          return hit !== el && hit?.closest('label') !== el.closest('label')
        })
      })
      assert(!missed.length, `not pressable at ${JSON.stringify(missed)}`)
    }
    await phone.context().close()
  })

  onItsOwn('下拉選單：鍵盤打開、移動、打字找、Esc 只關清單，選了照常通知', async (page, keys) => {
    const frame = await show(page, 'fields')
    const group = frame.getByRole('combobox', { name: '分組' })
    const open = () => group.evaluate((el) => el.matches(':open'))
    const chosen = () => group.evaluate((el: HTMLSelectElement) => el.value)
    // Enter is the browser's: on a select it sends the form, as it did before.
    for (const key of ['Space', 'ArrowDown']) {
      await group.focus()
      await keys.press(key)
      await page.waitForTimeout(150)
      assert(await open(), `${key} did not open it`)
      await keys.press('Escape')
      assert(!(await open()), 'Escape did not close it')
    }
    await keys.press('Space')
    await keys.press('ArrowDown')
    await keys.press('Enter')
    await frame.locator('[data-picked]', { hasText: 'c' }).waitFor()
    assert((await chosen()) === 'c', `the disabled choice was not skipped: ${await chosen()}`)
    assert(!(await open()), 'choosing did not close it')
    await keys.press('Space')
    await keys.type('tok')
    await keys.press('Enter')
    await frame.locator('[data-picked]', { hasText: 't' }).waitFor()

    const many = frame.getByRole('combobox', { name: '很多項' })
    await many.focus()
    await keys.press('Space')
    await page.waitForTimeout(200)
    const seen = await many.evaluate((el: HTMLSelectElement) => {
      const r = el.selectedOptions[0]?.getBoundingClientRect()
      return r ? r.top >= 0 && r.bottom <= innerHeight : false
    })
    assert(seen, 'the chosen one is not in view when the list opens')
    await page.screenshot({ path: join(OUT, 'light-select-many.png') })
    await keys.press('Escape')

    const buttons = await show(page, 'buttons')
    await buttons.getByRole('button', { name: '對話框', exact: true }).focus()
    await keys.press('Enter')
    const dialog = buttons.getByRole('dialog', { name: '新增花費' })
    const kind = dialog.getByRole('combobox', { name: '類別' })
    await dialog.waitFor()
    await kind.focus()
    await keys.press('Space')
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(OUT, 'light-select-dialog.png') })
    await keys.press('Escape')
    await page.waitForTimeout(250)
    assert(!(await kind.evaluate((el) => el.matches(':open'))), 'the list is still open')
    assert(await dialog.isVisible(), 'Escape on the list closed the dialog too')
    await keys.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  })

  onItsOwn('選檔：收下合的，不合的說明原因', async (page) => {
    const frame = await show(page, 'fields')
    const pick = async (names: string[]) => {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        frame.getByRole('button', { name: /選擇檔案/ }).click(),
      ])
      await chooser.setFiles(names.map((name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from('x') })))
    }
    await pick(['a.csv', 'b.xlsx'])
    await frame.locator('[data-files]', { hasText: 'a.csv、b.xlsx' }).waitFor()
    await pick(['c.txt'])
    await frame.getByText('不收這種檔案：c.txt').waitFor()
  })

  onItsOwn('圖表：左右鍵念出每一筆，指到哪裡顯示哪裡，能換成表格', async (page, keys) => {
    const frame = await show(page, 'charts')
    const chart = frame.getByRole('figure', { name: '每月收支' })
    const plot = chart.getByRole('slider', { name: '每月收支' })
    await plot.focus()
    await keys.press('Home')
    const said = () => plot.getAttribute('aria-valuetext')
    assert((await said()) === '2026年1月，收入 $42,000，支出 $38,000', `${await said()}`)
    await keys.press('ArrowRight')
    assert((await said())?.startsWith('2026年2月'), `${await said()}`)
    await plot.hover({ position: { x: 200, y: 80 } })
    await chart.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(OUT, 'light-chart-tip.png') })
    assert(await chart.locator('.aina-chart-tip').isVisible(), 'no readout under the pointer')
    await chart.getByRole('button', { name: '看表格' }).click()
    await chart.getByRole('cell', { name: '$45,500' }).waitFor()
    await chart.getByRole('button', { name: '看圖表' }).click()
    await frame.getByText('只算了前 80 列，全部有 300 列').waitFor()
    await frame.getByText('找不到欄位「日期」').waitFor()
  })

  onItsOwn('輸入框、下拉選單和按鈕同高，滑鼠和手指都是', async (page) => {
    const phone = await open(browser, 'phone-light')
    const cases = [
      [page, 32],
      [phone, 44],
    ] as const
    for (const [on, height] of cases) {
      for (const at of ['fields', 'dates', 'controls', 'search']) {
        const odd = await (await show(on, at)).evaluate(
          ({ height }) =>
            [
              ...document.querySelectorAll<HTMLElement>(
                '.aina-button:not([data-small], [data-wide]), .aina-input:not(textarea), select, .aina-search:not(:has(.aina-search-chip)), .aina-stepper > button',
              ),
            ]
              // The month and year over a calendar are as high as the arrows beside them.
              .filter((el) => !el.closest('.aina-calendar-jump'))
              .filter((el) => el.checkVisibility() && el.offsetHeight !== height)
              .map((el) => `${el.className || el.tagName} ${el.offsetHeight}px`),
          { height },
        )
        assert(!odd.length, `${at}, not ${height}px: ${odd.join(', ')}`)
      }
    }
    await phone.context().close()
  })

  onItsOwn('手機上的表格一列變成兩行，還是表格', async () => {
    const phone = await open(browser, 'phone-light')
    const frame = await show(phone, 'data')
    const table = frame.getByRole('table', { name: '行程' })
    const row = table.getByRole('row').filter({ hasText: '$12,800' })
    const [name, cost] = [await row.getByRole('rowheader').boundingBox(), await row.getByText('$12,800').boundingBox()]
    assert(name && cost && cost.x > name.x + name.width - 1 && cost.y < name.y + name.height, 'not beside its name')
    // The name that opens a row reaches over all of it.
    for (const tap of await frame.locator('button:not(.aina-row-open, .aina-item-title, .aina-event-title)').all()) {
      const box = await tap.boundingBox()
      if (box) assert(box.height >= 24, `${await tap.textContent()} is ${box.height}px high`)
    }
    await phone.context().close()
  })

  onItsOwn('外層是深色時，裡面也是深色；外層沒說時跟著系統', async () => {
    // Emulating a scheme overrides what a frame gets from the page around it, so this one emulates none.
    const plain = await open(browser, 'light', undefined, null)
    const paper = (frame: Frame) => frame.evaluate(() => getComputedStyle(document.body).backgroundColor)
    assert((await paper(await show(plain, 'buttons'))) === 'rgb(255, 255, 255)', 'not light with the system')
    const dark = await paper(await show(plain, 'buttons', 'dark'))
    assert(dark === 'rgb(25, 29, 28)', `${dark} inside a dark frame`)
    const frame = await show(plain, 'buttons')
    await frame.evaluate(() => {
      document.documentElement.dataset.ainaScheme = 'dark'
    })
    assert((await paper(frame)) === 'rgb(25, 29, 28)', 'the attribute does not switch it')
    await plain.context().close()
  })

  onItsOwn('和 @aina/sdk/style.css 一起載入時，元件的樣子不變', async (page) => {
    const frame = await show(page, 'fields')
    const look = () =>
      frame.evaluate(() =>
        [...document.querySelectorAll('[class*="aina-"]')].map((el) => {
          const s = getComputedStyle(el)
          return [
            el.className,
            s.padding,
            s.borderColor,
            s.minHeight,
            s.fontSize,
            s.background,
            s.display,
            s.gap,
          ].join()
        }),
      )
    const alone = await look()
    const css = readFileSync(join(REPO, 'sdk/src/style.css'), 'utf8')
    await frame.evaluate((text) => {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(text)
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    }, css)
    const both = await look()
    const changed = alone.filter((x, i) => x !== both[i])
    assert(!changed.length, `${changed.length} changed: ${changed.slice(0, 3).join(' | ')}`)
  })

  const row = async () => {
    for (let next = alone.shift(); next; next = alone.shift()) await next()
  }
  await Promise.all(Array.from({ length: 8 }, row))
  await site.stop(true)
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }
type Overview = {
  repo: string
  folder: string
  latest: { number: number; ok: boolean; issues: { text: string }[] } | null
  live: { buildId: string; url: string } | null
  versions: { buildId: string }[]
  runtimeErrors: { message: string }[]
}

const gitEnv = {
  PATH: process.env.PATH ?? '',
  HOME: work,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Rakazo',
  GIT_AUTHOR_EMAIL: 'agent@example.test',
  GIT_COMMITTER_NAME: 'Rakazo',
  GIT_COMMITTER_EMAIL: 'agent@example.test',
}
const git = async (cwd: string, ...args: string[]) => {
  const proc = Bun.spawn(['git', ...args], { cwd, env: gitEnv, stdout: 'pipe', stderr: 'pipe' })
  const said = (await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])).join('')
  assert((await proc.exited) === 0, `git ${args[0]}: ${said}`)
  return said
}

async function platform(browser: Browser) {
  const server = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: join(work, 'data'), PORT: String(PORT), AINA_ORIGIN: BASE },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  for (const stream of [server.stdout, server.stderr])
    stream.on('data', (c: Buffer) => {
      log += c.toString()
    })
  try {
    const setup = () => log.match(/https?:\/\/\S+\/auth\/setup\/\S+/)?.[0]
    for (let i = 0; i < 150 && !setup(); i++) await Bun.sleep(100)
    const link = setup()
    assert(link, `the server did not start:\n${log}`)
    const page = await open(browser, 'light')
    const call = async <T>(name: string, input: unknown): Promise<T> => {
      const text = await page.evaluate(
        async ([n, i]) => {
          const headers = { 'content-type': 'application/json' }
          return (await fetch(`/api/actions/${n}`, { method: 'POST', headers, body: JSON.stringify(i) })).text()
        },
        [name, input] as const,
      )
      const out = JSON.parse(text) as Outcome<T>
      if (!out.ok) throw new Error(`${name}: ${JSON.stringify(out.error)}`)
      return out.value
    }
    let projectId = ''
    let node = ''
    let expenses = ''
    let budgets = ''
    let clone = ''
    const basis = async () => (await call<{ basis: number }>('projects.get', { projectId })).basis
    const create = async (kind: string, title: string) =>
      (await call<{ id: string }>('tree.create_node', { projectId, basis: await basis(), parentId: null, kind, title }))
        .id
    const overview = () => call<Overview>('apps.get', { projectId, nodeId: node })
    const publish = async () => {
      const { versions, live: now } = await overview()
      const buildId = versions[0]?.buildId
      // What an agent pushes is live once it is built.
      if (now?.buildId !== buildId)
        await call('apps.publish', { projectId, nodeId: node, basis: await basis(), buildId })
      const { live } = await overview()
      assert(live, 'not live')
      return live.url
    }
    /** The app is in a frame that fills the page Aina puts around it. */
    const enter = async (view: View, url: string) => {
      const visitor = await open(browser, view, await page.context().storageState())
      await visitor.goto(url)
      const app = await (await visitor.waitForSelector('iframe.app-alone')).contentFrame()
      assert(app, 'no app in the frame')
      return { visitor, app }
    }
    const visit = async (view: View, url: string, ready: (app: Frame) => Locator, name: string) => {
      const { visitor, app } = await enter(view, url)
      await ready(app).waitFor()
      const width = visitor.viewportSize()?.width ?? 0
      await visitor.setViewportSize({ width, height: await app.evaluate(() => document.documentElement.scrollHeight) })
      await calm(app, 500)
      const found = await untidy(app)
      assert(!found.length, found.join(', '))
      await visitor.screenshot({ path: join(OUT, `${name}.png`), fullPage: true })
      await visitor.context().close()
    }

    await step(page, '真的平台：新的 APP 上線後，打開就是好看的起始畫面', async () => {
      await page.goto(link)
      await page.locator('input[name="username"]').fill('ann')
      await page.locator('input[name="displayName"]').fill('小安')
      await page.getByRole('button', { name: '建立並登入' }).click()
      await removeSamples(page)
      await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
      projectId = (await call<{ id: string }>('projects.create', { name: '京都旅行' })).id
      node = await create('app', '旅行預算')
      for (let i = 0; i < 100 && !(await overview()).latest; i++) await Bun.sleep(100)
      await visit('light', await publish(), (p) => p.getByText('小安，你好'), 'app-start')
    })

    await step(page, 'AI 夥伴照 skill 給的範例推送儀表板，真的資料庫的數字都對', async () => {
      const add = async (title: string, rows: Record<string, unknown>[]) => {
        const nodeId = await create('database', title)
        const ops = [{ op: 'add', name: '金額', type: 'number' }]
        await call('database.change_schema', { projectId, nodeId, basis: await basis(), ops })
        const cells = rows.map((r) => ({ cells: r }))
        await call('database.write_rows', { projectId, nodeId, basis: await basis(), rows: cells, addOptions: true })
        return nodeId
      }
      const kinds = ['住宿', '餐飲', '交通', '門票']
      expenses = await add(
        '花費',
        Array.from({ length: 24 }, (_, i) => ({
          名稱: `第 ${i + 1} 筆`,
          日期: `2026-04-0${1 + (i % 5)}`,
          類別: kinds[i % 4],
          金額: [2400, 380, 520, 300][i % 4],
        })),
      )
      budgets = await add(
        '預算',
        [15_000, 2_000, 4_000, 3_000].map((n, i) => ({ 名稱: kinds[i], 類別: kinds[i], 金額: n })),
      )
      const agent = await call<{ id: string }>('agents.create', { name: 'Rakazo' })
      const { token, mcpUrl } = await call<{ token: string; mcpUrl: string }>('agents.issue_token', {
        agentId: agent.id,
        name: null,
        expiresAt: null,
      })
      const client = new Client({ name: 'aina-verify', version: '1.0.0' })
      await client.connect(
        new StreamableHTTPClientTransport(new URL(mcpUrl), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      )
      const got = (await client.callTool({ name: 'get_app', arguments: { projectId, nodeId: node } })) as {
        content: { text: string }[]
      }
      const told = (await client.callTool({
        name: 'read_skill',
        arguments: { skill: 'app-ui', file: 'dashboard.tsx' },
      })) as typeof got
      await client.close()
      const app = JSON.parse(got.content.map((c) => c.text).join('')) as Outcome<Overview>
      assert(app.ok, 'get_app failed')
      const { repo, folder } = app.value
      const skill = JSON.parse(told.content.map((c) => c.text).join('')) as Outcome<{ content: string }>
      assert(skill.ok, 'read_skill failed')
      const example = skill.value.content

      clone = join(work, 'clone')
      await git(work, 'clone', '-q', repo.replace('://', `://agent:${token}@`), clone)
      assert(existsSync(join(clone, 'types/aina-ui.d.ts')), 'the repo has no types for the components')
      const main = `${example.replace('nd_花費', expenses).replace('nd_預算', budgets)}
const root = document.getElementById('root')
if (root) createRoot(root).render(<Budget />)
`
      writeFileSync(join(clone, folder, 'src/main.tsx'), `import { createRoot } from 'react-dom/client'\n${main}`)
      writeFileSync(
        join(clone, folder, 'aina.json'),
        JSON.stringify({ look: { style: 'tool' }, read: [expenses, budgets] }),
      )
      await git(clone, 'commit', '-qam', '旅行預算')
      const said = await git(clone, 'push', 'origin', 'main')
      assert(said.includes('建置成功，是第 2 版'), said)

      const url = await publish()
      const total = (app: Frame) => app.getByText('$21,600')
      await visit('light', url, total, 'app-budget')
      await visit('phone-dark', url, (p) => p.getByRole('slider', { name: '每天花費' }), 'app-budget-phone')
      const { visitor, app: shown } = await enter('light', url)
      const bars = shown.getByRole('figure', { name: '各類花費' }).getByRole('listitem')
      await bars.first().waitFor()
      const listed = (await bars.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
      assert(listed.join() === '住宿 $14,400,交通 $3,120,餐飲 $2,280,門票 $1,800', listed.join())
      await shown.getByText('超過 14%').waitFor()
      await visitor.context().close()
      const { runtimeErrors } = await overview()
      assert(!runtimeErrors.length, runtimeErrors.map((e) => e.message).join())
    })
    await step(page, '真的平台：同一個 APP 換三種風格，每一版照自己的 aina.json', async () => {
      const { folder } = await overview()
      const source = readFileSync(join(REPO, 'ui/gallery/looks.tsx'), 'utf8')
      const main = `import { createRoot } from 'react-dom/client'\n${source}
const root = document.getElementById('root')
if (root) createRoot(root).render(<Looks />)
`
      writeFileSync(join(clone, folder, 'src/main.tsx'), main)
      const looks = [
        { style: 'tool', density: 'compact', color: 'teal' },
        { style: 'story', color: 'orange' },
        { style: 'poster', color: 'pink' },
      ]
      for (const look of looks) {
        writeFileSync(join(clone, folder, 'aina.json'), JSON.stringify({ look }))
        await git(clone, 'commit', '-qam', `風格 ${look.style}`)
        const said = await git(clone, 'push', 'origin', 'main')
        assert(said.includes('建置成功'), said)
      }
      const url = await publish()
      await Promise.all(
        looks.flatMap(({ style }, i) =>
          (['light', 'dark', 'phone-light', 'phone-dark'] as const).map((view) =>
            visit(view, `${url}preview/${i + 3}/`, (app) => app.getByText('伏見稻荷大社'), `app-look-${style}-${view}`),
          ),
        ),
      )
      const { app, visitor } = await enter('light', url)
      await app.getByText('伏見稻荷大社').waitFor()
      const marks = await app.evaluate(() => ({ ...document.documentElement.dataset }))
      assert(marks.ainaLook === 'poster' && marks.ainaColor === 'pink', JSON.stringify(marks))
      await visitor.context().close()
      // The three of them on one picture, for the decision.
      const together = await open(browser, 'light')
      const png = (name: string) => `data:image/png;base64,${readFileSync(join(OUT, `${name}.png`)).toString('base64')}`
      await together.setViewportSize({ width: 1800, height: 100 })
      await together.setContent(
        `<body style="margin:0;padding:24px;display:flex;gap:24px;background:#d9dddb">${looks
          .map(({ style }) => `<img src="${png(`app-look-${style}-light`)}" style="width:568px;align-self:start">`)
          .join('')}`,
      )
      await together.waitForFunction(() => [...document.images].every((i) => i.complete))
      await together.screenshot({ path: join(OUT, 'app-looks.png'), fullPage: true })
      await together.context().close()
    })
    await page.context().close()
  } finally {
    const gone = new Promise((r) => server.once('exit', r))
    server.kill()
    await gone
  }
}

const browser = await chromium.launch()
try {
  await Promise.all([gallery(browser), platform(browser)])
} finally {
  await browser.close()
  rmSync(work, { recursive: true, force: true })
}
for (const s of steps) console.log(`${s.ok ? 'ok  ' : 'FAIL'} ${s.step}${s.detail ? `\n     ${s.detail}` : ''}`)
if (problems.length) console.log(`\nconsole:\n${[...new Set(problems)].join('\n')}`)
const failed = steps.some((s) => !s.ok) || problems.length > 0
if (!failed) for (const name of PUBLISH) copyFileSync(join(OUT, `${name}.png`), join(ASSETS, `ui-${name}.png`))
process.exit(failed ? 1 : 0)
