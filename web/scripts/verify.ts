/**
 * Drives the built web app against a real server in headless Chromium: a fresh data folder, the
 * first-admin link from the startup log, then the whole first-use flow at desktop and phone widths,
 * light and dark, people who are new and have no project or are added to one, a two-browser version
 * conflict, and notifications taking turns and leaving.
 * Screenshots go to web/out/<run>/; the chosen ones are copied to docs/decisions/assets/web-shell-*.png.
 * Exits non-zero on any failed step or unexpected console error.
 *
 * The four runs go at the same time, on VERIFY_PORT and the three after it.
 * `VERIFY_ONLY=desktop-light,mobile-dark` runs just those and copies no pictures.
 *
 *   bun run --cwd web verify     build, then check
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContext, chromium, type Locator, type Page } from 'playwright'
import { atRest, call, removeSamples } from './harness'
import { closeSettings, openSettings, settingsDialog } from './settings'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out')
const ASSETS = process.env.VERIFY_PICTURES ? join(REPO, 'docs/decisions/assets') : join(REPO, 'web/out/for-docs')
const PORT = Number(process.env.VERIFY_PORT ?? 3917)
const BASE = `http://localhost:${PORT}`
const USERNAME = 'ann'

type Run = { name: string; width: number; height: number; scheme: 'light' | 'dark'; mobile: boolean }
const RUNS: Run[] = [
  { name: 'desktop-light', width: 1280, height: 800, scheme: 'light', mobile: false },
  { name: 'desktop-dark', width: 1280, height: 800, scheme: 'dark', mobile: false },
  { name: 'mobile-light', width: 390, height: 844, scheme: 'light', mobile: true },
  { name: 'mobile-dark', width: 390, height: 844, scheme: 'dark', mobile: true },
]

/** `<run>/<shot>` → asset name under docs/decisions/assets/. */
const PUBLISH: Record<string, string> = {
  'desktop-light/01-login': 'web-shell-login',
  'desktop-light/40-no-projects': 'web-shell-no-projects',
  'mobile-dark/40-no-projects': 'web-shell-mobile-no-projects-dark',
  'desktop-light/05-new-project': 'web-shell-new-project',
  'desktop-light/07-dragging': 'web-shell-drag',
  'desktop-light/09-rename-ime': 'web-shell-rename-ime',
  'desktop-light/13-time-machine': 'web-shell-time-machine',
  'desktop-dark/14-rewind-confirm': 'web-shell-rewind-confirm-dark',
  'desktop-light/17-palette': 'web-shell-command-palette',
  'desktop-dark/18-node': 'web-shell-node-dark',
  'desktop-light/20-settings-帳號和邀請': 'web-shell-settings',
  'mobile-dark/20-settings-登入方式': 'web-shell-settings-mobile-dark',
  'desktop-light/30-conflict': 'web-shell-conflict',
  'mobile-light/04-drawer': 'web-shell-mobile-drawer',
  'mobile-dark/18-node': 'web-shell-mobile-node-dark',
  'mobile-light/13-time-machine': 'web-shell-mobile-time-machine',
  'desktop-light/16-group-undo': 'web-polish-group-undo',
  'mobile-light/16-group-undo': 'web-polish-mobile-group-undo',
  'mobile-light/08b-mobile-rows': 'web-polish-mobile-rows',
  'desktop-dark/13-time-machine': 'web-polish-time-machine-toast',
  'desktop-light/11b-restored-in-place': 'web-polish-restored-in-place',
}

/** Statuses the app gets on purpose (no login yet, a refused stale write). Chromium logs each one. */
const EXPECTED_HTTP = /Failed to load resource: the server responded with a status of (401|409)/

type StepResult = { step: string; ok: boolean; detail?: string }
type RunResult = { run: string; steps: StepResult[]; consoleErrors: string[]; expectedHttp: number }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

function startServer(dataDir: string): { proc: ChildProcess; setupLink: Promise<string> } {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: dataDir, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  const setupLink = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no setup link in the startup log:\n${log}`)), 15000)
    const onData = (chunk: Buffer) => {
      log += chunk.toString()
      const m = log.match(/https?:\/\/\S+\/auth\/setup\/\S+/)
      if (m) {
        clearTimeout(timer)
        resolve(m[0])
      }
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
  })
  return { proc, setupLink }
}

function loginLink(dataDir: string): string {
  const r = spawnSync('bun', ['run', '--cwd', 'server', 'login-link', USERNAME], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: dataDir, PORT: String(PORT) },
    encoding: 'utf8',
  })
  const m = `${r.stdout}${r.stderr}`.match(/https?:\/\/\S+\/auth\/login\/\S+/)
  assert(m, `login-link printed no link: ${r.stdout} ${r.stderr}`)
  return m[0]
}

/** A login link opens a confirm page; the link is spent only by its button. */
async function openLoginLink(page: Page) {
  await page.getByRole('heading', { name: '用一次性連結登入' }).waitFor()
  await page.getByRole('button', { name: '登入', exact: true }).click()
}

async function labels(page: Page, tree: string): Promise<string[]> {
  return page
    .getByRole('tree', { name: tree })
    .getByRole('treeitem')
    .evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-level')}:${e.getAttribute('aria-label')}`))
}

/** What tells one run's names from another's. */
const tagOf = (run: Run) => `${run.mobile ? 'M' : 'D'}${run.scheme === 'dark' ? '暗' : '亮'}`

async function settle(page: Page) {
  await page.waitForTimeout(150)
  await page.waitForFunction(() => !document.querySelector('[data-pending]'))
}

async function openSidebar(page: Page, run: Run) {
  if (!run.mobile) return
  await page.waitForTimeout(100)
  await page.waitForFunction(
    () => !document.querySelector('.nav-drawer[data-ending-style], .nav-drawer[data-starting-style]'),
  )
  if (await page.getByRole('button', { name: '關閉側邊欄' }).isVisible()) return
  await page.getByRole('button', { name: '打開側邊欄' }).click()
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
  await page.waitForTimeout(450)
}

async function closeSidebar(page: Page, run: Run) {
  if (!run.mobile) return
  await page.waitForTimeout(100)
  await page.waitForFunction(
    () => !document.querySelector('.nav-drawer[data-ending-style], .nav-drawer[data-starting-style]'),
  )
  const close = page.getByRole('button', { name: '關閉側邊欄' })
  if (await close.isVisible()) await close.click()
  await page.waitForTimeout(100)
  await page.waitForFunction(() => !document.querySelector('.nav-drawer'))
}

async function row(page: Page, name: string): Promise<Locator> {
  const r = page.getByRole('treeitem', { name, exact: true }).first()
  await r.waitFor()
  return r
}

async function stayedOn(page: Page, heading: string) {
  await page
    .getByRole('heading', { name: heading, level: 1 })
    .waitFor({ timeout: 5000 })
    .catch(async () => {
      throw new Error(`no heading ${heading} at ${page.url()}: ${await page.getByRole('main').innerText()}`)
    })
  assert((await page.getByText('找不到這個頁面').count()) === 0, `not-found page shown instead of ${heading}`)
}

