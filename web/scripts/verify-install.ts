/**
 * Aina as an app of its own (decision 53), in Chromium against a real server: the browser finds nothing
 * missing to install it, does not ask by itself on the login page, and is made to ask from the account menu.
 * In a window of its own the menu reloads instead. An app can be installed beside it (decision 55), and one that is
 * open when the login ends goes to log in and comes back. A real iPhone or Android is not in here.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-install.ts    when the default port is taken
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import {
  assert,
  atRest,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  createScript,
  setupLink,
  startServer,
  stopServer,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3997)

const { step, open, openTab, shot, finish } = createScript({
  name: 'install',
  // Asked who is there before anyone is, and Chromium's note that a page kept the question for later.
  expected: /401|Unauthorized|beforeinstallpromptevent/i,
  pictures: {
    'dialog-light': 'install-dialog',
    'dialog-mobile-dark': 'install-dialog-mobile-dark',
    'app-light': 'app-install-dialog',
    'app-mobile-dark': 'app-install-dialog-mobile-dark',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-install-'))
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' })

const password = 'verify-only-password-1'
const appDialog = (page: Page) => page.getByRole('dialog', { name: '把 APP 加到主畫面' })
/** The trip app every new account starts with (decision 40), and its dialog open. */
async function openAppDialog(page: Page, app: { projectId: string; nodeId: string }) {
  await page.goto(`http://localhost:${PORT}/p/${app.projectId}/n/${app.nodeId}`)
  const press = page.getByRole('button', { name: '加到主畫面…' })
  await page.getByRole('button', { name: '詳細資訊' }).waitFor()
  if (!(await press.isVisible())) await page.getByRole('button', { name: '詳細資訊' }).click()
  await press.click()
  await appDialog(page).waitFor()
}
const dialog = (page: Page) => page.getByRole('dialog', { name: '安裝 Aina' })
async function openMenu(page: Page, mobile = false) {
  if (mobile) await page.getByRole('button', { name: '打開側邊欄' }).click()
  await page.getByRole('button', { name: /^帳號選單/ }).click()
}

