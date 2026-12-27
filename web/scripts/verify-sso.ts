/**
 * SSO and SCIM in headless Chromium against a real server and the fake identity service from
 * server/src/testing/idp.ts (the wire behaviour of Pocket ID v3.3.0): 小安 is a local admin and sees
 * that SCIM is not set up; someone outside the group is turned away; someone in it gets an account;
 * someone in the admin group is an admin; 小安 links her own account; an invite is accepted with SSO; a
 * person removed at the identity service is back on the login page after the sync, and 小安 keeps them
 * out for good; the page asks for a new SCIM token once the admin who made it is gone; SSO-only opens only
 * after 小安 logged in with SSO. Then the identity service goes away and Aina restarts without it: the
 * login page says so, and a link from the server command still gets in. Screenshots go to
 * web/out/sso/, the chosen ones to docs/decisions/assets/sso-*.png. Exits non-zero on any failed step
 * or unexpected console error.
 *
 *   bun run --cwd web verify     build, then check (this runs after scripts/verify-members.ts)
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, chromium, type Page } from 'playwright'
import { type Person, startIdp } from '../../server/src/testing/idp'
import { removeSamples } from './harness'
import { invitePerson, openSettings, pickMore, settingsDialog } from './settings'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'sso')
const ASSETS = process.env.VERIFY_PICTURES ? join(REPO, 'docs/decisions/assets') : join(REPO, 'web/out/for-docs')
mkdirSync(ASSETS, { recursive: true })
/** The other scenarios use the base port and the three after it. */
const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 4
const BASE = `http://localhost:${PORT}`

/** No login yet (401), an action refused (409), and the identity service being down (503). */
const EXPECTED_HTTP = /Failed to load resource: the server responded with a status of (401|409|503)/

const PUBLISH: Record<string, string> = {
  'admin-before': 'sso-admin-no-scim',
  'login-refused': 'sso-login-refused',
  'settings-linked': 'sso-settings',
  'invite-page': 'sso-invite',
  'admin-scim': 'sso-admin-scim',
  'login-only': 'sso-login-only',
  'login-down': 'sso-login-down',
  'admin-mobile-dark': 'sso-admin-mobile-dark',
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

const idp = await startIdp()
const family = idp.addGroup('family', '家人')
const admins = idp.addGroup('aina-admins', 'Aina 管理員')
const guests = idp.addGroup('guests', '訪客')
const people = {
  ann: idp.addPerson('ann', { displayName: '小安', groups: [family, admins] }),
  bob: idp.addPerson('bob', { displayName: '小布', firstName: '小布', groups: [family] }),
  cat: idp.addPerson('cat', { displayName: '小貓', firstName: '小貓', groups: [family, admins] }),
  dan: idp.addPerson('dan', { displayName: '小丹', firstName: '小丹', groups: [guests] }),
}
const { clientId } = idp.config()

const dataDir = mkdtempSync(join(tmpdir(), 'aina-verify-sso-'))
const env = {
  ...process.env,
  AINA_DATA: dataDir,
  PORT: String(PORT),
  AINA_ORIGIN: BASE,
  AINA_OIDC_ISSUER: idp.issuer,
  AINA_OIDC_CLIENT_ID: clientId,
  AINA_OIDC_CLIENT_SECRET: idp.clientSecret,
  AINA_OIDC_NAME: 'Pocket ID',
  AINA_OIDC_GROUP: family.name,
  AINA_OIDC_ADMIN_GROUP: admins.name,
}

let server: ChildProcess | null = null
let serverLog = ''
async function startServer() {
  const proc = spawn('bun', ['server/src/main.ts'], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const keep = (chunk: Buffer) => {
    serverLog += chunk.toString()
  }
  proc.stdout?.on('data', keep)
  proc.stderr?.on('data', keep)
  for (let i = 0; i < 100; i++) {
    const up = await fetch(`${BASE}/healthz`).then(
      (r) => r.ok,
      () => false,
    )
    if (up) {
      server = proc
      return
    }
    await Bun.sleep(100)
  }
  proc.kill()
  throw new Error(`the server did not start:\n${serverLog}`)
}
async function stopServer() {
  const proc = server
  server = null
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return
  const gone = new Promise((resolve) => proc.once('exit', resolve))
  proc.kill()
  await gone
}

type Viewer = { page: Page; close: () => Promise<void> }
const consoleErrors: string[] = []
let expectedHttp = 0

async function open(browser: Browser, opts: { scheme?: 'light' | 'dark'; mobile?: boolean } = {}): Promise<Viewer> {
  const mobile = opts.mobile ?? false
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    colorScheme: opts.scheme ?? 'light',
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: 1,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
  })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  const page = await context.newPage()
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return
    // Pages left open keep asking while this script has the server down.
    if (EXPECTED_HTTP.test(m.text()) || (!server && /ERR_CONNECTION_REFUSED/.test(m.text()))) expectedHttp++
    else consoleErrors.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  return { page, close: () => context.close() }
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(200)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
}