/** From the title bar on a project's page, from the details panel on a node's. */
async function openHistory(page: Page) {
  if (/\/n\//.test(page.url()) && !(await page.locator('#node-details').isVisible())) await openDetails(page)
  await page
    .locator('.titlebar')
    .or(page.locator('#node-details'))
    .getByRole('button', { name: /的動作$/ })
    .click()
  await page.getByRole('menuitem', { name: '修改紀錄' }).click()
  const panel = page.getByRole('dialog', { name: /修改紀錄/ })
  await panel.waitFor()
  // A press while it still slides in scrolls it, to reach what is not on the screen yet.
  await atRest(panel)
}
/** From the project, since a document's own restore points only offer to look at that document. */
async function openRestorePoints(page: Page, run: Run, project: string) {
  await openSidebar(page, run)
  await (await row(page, project)).click()
  await closeSidebar(page, run)
  await page.getByRole('heading', { name: project, level: 1 }).waitFor()
  await openHistory(page)
  await page.getByRole('button', { name: '還原點', exact: true }).click()
}
async function openDetails(page: Page) {
  await page.locator('.titlebar').getByRole('button', { name: '詳細資訊' }).click()
  await page.locator('#node-details').waitFor()
}

async function rowMenu(page: Page, run: Run, name: string) {
  const r = await row(page, name)
  if (!run.mobile) await r.hover()
  await r.locator('button[aria-label$="的更多動作"]').click()
}

/** Icons must be fully opaque: no opacity on them or any ancestor, and an opaque stroke color. */
async function checkIconsOpaque(page: Page): Promise<string[]> {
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
      if (!rect.width || !svg.checkVisibility()) continue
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

/** Notifications must never sit over a control: every visible control is checked against every toast. */
async function assertNothingCovered(page: Page) {
  const covered = await page.evaluate(() => {
    const toasts = [...document.querySelectorAll('.aina-toast')].map((t) => t.getBoundingClientRect())
    const hits: string[] = []
    const modal = document.querySelector('[aria-modal="true"]')
    for (const el of document.querySelectorAll('button, a[href], [role="treeitem"], input')) {
      if (el.closest('.aina-toast, .aina-toasts') || !el.checkVisibility()) continue
      if (modal && !modal.contains(el)) continue
      let { left, right, top, bottom } = el.getBoundingClientRect()
      // Only the part that shows: a list scrolled up leaves its first rows where the page has something else.
      for (let box = el.parentElement; box; box = box.parentElement) {
        if (getComputedStyle(box).overflowY === 'visible') continue
        const b = box.getBoundingClientRect()
        left = Math.max(left, b.left)
        right = Math.min(right, b.right)
        top = Math.max(top, b.top)
        bottom = Math.min(bottom, b.bottom)
      }
      if (right <= left || bottom <= top) continue
      for (const t of toasts) {
        if (left < t.right && right > t.left && top < t.bottom && bottom > t.top)
          hits.push(
            `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 20)}"`,
          )
      }
    }
    return { toasts: toasts.length, hits: [...new Set(hits)] }
  })
  assert(covered.toasts >= 1, `a notification is showing: ${covered.toasts}`)
  assert(covered.hits.length === 0, `notifications cover controls: ${covered.hits.join(', ')}`)
}

type Rect = { x: number; y: number; width: number; height: number }

async function shot(page: Page, run: Run, name: string, clip?: Rect) {
  const dir = join(OUT, run.name)
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${name}.png`), clip })
}

/** Picks a row up where its name is: with the mouse, or on touch by holding it. */
async function pickUp(page: Page, context: BrowserContext, run: Run, source: Locator) {
  const from = await source.boundingBox()
  const label = await source.locator('.tree-label').boundingBox()
  assert(from && label, 'the row and its label are visible')
  const x = label.x + Math.min(label.width / 2, 40)
  let y = from.y + from.height / 2
  let move: (to: number) => Promise<unknown>
  let drop: () => Promise<unknown>
  if (run.mobile) {
    const cdp = await context.newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', to?: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: to === undefined ? [] : [{ x, y: to }] })
    await touch('touchStart', y)
    await page.waitForTimeout(550)
    move = (to) => touch('touchMove', to)
    drop = () => touch('touchEnd')
  } else {
    await page.mouse.move(x, y)
    await page.mouse.down()
    move = (to) => page.mouse.move(x, to)
    drop = () => page.mouse.up()
  }
  return {
    /** Where the pointer was put down. */
    y,
    drop,
    async moveTo(toY: number) {
      const at = y
      for (let i = 1; i <= 12; i++) {
        await move(at + ((toY - at) * i) / 12)
        await page.waitForTimeout(16)
      }
      y = toY
      await page.waitForTimeout(120)
    },
  }
}

/** Drags a row until the pointer is at `toY`. */
async function drag(page: Page, context: BrowserContext, run: Run, source: Locator, toY: number, picture: string) {
  const held = await pickUp(page, context, run, source)
  await held.moveTo(toY)
  await shot(page, run, picture)
  await held.drop()
}

async function renameInTree(page: Page, name: string, to: string) {
  const r = await row(page, name)
  await r.focus()
  await page.keyboard.press('F2')
  const input = page.getByRole('navigation', { name: '側邊欄' }).getByRole('textbox', { name: '名稱' })
  await input.fill(to)
  await input.press('Enter')
  await row(page, to)
}

async function newContext(browser: Browser, run: Run) {
  const context = await browser.newContext({
    viewport: { width: run.width, height: run.height },
    colorScheme: run.scheme,
    isMobile: run.mobile,
    hasTouch: run.mobile,
    deviceScaleFactor: 1,
    locale: 'zh-TW',
    reducedMotion: 'no-preference',
  })
  const page = await context.newPage()
  const consoleErrors: string[] = []
  let expectedHttp = 0
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return
    if (EXPECTED_HTTP.test(m.text())) expectedHttp++
    else consoleErrors.push(`${m.type()}: ${m.text()} ${m.location().url}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  return { context, page, consoleErrors, expectedHttp: () => expectedHttp }
}

type Step = (name: string, fn: () => Promise<void>) => Promise<void>

async function flow(page: Page, context: BrowserContext, run: Run, step: Step, firstLink: string) {
  const tag = tagOf(run)
  const projectName = `搬家${tag}`
  const n = { doc: `清單${tag}`, sheet: `預算${tag}`, database: `家具${tag}` }
  const tree = '我的專案'

  await step('沒登入時看到登入說明', async () => {
    await page.goto(BASE)
    await page.getByRole('heading', { name: '登入 Aina' }).waitFor()
    await page.getByText('忘記密碼，或進不去？').click()
    for (const command of [
      'docker compose exec aina bun server/src/cli.ts login-link',
      'bun run --cwd server login-link',
    ])
      assert(await page.getByText(command).isVisible(), `login page shows ${command}`)
    await shot(page, run, '01-login')
  })

  await step(
    firstLink.includes('/auth/setup/') ? '用啟動紀錄的連結建立管理員' : '用 login-link 的連結登入',
    async () => {
      await page.goto(firstLink)
      if (firstLink.includes('/auth/setup/')) {
        await page.locator('input[name="username"]').fill(USERNAME)
        await page.locator('input[name="displayName"]').fill('小安')
        await shot(page, run, '02-setup')
        await page.getByRole('button', { name: '建立並登入' }).click()
        await removeSamples(page)
        await page.getByRole('heading', { name: '還沒有專案' }).waitFor()
      } else {
        await openLoginLink(page)
        await page.waitForURL(/\/p\/prj_/)
      }
      await page.getByRole('heading', { level: 1 }).first().waitFor()
      await shot(page, run, '03-home')
    },
  )

  await step('新增專案', async () => {
    await openSidebar(page, run)
    await page.getByRole('button', { name: '新增專案' }).click()
    const dialog = page.getByRole('dialog', { name: '新增專案' })
    await dialog.waitFor()
    await dialog.getByLabel('專案名稱').fill(projectName)
    await page.waitForTimeout(250)
    await shot(page, run, '05-new-project')
    await dialog.getByLabel('專案名稱').press('Enter')
    await page.getByRole('heading', { name: projectName, level: 1 }).waitFor()
  })

  await step('側邊欄：樹的 ARIA', async () => {
    await page.reload()
    await page.getByRole('heading', { name: projectName, level: 1 }).waitFor()
    await openSidebar(page, run)
    await page.getByRole('tree', { name: tree }).waitFor()
    const stops = await page.locator('[role="tree"] [role="treeitem"][tabindex="0"]').count()
    const trees = await page.getByRole('tree').count()
    assert(stops === trees, `one tab stop per tree: ${stops} stops, ${trees} trees`)
    if (run.mobile) await shot(page, run, '04-drawer')
    await closeSidebar(page, run)
  })

  await step('建立文件、試算表，和文件底下的資料庫', async () => {
    for (const [kind, name] of [
      ['文件', n.doc],
      ['試算表', n.sheet],
    ] as const) {
      await page
        .getByRole('main')
        .getByRole('button', { name: /^在「.*」裡面新增$/ })
        .click()
      await page.getByRole('menuitem', { name: kind, exact: true }).click()
      const input = page.getByRole('main').getByRole('textbox', { name: '名稱' })
      await input.waitFor()
      await input.fill(name)
      await input.press('Enter')
      await page.getByRole('heading', { name, level: 1 }).waitFor()
      await page.getByRole('navigation', { name: '所在位置' }).getByRole('link', { name: projectName }).click()
      await page.getByRole('heading', { name: projectName, level: 1 }).waitFor()
    }
    await openSidebar(page, run)
    await rowMenu(page, run, n.doc)
    await page.getByRole('menuitem', { name: /裡面新增$/ }).click()
    await page.getByRole('menuitem', { name: '資料庫' }).click()
    // On a phone the drawer has gone, and the name is typed on the new page itself.
    const place = run.mobile ? page.getByRole('main') : page.getByRole('tree', { name: tree })
    const input = place.getByRole('textbox', { name: '名稱' })
    await input.waitFor()
    await input.fill(n.database)
    await input.press('Enter')
    assert(/\/n\/nd_/.test(page.url()), `what was just made is on screen: ${page.url()}`)
    await openSidebar(page, run)
    const db = await row(page, n.database)
    await settle(page)
    assert((await db.getAttribute('aria-level')) === '3', 'database was created under the document')
    await shot(page, run, '06-created')
  })

  const index = (list: string[], name: string) => list.findIndex((l) => l.endsWith(`:${name}`))

  await step('拖拉排序：試算表拖到文件上面', async () => {
    await openSidebar(page, run)
    const sheet = await row(page, n.sheet)
    const doc = await row(page, n.doc)
    await sheet.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await page.waitForTimeout(100)
    const to = await doc.boundingBox()
    assert(to, 'rows have boxes')
    await drag(page, context, run, sheet, to.y + to.height / 2 - 8, '07-dragging')
    await settle(page)
    const after = await labels(page, tree)
    assert(index(after, n.sheet) < index(after, n.doc), `sheet moved above the doc: ${after.join(', ')}`)
  })

  if (run.mobile) {
    await step('手機：每列只有一個夠大的「⋯」，沒有拖拉把手', async () => {
      await openSidebar(page, run)
      const rows = await page.getByRole('tree', { name: tree }).getByRole('treeitem').all()
      assert(rows.length >= 3, 'rows are listed')
      for (const r of rows) {
        const shown = await r.evaluate((el) =>
          [...el.querySelectorAll('button, .tree-grip')]
            .filter((b) => b.checkVisibility())
            .map((b) => {
              const box = b.getBoundingClientRect()
              return `${b.className}:${Math.round(box.width)}x${Math.round(box.height)}`
            }),
        )
        assert(shown.length === 1, `one visible control per row, got ${shown.join(' | ')}`)
        const [w, h] = (shown[0]?.split(':')[1] ?? '0x0').split('x').map(Number)
        assert((w ?? 0) >= 44 && (h ?? 0) >= 44, `touch target is 44px: ${shown[0]}`)
      }
      await shot(page, run, '08b-mobile-rows')
    })
  }

  await step('鍵盤排序：空白鍵拿起、下鍵、空白鍵放下', async () => {
    await openSidebar(page, run)
    const sheet = await row(page, n.sheet)
    const lifted = page.locator('[role="treeitem"][data-moving]').first()
    await sheet.focus()
    await page.keyboard.press('Space')
    await lifted.waitFor()
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(
      ([moved, other]) => {
        const names = [...document.querySelectorAll('[role="treeitem"]')].map((e) => e.getAttribute('aria-label'))
        const focused = document.activeElement?.getAttribute('aria-label')
        return focused === moved && names.indexOf(moved) > names.indexOf(other)
      },
      [n.sheet, n.doc] as const,
    )
    await page.keyboard.press('Space')
    await lifted.waitFor({ state: 'detached' })
    await settle(page)
    const after = await labels(page, tree)
    assert(index(after, n.sheet) > index(after, n.doc), `keyboard moved the sheet below the doc: ${after.join(', ')}`)
    await shot(page, run, '08-keyboard-moved')
  })

  await step('排序存到伺服器：重新整理後順序還在', async () => {
    await page.reload()
    await openSidebar(page, run)
    await row(page, n.database)
    const after = await labels(page, tree)
    assert(index(after, n.sheet) > index(after, n.doc), `order survived a reload: ${after.join(', ')}`)
    assert(
      after.some((l) => l === `3:${n.database}`),
      `database still under the doc: ${after.join(', ')}`,
    )
  })

  await step('專案排序：拖過展開的專案，上下都可以，重新整理後還在', async () => {
    const other = `搬去${tag}`
    const { id } = await call<{ id: string }>(page, 'projects.create', { name: other })
    const open = async () => {
      await page.reload()
      await openSidebar(page, run)
      await row(page, n.database)
      await row(page, other)
      await (await row(page, projectName)).evaluate((e) => e.scrollIntoView({ block: 'center' }))
      await page.waitForTimeout(100)
    }
    /** The two projects and what is in the first, in the order they show. */
    const these = async () => {
      const all = await labels(page, tree)
      const names = [projectName, n.doc, n.database, n.sheet, other]
      return all.filter((l) => names.some((name) => l.endsWith(`:${name}`))).map((l) => l.slice(2))
    }
    await open()
    const whole = (await these()).filter((name) => name !== other)
    const above = [other, ...whole]
    const below = [...whole, other]
    const is = async (wanted: string[], when: string) => {
      await settle(page)
      const now = await these()
      assert(JSON.stringify(now) === JSON.stringify(wanted), `${when}: ${now.join(', ')}`)
    }
    await is(below, 'a new project comes last')

    const rows = page.getByRole('tree', { name: tree }).getByRole('treeitem')
    const pages = rows.and(page.locator(':not([aria-level="1"])'))
    const boxOf = async (name: string) => {
      const box = await (await row(page, name)).boundingBox()
      assert(box, `${name} has a box`)
      return box
    }
    const seen = async (name: string, when: string) => {
      const inView = await (await row(page, name)).evaluate((e) => {
        const { top, bottom } = e.getBoundingClientRect()
        const list = e.closest('.sidebar-scroll')?.getBoundingClientRect()
        return !!list && top >= list.top - 1 && bottom <= list.bottom + 1
      })
      assert(inView, `${when}: ${name} is on the screen`)
    }
    assert((await pages.count()) > 1, 'several pages show above the held project')

    /**
     * Picks a project up and moves it one row past its neighbor, folded as it is by then. `towards` is
     * -1 for up and 1 for down.
     */
    const pass = async (name: string, towards: -1 | 1, picture: string, wanted: string[]) => {
      const start = await boxOf(name)
      const order = await these()
      const held = await pickUp(page, context, run, await row(page, name))
      await held.moveTo(held.y + towards * 8)
      await pages.first().waitFor({ state: 'detached' })
      const now = await boxOf(name)
      assert(Math.abs(now.y - start.y) <= 3, `the held row stays by the pointer: ${start.y} then ${now.y}`)
      assert((await rows.and(page.locator('[aria-expanded="true"]')).count()) === 0, 'every project shows folded')
      const projects = order.filter((l) => l === projectName || l === other)
      assert(JSON.stringify(await these()) === JSON.stringify(projects), `not moved yet: ${await these()}`)
      // Past the neighbor's middle, which is where it gives way.
      await held.moveTo(held.y + towards * (start.height + 4))
      await shot(page, run, picture)
      await held.drop()
      await is(wanted, `one row moved ${name}`)
      await seen(name, 'after the drop')
    }

    await pass(other, -1, '07b-dragging-project-up', above)
    await open()
    await is(above, 'the order survived a reload')

    await pass(other, 1, '07c-dragging-project-down', below)
    await open()
    await is(below, 'the order survived a reload')

    await pass(projectName, 1, '07d-dragging-open-project', above)
    await open()
    await is(above, 'its new place survived a reload')

    if (!run.mobile) {
      // Short enough that the list scrolls, so there is a scroll position to lose.
      await page.setViewportSize({ width: run.width, height: 314 })
      const list = page.locator('.sidebar-scroll')
      await list.evaluate((e) => {
        e.scrollTop = e.scrollHeight
      })
      const layout = async () => ({
        scrolled: await list.evaluate((e) => e.scrollTop),
        tops: await rows.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top)),
      })
      const before = await layout()
      assert(before.scrolled > 0, `the list is scrolled: ${before.scrolled}`)
      const held = await pickUp(page, context, run, await row(page, projectName))
      const box = await list.boundingBox()
      assert(box, 'the list has a box')
      await held.moveTo(box.y + 4)
      await pages.first().waitFor({ state: 'detached' })
      await page.waitForFunction((was) => document.querySelector('.sidebar-scroll')?.scrollTop !== was, before.scrolled)
      await page.keyboard.press('Escape')
      await held.drop()
      await is(above, 'Escape puts the order back')
      const after = await layout()
      assert(JSON.stringify(after) === JSON.stringify(before), `as it was: ${JSON.stringify([before, after])}`)
      await page.setViewportSize({ width: run.width, height: run.height })
    }

    if (!run.mobile) {
      const lifted = page.locator('[role="treeitem"][data-moving]').first()
      await (await row(page, projectName)).focus()
      await page.keyboard.press('Space')
      await lifted.waitFor()
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Space')
      await lifted.waitFor({ state: 'detached' })
      await is(below, 'moved by keyboard, with all that is in it')
      await open()
      await is(below, 'the keyboard move survived a reload')
    }

    await call(page, 'projects.retire', { projectId: id })
    await call(page, 'projects.delete', { projectId: id, name: other })
    await page.getByRole('treeitem', { name: other, exact: true }).waitFor({ state: 'detached' })
  })

  if (!run.mobile) {
    await step('不能放到最上層，樹不變', async () => {
      const before = await labels(page, tree)
      const sheet = await row(page, n.sheet)
      await sheet.focus()
      await page.keyboard.press('Space')
      await page.keyboard.press('Home')
      await page.keyboard.press('Space')
      await page.getByText('頁面要放在專案裡面。').or(page.getByText('還不能搬到別的專案。')).first().waitFor()
      await page.waitForTimeout(300)
      const after = await labels(page, tree)
      assert(JSON.stringify(after) === JSON.stringify(before), `rows unchanged: ${after.join(', ')}`)
    })
  }

  await step('鍵盤：聚焦但沒打開的節點，用 Shift+F10 打開它自己的選單', async () => {
    await openSidebar(page, run)
    const target = await row(page, n.sheet)
    const here = page.url()
    await target.focus()
    await page.keyboard.press('Shift+F10')
    const menu = page.getByRole('menu')
    await menu.waitFor()
    for (const item of ['打開', '改名', '換圖示', /裡面新增$/, '刪除'])
      await menu.getByRole('menuitem', { name: item }).waitFor()
    await menu.getByRole('menuitem', { name: '改名' }).click()
    const input = page.getByRole('tree', { name: tree }).getByRole('textbox', { name: '名稱' })
    await input.waitFor()
    assert(
      (await input.inputValue()) === n.sheet,
      `rename opened on the focused row, not the open page: ${await input.inputValue()}`,
    )
    assert(page.url() === here, 'the page did not change')
    await input.press('Escape')
    await input.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'treeitem')
  })

  await step('改名：輸入法組字時按 Enter 不會送出', async () => {
    await openSidebar(page, run)
    const db = await row(page, n.database)
    await db.focus()
    await page.keyboard.press('F2')
    const input = page.getByRole('tree', { name: tree }).getByRole('textbox', { name: '名稱' })
    await input.waitFor()
    await input.press('ControlOrMeta+A')
    await page.evaluate(() => {
      const w = window as unknown as { __imeEnters: boolean[] }
      w.__imeEnters = []
      document.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Enter' || e.keyCode === 229) w.__imeEnters.push(e.isComposing || e.keyCode === 229)
        },
        { capture: true },
      )
    })
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.imeSetComposition', { text: 'ㄐㄧㄚ', selectionStart: 3, selectionEnd: 3 })
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    const enters = await page.evaluate(() => (window as unknown as { __imeEnters: boolean[] }).__imeEnters)
    assert(enters.length > 0 && enters.every(Boolean), `Enter reached the page while composing: ${enters}`)
    assert(await input.isVisible(), 'rename field stays open after Enter during composition')
    await shot(page, run, '09-rename-ime')
    await cdp.send('Input.insertText', { text: '傢俱' })
    await page.waitForTimeout(50)
    assert((await input.inputValue()) === '傢俱', `composition committed: ${await input.inputValue()}`)
    await page.keyboard.type(tag)
    await page.keyboard.press('Enter')
    n.database = `傢俱${tag}`
    await row(page, n.database)
    await settle(page)
  })

  await step('CPU 慢的時候，從節點選單打開的東西能用，關閉後焦點回到「⋯」', async () => {
    const cdp = await context.newCDPSession(page)
    await openSidebar(page, run)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const opened = [
      ['換圖示', '選擇圖示'],
      ['匯出…', /^匯出/],
      ['修改紀錄', /修改紀錄/],
    ] as const
    for (const [item, title] of opened) {
      await rowMenu(page, run, n.doc)
      const menu = page.getByRole('menu')
      await menu.waitFor()
      // A menu pressed before its opening animation has drawn closes without one, and no layer changes hands.
      await page.waitForFunction(() => !document.querySelector('[role="menu"][data-starting-style]'))
      await atRest(menu)
      await page.getByRole('menuitem', { name: item, exact: true }).click()
      const dialog = page.getByRole('dialog', { name: title })
      await dialog.waitFor()
      await page.waitForFunction(() => !document.querySelector('.aina-menu'))
      const at = await dialog.evaluate((el) => ({
        inert: el.closest('[inert]') !== null,
        focused: el.contains(document.activeElement),
      }))
      assert(!at.inert && at.focused, `${item} can be used once the menu is gone: ${JSON.stringify(at)}`)
      if (item === '換圖示') {
        const search = dialog.getByRole('searchbox')
        await search.click()
        await page.keyboard.type('飛機')
        await dialog.getByRole('group', { name: '搜尋結果' }).waitFor()
      }
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      const back = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
      assert(back === `「${n.doc}」的更多動作`, `focus after ${item} is back on the row's menu button: ${back}`)
    }
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await cdp.detach()
  })

  await step('換圖示', async () => {
    await openSidebar(page, run)
    await rowMenu(page, run, n.doc)
    await page.getByRole('menuitem', { name: '換圖示' }).click()
    const picker = page.getByRole('dialog', { name: '選擇圖示' })
    const cells = picker.getByRole('option')
    await cells.first().waitFor()
    assert((await cells.count()) > 1500, `the whole set is offered: ${await cells.count()}`)
    await page.waitForTimeout(400)
    await shot(page, run, '10-icon-picker')
    await cells.first().focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    const moved = await page.evaluate(() => document.activeElement?.getAttribute('role'))
    assert(moved === 'option', `arrow keys move between icons, now on ${moved}`)
    await picker.getByRole('searchbox').fill('飛機')
    await picker.getByRole('group', { name: '搜尋結果' }).waitFor()
    await picker.getByRole('searchbox').press('Enter')
    await picker.waitFor({ state: 'hidden' })
    await settle(page)
    assert((await page.getByRole('menu').count()) === 0, 'the Enter that picked an icon did not open the menu again')
    const icon = (await row(page, n.doc)).locator('.tree-icon svg')
    assert(
      (await icon.getAttribute('data-icon')) === 'plane',
      `node icon changed: ${await icon.getAttribute('data-icon')}`,
    )
    const drawn = await icon.evaluate((svg) => (svg as SVGSVGElement).getBBox().width)
    assert(drawn > 10, `the icon is drawn, not only named: ${drawn}`)
    await shot(page, run, '10-icon')
  })

  await step('刪除後從通知復原，或在樹上按復原鍵', async () => {
    await openSidebar(page, run)
    const sheet = await row(page, n.sheet)
    await sheet.focus()
    await page.keyboard.press('Delete')
    await page.locator('.aina-toast').getByText(`已刪除「${n.sheet}」`).first().waitFor()
    assert(
      (await page.getByRole('treeitem', { name: n.sheet, exact: true }).count()) === 0,
      'deleted row left the tree',
    )
    await page.getByRole('button', { name: '復原', exact: true }).last().click()
    await page.locator('.aina-toast').getByText(`已復原「${n.sheet}」`).first().waitFor()
    await row(page, n.sheet)
    await shot(page, run, '11-restored')
    if (run.mobile) return
    await sheet.focus()
    await page.keyboard.press('Delete')
    await sheet.waitFor({ state: 'detached' })
    const at = await page.evaluate(() => document.activeElement?.getAttribute('role'))
    assert(at === 'treeitem', `the row beside it has the focus: ${at}`)
    await page.keyboard.press('ControlOrMeta+Z')
    await row(page, n.sheet)
  })

  await step('刪除正在看的節點：回到父節點，復原後回到它', async () => {
    const openNode = async (name: string) => {
      await openSidebar(page, run)
      await (await row(page, name)).click()
      await closeSidebar(page, run)
      await page.getByRole('heading', { name, level: 1 }).waitFor()
    }
    const deleteShown = async (name: string) => {
      await openSidebar(page, run)
      const r = await row(page, name)
      await r.focus()
      await page.keyboard.press('Delete')
      await page.locator('.aina-toast').getByText(`已刪除「${name}」`).first().waitFor()
      await closeSidebar(page, run)
    }
    await openNode(n.database)
    await deleteShown(n.database)
    await stayedOn(page, n.doc)
    assert(/\/n\/nd_/.test(page.url()), `moved to the parent node: ${page.url()}`)
    await page.getByRole('button', { name: '復原', exact: true }).last().click()
    await stayedOn(page, n.database)
    await openNode(n.doc)
    await deleteShown(n.doc)
    await stayedOn(page, projectName)
    assert(!/\/n\//.test(page.url()), `moved to the project page: ${page.url()}`)
    await page.getByRole('button', { name: '復原', exact: true }).last().click()
    await stayedOn(page, n.doc)
    await shot(page, run, '11b-restored-in-place')
  })

  await step('詳細資訊的「⋯」：在頁面上改名、在裡面新增、刪除它', async () => {
    await closeSidebar(page, run)
    assert(
      (await page
        .locator('.titlebar')
        .getByRole('button', { name: /動作|修改紀錄/ })
        .count()) === 0,
      'a clean title bar',
    )
    const home = page.url()
    const choose = async (item: string) => {
      if (!(await page.locator('#node-details').isVisible())) await openDetails(page)
      await page
        .locator('#node-details')
        .getByRole('button', { name: /的動作$/ })
        .click()
      assert(
        (await page.getByRole('menuitem', { name: /打開|換圖示/ }).count()) === 0,
        'nothing the page already offers',
      )
      await page.getByRole('menuitem', { name: item }).click()
    }
    const field = page.getByRole('main').getByRole('textbox', { name: '名稱' })
    const nameIt = async (name: string) => {
      await field.waitFor()
      await page.waitForTimeout(400)
      assert(await field.evaluate((e) => e === document.activeElement), 'the name has focus once the menu is gone')
      await field.fill(name)
      await field.press('Enter')
      await page.getByRole('heading', { name, level: 1 }).waitFor()
    }
    await choose('改名')
    await nameIt(`${n.doc}改`)
    await choose('改名')
    await nameIt(n.doc)
    await choose('新增')
    await page.getByRole('menuitem', { name: '文件' }).click()
    await nameIt(`附件${tag}`)
    assert(page.url() !== home, 'the new child is on screen')
    await choose('刪除')
    await page.locator('.aina-toast').getByText(`已刪除「附件${tag}」`).first().waitFor()
    await stayedOn(page, n.doc)
    if (!(await page.locator('#node-details').isVisible())) await openDetails(page)
    await shot(page, run, '12-details')
    if (run.mobile) await page.keyboard.press('Escape')
    else await page.getByRole('button', { name: '關閉詳細資訊' }).click()
    // openHistory uses the panel when it is there, and one still sliding away would count.
    await page.locator('#node-details').waitFor({ state: 'hidden' })
    await settle(page)
  })

  await step('建立還原點', async () => {
    await openRestorePoints(page, run, projectName)
    const panel = page.getByRole('dialog', { name: /^還原點/ })
    await panel.waitFor()
    await panel.getByLabel('還原點名稱').fill('改之前')
    await panel.getByRole('button', { name: '建立還原點' }).click()
    await panel.getByText('改之前', { exact: true }).waitFor()
    await page.waitForTimeout(300)
    await assertNothingCovered(page)
    await shot(page, run, '13-time-machine')
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
  })

  await step('再改幾個東西：改名、刪除', async () => {
    await openSidebar(page, run)
    await renameInTree(page, n.doc, `待辦${tag}`)
    await settle(page)
    const sheet = await row(page, n.sheet)
    await sheet.focus()
    await page.keyboard.press('Delete')
    await page.locator('.aina-toast').getByText(`已刪除「${n.sheet}」`).first().waitFor()
    await settle(page)
  })

  await step('看看還原點當時的樹，再倒回整個專案', async () => {
    await openRestorePoints(page, run, projectName)
    const panel = page.getByRole('dialog', { name: /^還原點/ })
    await panel.waitFor()
    const point = panel.getByRole('listitem').filter({ hasText: '改之前' })
    await point.getByRole('button', { name: /^看看當時/ }).click()
    const past = panel.getByRole('list', { name: /改之前/ })
    await past.waitFor()
    assert(await past.getByText(n.sheet, { exact: true }).isVisible(), 'past tree shows the sheet')
    assert(await past.getByText(n.doc, { exact: true }).isVisible(), 'past tree shows the old doc name')
    await panel.getByRole('button', { name: '回到還原點列表' }).click()
    await point.getByRole('button', { name: /^倒回到這裡/ }).click()
    const confirm = page.getByRole('alertdialog')
    await confirm.waitFor()
    assert(await confirm.getByText('倒回之前會自動建立一個還原點').isVisible(), 'confirm says it can be undone')
    const focused = await page.evaluate(() => document.activeElement?.textContent)
    assert(focused === '取消', `safe action has focus, got ${focused}`)
    await page.waitForTimeout(250)
    await shot(page, run, '14-rewind-confirm')
    await confirm.getByRole('button', { name: '倒回', exact: true }).click()
    await page
      .getByText(/^已倒回/)
      .first()
      .waitFor()
    await panel.getByText('倒回前自動建立').first().waitFor()
    await page.keyboard.press('Escape')
    await openSidebar(page, run)
    await row(page, n.sheet)
    await row(page, n.doc)
    await shot(page, run, '15-rewound')
  })

  await step('倒回可以復原', async () => {
    await page.locator('.aina-toast', { hasText: '已倒回' }).getByRole('button', { name: '復原' }).click()
    await page.getByText('已回到倒回之前').first().waitFor()
    await openSidebar(page, run)
    await row(page, `待辦${tag}`)
    assert(
      (await page.getByRole('treeitem', { name: n.sheet, exact: true }).count()) === 0,
      'undoing the rewind removed the sheet again',
    )
    n.doc = `待辦${tag}`
  })

  await step('撤銷整組前先列出，再撤銷一筆修改', async () => {
    await openSidebar(page, run)
    await (await row(page, projectName)).click()
    await closeSidebar(page, run)
    await page.getByRole('heading', { name: projectName, level: 1 }).waitFor()
    assert(
      (await page
        .getByRole('main')
        .getByText(/修改紀錄|還原點/)
        .count()) === 0,
      'the project page shows its content, not its history',
    )
    await openHistory(page)
    const changes = page.getByRole('region', { name: '修改紀錄' })
    const group = changes.getByRole('button', { name: /^撤銷這一組/ }).first()
    await group.waitFor()
    await group.click()
    const dialog = page.getByRole('alertdialog', { name: '撤銷這一組修改？' })
    await dialog.waitFor()
    await dialog.locator('.undo-preview li').first().waitFor()
    const listed = await dialog.locator('.undo-preview li').count()
    assert(listed > 1, `group lists its changes before undoing: ${listed}`)
    const wideNote = await dialog.getByRole('note').innerText()
    assert(
      wideNote.includes('範圍很大') && wideNote.includes(`${listed} 筆`),
      `a large group is called out: ${wideNote}`,
    )
    assert(
      (await dialog.getByText(`這一組有 ${listed} 筆修改`).count()) === 1,
      `the dialog counts the changes the server listed: ${listed}`,
    )
    await dialog.getByRole('button', { name: `撤銷這 ${listed} 筆` }).waitFor()
    const numbers = await dialog.locator('.undo-index').evaluateAll((els) =>
      els.map((e) => {
        const r = document.createRange()
        r.selectNodeContents(e)
        return {
          text: e.textContent ?? '',
          width: r.getBoundingClientRect().width,
          size: parseFloat(getComputedStyle(e).fontSize),
        }
      }),
    )
    assert(numbers.length === listed, `every listed change has a number: ${numbers.length} of ${listed}`)
    assert(
      numbers.every((x, i) => x.text === String(i + 1)),
      `numbers run 1 to ${listed} in half-width digits: ${numbers.map((x) => x.text).join(',')}`,
    )
    const wide = numbers.filter((x) => x.width > x.size * 0.75 * x.text.length)
    assert(wide.length === 0, `digits are half-width: ${wide.map((x) => `${x.text}:${x.width}`).join(', ')}`)
    const fullWidth = await page.evaluate(() => /[０-９]/.test(document.body.textContent ?? ''))
    assert(!fullWidth, 'no full-width digits anywhere on the page')
    await page.waitForTimeout(300)
    await assertNothingCovered(page)
    // What it shows is right of the sidebar; with it, the picture is over the limit for docs.
    const x = run.mobile ? 0 : 265
    await shot(page, run, '16-group-undo', { x, y: 0, width: run.width - x, height: run.height })
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'hidden' })
    const latest = changes.locator('.change').first()
    assert((await latest.textContent())?.includes(`刪除「${n.sheet}」`), `latest change is the delete`)
    await latest.getByRole('button', { name: /^撤銷：/ }).click()
    await page.getByText('已撤銷', { exact: true }).first().waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: /修改紀錄/ }).waitFor({ state: 'hidden' })
    await openSidebar(page, run)
    await row(page, n.sheet)
  })

  await step('命令面板搜尋並跳到節點', async () => {
    await closeSidebar(page, run)
    if (run.mobile) {
      await openSidebar(page, run)
      await page.getByRole('button', { name: '搜尋', exact: true }).click()
    } else {
      await page.keyboard.press('ControlOrMeta+K')
    }
    const input = page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' })
    await input.waitFor()
    await input.fill(n.database)
    const hit = page.getByRole('option', { name: n.database }).first()
    await hit.waitFor()
    await page.waitForTimeout(150)
    await shot(page, run, '17-palette')
    await input.press('Enter')
    await page.getByRole('heading', { name: n.database, level: 1 }).waitFor()
    assert(/\/n\/nd_/.test(page.url()), `navigated to the node: ${page.url()}`)
  })

  await step('重新整理後狀態還在', async () => {
    await page.reload()
    await page.getByRole('heading', { name: n.database, level: 1 }).waitFor()
    await openSidebar(page, run)
    const after = await labels(page, tree)
    for (const name of [n.doc, n.sheet, n.database]) assert(index(after, name) >= 0, `${name} in the tree after reload`)
    await closeSidebar(page, run)
    await page.waitForTimeout(250)
    await shot(page, run, '18-node')
  })

  await step('搜尋結果的圖示不用等那個專案的樹先載入', async () => {
    const { id: elsewhere } = await call<{ id: string }>(page, 'projects.create', { name: `別處${tag}` })
    await page.goto(`${BASE}/p/${elsewhere}`)
    await page.getByRole('heading', { name: `別處${tag}`, level: 1 }).waitFor()
    await page.evaluate(() => localStorage.setItem('aina-expanded', '[]'))
    await page.reload()
    await page.getByRole('heading', { level: 1 }).first().waitFor()
    assert((await page.getByRole('treeitem', { name: n.database, exact: true }).count()) === 0, 'tree not loaded')
    if (run.mobile) {
      await openSidebar(page, run)
      await page.getByRole('button', { name: '搜尋', exact: true }).click()
    } else {
      await page.keyboard.press('ControlOrMeta+K')
    }
    const input = page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' })
    await input.fill(n.database)
    const hit = page.getByRole('option', { name: n.database }).first()
    await hit.waitFor()
    await hit.locator('.node-glyph[data-kind="database"]').waitFor({ timeout: 5000 })
    await input.press('Enter')
    await page.getByRole('heading', { name: n.database, level: 1 }).waitFor()
  })

  await step('圖示沒有半透明', async () => {
    await openSidebar(page, run)
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
  })

  await step('設定視窗：切換分類、網址、返回鍵、重新整理、關閉後回到原本的頁面', async () => {
    const under = page.url()
    const h1 = (await page.getByRole('heading', { level: 1 }).first().textContent()) ?? ''
    await openSidebar(page, run)
    await openSettings(page, '登入裝置')
    const dialog = settingsDialog(page)
    await dialog.getByText('這個瀏覽器').waitFor()
    assert(page.url().endsWith('/settings/devices'), page.url())
    await page.waitForTimeout(250)
    await shot(page, run, '19-devices')
    for (const section of [
      '登入方式',
      'AI 夥伴',
      '密碼管理器',
      '帳號和邀請',
      '登入和 SSO',
      '網址和代理',
      '檔案',
      '瀏覽器',
      '終端機',
      '內網和 DNS',
      '紀錄和其他',
      '個人資料',
    ] as const) {
      await openSettings(page, section)
      await dialog.getByText('讀取中…').first().waitFor({ state: 'detached' })
      await page.waitForTimeout(150)
      const wide = await dialog.locator('.settings-body').evaluate((e) => e.scrollWidth - e.clientWidth)
      assert(wide <= 0, `${section} is ${wide}px too wide`)
      const bad = await checkIconsOpaque(page)
      assert(bad.length === 0, bad.join('; '))
      await shot(page, run, `20-settings-${section}`)
    }
    // A phone shows the sections or one of them, so there the focus goes along to the page.
    const focused = run.mobile ? dialog.getByRole('heading', { level: 2 }) : dialog.locator('[aria-current="page"]')
    assert(await focused.evaluate((e) => e === document.activeElement), 'focus stays')
    await page.reload()
    await dialog.getByLabel('顯示名稱').waitFor()
    await page.goBack()
    if (run.mobile) {
      await dialog.getByRole('navigation').waitFor()
      await page.goBack()
    }
    await dialog.waitFor({ state: 'hidden' })
    assert(page.url() === under, `back to ${under}, not ${page.url()}`)
    await page.getByRole('heading', { name: h1, level: 1 }).waitFor()
    await page.goForward()
    await dialog.waitFor()
    await closeSettings(page)
    assert(page.url() === under, `closed to ${under}, not ${page.url()}`)
    await page.goto(new URL('/settings/login', under).href)
    await dialog.getByRole('heading', { name: 'Passkey' }).waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert(/\/p\//.test(page.url()), `a page under a dialog opened from its address: ${page.url()}`)
  })

  await step('登出後回到登入頁', async () => {
    await openSidebar(page, run)
    await page.getByRole('button', { name: /^帳號選單/ }).click()
    await page.getByRole('menuitem', { name: '登出' }).click()
    // She came in by a link and has no way to log in, so she is asked first.
    await page.getByRole('alertdialog', { name: '登出後就回不來了' }).getByRole('button', { name: '仍要登出' }).click()
    await page.getByRole('heading', { name: '登入 Aina' }).waitFor()
    await page.reload()
    await page.getByRole('heading', { name: '登入 Aina' }).waitFor()
  })
}

