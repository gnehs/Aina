/**
 * Drives the built web app against a real server in headless Chromium: a fresh data folder, the
 * first-admin link from the startup log, then the whole first-use flow at desktop and phone widths,
 * light and dark, people who are new and have no project or are added to one, a two-browser version
 * conflict, and notifications taking turns and leaving.
 * Screenshots go to web/out/<run>/; the chosen ones are copied to docs/decisions/assets/web-shell-*.png.
 * Exits non-zero on any failed step or unexpected console error.
 *
 * The four runs go at the same time, on VERIFY_PORT and the three after it, each a program with a server and a
 * browser of its own. In each, the parts of the flow go at the same time as well: a person of its own for every
 * part, whose project is made for it as the part before would have left it.
 * `VERIFY_ONLY=desktop-light,mobile-dark` runs just those and copies no pictures.
 *
 *   bun run --cwd web verify     build, then check
 */
import { join } from 'node:path'
import type { BrowserContext, Locator, Page, Request } from 'playwright'
import {
  assert,
  atRest,
  call,
  calm,
  checkIconsOpaque,
  createScript,
  removeSamples,
  startWorkspace,
  takeInvite,
  type Viewer,
  withoutSamples,
} from './harness'
import { closeSettings, openSettings, settingsDialog } from './settings'

const REPO = new URL('../..', import.meta.url).pathname
const PORT = Number(process.env.VERIFY_PORT ?? 3917)
const USERNAME = 'ann'
const PASSWORD = 'verify-only-password-1'

type Run = { name: string; width: number; height: number; scheme: 'light' | 'dark'; mobile: boolean }
const RUNS: Run[] = [
  { name: 'desktop-light', width: 1280, height: 800, scheme: 'light', mobile: false },
  { name: 'desktop-dark', width: 1280, height: 800, scheme: 'dark', mobile: false },
  { name: 'mobile-light', width: 390, height: 844, scheme: 'light', mobile: true },
  { name: 'mobile-dark', width: 390, height: 844, scheme: 'dark', mobile: true },
]

/** By run, `<shot>` → asset name under docs/decisions/assets/. */
const PUBLISH: Record<string, Record<string, string>> = {
  'desktop-light': {
    '01-login': 'web-shell-login',
    '40-no-projects': 'web-shell-no-projects',
    '05-new-project': 'web-shell-new-project',
    '07-dragging': 'web-shell-drag',
    '09-rename-ime': 'web-shell-rename-ime',
    '13-time-machine': 'web-shell-time-machine',
    '17-palette': 'web-shell-command-palette',
    '20-settings-帳號和邀請': 'web-shell-settings',
    '30-conflict': 'web-shell-conflict',
    '16-group-undo': 'web-polish-group-undo',
    '11b-restored-in-place': 'web-polish-restored-in-place',
  },
  'mobile-dark': {
    '40-no-projects': 'web-shell-mobile-no-projects-dark',
    '20-settings-登入方式': 'web-shell-settings-mobile-dark',
    '18-node': 'web-shell-mobile-node-dark',
  },
  'desktop-dark': {
    '14-rewind-confirm': 'web-shell-rewind-confirm-dark',
    '18-node': 'web-shell-node-dark',
    '13-time-machine': 'web-polish-time-machine-toast',
  },
  'mobile-light': {
    '04-drawer': 'web-shell-mobile-drawer',
    '13-time-machine': 'web-shell-mobile-time-machine',
    '16-group-undo': 'web-polish-mobile-group-undo',
    '08b-mobile-rows': 'web-polish-mobile-rows',
  },
}

