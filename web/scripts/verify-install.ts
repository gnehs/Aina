/**
 * Aina as an app of its own (decision 53), in Chromium against a real server: the browser finds nothing
 * missing to install it, does not ask by itself on the login page, and is made to ask from the account menu.
 * In a window of its own the menu reloads instead. A real iPhone or Android is not in here.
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
  removeSamples,
  setupLink,
  startServer,
  stopServer,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3997)

const { step, open, openTab, shot, finish } = createScript({
  name: 'install',
  // Asked who is there before anyone is, and Chromium's note that a page kept the question for later.
  expected: /401|Unauthorized|beforeinstallpromptevent/i,
  pictures: { 'dialog-light': 'install-dialog', 'dialog-mobile-dark': 'install-dialog-mobile-dark' },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-install-'))
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' })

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
    await removeSamples(page)
    await call(page, 'account.set_password', { newPassword: 'verify-only-password-1' })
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
