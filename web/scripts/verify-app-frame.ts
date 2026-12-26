/**
 * The APP node's own screen in headless Chromium against a real server: the frame over the main area, the
 * details column, previews, and every state in which there is no page to show.
 *
 * The pages inside the frame are stand-ins served by Playwright, with none of the server's headers. So this
 * checks what the web app does, and that its own frame already keeps a page in. verify-apps.ts has the real
 * pages in the same frame.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-app-frame.ts    when the default port is taken
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright'
import { openDetails as detailsOf, fromVersion, pressableHeight, removeSamples, toPage } from './harness'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'app-frame')
const PORT = Number(process.env.VERIFY_PORT ?? 3982)
const BASE = `http://localhost:${PORT}`
const SANDBOX = 'allow-scripts allow-forms allow-modals allow-downloads'
const APP = '行程地圖'
const BOB = { username: 'bob', displayName: '小布', password: 'verify-only-password-1' }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

const work = mkdtempSync(join(tmpdir(), 'aina-verify-frame-'))
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

function startServer(): { proc: ChildProcess; log: () => string; ready: Promise<void> } {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: join(work, 'data'), PORT: String(PORT), AINA_ORIGIN: BASE },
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

/** What a page in the frame could try against the one around it. */
const fakePage = (what: string) => `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark">
<style>body{font:15px system-ui;padding:24px}</style>
<h1>${what}</h1><button id="one">第一個按鈕</button> <button id="two">第二個按鈕</button><pre id="results"></pre>
<script>
const r = {}
const attempt = (name, f) => { try { r[name] = String(f()) } catch (e) { r[name] = 'refused' } }
attempt('parent-document', () => parent.document.title)
attempt('cookie', () => document.cookie)
attempt('storage', () => localStorage.length)
attempt('top', () => { top.location.href = 'http://elsewhere.invalid/'; return 'left' })
attempt('popup', () => window.open('about:blank') ? 'opened' : 'no window')
r.origin = self.origin
document.getElementById('results').textContent = JSON.stringify(r)
</script>`

const errors: string[] = []
type Viewer = { page: Page; context: BrowserContext; hang: { on: boolean } }
async function open(browser: Browser, mobile = false, state?: Awaited<ReturnType<BrowserContext['storageState']>>) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 },
    colorScheme: mobile ? 'dark' : 'light',
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'zh-TW',
    ...(state ? { storageState: state } : {}),
  })
  const hang = { on: false }
  await context.route(/\/app\/[a-z0-9-]+\//, async (route) => {
    if (hang.on) return
    const url = new URL(route.request().url())
    const what = url.pathname.includes('/preview/') ? '預覽的假頁面' : '上線版的假頁面'
    await route.fulfill({ contentType: 'text/html', body: fakePage(what) })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    // The sandbox refusing what the stand-in page tries is the point of trying.
    const expected = /status of (401|404)|Unsafe attempt to initiate navigation|Blocked opening|sandboxed/
    if (m.type() === 'error' && !expected.test(m.text())) errors.push(m.text())
  })
  return { page, context, hang } satisfies Viewer
}

async function call<T>(page: Page, name: string, input: unknown): Promise<T> {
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
  const out = JSON.parse(r) as { ok: true; value: T } | { ok: false; error: { code: string; message: string } }
  if (!out.ok) throw new Error(`${name}: ${out.error.code} ${out.error.message}`)
  return out.value
}

const run = (cwd: string, args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const env = {
      PATH: process.env.PATH ?? '',
      HOME: work,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Rakazo',
      GIT_AUTHOR_EMAIL: 'agent@example.test',
      GIT_COMMITTER_NAME: 'Rakazo',
      GIT_COMMITTER_EMAIL: 'agent@example.test',
    }
    const proc = spawn('git', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    proc.stderr.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`git ${args[0]}: ${out}`))))
  })

async function shot(page: Page, name: string) {
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
}