/**
 * People who just joined, at every width and scheme. One waits on the empty home until someone adds
 * them to a project; the other makes the first project. `host` is signed in as the administrator.
 */
async function newcomerFlow(browser: Browser, run: Run, host: Page, step: Step, consoleErrors: string[]) {
  const suffix = run.name.replace('-', '')
  const join = async (page: Page, username: string, displayName: string) => {
    const { path } = await call<{ path: string }>(host, 'admin.create_invite', { username, isAdmin: false })
    await page.goto(`${BASE}${path}`)
    await page.locator('input[name="displayName"]').fill(displayName)
    await page.locator('input[name="password"]').fill('verify-only-password-1')
    await page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(page)
    await page.getByRole('heading', { name: '還沒有專案', level: 1 }).waitFor()
  }
  const guest = await newContext(browser, run)
  const maker = await newContext(browser, run)
  try {
    await step('全新帳號沒有專案：首頁、搜尋和側邊欄都說得出下一步', async () => {
      const { page } = maker
      await join(page, `maker${suffix}`, '小新')
      assert(new URL(page.url()).pathname === '/', `home stays home: ${page.url()}`)
      await page.waitForTimeout(250)
      await shot(page, run, '40-no-projects')
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert(wide <= 0, `the page is ${wide}px too wide`)
      const bad = await checkIconsOpaque(page)
      assert(bad.length === 0, bad.join('; '))

      await openSidebar(page, run)
      const nav = page.getByRole('navigation', { name: '側邊欄' })
      await nav.getByText('還沒有專案。').waitFor()
      assert((await nav.getByText('與我共用').count()) === 0, 'nothing about what nobody shares')
      assert((await page.getByRole('tree').count()) === 0, 'no empty tree')
      await shot(page, run, '41-no-projects-sidebar')
      await nav.getByRole('button', { name: '搜尋', exact: true }).click()
      const input = page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' })
      await page.getByRole('option', { name: '新增專案' }).waitFor()
      await input.fill('京都飯店')
      await page.getByRole('status').getByText('找不到「京都飯店」。').waitFor()
      await input.fill('')
      await input.press('Escape')
      await input.waitFor({ state: 'detached' })
      await closeSidebar(page, run)
    })

    await step('全新帳號按主要按鈕建立第一個專案', async () => {
      const { page } = maker
      await page.getByRole('main').getByRole('button', { name: '建立第一個專案' }).click()
      const name = page.getByRole('dialog', { name: '新增專案' }).getByLabel('專案名稱')
      await name.fill('日記')
      await name.press('Enter')
      await page.getByRole('heading', { name: '日記', level: 1 }).waitFor()
      await page.goto(BASE)
      await page.getByRole('heading', { name: '日記', level: 1 }).waitFor()
      const { projects } = await call<{ projects: { id: string }[] }>(page, 'projects.list', {})
      await call(page, 'projects.retire', { projectId: projects[0]?.id })
      await page.goto(BASE)
      await page.getByRole('heading', { name: '沒有使用中的專案', level: 1 }).waitFor()
      await shot(page, run, '42-only-archived')
    })

    await step('被加進專案的人不用建立，也不用重新整理，直接看到那個專案', async () => {
      const { page } = guest
      const name = `共用${tagOf(run)}`
      await join(page, `guest${suffix}`, '小客')
      const { id } = await call<{ id: string }>(host, 'projects.create', { name })
      await call(host, 'members.add', { projectId: id, username: `guest${suffix}`, role: 'use' })
      await page.getByRole('heading', { name, level: 1 }).waitFor()
      assert(page.url().endsWith(`/p/${id}`), `opened the shared project: ${page.url()}`)
      await page.goto(BASE)
      await page.getByRole('heading', { name, level: 1 }).waitFor()
      await page.waitForTimeout(400)
      await shot(page, run, '43-shared-with-me')
    })

    await step('已經有專案的人：被加進另一個、改成只能檢視、被移出，都不用重新整理', async () => {
      const { page } = guest
      const name = `後來${tagOf(run)}`
      const { id: projectId } = await call<{ id: string }>(host, 'projects.create', { name })
      const { basis } = await call<{ basis: number }>(host, 'projects.get', { projectId })
      const doc = { projectId, basis, parentId: null, kind: 'doc', title: '行程' }
      const { id: nodeId } = await call<{ id: string }>(host, 'tree.create_node', doc)
      await call(host, 'members.add', { projectId, username: `guest${suffix}`, role: 'use' })
      await page.locator('.aina-toast-title', { hasText: `把你加進了「${name}」` }).waitFor()
      await openSidebar(page, run)
      const inTree = page.getByRole('treeitem', { name, exact: true })
      await inTree.waitFor()
      await closeSidebar(page, run)

      await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
      await page.locator('.bn-editor[contenteditable="true"]').waitFor()
      type People = { members: { userId: string; username: string }[] }
      const { members } = await call<People>(host, 'members.list', { projectId })
      const userId = members.find((m) => m.username === `guest${suffix}`)?.userId
      await call(host, 'members.set_role', { projectId, userId, role: 'view' })
      await page.getByText('你只能檢視這份文件。').waitFor()

      await page.goto(`${BASE}/p/${projectId}`)
      await page.getByRole('heading', { name, level: 1 }).waitFor()
      // What its pages look like is still being read, and a read that comes after the removal is refused.
      await page.waitForLoadState('networkidle')
      await call(host, 'members.remove', { projectId, userId })
      await page.getByRole('heading', { name: '找不到這個頁面' }).waitFor()
      await page.locator('.aina-toast', { hasText: name }).waitFor({ state: 'detached' })
      await openSidebar(page, run)
      assert((await inTree.count()) === 0, 'gone from the sidebar')
      await closeSidebar(page, run)
    })
  } finally {
    consoleErrors.push(...guest.consoleErrors, ...maker.consoleErrors)
    await guest.context.close()
    await maker.context.close()
  }
}