async function checkIconsOpaque(page: Page) {
  // Toasts fade in; check once they have arrived.
  await page.waitForTimeout(700)
  const bad = await page.evaluate(() => {
    const found: string[] = []
    for (const svg of document.querySelectorAll('svg')) {
      if (!svg.getBoundingClientRect().width || !svg.checkVisibility()) continue
      for (let el: Element | null = svg; el && el !== document.documentElement; el = el.parentElement) {
        const { opacity } = getComputedStyle(el)
        if (Number(opacity) < 1 && !el.matches('[data-starting-style],[data-ending-style]')) {
          found.push(`opacity ${opacity} on ${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}`)
        }
      }
      const { color } = getComputedStyle(svg)
      if (/rgba\(|\/\s*0?\.\d/.test(color)) found.push(`translucent icon ${color} in .${svg.parentElement?.className}`)
    }
    return [...new Set(found)]
  })
  assert(bad.length === 0, bad.join('; '))
}

async function dismissToasts(page: Page) {
  for (let left = 10; left > 0; left--) {
    const front = await page.$('.aina-toast:not([data-ending-style])')
    if (!front) break
    await (await front.$('.aina-icon-button'))?.click()
    await front.waitForElementState('hidden')
  }
}

const loginTitle = (page: Page) => page.getByRole('heading', { name: '登入 Aina' }).waitFor()
const signedIn = (page: Page) => page.getByRole('navigation', { name: '側邊欄' }).waitFor()
async function ssoLogin(page: Page, person: Person) {
  idp.signIn(person)
  await page.goto(BASE)
  await page.getByRole('button', { name: '用 Pocket ID 登入' }).click()
}
const me = (page: Page) =>
  page.evaluate(() =>
    fetch('/api/actions/account.me', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).then((r) => r.text()),
  )
/** Who can get in with SSO, and SCIM: taller than the window. */
const shotSso = (page: Page, name: string) =>
  page.getByRole('region', { name: '誰能登入', exact: true }).screenshot({ path: join(OUT, `${name}.png`) })

const steps: { step: string; ok: boolean; detail?: string }[] = []
let broken = false
async function step(name: string, fn: () => Promise<void>) {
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
  }
}