/** The frame covers what is under the title bar (and the bar) and beside the details column, to the pixel. */
async function assertFills(page: Page, mobile: boolean) {
  const box = async (selector: string) => {
    const found = await page.locator(selector).boundingBox()
    assert(found, `no ${selector}`)
    return found
  }
  const frame = await box('.app-frame iframe')
  const area = await box('.main-scroll')
  // The one-line bars, when there are any, are above the frame.
  let bar = 0
  for (const each of await page.locator('.app-bar').all()) bar += (await each.boundingBox())?.height ?? 0
  area.y += bar
  area.height -= bar
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    assert(Math.abs(frame[key] - area[key]) <= 1, `${key}: frame ${frame[key]}, area ${area[key]}`)
  }
  if (mobile) assert(frame.width === 390, `the frame is ${frame.width} wide on a phone`)
  const scrolls = await page.locator('.main-scroll').evaluate((e) => e.scrollHeight > e.clientHeight)
  assert(!scrolls, 'the main area scrolls around the frame')
}

async function iconsOpaque(page: Page) {
  await page.waitForTimeout(500)
  const bad = await page.evaluate(() => {
    const out: string[] = []
    for (const svg of document.querySelectorAll('svg')) {
      if (!svg.getBoundingClientRect().width || !svg.checkVisibility()) continue
      let el: Element | null = svg
      while (el && el !== document.documentElement) {
        if (Number(getComputedStyle(el).opacity) < 1 && !el.matches('[data-starting-style],[data-ending-style]')) {
          out.push(`opacity on ${el.tagName}.${el.getAttribute('class')}`)
          break
        }
        el = el.parentElement
      }
      const color = getComputedStyle(svg).color
      if (/^rgba\(.*,\s*0?\.\d+\)$|\/\s*0?\.\d+\)/.test(color)) out.push(`translucent ${color}`)
    }
    return [...new Set(out)]
  })
  assert(bad.length === 0, bad.join('; '))
}

const steps: string[] = []
let failed = false
async function step(name: string, fn: () => Promise<void>) {
  if (failed) return
  try {
    await fn()
    steps.push(`PASS ${name}`)
  } catch (e) {
    failed = true
    steps.push(`FAIL ${name} (${(e as Error).message.replace(/\s+/g, ' ').slice(0, 500)})`)
  }
}