async function conflictFlow(browser: Browser, dataDir: string, step: Step, consoleErrors: string[]) {
  const run = RUNS[0]
  assert(run, 'desktop run')
  const a = await newContext(browser, run)
  const b = await newContext(browser, run)
  try {
    await step('兩個瀏覽器：一邊正在打名字時另一邊先改名，送出會看到衝突說明', async () => {
      for (const s of [a, b]) {
        await s.page.goto(loginLink(dataDir))
        await openLoginLink(s.page)
        await s.page.waitForURL(/\/p\/prj_/)
      }
      for (const s of [a, b]) {
        await s.page.goto(BASE)
        await s.page.getByRole('treeitem', { name: '搬家D亮', exact: true }).first().click()
        await row(s.page, '待辦D亮')
      }
      const r = await row(b.page, '待辦D亮')
      await r.focus()
      await b.page.keyboard.press('F2')
      const input = b.page.getByRole('navigation', { name: '側邊欄' }).getByRole('textbox', { name: '名稱' })
      await input.waitFor()
      // The tree follows others by itself, except under a name being typed.
      await renameInTree(a.page, '待辦D亮', 'A 改的名字')
      await settle(a.page)
      await input.fill('B 改的名字')
      await input.press('Enter')
      await b.page.getByText('別人剛改過').waitFor()
      await b.page.getByText(/小安剛改過這裡/).waitFor()
      await b.page.waitForTimeout(400)
      await shot(b.page, run, '30-conflict')
      await row(b.page, 'A 改的名字')
      assert((await b.page.getByRole('treeitem', { name: 'B 改的名字' }).count()) === 0, 'the stale write did not land')
    })
  } finally {
    consoleErrors.push(...a.consoleErrors, ...b.consoleErrors)
    await a.context.close()
    await b.context.close()
  }
}