let failed = false
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
try {
  await startServer()
  const browser = await chromium.launch()
  const admin = await open(browser)
  const bob = await open(browser)
  let token = ''

  await step('小安用啟動紀錄的連結建立本機管理員帳號', async () => {
    const setup = serverLog.match(/https?:\/\/\S+\/auth\/setup\/\S+/)?.[0]
    assert(setup, `a setup link in the log:\n${serverLog}`)
    await admin.page.goto(setup)
    await admin.page.locator('input[name="username"]').fill('ann')
    await admin.page.locator('input[name="displayName"]').fill('小安')
    await admin.page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(admin.page)
    await signedIn(admin.page)
  })

  await step('管理頁提醒還沒有 SCIM，而且還不能開「只允許 SSO 登入」', async () => {
    await openSettings(admin.page, '登入和 SSO')
    await admin.page.getByText(/還沒有設定 SCIM。在 Pocket ID 停用或移除的人，還要到「帳號和邀請」手動停用/).waitFor()
    assert(await admin.page.getByRole('switch', { name: '只允許 SSO 登入' }).isDisabled(), 'SSO-only is not open yet')
    await admin.page.getByRole('button', { name: '到「登入方式」連結' }).waitFor()
    await checkIconsOpaque(admin.page)
    await shotSso(admin.page, 'admin-before')
  })

  await step('不在群組裡的小丹登入被拒，說明原因，重新整理後不再出現', async () => {
    const dan = await open(browser)
    await ssoLogin(dan.page, people.dan)
    await dan.page.getByRole('alert').getByText('這個身分不能登入這個 Aina').waitFor()
    assert(dan.page.url() === `${BASE}/`, `the code is out of the address: ${dan.page.url()}`)
    await shot(dan.page, 'login-refused')
    await dan.page.reload()
    await loginTitle(dan.page)
    await dan.page.getByRole('button', { name: '用 Pocket ID 登入' }).waitFor()
    assert(((await dan.page.getByRole('alert').textContent()) ?? '') === '', 'the message does not come back')
    await dan.close()
  })

  await step('在群組裡的小布第一次登入就有帳號，沒有管理員身分', async () => {
    await ssoLogin(bob.page, people.bob)
    await signedIn(bob.page)
    const body = await me(bob.page)
    assert(body.includes('"username":"bob"') && body.includes('"isAdmin":false'), body)
    assert(body.includes('Asia/Taipei'), 'the browser time zone')
  })

  await step('登入後回到原本要開的頁面', async () => {
    const again = await open(browser)
    idp.signIn(people.bob)
    await again.page.goto(`${BASE}/settings`)
    await again.page.getByRole('button', { name: '用 Pocket ID 登入' }).click()
    await settingsDialog(again.page).waitFor()
    await again.close()
  })

  await step('管理員群組的小貓登入後是管理員', async () => {
    const cat = await open(browser)
    await ssoLogin(cat.page, people.cat)
    await signedIn(cat.page)
    await openSettings(cat.page, '帳號和邀請')
    await cat.close()
  })

  await step('小安在設定連結自己的身分', async () => {
    idp.signIn(people.ann)
    await admin.page.goto(`${BASE}/settings/login`)
    await admin.page.getByRole('button', { name: '連結 Pocket ID' }).click()
    await admin.page.getByText('已連結 ann').waitFor()
    await checkIconsOpaque(admin.page)
    await shot(admin.page, 'settings-linked')
    await openSettings(admin.page, '登入裝置')
    await admin.page.getByText('你連結了 SSO 身分「ann」').waitFor()
  })

  await step('別人已經連結的身分不能再連一次，設定視窗說明原因', async () => {
    idp.signIn(people.cat)
    await bob.page.goto(`${BASE}/settings/login`)
    // bob is linked already, so his page offers no button; the address is what a stale tab would use.
    const url = await bob.page.evaluate(() =>
      fetch('/auth/sso/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"purpose":"link"}',
      }).then(async (r) => ((await r.json()) as { url: string }).url),
    )
    await bob.page.goto(url)
    await bob.page.getByText('這個身分已經連結到另一個 Aina 帳號').first().waitFor()
    assert(bob.page.url() === `${BASE}/settings/login`, bob.page.url())
  })

  await step('群組外的小丹用邀請加 SSO 建立帳號', async () => {
    await admin.page.goto(`${BASE}/admin`)
    const invite = await invitePerson(admin.page, 'dan')
    const dan = await open(browser)
    idp.signIn(people.dan)
    await dan.page.goto(invite)
    await dan.page.locator('input[name="displayName"]').fill('小丹')
    await shot(dan.page, 'invite-page')
    await dan.page.getByRole('button', { name: '用 Pocket ID 建立帳號' }).click()
    await removeSamples(dan.page)
    await signedIn(dan.page)
    assert((await me(dan.page)).includes('"username":"dan"'), 'the invited account')
    await dan.close()
  })

  await step('產生 SCIM token，同步後管理頁顯示名冊', async () => {
    await openSettings(admin.page, '登入和 SSO')
    await admin.page.getByRole('button', { name: '產生 token' }).click()
    token = await admin.page.getByRole('textbox', { name: 'SCIM token' }).inputValue()
    assert(token.startsWith('aina_scim_'), 'a SCIM token')
    await admin.page.getByRole('button', { name: '複製 token' }).click()
    await admin.page.getByText('已複製', { exact: true }).waitFor()
    assert((await admin.page.evaluate(() => navigator.clipboard.readText())) === token, 'copied the token')
    await admin.page.getByText('Pocket ID 還沒有連進來過').waitFor()
    const endpoint = await admin.page.getByRole('textbox', { name: 'SCIM 網址' }).inputValue()
    assert(endpoint === `${BASE}/scim/v2`, endpoint)
    const log = await idp.sync((path, init) => fetch(`${BASE}${path}`, init), token)
    assert(log.length > 4 && log.every((r) => r.status < 300), JSON.stringify(log))
    await admin.page.reload()
    await admin.page.getByText(/最近一次同步：.*名冊有 4 人。/).waitFor()
    assert((await admin.page.getByText(token).count()) === 0, 'the token is shown once')
    await checkIconsOpaque(admin.page)
    await shotSso(admin.page, 'admin-scim')
  })

  await step('在 Pocket ID 移除小布，同步後他的下一個動作回到登入頁，再登入也進不來', async () => {
    idp.removePerson(people.bob)
    await idp.sync((path, init) => fetch(`${BASE}${path}`, init), token)
    await bob.page.reload()
    await loginTitle(bob.page)
    await ssoLogin(bob.page, people.bob)
    await bob.page.getByRole('alert').getByText('這個身分不能登入這個 Aina').waitFor()
    await openSettings(admin.page, '帳號和邀請')
    const row = admin.page.getByRole('list', { name: '帳號' }).getByRole('listitem').filter({ hasText: '小布' })
    await row.getByText('由身分服務停用').waitFor()
  })

  await step('小安把小布改由管理員停用', async () => {
    const row = admin.page.getByRole('list', { name: '帳號' }).getByRole('listitem').filter({ hasText: '小布' })
    await row.scrollIntoViewIfNeeded()
    await shot(admin.page, 'admin-disabled-by-idp')
    await pickMore(admin.page, '小布', '改由管理員停用')
    await row.getByText('已停用', { exact: true }).waitFor()
    await row.getByRole('button', { name: '「小布」的其他動作' }).click()
    await admin.page.getByRole('menuitem', { name: '啟用帳號' }).waitFor()
    assert(
      (await admin.page.getByRole('menuitem', { name: '改由管理員停用' }).count()) === 0,
      'nothing left to take over',
    )
    await admin.page.keyboard.press('Escape')
    await dismissToasts(admin.page)
  })

  await step('產生 token 的小貓被停用後，登入設定提醒重新產生', async () => {
    const cat = await open(browser)
    await ssoLogin(cat.page, people.cat)
    await signedIn(cat.page)
    await cat.page.goto(`${BASE}/admin/login`)
    await cat.page.getByRole('button', { name: '重新產生 token' }).click()
    await cat.page.getByRole('textbox', { name: 'SCIM token' }).waitFor()
    await cat.close()
    const row = admin.page.getByRole('list', { name: '帳號' }).getByRole('listitem').filter({ hasText: '小貓' })
    await pickMore(admin.page, '小貓', '停用帳號')
    await row.getByText('已停用', { exact: true }).waitFor()
    await openSettings(admin.page, '登入和 SSO')
    const warning = admin.page.getByText(/產生這把 token 的「小貓」已經不是啟用中的管理員/)
    await warning.waitFor()
    await checkIconsOpaque(admin.page)
    await shotSso(admin.page, 'admin-scim-limited')
    await admin.page.getByRole('button', { name: '重新產生 token' }).click()
    token = await admin.page.getByRole('textbox', { name: 'SCIM token' }).inputValue()
    await warning.waitFor({ state: 'detached' })
    await idp.sync((path, init) => fetch(`${BASE}${path}`, init), token)
    await openSettings(admin.page, '帳號和邀請')
    await row.getByText('已停用', { exact: true }).waitFor()
  })

  await step('小安先用 SSO 登入一次，才能開「只允許 SSO 登入」', async () => {
    idp.signIn(people.ann)
    await openSettings(admin.page, '登入和 SSO')
    await admin.page.getByRole('button', { name: '用 Pocket ID 登入' }).click()
    const only = admin.page.getByRole('switch', { name: '只允許 SSO 登入' })
    // Enabled only on the page that comes back after the trip.
    await admin.page.getByRole('switch', { name: '只允許 SSO 登入', disabled: false }).click()
    await admin.page.getByText('現在只允許 SSO 登入').first().waitFor()
    assert(await only.isChecked(), 'on')
    await dismissToasts(admin.page)
  })

  await step('登入頁只剩 SSO', async () => {
    const guest = await open(browser)
    await guest.page.goto(BASE)
    await guest.page.getByText('這個 Aina 只允許用 Pocket ID 登入。').waitFor()
    assert((await guest.page.getByLabel('密碼').count()) === 0, 'no password field')
    assert((await guest.page.getByRole('button', { name: /passkey/ }).count()) === 0, 'no passkey button')
    await checkIconsOpaque(guest.page)
    await shot(guest.page, 'login-only')
    await guest.close()
  })

  await step('手機深色：管理頁的 SSO', async () => {
    const phone = await open(browser, { scheme: 'dark', mobile: true })
    idp.signIn(people.ann)
    await phone.page.goto(`${BASE}/admin/login`)
    await phone.page.getByRole('button', { name: '用 Pocket ID 登入' }).click()
    await phone.page.getByText(/最近一次同步/).waitFor()
    const wide = await phone.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert(wide <= 0, `the page is ${wide}px too wide`)
    await checkIconsOpaque(phone.page)
    await shotSso(phone.page, 'admin-mobile-dark')
    await phone.close()
  })

  await step('Pocket ID 停機時 Aina 照常啟動，登入頁說明連不上', async () => {
    await idp.stop()
    await stopServer()
    await startServer()
    const locked = await open(browser)
    await locked.page.goto(BASE)
    await locked.page.getByRole('button', { name: '用 Pocket ID 登入' }).click()
    await locked.page.getByRole('alert').getByText('現在連不上身分服務').waitFor()
    await shot(locked.page, 'login-down')

    const made = spawnSync('bun', ['server/src/cli.ts', 'login-link', 'ann'], { cwd: REPO, env, encoding: 'utf8' })
    const link = made.stdout.match(/https?:\/\/\S+\/auth\/login\/\S+/)?.[0]
    assert(link, `a login link: ${made.stdout}${made.stderr}`)
    await locked.page.goto(link)
    await locked.page.getByRole('button', { name: '登入' }).click()
    await signedIn(locked.page)
    await locked.page.goto(`${BASE}/admin/login`)
    await locked.page.getByRole('switch', { name: '只允許 SSO 登入' }).click()
    await locked.page.getByText('密碼和 passkey 可以登入了').first().waitFor()
    await locked.close()
  })

  await step('伺服器紀錄裡沒有 client secret 和 SCIM token', async () => {
    assert(!serverLog.includes(idp.clientSecret) && !serverLog.includes(token), 'a secret is in the log')
  })

  await admin.close()
  await bob.close()
  await browser.close()

  const okCount = steps.filter((s) => s.ok).length
  console.log(
    `\nsso: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors, ${expectedHttp} expected 401/409/503 responses`,
  )
  for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
  for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
  if (okCount !== steps.length || consoleErrors.length) failed = true

  for (const [from, to] of Object.entries(PUBLISH)) {
    const src = join(OUT, `${from}.png`)
    const dest = join(ASSETS, `${to}.png`)
    try {
      copyFileSync(src, dest)
    } catch {
      console.log(`  ASSET missing ${from}.png`)
      failed = true
      continue
    }
    const kb = statSync(dest).size / 1024
    if (kb > 200) {
      console.log(`  ASSET ${to}.png is ${kb.toFixed(0)} KB, over the 200 KB limit`)
      failed = true
    }
  }
} finally {
  await stopServer()
  await idp.stop()
  rmSync(dataDir, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