const chrome = await chromium.launch({ channel: 'chromium' })
// With a profile on disk: a private window, which is what the others are, cannot install anything.
const context = await chromium.launchPersistentContext(join(work, 'profile'), {
  channel: 'chromium',
  viewport: { width: 1360, height: 860 },
  locale: 'zh-TW',
  colorScheme: 'light',
})
try {
  const page = await openTab(context)
  const cdp = await context.newCDPSession(page)

  await step(page, 'the login page can be installed, and does not ask', async () => {
    await page.addInitScript(() => {
      window.addEventListener('beforeinstallprompt', (e) => {
        // Once every listener has had it.
        setTimeout(() => {
          document.documentElement.dataset.asked = e.defaultPrevented ? 'held back' : 'by itself'
        })
      })
    })
    await setupLink(server)
    await page.goto(`http://localhost:${PORT}/`)
    await page.locator('input[name="username"]').waitFor()
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
    assert(installabilityErrors.length === 0, JSON.stringify(installabilityErrors))
    const { errors, data } = await cdp.send('Page.getAppManifest')
    assert(errors.length === 0, JSON.stringify(errors))
    const m = JSON.parse(data ?? '{}')
    assert(m.id === '/' && m.scope === '/' && m.start_url === '/', 'the identity of the installed app changed')
    await page.locator('html[data-asked="held back"]').waitFor()
  })

  await step(page, 'the account menu shows how, for each kind of device', async () => {
    await page.goto(await setupLink(server))
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await page.waitForURL(/\/p\/[^/]+\/n\//, { timeout: 30_000 })
    await call(page, 'account.set_password', { newPassword: password })
    await page.reload()
    await openMenu(page)
    await page.getByRole('menuitem', { name: '安裝 Aina…' }).click()
    await dialog(page).waitFor()
    assert(await dialog(page).getByText('按網址列右邊的安裝圖示').isVisible(), 'not the steps for a computer')
    await dialog(page).getByRole('button', { name: '安裝到這個裝置' }).waitFor()
    await atRest(dialog(page))
    await shot(page, 'dialog-light')
    await dialog(page).getByRole('tab', { name: 'iPhone、iPad' }).click()
    assert(await dialog(page).getByText('要再登入一次').isVisible(), 'an iPhone is not told about the login')
    await page.keyboard.press('Escape')
  })

  await step(page, 'on a dark phone, the steps for that phone', async () => {
    const phone = await open(chrome, {
      mobile: true,
      dark: true,
      state: await context.storageState(),
    })
    await phone.page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 16; Pixel 9)' })
    })
    await phone.page.goto(`http://localhost:${PORT}/`)
    await openMenu(phone.page, true)
    await phone.page.getByRole('menuitem', { name: '安裝 Aina…' }).click()
    await dialog(phone.page).waitFor()
    await dialog(phone.page).getByText('加到主畫面').waitFor()
    await shot(phone.page, 'dialog-mobile-dark')
    await checkNoOverflow(phone.page, '[role=dialog]')
    const faint = await checkIconsOpaque(phone.page)
    assert(faint.length === 0, faint.join(', '))
    await phone.context.close()
  })

  type Listed = { projects: { id: string; name: string }[] }
  type Tree = { basis: number; tree: { id: string; kind: string; title: string }[] }
  const app = { projectId: '', nodeId: '', title: '', path: '' }
  await step(page, 'an app says how, with the address for people who log in and the one for the link', async () => {
    const { projects } = await call<Listed>(page, 'projects.list', {})
    app.projectId = projects.find((p) => p.name === '旅行安排')?.id ?? ''
    const { tree } = await call<Tree>(page, 'projects.get', { projectId: app.projectId })
    const node = tree.find((n) => n.kind === 'app')
    assert(node, 'the trip project has no app')
    Object.assign(app, { nodeId: node.id, title: node.title })
    const at = { projectId: app.projectId, nodeId: app.nodeId }
    type Overview = {
      live: { url: string; buildId: string } | null
      versions: { buildId: string }[]
      access: { exposes: { id: string }[]; link: string | null }
    }
    const read = () => call<Overview>(page, 'apps.get', at)
    for (let i = 0; i < 60 && !(await read()).versions.length; i++) await page.waitForTimeout(500)
    const { basis } = await call<Tree>(page, 'projects.get', { projectId: app.projectId })
    await call(page, 'apps.publish', { ...at, basis, buildId: (await read()).versions[0]?.buildId })
    const now = await read()
    assert(now.live, 'the trip app is not live')
    app.path = new URL(now.live.url).pathname
    const shown = now.access.exposes.map((e) => e.id)
    const agreed = { buildId: now.live.buildId, shown, visitorSites: [], shownSites: [] }
    await call(page, 'apps.set_access', { ...at, level: 'link', ...agreed })
    const { link } = (await read()).access
    await openAppDialog(page, app)
    await appDialog(page).getByText('先移除 Aina').waitFor()
    const values = await appDialog(page)
      .locator('input')
      .evaluateAll((all) => all.map((i) => (i as HTMLInputElement).value))
    assert(
      values.join() === `http://localhost:${PORT}${app.path},http://localhost:${PORT}${new URL(link ?? '').pathname}`,
      values.join(),
    )
    await atRest(appDialog(page))
    await shot(page, 'app-light')
  })

  await step(page, 'on a dark phone the dialog fits', async () => {
    const phone = await open(chrome, { mobile: true, dark: true, state: await context.storageState() })
    await openAppDialog(phone.page, app)
    await appDialog(phone.page).getByRole('tab', { name: 'iPhone、iPad' }).click()
    await atRest(appDialog(phone.page))
    await shot(phone.page, 'app-mobile-dark')
    await checkNoOverflow(phone.page, '[role=dialog]')
    const faint = await checkIconsOpaque(phone.page)
    assert(faint.length === 0, faint.join(', '))
    await phone.context.close()
  })

  await step(page, 'the browser finds nothing missing to install the app, apart from Aina', async () => {
    await page.goto(`http://localhost:${PORT}${app.path}`)
    await page.frameLocator('iframe').locator('#root > *').first().waitFor()
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
    assert(installabilityErrors.length === 0, JSON.stringify(installabilityErrors))
    const { errors, data } = await cdp.send('Page.getAppManifest')
    assert(errors.length === 0, JSON.stringify(errors))
    const m = JSON.parse(data ?? '{}')
    assert(m.id === app.path && m.scope === app.path && m.start_url === app.path, 'the app is not one of its own')
    assert(m.name === app.title, `the app is called ${m.name}`)
    const wide = await page
      .evaluate(async (src) => {
        const picture = new Image()
        picture.src = src
        await picture.decode()
        return picture.naturalWidth
      }, m.icons[1].src)
      .catch(() => 'refused')
    assert(wide === 512, `the icon is ${wide} wide`)
  })

  await step(page, 'an app open when the login ends goes to log in, and comes back', async () => {
    const other = await open(chrome, { state: { cookies: [], origins: [] } })
    await other.page.goto(`http://localhost:${PORT}/`)
    await other.page.locator('input[name="username"]').fill('ann')
    await other.page.locator('input[name="password"]').fill(password)
    await other.page.getByRole('button', { name: '登入', exact: true }).click()
    await other.page.locator('.sidebar').waitFor()
    await call(other.page, 'account.logout_others', {})
    await other.context.close()
    await page.locator('input[name="username"]').waitFor({ timeout: 30_000 })
    assert(new URL(page.url()).pathname === '/open-app', page.url())
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="password"]').fill(password)
    await page.getByRole('button', { name: '登入', exact: true }).click()
    await page.frameLocator('iframe').locator('#root > *').first().waitFor()
    assert(new URL(page.url()).pathname === app.path, page.url())
  })

  await step(page, 'in a window of its own the menu reloads the page instead', async () => {
    const own = await open(chrome, { state: await context.storageState() })
    // Chromium emulates no display mode, and without a screen it opens an installed app as a tab.
    await own.page.addInitScript(() => {
      const real = window.matchMedia.bind(window)
      window.matchMedia = (query) => real(query.includes('display-mode') ? 'all' : query)
    })
    await own.page.goto(`http://localhost:${PORT}/`)
    await openMenu(own.page)
    assert((await own.page.getByRole('menuitem', { name: '安裝 Aina…' }).count()) === 0, 'offers to install again')
    await own.page.evaluate(() => {
      document.documentElement.dataset.before = ''
    })
    await own.page.getByRole('menuitem', { name: '重新載入' }).click()
    await own.page.locator('html:not([data-before]) .sidebar').waitFor()
    await own.context.close()
  })
} finally {
  await context.close()
  await chrome.close()
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()