/**
 * Notifications show three at a time, and each must come forward and leave the page, closed or timed
 * out. The page clock is faked and paused, so timers move only when the step moves them: a hidden or
 * unfocused headless page cannot stall the check, and nothing waits out a real five seconds.
 */
async function notificationFlow(browser: Browser, dataDir: string, step: Step, consoleErrors: string[]) {
  const run = RUNS[0]
  assert(run, 'desktop run')
  const s = await newContext(browser, run)
  const { page } = s
  const names = ['通知一', '通知二', '通知三', '通知四']
  const shown = () => page.locator('.aina-toast:not([data-ending-style]) .aina-toast-title').allTextContents()
  const away = () => page.mouse.move(run.width - 5, run.height - 5)
  try {
    await step('通知一次最多三則：關閉的那則離開畫面，排隊的下一則輪到', async () => {
      await page.clock.install()
      await page.goto(loginLink(dataDir))
      await openLoginLink(page)
      await page.waitForURL(/\/p\/prj_/)
      await page.bringToFront()
      for (const name of names) {
        await page.getByRole('button', { name: '新增專案' }).click()
        const dialog = page.getByRole('dialog', { name: '新增專案' })
        await dialog.getByLabel('專案名稱').fill(name)
        await dialog.getByLabel('專案名稱').press('Enter')
        await page.getByRole('heading', { name, level: 1 }).waitFor()
        await dialog.waitFor({ state: 'detached' })
        await page
          .locator('.titlebar')
          .getByRole('button', { name: /的動作$/ })
          .click()
        await page.getByRole('menuitem', { name: '專案設定…' }).click()
        const settings = page.getByRole('dialog', { name: `「${name}」的設定` })
        await settings.getByRole('button', { name: '封存專案' }).click()
        await settings.getByRole('button', { name: '取消封存' }).waitFor()
        await settings.getByRole('button', { name: '關閉設定' }).click()
        await settings.waitFor({ state: 'detached' })
        await page.locator('.aina-toast').getByText(`已封存「${name}」`).waitFor()
      }
      await away()
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
      const read = async () => (await shown()).map((t) => t.slice(6, 7)).join('')
      assert((await read()) === '四三二', `the newest three show: ${await shown()}`)

      const front = page.locator('.aina-toast').filter({ hasText: '已封存「通知四」' })
      await front.getByRole('button', { name: '關閉通知' }).click()
      await page.clock.runFor(1000)
      assert((await front.count()) === 0, 'the closed notification left the page')
      assert((await read()) === '三二一', `the next one came forward: ${await shown()}`)
    })

    await step('通知時間到自己離開：游標停在上面時等待，移開後每一則都離開', async () => {
      await page.locator('.aina-toast').first().hover()
      await page.clock.runFor(20000)
      assert((await shown()).length === 3, `held under the pointer: ${await shown()}`)
      await away()
      await page.clock.runFor(9000)
      // The first admin came in by a link: that they cannot come back without a password is said last, for longer.
      assert(!(await shown()).some((s) => s.includes('已封存')), `the three timed out: ${await shown()}`)
      await page.clock.runFor(13_000)
      const left = await page.locator('.aina-toast').count()
      assert(left === 0, `every notification timed out and left the page: ${left} still there`)
    })
  } finally {
    consoleErrors.push(...s.consoleErrors)
    await s.context.close()
  }
}