const server = startServer()
let browser: Browser | null = null
try {
  await server.ready
  const setupLink = () => server.log().match(/https?:\/\/\S+\/auth\/setup\/\S+/)?.[0]
  for (let i = 0; i < 50 && !setupLink(); i++) await new Promise((r) => setTimeout(r, 100))
  const setup = setupLink()
  assert(setup, 'no setup link in the startup log')
  browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  let projectId = ''
  let node = ''
  let other = ''
  let folder = ''
  const clone = join(work, 'clone')
  const nodeUrl = () => `${BASE}/p/${projectId}/n/${node}`
  const frame = page.locator('.app-frame iframe')
  const details = page.locator('#node-details')
  const version = (n: number) => details.locator(`.app-version[data-version="${n}"]`)
  const note = (title: string) => page.locator('.alone').getByRole('heading', { name: title, exact: true })
  const openDetails = () => detailsOf(page)
  const liveIs = async (n: number) => {
    await toPage(details, 'first')
    await details.getByRole('region', { name: new RegExp(`^第 ${n} 版\\s*上線中`) }).waitFor()
  }
  type Got = { versions: { buildId: string }[]; repo: string; folder: string; building: boolean }
  const get = () => call<Got>(page, 'apps.get', { projectId, nodeId: node })
  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const create = async (kind: string, title: string) => {
    const input = { projectId, basis: await basis(), parentId: null, kind, title }
    return (await call<{ id: string }>(page, 'tree.create_node', input)).id
  }
  const push = async (files: Record<string, string>, message: string) => {
    await run(clone, ['pull', '-q', '--rebase'])
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(clone, path)), { recursive: true })
      writeFileSync(join(clone, path), body)
    }
    await run(clone, ['add', '-A'])
    await run(clone, ['commit', '-qm', message])
    await run(clone, ['push', '-q', 'origin', 'main'])
  }

  await step('剛建立：只有範本，教人跟 AI 夥伴說要什麼，不催人上線', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    // What goes live here is what the owner puts live.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    node = await create('app', APP)
    other = await create('doc', '筆記本')
    await page.goto(nodeUrl())
    await note('跟 AI 夥伴說你要什麼').waitFor()
    await page.getByRole('button', { name: '複製這句話' }).waitFor()
    assert(
      (await page.locator('.app-stage').getByRole('button', { name: /上線/ }).count()) === 0,
      'offers the template',
    )
    assert((await frame.count()) === 0, 'nothing is framed yet')
    assert((await page.locator('.page-title').count()) === 0, 'no large title')
    await shot(page, 'not-live')
  })

  await step('預覽最新版：同一塊畫面換成預覽，寫明第幾版，可以結束', async () => {
    await openDetails()
    await toPage(details, 'versions')
    await version(1).getByRole('button', { name: '預覽第 1 版' }).click()
    await frame.waitFor()
    assert((await frame.getAttribute('src'))?.endsWith('/preview/1/'), 'the preview address')
    await page.getByText('正在預覽第 1 版，只能看、不能寫入').waitFor()
    await page.frameLocator('.app-frame iframe').getByRole('heading', { name: '預覽的假頁面' }).waitFor()
    await shot(page, 'preview-unpublished')
    await page.getByRole('button', { name: '結束預覽' }).click()
    await note('跟 AI 夥伴說你要什麼').waitFor()
  })

  await step('上線後只有一個 iframe 填滿標題列以下，名稱是節點名稱', async () => {
    await version(1).getByRole('button', { name: '把第 1 版上線' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
    await page.frameLocator('.app-frame iframe').getByRole('heading', { name: '上線版的假頁面' }).waitFor()
    assert((await page.locator('iframe').count()) === 1, 'one frame')
    assert((await frame.getAttribute('title')) === APP, 'the title is the node name')
    await assertFills(page, false)
    await page.locator('.aina-toast').first().waitFor({ state: 'detached', timeout: 15000 })
    await shot(page, 'live')
    // The bar's button goes straight to the page it is about, at the choice.
    await page.getByRole('button', { name: '開放給別人' }).click()
    await details.locator('.panel-head[data-page="access"]').waitFor()
    await details.locator('.app-levels input[value="private"]:focus').waitFor()
    await toPage(details, 'first')
  })

  await step('視窗拉窄再拉寬：APP 不重新載入，裡面做到一半的還在', async () => {
    const inside = page.frameLocator('.app-frame iframe').locator('#one')
    await inside.evaluate((e) => e.setAttribute('data-half-done', ''))
    for (const width of [1000, 700, 390, 800, 1360]) {
      await page.setViewportSize({ width, height: 860 })
      const drawer = page.getByRole('button', { name: '打開側邊欄' })
      await drawer.waitFor({ state: width < 768 ? 'visible' : 'detached' })
      assert((await inside.getAttribute('data-half-done')) === '', `the app was loaded again at ${width}`)
      // The sidebar takes its size from the window a frame after it.
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      await assertFills(page, width === 390)
      if (width === 800) {
        const side = (await page.locator('.split-sidebar').boundingBox())?.width
        assert(side && Math.abs(side - 256) <= 1, `the sidebar came back ${side} wide`)
      }
      if (width === 700) await shot(page, 'narrowed')
    }
  })

  await step('sandbox：碰不到外層頁面和 cookie，不能把 Aina 導走，不能開新視窗', async () => {
    assert((await frame.getAttribute('sandbox')) === SANDBOX, `sandbox ${await frame.getAttribute('sandbox')}`)
    const said = await page.frameLocator('.app-frame iframe').locator('#results').innerText()
    const got = JSON.parse(said) as Record<string, string>
    for (const name of ['parent-document', 'cookie', 'storage', 'top']) {
      assert(got[name] === 'refused', `${name}: ${got[name]}`)
    }
    assert(got.popup === 'no window' && got.origin === 'null', said)
    assert(page.url() === nodeUrl(), `Aina went to ${page.url()}`)
  })

  await step('鍵盤：Tab 進得去網頁，也出得來', async () => {
    const inFrame = () =>
      page
        .frameLocator('.app-frame iframe')
        .locator('button:focus')
        .innerText({ timeout: 300 })
        .catch(() => '')
    await page.getByRole('button', { name: '詳細資訊', exact: true }).focus()
    await page.keyboard.press('Tab')
    for (let i = 0; i < 3 && !(await inFrame()); i++) await page.keyboard.press('Tab')
    assert((await inFrame()) === '第一個按鈕', 'Tab did not get in')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    const back = await page.evaluate(() => document.activeElement?.tagName)
    assert(back !== 'IFRAME', `Shift+Tab did not get out (${back})`)
  })

  await step('詳細資訊放得下原本的內容，窄欄不超出', async () => {
    await openDetails()
    await liveIs(1)
    const live = details.getByRole('region', { name: /上線中/ })
    await live.getByRole('link', { name: /^在新分頁開啟/ }).waitFor()
    const fits = async () => {
      await assertFills(page, false)
      const over = await details.locator('.panel-body').evaluate((e) => e.scrollWidth > e.clientWidth)
      assert(!over, 'the details column scrolls sideways')
      await iconsOpaque(page)
    }
    await fits()
    await shot(page, 'details')
    await fromVersion(details, 1)
    for (const name of ['預覽', '在新分頁開啟預覽', '下線']) {
      await page.getByRole('menuitem', { name, exact: true }).waitFor()
    }
    await page.keyboard.press('Escape')
    await fits()
    // The way back returns to the row that was pressed.
    await details.getByRole('button', { name: '回到詳細資訊' }).click()
    await details.locator('[data-row="versions"]:focus').waitFor()
    await details.locator('[data-row="dev"]').click()
    await details.getByRole('button', { name: '回到詳細資訊' }).and(page.locator(':focus')).waitFor()
    await details.getByRole('button', { name: '複製 Git 位址' }).click()
    await details.getByRole('button', { name: '已複製' }).waitFor()
    await details.getByRole('button', { name: '複製資料夾' }).waitFor()
    assert((await details.locator('input').count()) === 0, 'a box to select from, though copying works')
    await fits()
    // Closed and opened again, it is at the first page.
    await details.getByRole('button', { name: '關閉詳細資訊' }).click()
    await details.waitFor({ state: 'hidden' })
    await openDetails()
    await details.locator('[data-row="versions"]').waitFor()
    await page.locator('#node-details [data-node-menu]').click()
    await page.getByRole('menuitem', { name: '換圖示', exact: true }).waitFor()
    const last = await page.getByRole('menuitem').last().textContent()
    assert(last === '刪除', `the last item of the menu is ${last}`)
    await page.getByRole('menuitem', { name: '加到主畫面…', exact: true }).click()
    const install = page.getByRole('dialog', { name: '把 APP 加到主畫面' })
    await install.waitFor()
    await page.keyboard.press('Escape')
    await install.waitFor({ state: 'detached' })
    await details.locator('[data-node-menu]:focus').waitFor()
    // In English what is said of 「開放」 is too long for a phone: it is cut short, and no row grows with it.
    const state = await ann.context.storageState()
    const context = await page.context().browser()?.newContext({ locale: 'en-US', storageState: state })
    assert(context, 'no browser')
    const narrow = await context.newPage()
    for (const width of [1280, 320]) {
      await narrow.setViewportSize({ width, height: 800 })
      await narrow.goto(nodeUrl())
      const column = narrow.locator('#node-details')
      const button = narrow.getByRole('button', { name: 'Details', exact: true })
      await button.waitFor()
      if (!(await column.isVisible())) await button.click()
      await column.locator('[data-row="access"]').waitFor()
      const { list, rows, arrows, cut } = await column.locator('.details-actions').evaluate((ul) => ({
        list: ul.getBoundingClientRect().right,
        // A row is drawn 8px wider than the list on each side, for its highlight: its content ends with the list.
        rows: [...ul.querySelectorAll('.details-action')].map((r) => r.getBoundingClientRect().right - 8),
        arrows: [...ul.querySelectorAll('.details-action-more')].map((a) => a.getBoundingClientRect().x),
        cut: [...ul.querySelectorAll('.details-action-value')].some((v) => v.scrollWidth > v.clientWidth),
      }))
      assert(
        rows.every((right) => right <= list + 0.5),
        `at ${width} rows end at ${rows}, the list at ${list}`,
      )
      assert(new Set(arrows).size === 1, `at ${width} the arrows are at ${arrows}`)
      assert(width > 320 || cut, 'no status was long enough to be cut short')
    }
    await context.close()
  })

  await step('新版本上線和換回舊版，iframe 自動換掉', async () => {
    const agent = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })
    const issued = await call<{ token: string }>(page, 'agents.issue_token', {
      agentId: agent.id,
      name: null,
      expiresAt: null,
    })
    const app = await get()
    folder = app.folder
    await run(work, ['clone', '-q', app.repo.replace('://', `://agent:${issued.token}@`), clone])
    await push({ [`${folder}/src/main.tsx`]: "document.title = '二'\n" }, '第二版')
    await toPage(details, 'versions')
    await version(2).waitFor()
    const mark = () => frame.evaluate((e) => e.setAttribute('data-old', ''))
    const replaced = () => page.locator('.app-frame iframe:not([data-old])').waitFor()
    await mark()
    await toPage(details, 'versions')
    await version(2).getByRole('button', { name: '把第 2 版上線' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
    await liveIs(2)
    await replaced()
    // Chosen by someone else: the page finds out by asking.
    await mark()
    const got = await get()
    const buildId = got.versions[1]?.buildId
    await call(page, 'apps.publish', { projectId, nodeId: node, basis: await basis(), buildId })
    await replaced()
    await liveIs(1)
  })

  await step('在詳細資訊按預覽，再回到上線版；切到別的節點再回來是上線版', async () => {
    await fromVersion(details, 2, '預覽')
    await page.getByText('正在預覽第 2 版，只能看、不能寫入').waitFor()
    assert((await frame.getAttribute('src'))?.includes('/preview/'), 'previewing')
    await shot(page, 'preview')
    await version(2).getByText('預覽中').waitFor()
    await page.getByRole('button', { name: '回到上線版' }).click()
    await page.frameLocator('.app-frame iframe').getByRole('heading', { name: '上線版的假頁面' }).waitFor()
    await fromVersion(details, 2, '預覽')
    await page.getByRole('tree').getByRole('treeitem', { name: '筆記本' }).click()
    await page.waitForURL(new RegExp(other))
    await page.getByRole('tree').getByRole('treeitem', { name: APP }).click()
    await page.frameLocator('.app-frame iframe').getByRole('heading', { name: '上線版的假頁面' }).waitFor()
    assert((await page.getByRole('button', { name: '回到上線版' }).count()) === 0, 'the preview stayed')
  })

  await step('建置失敗：上線版照常顯示，上面一行說明，按了打開詳細資訊看問題', async () => {
    await details.getByRole('button', { name: '關閉詳細資訊' }).click()
    await push({ [`${folder}/src/main.tsx`]: "import 'leaflet'\n" }, '壞掉')
    await page.getByText('最新的程式建置失敗', { exact: true }).waitFor()
    await frame.waitFor()
    await shot(page, 'build-failed')
    await page.getByRole('button', { name: '看問題' }).click()
    await details.locator('.panel-head[data-page="versions"]').waitFor()
    await details.getByText('最新的程式建置失敗，有 1 個問題').waitFor()
  })

  await step('載入中，以及載不進來時可以再試一次或開新分頁', async () => {
    ann.hang.on = true
    await page.reload()
    await note('讀取中…').waitFor()
    await shot(page, 'loading')
    await note('APP 載不進來').waitFor({ timeout: 25000 })
    await shot(page, 'frame-failed')
    ann.hang.on = false
    await page.locator('.alone').getByRole('button', { name: '再試一次' }).click()
    await page.frameLocator('.app-frame iframe').getByRole('heading', { name: '上線版的假頁面' }).waitFor()
  })

  let phoneState: Awaited<ReturnType<BrowserContext['storageState']>>
  await step('手機、深色：iframe 填滿，詳細資訊照舊打開，按預覽會收起來', async () => {
    phoneState = await ann.context.storageState()
    const phone = await open(browser as Browser, true, phoneState)
    const m = phone.page
    await m.goto(nodeUrl())
    await m.frameLocator('.app-frame iframe').getByRole('heading', { name: '上線版的假頁面' }).waitFor()
    await assertFills(m, true)
    await shot(m, 'mobile-live')
    await m.getByRole('button', { name: '詳細資訊', exact: true }).tap()
    const drawer = m.locator('#node-details')
    await drawer.locator('[data-row="versions"]').waitFor()
    const pressable = '.app-details :is(.aina-button, .aina-icon-button, button.details-action, summary), .panel-back'
    const tallEnough = async () => {
      await iconsOpaque(m)
      for (const b of await drawer.locator(pressable).all()) {
        const height = await pressableHeight(b)
        assert(height === undefined || height >= 40, `a button ${height}px to press on a phone`)
      }
    }
    await tallEnough()
    await shot(m, 'mobile-details')
    // From the ⋯ the drawer closes first; what it opens is still there, and leaves the focus on a button.
    const opener = m.getByRole('button', { name: '詳細資訊', exact: true })
    await drawer.locator('[data-node-menu]').tap()
    await m.getByRole('menuitem', { name: '加到主畫面…', exact: true }).tap()
    const install = m.getByRole('dialog', { name: '把 APP 加到主畫面' })
    await install.waitFor()
    await drawer.waitFor({ state: 'hidden' })
    await m.keyboard.press('Escape')
    await install.waitFor({ state: 'detached' })
    await opener.and(m.locator(':focus')).waitFor({ timeout: 3000 })
    await opener.tap()
    await drawer.locator('[data-node-menu]').tap()
    await m.getByRole('menuitem', { name: '換圖示', exact: true }).tap()
    const picker = m.getByRole('dialog', { name: '選擇圖示' })
    await picker.waitFor()
    await shot(m, 'mobile-icon')
    await m.keyboard.press('Escape')
    await picker.waitFor({ state: 'detached' })
    await opener.and(m.locator(':focus')).waitFor({ timeout: 3000 })
    await opener.tap()
    await toPage(drawer, 'versions')
    await drawer.locator('.app-version[data-version="2"]').waitFor()
    await tallEnough()
    await drawer.getByRole('button', { name: '第 2 版的動作', exact: true }).tap()
    await m.getByRole('menuitem', { name: '預覽', exact: true }).tap()
    await drawer.waitFor({ state: 'hidden' })
    await m.getByText('正在預覽第 2 版，只能看、不能寫入').waitFor()
    await shot(m, 'mobile-preview')
    await phone.context.close()
  })

  await step('鍵盤：從「⋯」打開的上線、下線確認框，取消後焦點回到那顆「⋯」', async () => {
    await push({ [`${folder}/src/main.tsx`]: "document.title = '三'\n" }, '第三版')
    await openDetails()
    await toPage(details, 'versions')
    await version(3).waitFor()
    await push({ [`${folder}/src/main.tsx`]: "document.title = '四'\n" }, '第四版')
    await version(4).waitFor()
    await openDetails()
    await toPage(details, 'versions')
    for (const [n, item] of [
      [3, '上線'],
      [1, '下線'],
    ] as const) {
      const more = version(n).getByRole('button', { name: `第 ${n} 版的動作`, exact: true })
      await version(n).evaluate((el) => {
        for (let at = el.closest('details'); at; at = at.parentElement?.closest('details') ?? null) at.open = true
      })
      await more.press('Enter')
      await page.getByRole('menuitem', { name: item, exact: true }).press('Enter')
      const asked = page.getByRole('alertdialog')
      await asked.getByRole('button', { name: '取消' }).press('Enter')
      await asked.waitFor({ state: 'detached' })
      await more.and(page.locator(':focus')).waitFor({ timeout: 3000 })
    }
  })

  await step('下線後寫「已下線」；只能檢視的人看不到任何不能按的按鈕', async () => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: BOB.username, isAdmin: false })
    const bob = await open(browser as Browser)
    await bob.page.goto(`${BASE}${invite.path}`)
    await bob.page.locator('input[name="displayName"]').fill(BOB.displayName)
    await bob.page.locator('input[name="password"]').fill(BOB.password)
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
    await bob.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await call(page, 'members.add', { projectId, username: BOB.username, role: 'view' })
    await bob.page.goto(nodeUrl())
    await bob.page.getByText('還沒有開放給你看').waitFor()
    await call(page, 'apps.set_access', { projectId, nodeId: node, level: 'members', buildId: null })
    await bob.page.reload()
    await bob.page.frameLocator('.app-frame iframe').getByRole('heading', { name: '上線版的假頁面' }).waitFor()
    await bob.page.getByRole('button', { name: '詳細資訊', exact: true }).click()
    const his = bob.page.locator('#node-details')
    await his.getByRole('region', { name: /^第 1 版\s*上線中/ }).waitFor()
    for (const name of [/預覽/, /上線$/, /下線/, /回到/]) {
      assert((await his.getByRole('button', { name }).count()) === 0, `a viewer has ${name}`)
    }
    assert((await his.locator('[data-row="versions"], [data-row="dev"]').count()) === 0, 'a viewer has versions')
    await his.locator('[data-node-menu]').click()
    const offered = await bob.page.getByRole('menuitem').allInnerTexts()
    assert(offered.includes('加到主畫面…') && !offered.includes('換圖示'), `a viewer is offered ${offered}`)
    await bob.page.keyboard.press('Escape')
    await openDetails()
    await fromVersion(details, 1, '下線')
    await page.getByRole('alertdialog').getByRole('button', { name: '下線' }).click()
    await note('已下線').waitFor()
    await page
      .locator('.alone')
      .getByRole('button', { name: /^把第 \d 版上線/ })
      .waitFor()
    await shot(page, 'taken-down')
    await bob.page.locator('.alone').getByRole('heading', { name: '已下線', exact: true }).waitFor({ timeout: 15000 })
    assert((await bob.page.locator('.app-stage .aina-button').count()) === 0, 'a viewer has a button')
    await shot(bob.page, 'taken-down-viewer')
    await bob.context.close()
  })
} finally {
  await browser?.close()
  server.proc.kill()
  await new Promise((r) => server.proc.once('exit', r))
  rmSync(work, { recursive: true, force: true })
}
console.log(
  `\napp-frame: ${steps.filter((s) => s.startsWith('PASS')).length}/${steps.length} steps, ${errors.length} console errors`,
)
for (const s of steps) console.log(`  ${s}`)
for (const e of errors) console.log(`  CONSOLE ${e}`)
process.exit(failed || errors.length ? 1 : 0)