/** Each run in a program of its own, all at the same time. */
if (!process.env.VERIFY_RUN) {
  const names = process.env.VERIFY_ONLY?.split(',') ?? RUNS.map((r) => r.name)
  const codes = await Promise.all(
    names.map(async (name, i) => {
      const proc = Bun.spawn(['bun', import.meta.path], {
        env: { ...process.env, VERIFY_RUN: name, VERIFY_PORT: String(PORT + i) },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const said = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
      console.log(`${said.join('').trim()}\n`)
      return proc.exited
    }),
  )
  process.exit(codes.every((code) => code === 0) ? 0 : 1)
}

const found = RUNS.find((r) => r.name === process.env.VERIFY_RUN)
assert(found, `no such run: ${process.env.VERIFY_RUN}`)
const run = found

const script = createScript({
  name: run.name,
  // Statuses the app gets on purpose (no login yet, a refused stale write). Chromium logs each one.
  expected: /Failed to load resource: the server responded with a status of (401|409)/,
  pictures: process.env.VERIFY_ONLY ? {} : (PUBLISH[run.name] ?? {}),
})
const { base: BASE, setup, browser, dataDir } = await startWorkspace(PORT)

/** What tells one run's names from another's. */
const tag = `${run.mobile ? 'M' : 'D'}${run.scheme === 'dark' ? '暗' : '亮'}`
const tree = '我的專案'
const projectName = `搬家${tag}`

type State = Awaited<ReturnType<BrowserContext['storageState']>>
/** What each page is still reading of what is in a project, or of the program that reads it. */
const asked = new WeakMap<Page, Set<Request>>()
async function open(state?: State) {
  const viewer = await script.open(browser, {
    mobile: run.mobile,
    dark: run.scheme === 'dark',
    state,
    screen: { viewport: { width: run.width, height: run.height } },
  })
  const waiting = new Set<Request>()
  viewer.page.on('request', (r) => {
    if (/\/(assets|p)\/|\/actions\/(doc|database|apps|files|projects\.get)\b/.test(r.url())) waiting.add(r)
  })
  viewer.page.on('requestfinished', (r) => waiting.delete(r))
  viewer.page.on('requestfailed', (r) => waiting.delete(r))
  asked.set(viewer.page, waiting)
  return viewer
}
const shot = script.shot

type Invite = { username: string; link: string }
type Part = Viewer & { step: (name: string, fn: () => Promise<void>) => Promise<void> }
/** A row of steps, all in front of one page unless they open another. */
function part(viewer: Viewer): Part {
  const step = script.track()
  return { ...viewer, step: (name, fn) => step(viewer.page, name, fn) }
}

async function loginLink(username: string): Promise<string> {
  const proc = Bun.spawn(['bun', 'run', '--cwd', 'server', 'login-link', username], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: dataDir, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const said = (await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])).join('')
  const m = said.match(/https?:\/\/\S+\/auth\/login\/\S+/)
  assert(m, `login-link printed no link: ${said}`)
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

/**
 * Until the page has read what it shows, for before that is deleted or closed to it: a read that comes after is
 * refused, and the browser reports that as an error.
 */
async function hasRead(page: Page) {
  const until = Date.now() + 30_000
  for (let quiet = 0; quiet < 3; quiet = asked.get(page)?.size ? 0 : quiet + 1) {
    assert(Date.now() < until, `still reading: ${[...(asked.get(page) ?? [])].map((r) => r.url()).join(', ')}`)
    await page.waitForTimeout(50)
  }
}

async function settle(page: Page) {
  await page.waitForTimeout(150)
  await page.waitForFunction(() => !document.querySelector('[data-pending]'))
}

async function openSidebar(page: Page) {
  if (!run.mobile) return
  await page.waitForTimeout(100)
  await page.waitForFunction(
    () => !document.querySelector('.nav-drawer[data-ending-style], .nav-drawer[data-starting-style]'),
  )
  if (await page.getByRole('button', { name: '關閉側邊欄' }).isVisible()) return
  await page.getByRole('button', { name: '打開側邊欄' }).click()
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
  await calm(page, 450)
}

async function closeSidebar(page: Page) {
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
async function openRestorePoints(page: Page, project: string) {
  await openSidebar(page)
  await (await row(page, project)).click()
  await closeSidebar(page)
  await page.getByRole('heading', { name: project, level: 1 }).waitFor()
  await openHistory(page)
  await page.getByRole('button', { name: '還原點', exact: true }).click()
}
async function openDetails(page: Page) {
  await page.locator('.titlebar').getByRole('button', { name: '詳細資訊' }).click()
  // On a phone it slides up, and a press meanwhile is only tried again half a second later.
  await atRest(page.locator('#node-details'))
}

async function rowMenu(page: Page, name: string) {
  const r = await row(page, name)
  if (!run.mobile) await r.hover()
  await r.locator('button[aria-label$="的更多動作"]').click()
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

/** Picks a row up where its name is: with the mouse, or on touch by holding it. */
async function pickUp(page: Page, context: BrowserContext, source: Locator) {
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
async function drag(page: Page, context: BrowserContext, source: Locator, toY: number, picture: string) {
  const held = await pickUp(page, context, source)
  await held.moveTo(toY)
  await shot(page, picture)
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

const enter = (page: Page, { username, link }: Invite, displayName: string) =>
  takeInvite(page, link, { username, displayName, password: PASSWORD })

/** What the parts after the first are about: a project with a document, a database in it, and a second database after it. */
const prepare = (p: Part, invite: Invite, what: string) => {
  const n = { doc: `清單${tag}`, budget: `預算${tag}`, database: `傢俱${tag}` }
  const ready = p.step(`${what}：小安有一個專案，裡面有文件、資料庫，和文件底下的另一個資料庫`, async () => {
    const { page } = p
    await enter(page, invite, '小安')
    const { id: projectId } = await call<{ id: string }>(page, 'projects.create', { name: projectName })
    const create = async (kind: string, title: string, parentId: string | null) => {
      const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
      return (await call<{ id: string }>(page, 'tree.create_node', { projectId, basis, parentId, kind, title })).id
    }
    const doc = await create('doc', n.doc, null)
    await create('database', n.budget, null)
    await create('database', n.database, doc)
    await page.evaluate(
      (ids) => localStorage.setItem('aina-expanded', JSON.stringify(ids)),
      [`p:${projectId}`, `n:${doc}`],
    )
    await page.goto(`${BASE}/p/${projectId}`)
    await page.getByRole('heading', { name: projectName, level: 1 }).waitFor()
  })
  return { n, ready }
}

/** Where a row is in what `labels` found. */
const index = (list: string[], name: string) => list.findIndex((l) => l.endsWith(`:${name}`))

/** `signedIn` is told as soon as she can invite others, who need not wait for her home page. */
async function entersFirst(p: Part, signedIn: (state: State) => void) {
  const { page, step } = p

  await step('沒登入時看到登入說明', async () => {
    await page.goto(BASE)
    await page.getByRole('heading', { name: '登入 Aina' }).waitFor()
    await page.getByText('忘記密碼，或進不去？').click()
    for (const command of [
      'docker compose exec aina bun server/src/cli.ts login-link',
      'bun run --cwd server login-link',
    ])
      assert(await page.getByText(command).isVisible(), `login page shows ${command}`)
    await shot(page, '01-login')
  })

  await step('用啟動紀錄的連結建立管理員', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill(USERNAME)
    await page.locator('input[name="displayName"]').fill('小安')
    await shot(page, '02-setup')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await page.waitForURL((url) => !url.pathname.startsWith('/auth/'))
    signedIn(await p.context.storageState())
    await removeSamples(page)
    await page.getByRole('heading', { name: '還沒有專案' }).waitFor()
    await page.getByRole('heading', { level: 1 }).first().waitFor()
    await shot(page, '03-home')
  })
}

async function firstProject(p: Part) {
  const { page, context, step } = p
  const n = { doc: `清單${tag}`, budget: `預算${tag}`, database: `家具${tag}` }

  await step('新增專案', async () => {
    await openSidebar(page)
    await page.getByRole('button', { name: '新增專案' }).click()
    const dialog = page.getByRole('dialog', { name: '新增專案' })
    await dialog.waitFor()
    await dialog.getByLabel('專案名稱').fill(projectName)
    await shot(page, '05-new-project')
    await dialog.getByLabel('專案名稱').press('Enter')
    await page.getByRole('heading', { name: projectName, level: 1 }).waitFor()
  })

  await step('側邊欄：樹的 ARIA', async () => {
    await page.reload()
    await page.getByRole('heading', { name: projectName, level: 1 }).waitFor()
    await openSidebar(page)
    await page.getByRole('tree', { name: tree }).waitFor()
    const stops = await page.locator('[role="tree"] [role="treeitem"][tabindex="0"]').count()
    const trees = await page.getByRole('tree').count()
    assert(stops === trees, `one tab stop per tree: ${stops} stops, ${trees} trees`)
    if (run.mobile) await shot(page, '04-drawer')
    await closeSidebar(page)
  })

  await step('建立文件、資料庫，和文件底下的另一個資料庫', async () => {
    for (const [kind, name] of [
      ['文件', n.doc],
      ['資料庫', n.budget],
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
    await openSidebar(page)
    await rowMenu(page, n.doc)
    await page.getByRole('menuitem', { name: /裡面新增$/ }).click()
    await page.getByRole('menuitem', { name: '資料庫' }).click()
    // On a phone the drawer has gone, and the name is typed on the new page itself.
    const place = run.mobile ? page.getByRole('main') : page.getByRole('tree', { name: tree })
    const input = place.getByRole('textbox', { name: '名稱' })
    await input.waitFor()
    await input.fill(n.database)
    await input.press('Enter')
    assert(/\/n\/nd_/.test(page.url()), `what was just made is on screen: ${page.url()}`)
    await openSidebar(page)
    const db = await row(page, n.database)
    await settle(page)
    assert((await db.getAttribute('aria-level')) === '3', 'database was created under the document')
    await shot(page, '06-created')
  })

  await step('拖拉排序：下面的資料庫拖到文件上面', async () => {
    await openSidebar(page)
    const budget = await row(page, n.budget)
    const doc = await row(page, n.doc)
    await budget.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await page.waitForTimeout(100)
    const to = await doc.boundingBox()
    assert(to, 'rows have boxes')
    await drag(page, context, budget, to.y + to.height / 2 - 8, '07-dragging')
    await settle(page)
    const after = await labels(page, tree)
    assert(index(after, n.budget) < index(after, n.doc), `budget moved above the doc: ${after.join(', ')}`)
  })

  if (run.mobile) {
    await step('手機：每列只有一個夠大的「⋯」，沒有拖拉把手', async () => {
      await openSidebar(page)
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
      await shot(page, '08b-mobile-rows')
    })
  }

  await step('鍵盤排序：空白鍵拿起、下鍵、空白鍵放下', async () => {
    await openSidebar(page)
    const budget = await row(page, n.budget)
    const lifted = page.locator('[role="treeitem"][data-moving]').first()
    await budget.focus()
    await page.keyboard.press('Space')
    await lifted.waitFor()
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(
      ([moved, other]) => {
        const names = [...document.querySelectorAll('[role="treeitem"]')].map((e) => e.getAttribute('aria-label'))
        const focused = document.activeElement?.getAttribute('aria-label')
        return focused === moved && names.indexOf(moved) > names.indexOf(other)
      },
      [n.budget, n.doc] as const,
    )
    await page.keyboard.press('Space')
    await lifted.waitFor({ state: 'detached' })
    await settle(page)
    const after = await labels(page, tree)
    assert(index(after, n.budget) > index(after, n.doc), `keyboard moved the budget below the doc: ${after.join(', ')}`)
    await shot(page, '08-keyboard-moved')
  })

  await step('排序存到伺服器：重新整理後順序還在', async () => {
    await page.reload()
    await openSidebar(page)
    await row(page, n.database)
    const after = await labels(page, tree)
    assert(index(after, n.budget) > index(after, n.doc), `order survived a reload: ${after.join(', ')}`)
    assert(
      after.some((l) => l === `3:${n.database}`),
      `database still under the doc: ${after.join(', ')}`,
    )
  })

  if (!run.mobile) {
    await step('不能放到最上層，樹不變', async () => {
      const before = await labels(page, tree)
      const budget = await row(page, n.budget)
      await budget.focus()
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
    await openSidebar(page)
    const target = await row(page, n.budget)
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
      (await input.inputValue()) === n.budget,
      `rename opened on the focused row, not the open page: ${await input.inputValue()}`,
    )
    assert(page.url() === here, 'the page did not change')
    await input.press('Escape')
    await input.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'treeitem')
  })

  await step('改名：輸入法組字時按 Enter 不會送出', async () => {
    await openSidebar(page)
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
    await shot(page, '09-rename-ime')
    await cdp.send('Input.insertText', { text: '傢俱' })
    await page.waitForTimeout(50)
    assert((await input.inputValue()) === '傢俱', `composition committed: ${await input.inputValue()}`)
    await page.keyboard.type(tag)
    await page.keyboard.press('Enter')
    n.database = `傢俱${tag}`
    await row(page, n.database)
    await settle(page)
  })

  await step('登出後回到登入頁', async () => {
    await openSidebar(page)
    await page.getByRole('button', { name: /^帳號選單/ }).click()
    await page.getByRole('menuitem', { name: '登出' }).click()
    // She came in by a link and has no way to log in, so she is asked first.
    await page.getByRole('alertdialog', { name: '登出後就回不來了' }).getByRole('button', { name: '仍要登出' }).click()
    await page.getByRole('heading', { name: '登入 Aina' }).waitFor()
    await page.reload()
    await page.getByRole('heading', { name: '登入 Aina' }).waitFor()
  })
}

async function projectsSorted(p: Part, invite: Invite, held: 'the other' | 'the open one') {
  const { page, context, step } = p
  const { n, ready } = prepare(p, invite, held === 'the other' ? '拖別的專案' : '拖展開的專案')
  await ready

  const name =
    held === 'the other'
      ? '專案排序：拖過展開的專案，上下都可以，重新整理後還在'
      : '專案排序：拖展開的專案，放開、按 Esc 和用鍵盤都對，重新整理後還在'
  await step(name, async () => {
    const other = `搬去${tag}`
    const { id } = await call<{ id: string }>(page, 'projects.create', { name: other })
    const open = async () => {
      await page.reload()
      await openSidebar(page)
      await row(page, n.database)
      await row(page, other)
      await (await row(page, projectName)).evaluate((e) => e.scrollIntoView({ block: 'center' }))
      await page.waitForTimeout(100)
    }
    /** The two projects and what is in the first, in the order they show. */
    const these = async () => {
      const all = await labels(page, tree)
      const names = [projectName, n.doc, n.database, n.budget, other]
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
      const held = await pickUp(page, context, await row(page, name))
      await held.moveTo(held.y + towards * 8)
      await pages.first().waitFor({ state: 'detached' })
      const now = await boxOf(name)
      assert(Math.abs(now.y - start.y) <= 3, `the held row stays by the pointer: ${start.y} then ${now.y}`)
      assert((await rows.and(page.locator('[aria-expanded="true"]')).count()) === 0, 'every project shows folded')
      const projects = order.filter((l) => l === projectName || l === other)
      assert(JSON.stringify(await these()) === JSON.stringify(projects), `not moved yet: ${await these()}`)
      // Past the neighbor's middle, which is where it gives way.
      await held.moveTo(held.y + towards * (start.height + 4))
      await shot(page, picture)
      await held.drop()
      await is(wanted, `one row moved ${name}`)
      await seen(name, 'after the drop')
    }

    if (held === 'the other') {
      await pass(other, -1, '07b-dragging-project-up', above)
      await open()
      await is(above, 'the order survived a reload')

      await pass(other, 1, '07c-dragging-project-down', below)
      await open()
      await is(below, 'the order survived a reload')
    } else {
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
        const held = await pickUp(page, context, await row(page, projectName))
        const box = await list.boundingBox()
        assert(box, 'the list has a box')
        // Folded first: what it goes back to is where the list was then, and near the edge it scrolls by itself.
        await held.moveTo(held.y + 8)
        await pages.first().waitFor({ state: 'detached' })
        await held.moveTo(box.y + 4)
        await page.waitForFunction(
          (was) => document.querySelector('.sidebar-scroll')?.scrollTop !== was,
          before.scrolled,
        )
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
    }

    await call(page, 'projects.retire', { projectId: id })
    await call(page, 'projects.delete', { projectId: id, name: other })
    await page.getByRole('treeitem', { name: other, exact: true }).waitFor({ state: 'detached' })
  })
}

async function fromMenus(p: Part, invite: Invite) {
  const { page, context, step } = p
  const { n, ready } = prepare(p, invite, '選單')
  await ready

  await step('CPU 慢的時候，從節點選單打開的東西能用，關閉後焦點回到「⋯」', async () => {
    const cdp = await context.newCDPSession(page)
    await openSidebar(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const opened = [
      ['換圖示', '選擇圖示'],
      ['匯出…', /^匯出/],
      ['修改紀錄', /修改紀錄/],
    ] as const
    for (const [item, title] of opened) {
      await rowMenu(page, n.doc)
      const menu = page.getByRole('menu')
      await menu.waitFor()
      // A menu pressed before its opening animation has drawn closes without one, and no layer changes hands.
      await page.waitForFunction(() => !document.querySelector('[role="menu"][data-starting-style]'))
      await atRest(menu)
      await page.getByRole('menuitem', { name: item, exact: true }).click()
      const dialog = page.getByRole('dialog', { name: title })
      await dialog.waitFor()
      await page.waitForFunction(() => !document.querySelector('.aina-menu'))
      // The focus moves on in a frame of its own, which a busy machine draws late.
      const where = (el: Element) => ({
        inert: el.closest('[inert]') !== null,
        focused: el.contains(document.activeElement),
      })
      const until = Date.now() + 5000
      let at = await dialog.evaluate(where)
      while ((at.inert || !at.focused) && Date.now() < until) {
        await page.waitForTimeout(50)
        at = await dialog.evaluate(where)
      }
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
    await openSidebar(page)
    await rowMenu(page, n.doc)
    await page.getByRole('menuitem', { name: '換圖示' }).click()
    const picker = page.getByRole('dialog', { name: '選擇圖示' })
    const cells = picker.getByRole('option')
    await cells.first().waitFor()
    assert((await cells.count()) > 1500, `the whole set is offered: ${await cells.count()}`)
    await shot(page, '10-icon-picker')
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
    // What is not in the first set is read once it is named.
    const width = () => icon.evaluate((svg) => (svg as SVGSVGElement).getBBox().width)
    let drawn = await width()
    for (let i = 0; i < 50 && drawn <= 10; i++) {
      await page.waitForTimeout(100)
      drawn = await width()
    }
    assert(drawn > 10, `the icon is drawn, not only named: ${drawn}`)
    await shot(page, '10-icon')
  })
}

async function deletedAndBack(p: Part, invite: Invite) {
  const { page, step } = p
  const { n, ready } = prepare(p, invite, '刪除')
  await ready

  await step('刪除後從通知復原，或在樹上按復原鍵', async () => {
    await openSidebar(page)
    const budget = await row(page, n.budget)
    await hasRead(page)
    await budget.focus()
    await page.keyboard.press('Delete')
    await page.locator('.aina-toast').getByText(`已刪除「${n.budget}」`).first().waitFor()
    assert(
      (await page.getByRole('treeitem', { name: n.budget, exact: true }).count()) === 0,
      'deleted row left the tree',
    )
    await page.getByRole('button', { name: '復原', exact: true }).last().click()
    await page.locator('.aina-toast').getByText(`已復原「${n.budget}」`).first().waitFor()
    await row(page, n.budget)
    await shot(page, '11-restored')
    if (run.mobile) return
    await hasRead(page)
    await budget.focus()
    await page.keyboard.press('Delete')
    await budget.waitFor({ state: 'detached' })
    const at = await page.evaluate(() => document.activeElement?.getAttribute('role'))
    assert(at === 'treeitem', `the row beside it has the focus: ${at}`)
    await page.keyboard.press('ControlOrMeta+Z')
    await row(page, n.budget)
  })

  await step('刪除正在看的節點：回到父節點，復原後回到它', async () => {
    const openNode = async (name: string) => {
      await openSidebar(page)
      await (await row(page, name)).click()
      await closeSidebar(page)
      await page.getByRole('heading', { name, level: 1 }).waitFor()
    }
    const deleteShown = async (name: string) => {
      await openSidebar(page)
      const r = await row(page, name)
      await hasRead(page)
      await r.focus()
      await page.keyboard.press('Delete')
      await page.locator('.aina-toast').getByText(`已刪除「${name}」`).first().waitFor()
      await closeSidebar(page)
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
    await shot(page, '11b-restored-in-place')
  })
}

async function fromDetails(p: Part, invite: Invite) {
  const { page, step } = p
  const { n, ready } = prepare(p, invite, '詳細資訊')
  await ready

  await step('詳細資訊的「⋯」：在頁面上改名、在裡面新增、刪除它', async () => {
    await openSidebar(page)
    await (await row(page, n.doc)).click()
    await closeSidebar(page)
    await page.getByRole('heading', { name: n.doc, level: 1 }).waitFor()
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
      await calm(page, 400)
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
    await hasRead(page)
    await choose('刪除')
    await page.locator('.aina-toast').getByText(`已刪除「附件${tag}」`).first().waitFor()
    await stayedOn(page, n.doc)
    if (!(await page.locator('#node-details').isVisible())) await openDetails(page)
    await shot(page, '12-details')
    if (run.mobile) await page.keyboard.press('Escape')
    else await page.getByRole('button', { name: '關閉詳細資訊' }).click()
    // openHistory uses the panel when it is there, and one still sliding away would count.
    await page.locator('#node-details').waitFor({ state: 'hidden' })
    await settle(page)
  })
}

async function timeMachine(p: Part, invite: Invite) {
  const { page, step } = p
  const { n, ready } = prepare(p, invite, '還原點')
  await ready

  await step('改過幾次名字，這一組就有很多筆', async () => {
    await openSidebar(page)
    let name = n.budget
    for (const to of [`${n.budget}二`, `${n.budget}三`, n.budget]) {
      await renameInTree(page, name, to)
      await settle(page)
      name = to
    }
  })

  await step('建立還原點', async () => {
    await openRestorePoints(page, projectName)
    const panel = page.getByRole('dialog', { name: /^還原點/ })
    await panel.waitFor()
    await panel.getByLabel('還原點名稱').fill('改之前')
    await panel.getByRole('button', { name: '建立還原點' }).click()
    await panel.getByText('改之前', { exact: true }).waitFor()
    await calm(page, 300)
    await assertNothingCovered(page)
    await shot(page, '13-time-machine')
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
  })

  await step('再改幾個東西：改名、刪除', async () => {
    await openSidebar(page)
    await renameInTree(page, n.doc, `待辦${tag}`)
    await settle(page)
    const budget = await row(page, n.budget)
    await hasRead(page)
    await budget.focus()
    await page.keyboard.press('Delete')
    await page.locator('.aina-toast').getByText(`已刪除「${n.budget}」`).first().waitFor()
    await settle(page)
  })

  await step('看看還原點當時的樹，再倒回整個專案', async () => {
    await openRestorePoints(page, projectName)
    const panel = page.getByRole('dialog', { name: /^還原點/ })
    await panel.waitFor()
    const point = panel.getByRole('listitem').filter({ hasText: '改之前' })
    await point.getByRole('button', { name: /^看看當時/ }).click()
    const past = panel.getByRole('list', { name: /改之前/ })
    await past.waitFor()
    assert(await past.getByText(n.budget, { exact: true }).isVisible(), 'past tree shows the budget')
    assert(await past.getByText(n.doc, { exact: true }).isVisible(), 'past tree shows the old doc name')
    await panel.getByRole('button', { name: '回到還原點列表' }).click()
    await point.getByRole('button', { name: /^倒回到這裡/ }).click()
    const confirm = page.getByRole('alertdialog')
    await confirm.waitFor()
    assert(await confirm.getByText('倒回之前會自動建立一個還原點').isVisible(), 'confirm says it can be undone')
    const focused = await page.evaluate(() => document.activeElement?.textContent)
    assert(focused === '取消', `safe action has focus, got ${focused}`)
    await shot(page, '14-rewind-confirm')
    await confirm.getByRole('button', { name: '倒回', exact: true }).click()
    await page
      .getByText(/^已倒回/)
      .first()
      .waitFor()
    await panel.getByText('倒回前自動建立').first().waitFor()
    await page.keyboard.press('Escape')
    await openSidebar(page)
    await row(page, n.budget)
    await row(page, n.doc)
    await shot(page, '15-rewound')
  })

  await step('倒回可以復原', async () => {
    // The card of what came back reads it in two steps, and it goes again here.
    await hasRead(page)
    await page.locator('.aina-toast', { hasText: '已倒回' }).getByRole('button', { name: '復原' }).click()
    await page.getByText('已回到倒回之前').first().waitFor()
    await openSidebar(page)
    await row(page, `待辦${tag}`)
    assert(
      (await page.getByRole('treeitem', { name: n.budget, exact: true }).count()) === 0,
      'undoing the rewind removed the budget again',
    )
    n.doc = `待辦${tag}`
  })

  await step('撤銷整組前先列出，再撤銷一筆修改', async () => {
    await openSidebar(page)
    await (await row(page, projectName)).click()
    await closeSidebar(page)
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
    await calm(page, 300)
    await assertNothingCovered(page)
    // What it shows is right of the sidebar; with it, the picture is over the limit for docs.
    const x = run.mobile ? 0 : 265
    const clip = { x, y: 0, width: run.width - x, height: run.height }
    await page.screenshot({ path: join(script.out, '16-group-undo.png'), clip })
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'hidden' })
    const latest = changes.locator('.change').first()
    assert((await latest.textContent())?.includes(`刪除「${n.budget}」`), `latest change is the delete`)
    await latest.getByRole('button', { name: /^撤銷：/ }).click()
    await page.getByText('已撤銷', { exact: true }).first().waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: /修改紀錄/ }).waitFor({ state: 'hidden' })
    await openSidebar(page)
    await row(page, n.budget)
  })
}

async function searches(p: Part, invite: Invite) {
  const { page, step } = p
  const { n, ready } = prepare(p, invite, '搜尋')
  await ready

  await step('命令面板搜尋並跳到節點', async () => {
    await closeSidebar(page)
    if (run.mobile) {
      await openSidebar(page)
      await page.getByRole('button', { name: '搜尋', exact: true }).click()
    } else {
      await page.keyboard.press('ControlOrMeta+K')
    }
    const input = page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' })
    await input.waitFor()
    await input.fill(n.database)
    const hit = page.getByRole('option', { name: n.database }).first()
    await hit.waitFor()
    await shot(page, '17-palette')
    await input.press('Enter')
    await page.getByRole('heading', { name: n.database, level: 1 }).waitFor()
    assert(/\/n\/nd_/.test(page.url()), `navigated to the node: ${page.url()}`)
  })

  await step('重新整理後狀態還在', async () => {
    await page.reload()
    await page.getByRole('heading', { name: n.database, level: 1 }).waitFor()
    await openSidebar(page)
    const after = await labels(page, tree)
    for (const name of [n.doc, n.budget, n.database])
      assert(index(after, name) >= 0, `${name} in the tree after reload`)
    await closeSidebar(page)
    await shot(page, '18-node')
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
      await openSidebar(page)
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
    await openSidebar(page)
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
  })
}

async function settings(p: Part, invite: Invite) {
  const { page, step } = p
  const { ready } = prepare(p, invite, '設定')
  await ready

  await step('設定視窗：切換分類、網址、返回鍵、重新整理、關閉後回到原本的頁面', async () => {
    const under = page.url()
    const h1 = (await page.getByRole('heading', { level: 1 }).first().textContent()) ?? ''
    await openSidebar(page)
    await openSettings(page, '登入裝置')
    const dialog = settingsDialog(page)
    await dialog.getByText('這個瀏覽器').waitFor()
    assert(page.url().endsWith('/settings/devices'), page.url())
    await shot(page, '19-devices')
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
      await calm(page, 350)
      const wide = await dialog.locator('.settings-body').evaluate((e) => e.scrollWidth - e.clientWidth)
      assert(wide <= 0, `${section} is ${wide}px too wide`)
      const bad = await checkIconsOpaque(page)
      assert(bad.length === 0, bad.join('; '))
      await shot(page, `20-settings-${section}`)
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
    assert(new URL(page.url()).pathname === '/', `home is under a dialog opened from its address: ${page.url()}`)
  })
}

/** Someone who just joined and makes the first project. */
async function makesTheFirst(p: Part, invite: Invite) {
  const { page, step } = p

  await step('全新帳號沒有專案：首頁、搜尋和側邊欄都說得出下一步', async () => {
    await page.goto(invite.link)
    await page.locator('input[name="displayName"]').fill('小新')
    await page.locator('input[name="password"]').fill(PASSWORD)
    await page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(page)
    await page.getByRole('heading', { name: '還沒有專案', level: 1 }).waitFor()
    assert(new URL(page.url()).pathname === '/', `home stays home: ${page.url()}`)
    await shot(page, '40-no-projects')
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert(wide <= 0, `the page is ${wide}px too wide`)
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))

    await openSidebar(page)
    const nav = page.getByRole('navigation', { name: '側邊欄' })
    await nav.getByText('還沒有專案。').waitFor()
    assert((await nav.getByText('與我共用').count()) === 0, 'nothing about what nobody shares')
    assert((await page.getByRole('tree').count()) === 0, 'no empty tree')
    await shot(page, '41-no-projects-sidebar')
    await nav.getByRole('button', { name: '搜尋', exact: true }).click()
    const input = page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' })
    await page.getByRole('option', { name: '新增專案' }).waitFor()
    await input.fill('京都飯店')
    await page.getByRole('status').getByText('找不到「京都飯店」。').waitFor()
    await input.fill('')
    await input.press('Escape')
    await input.waitFor({ state: 'detached' })
    await closeSidebar(page)
  })

  await step('全新帳號按主要按鈕建立第一個專案', async () => {
    await page.getByRole('main').getByRole('button', { name: '建立第一個專案' }).click()
    const name = page.getByRole('dialog', { name: '新增專案' }).getByLabel('專案名稱')
    await name.fill('日記')
    await name.press('Enter')
    await page.getByRole('heading', { name: '日記', level: 1 }).waitFor()
    await page.goto(BASE)
    await page.getByRole('heading', { name: '釘選' }).waitFor()
    assert(new URL(page.url()).pathname === '/', `home stays home: ${page.url()}`)
    const { projects } = await call<{ projects: { id: string }[] }>(page, 'projects.list', {})
    await call(page, 'projects.retire', { projectId: projects[0]?.id })
    await page.goto(BASE)
    await page.getByRole('heading', { name: '沒有使用中的專案', level: 1 }).waitFor()
    await shot(page, '42-only-archived')
  })
}

/** Someone who just joined and waits on the empty home until `host` adds them to a project. */
async function isAdded(p: Part, invite: Invite, host: Page) {
  const { page, step } = p

  await step('被加進專案的人不用建立，也不用重新整理，首頁和側邊欄直接出現', async () => {
    const name = `共用${tag}`
    await enter(page, invite, '小客')
    await page.goto(BASE)
    await page.getByRole('heading', { name: '還沒有專案', level: 1 }).waitFor()
    const { id } = await call<{ id: string }>(host, 'projects.create', { name })
    await call(host, 'members.add', { projectId: id, username: 'guest', role: 'use' })
    await page.getByRole('heading', { name: '釘選' }).waitFor()
    await openSidebar(page)
    await page.getByRole('treeitem', { name, exact: true }).waitFor()
    await closeSidebar(page)
    await page.goto(BASE)
    await page.getByRole('heading', { name: '釘選' }).waitFor()
    await shot(page, '43-shared-with-me')
  })

  await step('已經有專案的人：被加進另一個、改成只能檢視、被移出，都不用重新整理', async () => {
    const name = `後來${tag}`
    const { id: projectId } = await call<{ id: string }>(host, 'projects.create', { name })
    const { basis } = await call<{ basis: number }>(host, 'projects.get', { projectId })
    const doc = { projectId, basis, parentId: null, kind: 'doc', title: '行程' }
    const { id: nodeId } = await call<{ id: string }>(host, 'tree.create_node', doc)
    await call(host, 'members.add', { projectId, username: 'guest', role: 'use' })
    await page.locator('.aina-toast-title', { hasText: `把你加進了「${name}」` }).waitFor()
    await openSidebar(page)
    const inTree = page.getByRole('treeitem', { name, exact: true })
    await inTree.waitFor()
    await closeSidebar(page)

    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await page.locator('.bn-editor[contenteditable="true"]').waitFor()
    type People = { members: { userId: string; username: string }[] }
    const { members } = await call<People>(host, 'members.list', { projectId })
    const userId = members.find((m) => m.username === 'guest')?.userId
    await call(host, 'members.set_role', { projectId, userId, role: 'view' })
    await page.getByText('你只能檢視這份文件。').waitFor()

    await page.goto(`${BASE}/p/${projectId}`)
    await page.getByRole('heading', { name, level: 1 }).waitFor()
    await hasRead(page)
    await call(host, 'members.remove', { projectId, userId })
    await page.getByRole('heading', { name: '找不到這個頁面' }).waitFor()
    await page.locator('.aina-toast', { hasText: name }).waitFor({ state: 'detached' })
    await openSidebar(page)
    assert((await inTree.count()) === 0, 'gone from the sidebar')
    await closeSidebar(page)
  })
}

/** Neither this nor the notifications depend on the screen or the colors, so one of the runs does them for all. */
async function conflict(p: Part, invite: Invite) {
  const { step } = p
  const { n, ready } = prepare(p, invite, '兩個瀏覽器')
  await ready
  const a = await open()
  const b = await open()
  for (const s of [a, b]) await withoutSamples(s.page.context())

  await step('兩個瀏覽器：一邊正在打名字時另一邊先改名，送出會看到衝突說明', async () => {
    for (const s of [a, b]) {
      await s.page.goto(await loginLink('twice'))
      await openLoginLink(s.page)
      await s.page.waitForURL(`${BASE}/`)
    }
    for (const s of [a, b]) {
      await s.page.goto(BASE)
      await s.page.getByRole('treeitem', { name: projectName, exact: true }).first().click()
      await row(s.page, n.doc)
    }
    const r = await row(b.page, n.doc)
    await r.focus()
    await b.page.keyboard.press('F2')
    const input = b.page.getByRole('navigation', { name: '側邊欄' }).getByRole('textbox', { name: '名稱' })
    await input.waitFor()
    // The tree follows others by itself, except under a name being typed.
    await renameInTree(a.page, n.doc, 'A 改的名字')
    await settle(a.page)
    await input.fill('B 改的名字')
    await input.press('Enter')
    await b.page.getByText('別人剛改過', { exact: true }).waitFor()
    await b.page
      .getByText(/小安剛改過這裡/)
      .first()
      .waitFor()
    await shot(b.page, '30-conflict')
    await row(b.page, 'A 改的名字')
    assert((await b.page.getByRole('treeitem', { name: 'B 改的名字' }).count()) === 0, 'the stale write did not land')
  })
}

/**
 * Notifications show three at a time, and each must come forward and leave the page, closed or timed
 * out. The page clock is faked and paused, so timers move only when the step moves them: a hidden or
 * unfocused headless page cannot stall the check, and nothing waits out a real five seconds.
 */
async function notifications(p: Part) {
  const { page, step } = p
  const names = ['通知一', '通知二', '通知三', '通知四']
  const shown = () => page.locator('.aina-toast:not([data-ending-style]) .aina-toast-title').allTextContents()
  const away = () => page.mouse.move(run.width - 5, run.height - 5)

  await step('通知一次最多三則：關閉的那則離開畫面，排隊的下一則輪到', async () => {
    await page.clock.install()
    await page.goto(await loginLink(USERNAME))
    await openLoginLink(page)
    await page.waitForURL(`${BASE}/`)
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
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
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
}

const PEOPLE = [
  'passes',
  'sorts',
  'menus',
  'deletes',
  'details',
  'rewinds',
  'searches',
  'settles',
  'host',
  'maker',
  'guest',
  'twice',
] as const
/** An invite for everyone, made by the first administrator. */
async function invites(state: State) {
  const { page, context } = await open(state)
  await page.goto(`${BASE}/healthz`)
  const made = await Promise.all(
    PEOPLE.map(async (username) => {
      const isAdmin = username === 'settles' || username === 'host'
      const { path } = await call<{ path: string }>(page, 'admin.create_invite', { username, isAdmin })
      return [username, { username, link: `${BASE}${path}` }] as const
    }),
  )
  await context.close()
  return Object.fromEntries(made) as Record<(typeof PEOPLE)[number], Invite>
}

const first = part(await open())
const signedIn = Promise.withResolvers<State>()
const entered = entersFirst(first, signedIn.resolve).then(() => null)
const state = await Promise.race([signedIn.promise, entered])
// Nobody can be invited where the first administrator did not get in, and the steps say why.

const invite = await invites(state ?? script.finish())
const someone = async () => part(await open())
const desktopLight = run === RUNS[0]
await Promise.all([
  entered.then(async () => {
    await firstProject(first)
    if (desktopLight) await notifications(await someone())
  }),
  projectsSorted(await someone(), invite.passes, 'the other'),
  projectsSorted(await someone(), invite.sorts, 'the open one'),
  fromMenus(await someone(), invite.menus),
  deletedAndBack(await someone(), invite.deletes),
  fromDetails(await someone(), invite.details),
  timeMachine(await someone(), invite.rewinds),
  searches(await someone(), invite.searches),
  settings(await someone(), invite.settles),
  makesTheFirst(await someone(), invite.maker),
  open().then(async (host) => {
    await enter(host.page, invite.host, '小安')
    await isAdded(await someone(), invite.guest, host.page)
  }),
  desktopLight ? conflict(await someone(), invite.twice) : undefined,
])
script.finish()