/** Each run in a program of its own, with its own server and browser, all at the same time. */
async function runAll(names: readonly string[]): Promise<boolean> {
  const codes = await Promise.all(
    names.map(async (name, i) => {
      const proc = Bun.spawn(['bun', import.meta.path], {
        env: { ...process.env, VERIFY_ONLY: name, VERIFY_PORT: String(PORT + i) },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const said = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
      console.log(said.join('').trim())
      return proc.exited
    }),
  )
  return codes.every((code) => code === 0)
}

/** Copies the chosen pictures, and says whether all of them are there and small enough. */
function publish(): boolean {
  let fine = true
  mkdirSync(ASSETS, { recursive: true })
  for (const [from, to] of Object.entries(PUBLISH)) {
    const src = join(OUT, `${from}.png`)
    try {
      statSync(src)
    } catch {
      console.log(`  ASSET missing ${from}.png`)
      fine = false
      continue
    }
    const dest = join(ASSETS, `${to}.png`)
    copyFileSync(src, dest)
    const kb = statSync(dest).size / 1024
    if (kb > 200) {
      console.log(`  ASSET ${to}.png is ${kb.toFixed(0)} KB, over the 200 KB limit`)
      fine = false
    }
  }
  return fine
}

const names = process.env.VERIFY_ONLY?.split(',') ?? RUNS.map((r) => r.name)
if (names.length > 1) {
  const passed = await runAll(names)
  process.exit(passed && (process.env.VERIFY_ONLY || publish()) ? 0 : 1)
}
const run = RUNS.find((r) => r.name === names[0])
assert(run, `no such run: ${names[0]}`)

const dataDir = mkdtempSync(join(tmpdir(), 'aina-verify-'))
const server = startServer(dataDir)
let failed = false
// The other runs and scripts keep theirs in folders beside this one, and may be running.
rmSync(join(OUT, run.name), { recursive: true, force: true })
mkdirSync(join(OUT, run.name), { recursive: true })
try {
  const setup = await server.setupLink
  const browser = await chromium.launch()
  const results: RunResult[] = []
  const report = (result: RunResult) => {
    results.push(result)
    const okCount = result.steps.filter((s) => s.ok).length
    console.log(
      `\n${result.run}: ${okCount}/${result.steps.length} steps, ${result.consoleErrors.length} console errors, ${result.expectedHttp} expected 401/409 responses`,
    )
    for (const s of result.steps)
      console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
    for (const e of result.consoleErrors) console.log(`  CONSOLE ${e}`)
    if (okCount !== result.steps.length || result.consoleErrors.length) failed = true
  }
  const stepper = (steps: StepResult[], onFail: () => Promise<void>) => {
    let broken = false
    return async (name: string, fn: () => Promise<void>) => {
      if (broken) {
        steps.push({ step: name, ok: false, detail: 'skipped after an earlier failure' })
        return
      }
      try {
        await fn()
        steps.push({ step: name, ok: true })
      } catch (e) {
        broken = true
        steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 300) })
        await onFail().catch(() => {})
      }
    }
  }

  const host = (await newContext(browser, { ...(RUNS[0] as Run), name: 'host' })).page
  const s = await newContext(browser, run)
  const steps: StepResult[] = []
  await flow(
    s.page,
    s.context,
    run,
    stepper(steps, () => shot(s.page, run, 'xx-failed')),
    setup,
  )
  await s.context.close()
  report({ run: run.name, steps, consoleErrors: s.consoleErrors, expectedHttp: s.expectedHttp() })

  await host.goto(loginLink(dataDir))
  await openLoginLink(host)
  await host.waitForURL(/\/p\/prj_/)
  const newcomerSteps: StepResult[] = []
  const newcomerErrors: string[] = []
  await newcomerFlow(
    browser,
    run,
    host,
    stepper(newcomerSteps, async () => {}),
    newcomerErrors,
  )
  report({ run: `newcomers-${run.name}`, steps: newcomerSteps, consoleErrors: newcomerErrors, expectedHttp: 0 })

  // Neither depends on the screen or the colors, so one of the runs does them for all.
  if (run === RUNS[0]) {
    const conflictSteps: StepResult[] = []
    const conflictErrors: string[] = []
    await conflictFlow(
      browser,
      dataDir,
      stepper(conflictSteps, async () => {}),
      conflictErrors,
    )
    report({ run: 'two-browsers', steps: conflictSteps, consoleErrors: conflictErrors, expectedHttp: 0 })

    const notificationSteps: StepResult[] = []
    const notificationErrors: string[] = []
    await notificationFlow(
      browser,
      dataDir,
      stepper(notificationSteps, async () => {}),
      notificationErrors,
    )
    report({ run: 'notifications', steps: notificationSteps, consoleErrors: notificationErrors, expectedHttp: 0 })
  }

  await browser.close()
  writeFileSync(join(OUT, run.name, 'report.json'), JSON.stringify(results, null, 2))
} finally {
  server.proc.kill()
  rmSync(dataDir, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
