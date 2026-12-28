/**
 * Aina as an app of its own (decision 53), in Chromium against a real server: the browser finds nothing
 * missing to install it, does not ask by itself on the login page, and is made to ask from the account menu.
 * In a window of its own the menu reloads instead. An app can be installed beside it (decision 55), at a second
 * press on the app's own page, which the app itself cannot bring about, and one that is open when the login ends
 * goes to log in and comes back. The browser's own question, a real iPhone or Android are not in here.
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
    'add-light': 'app-install-confirm',
    'add-mobile-dark': 'app-install-confirm-mobile-dark',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-install-'))
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' })

const password = 'verify-only-password-1'
const appDialog = (page: Page) => page.getByRole('dialog', { name: '把 APP 加到主畫面' })
/** The ⋯ of the details, which the dialog is opened from. */
const more = (page: Page) => page.locator('#node-details [data-node-menu]')
/** The trip app every new account starts with (decision 40), and its dialog open. */
async function openAppDialog(page: Page, app: { projectId: string; nodeId: string }) {
  await page.goto(`http://localhost:${PORT}/p/${app.projectId}/n/${app.nodeId}`)
  const details = page.getByRole('button', { name: '詳細資訊', exact: true })
  await details.waitFor()
  if (!(await page.locator('#node-details').isVisible())) await details.click()
  // The menu holds what is known when it is pressed: wait for the live version.
  await page
    .locator('#node-details')
    .getByRole('heading', { name: /第 1 版/ })
    .waitFor()
  await more(page).click()
  await page.getByRole('menuitem', { name: '加到主畫面…' }).click()
  await appDialog(page).waitFor()
}
const dialog = (page: Page) => page.getByRole('dialog', { name: '安裝 Aina' })
const oneStep = (page: Page) => appDialog(page).getByRole('link', { name: '安裝到這個裝置' })
/** Aina's button, and the page around the app that it opens, asking. */
async function askToAdd(page: Page, app: { projectId: string; nodeId: string; title: string }) {
  await openAppDialog(page, app)
  const opened = page.context().waitForEvent('page')
  await oneStep(page).click()
  const around = await opened
  await around.getByRole('dialog', { name: app.title }).waitFor()
  return around
}
/** What `navigator.install()` does from here on, in place of the browser's own question. */
const answer = (page: Page, how: 'installed' | 'AbortError' | 'DataError') =>
  page.evaluate((how) => {
    Object.assign(navigator, {
      install: () => {
        document.documentElement.dataset.called = String(navigator.userActivation.isActive)
        return how === 'installed' ? Promise.resolve({}) : Promise.reject(new DOMException('', how))
      },
    })
  }, how)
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
    app.projectId = projects.find((p) => p.name === '北海道旅遊')?.id ?? ''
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
    await oneStep(page).waitFor()
    assert((await appDialog(page).getByText('先移除 Aina').count()) === 0, 'still says to remove Aina first')
    const values = await appDialog(page)
      .locator('input')
      .evaluateAll((all) => all.map((i) => (i as HTMLInputElement).value))
    assert(
      values.join() === `http://localhost:${PORT}${app.path},http://localhost:${PORT}${new URL(link ?? '').pathname}`,
      values.join(),
    )
    await atRest(appDialog(page))
    await shot(page, 'app-light')
    await page.keyboard.press('Escape')
    await appDialog(page).waitFor({ state: 'hidden' })
    await more(page).and(page.locator(':focus')).waitFor()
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

  await step(page, 'one press in Aina opens the app, which asks once more before the browser does', async () => {
    const around = await askToAdd(page, app)
    assert(around.url() === `http://localhost:${PORT}${app.path}`, `the mark is still on ${around.url()}`)
    await around.frameLocator('iframe').locator('#root > *').first().waitFor()
    const inside = around.frames()[1]
    assert(inside && new URL(inside.url()).search === '', 'the app was told')
    const box = around.getByRole('dialog', { name: app.title })
    await atRest(box)
    await shot(around, 'add-light')
    for (const [how, left] of [
      ['AbortError', 0],
      ['installed', 0],
      ['DataError', 1],
    ] as const) {
      await answer(around, how)
      await box.getByRole('button', { name: '安裝到這個裝置' }).click()
      assert((await around.locator('html').getAttribute('data-called')) === 'true', 'asked without a press')
      if (left) await box.getByText('沒有裝起來').waitFor()
      else await box.waitFor({ state: 'hidden' })
      assert((await around.locator('dialog.add[open]').count()) === left, `after ${how}`)
      if (!left) await around.evaluate(() => document.querySelector<HTMLDialogElement>('dialog.add')?.showModal())
      if (!left)
        await around.evaluate(() => {
          const go = document.querySelector<HTMLButtonElement>('dialog.add .primary')
          if (go) go.disabled = false
        })
    }
    await box.getByRole('button', { name: '關閉' }).click()
    await box.waitFor({ state: 'hidden' })
    await around.close()

    const again = await askToAdd(page, app)
    await again.getByRole('button', { name: '取消' }).click()
    await again.getByRole('dialog', { name: app.title }).waitFor({ state: 'hidden' })
    await again.close()
  })

  await step(page, 'the app cannot install, nor make the page around it ask', async () => {
    const around = await askToAdd(page, app)
    await around.getByRole('button', { name: '取消' }).click()
    // The press on 取消 is not one in the app, which has the focus again: it cannot send anybody off with it.
    await around.frames()[1]?.evaluate(() => parent.postMessage({ aina: 'open', url: 'https://example.com/' }, '*'))
    await around.waitForTimeout(700)
    assert((await around.locator('dialog[open]').count()) === 0, 'the app asked to leave with the press on 取消')
    const inside = async () => {
      await around.frameLocator('iframe').locator('#root > *').first().waitFor()
      const frame = around.frames()[1]
      assert(frame, 'no frame')
      return frame
    }
    const refused = await (await inside()).evaluate(async () => {
      const install = (navigator as unknown as { install(): Promise<unknown> }).install.bind(navigator)
      return await new Promise((done) => done(install())).then(
        () => 'installed',
        (e: Error) => e.name,
      )
    })
    assert(refused === 'SecurityError', `install() in the app's frame: ${refused}`)

    // All an app has: it can write the mark into the address, and have the page load again by saying its login is over.
    const say = async (aina: string, path: string) =>
      (await inside()).evaluate((m) => parent.postMessage(m, '*'), { aina, path })
    await say('load', `${app.path}?_aina=install`)
    await say('at', `${app.path}?_aina=install`)
    await around.waitForURL(/_aina=install/)
    await around.evaluate(() => {
      document.documentElement.dataset.before = ''
    })
    // The first login puts the frame in again and the second loads the page. At a file no SDK speaks between.
    const silent = `${app.path}nothing.txt`
    for (const aina of ['load', 'login', 'login']) {
      const settled = around.waitForEvent('framenavigated')
      const frame = around.frames()[1]
      await frame?.evaluate((m) => parent.postMessage(m, '*'), { aina, path: silent })
      await settled
      await around.waitForLoadState()
      await around.waitForTimeout(500)
    }
    await around.locator('html:not([data-before])').waitFor()
    await inside()
    assert(around.url() === `http://localhost:${PORT}${app.path}`, `left on ${around.url()}`)
    assert((await around.locator('dialog[open]').count()) === 0, 'the app made the page ask')
    await around.close()

    // Nor the address with the mark on it, typed, sent on after a login, or a link in Aina, which an app can write.
    const other = await context.newPage()
    const marked = `${app.path}?_aina=install`
    for (const [from, url] of [
      [null, marked],
      [null, `/open-app?to=${encodeURIComponent(marked)}`],
      ['/', marked],
    ] as const) {
      if (from) {
        await other.goto(`http://localhost:${PORT}${from}`)
        await other.locator('.sidebar').waitFor()
        await other.evaluate((to) => location.assign(to), url)
      } else await other.goto(`http://localhost:${PORT}${url}`)
      await other.waitForURL(`http://localhost:${PORT}${app.path}`)
      await other.frameLocator('iframe').locator('#root > *').first().waitFor()
      assert((await other.locator('dialog[open]').count()) === 0, `asked for ${url} from ${from ?? 'nowhere'}`)
    }
    await other.close()
  })

  await step(page, 'a browser that cannot do it gets the steps alone', async () => {
    const without = await open(chrome, { mobile: true, dark: true, state: await context.storageState() })
    await without.page.addInitScript(() => {
      delete (Navigator.prototype as { install?: unknown }).install
    })
    await openAppDialog(without.page, app)
    assert((await oneStep(without.page).count()) === 0, 'a button that cannot work')
    await appDialog(without.page).getByRole('tab', { name: 'Android' }).click()
    await appDialog(without.page).getByText('先移除 Aina').waitFor()
    // Even sent there by Aina's own page.
    await without.page.evaluate((to) => location.assign(to), `${app.path}?_aina=install`)
    await without.page.frameLocator('iframe').locator('#root > *').first().waitFor()
    assert((await without.page.locator('dialog[open]').count()) === 0, 'asks all the same')
    await without.context.close()
  })

  await step(page, 'on a dark phone the question fits', async () => {
    const phone = await open(chrome, { mobile: true, dark: true, state: await context.storageState() })
    const around = await askToAdd(phone.page, app)
    const box = around.getByRole('dialog', { name: app.title })
    await atRest(box)
    await shot(around, 'add-mobile-dark')
    await checkNoOverflow(around, 'dialog.add')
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
