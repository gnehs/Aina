/**
 * Daily login in headless Chromium against real servers: the admin invites a second person, who sets a
 * password through the invite link, signs in with it, adds a passkey (a CDP virtual authenticator),
 * signs in with that, is disabled and lands on the sign-in page on the next action, then uses a reset
 * link, which wipes the passkey, tells bob once, and lands in bob's security record. The admin cannot
 * turn password login off while accounts have no passkey. Every page runs under the server's CSP; a
 * blocked resource shows up as a console error and fails the run. A second server whose AINA_ORIGIN is plain HTTP on a non-localhost name checks that passkeys
 * are hidden there. Screenshots go to web/out/auth/; the chosen ones are copied to
 * docs/decisions/assets/auth-*.png. Exits non-zero on any failed step or unexpected console error.
 *
 *   bun run --cwd web verify     build, then check (this runs after scripts/verify.ts)
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, chromium, type Page } from 'playwright'
import { removeSamples } from './harness'
import { closeSettings, openSettings, pickMore, settingsDialog } from './settings'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'auth')
const ASSETS = process.env.VERIFY_PICTURES ? join(REPO, 'docs/decisions/assets') : join(REPO, 'web/out/for-docs')
/** The base port is the first scenario's; this one runs two servers beside it. */
const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 1
const BASE = `http://localhost:${PORT}`
const HTTP_PORT = PORT + 1
/** A plain-HTTP name that is not localhost: browsers refuse WebAuthn there. */
const HTTP_BASE = `http://aina.test:${HTTP_PORT}`
// Test values for a throwaway data folder.
const BOB = { username: 'bob', displayName: '小布', password: 'verify-only-password-1' }
const BOB_RESET = 'verify-only-password-2'

/**
 * Statuses the app gets on purpose: no login yet, a wrong password, a disabled account, and (409) the
 * refused attempt to turn password login off.
 */
const EXPECTED_HTTP = /Failed to load resource: the server responded with a status of (401|404|409)/

const PUBLISH: Record<string, string> = {
  'admin-invite': 'auth-admin-invite',
  'invite-page': 'auth-invite',
  'login-wrong-password': 'auth-login-error',
  'settings-passkey': 'auth-settings',
  'admin-users': 'auth-admin-users',
  'disabled-login': 'auth-disabled',
  'reset-page': 'auth-reset',
  'reset-notice': 'auth-reset-notice',
  'security-log': 'auth-security-log',
  'login-http': 'auth-login-http',
  'settings-mobile-dark': 'auth-settings-mobile-dark',
}

type StepResult = { step: string; ok: boolean; detail?: string }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

function startServer(
  dataDir: string,
  port: number,
  origin: string | null,
): { proc: ChildProcess; setupLink: Promise<string> } {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: dataDir, PORT: String(port), AINA_ORIGIN: origin ?? '' },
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

type Viewer = { page: Page; close: () => Promise<void> }
const consoleErrors: string[] = []
let expectedHttp = 0

async function open(
  browser: Browser,
  opts: { scheme?: 'light' | 'dark'; mobile?: boolean; authenticator?: boolean } = {},
): Promise<Viewer> {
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
    if (EXPECTED_HTTP.test(m.text())) expectedHttp++
    else consoleErrors.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  if (opts.authenticator) {
    const cdp = await context.newCDPSession(page)
    await cdp.send('WebAuthn.enable', { enableUI: false })
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    })
  }
  return { page, close: () => context.close() }
}

async function shot(page: Page, name: string) {
  mkdirSync(OUT, { recursive: true })
  await page.waitForTimeout(200)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
}

async function checkIconsOpaque(page: Page): Promise<string[]> {
  // Toasts fade in; check once they have arrived.
  await page.waitForTimeout(700)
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

/** One notification shows at a time and older ones wait their turn, so close each as it comes forward. */
async function dismissToasts(page: Page) {
  for (let left = 10; left > 0; left--) {
    const front = await page.$('.aina-toast:not([data-ending-style])')
    if (!front) break
    await (await front.$('.aina-icon-button'))?.click()
    await front.waitForElementState('hidden')
  }
  assert((await page.locator('.aina-toast').count()) === 0, 'every notification closed and left the page')
}

/** Said at the password, which has the keyboard again and is read out with what is wrong. */
async function refused(page: Page) {
  // In the form: for a few seconds the same words are also in the hidden place they are read out from.
  await page.getByRole('form', { name: '登入 Aina' }).getByText('帳號或密碼不正確').waitFor()
  const said = await page.evaluate(() => {
    const at = document.activeElement
    const about = document.getElementById(at?.getAttribute('aria-describedby') ?? '')
    return [at?.getAttribute('name'), at?.getAttribute('aria-invalid'), about?.textContent]
  })
  assert(said.join() === 'password,true,帳號或密碼不正確', `the password says what is wrong: ${said.join()}`)
}

async function signedIn(page: Page) {
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
}

async function accountMenu(page: Page, item: string) {
  await page.getByRole('button', { name: /^帳號選單/ }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

async function signOut(page: Page) {
  await accountMenu(page, '登出')
  await page.getByRole('heading', { name: '登入 Aina' }).waitFor()
}

/** The link the admin page shows once, read from its field. */
async function issuedLink(page: Page, label: string): Promise<string> {
  const field = page.getByRole('textbox', { name: label })
  await field.waitFor()
  const value = await field.inputValue()
  assert(value.startsWith(`${BASE}/auth/`), `issued link is absolute: ${value}`)
  return value
}

const steps: StepResult[] = []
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

const dataDir = mkdtempSync(join(tmpdir(), 'aina-verify-auth-'))
const httpDataDir = mkdtempSync(join(tmpdir(), 'aina-verify-auth-http-'))
const server = startServer(dataDir, PORT, null)
const httpServer = startServer(httpDataDir, HTTP_PORT, HTTP_BASE)
let failed = false
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
try {
  const setup = await server.setupLink
  // aina.test resolves to this machine, never through a proxy from the environment.
  const browser = await chromium.launch({
    args: ['--host-resolver-rules=MAP aina.test 127.0.0.1', '--proxy-server=direct://'],
  })
  const admin = await open(browser)
  const bob = await open(browser, { authenticator: true })
  let invite = ''
  let reset = ''

  await step('管理員用啟動紀錄的連結建立帳號', async () => {
    const res = await admin.page.goto(setup)
    const csp = res?.headers()['content-security-policy'] ?? ''
    assert(csp.includes("script-src 'self'") && csp.includes("frame-ancestors 'none'"), `CSP: ${csp}`)
    await admin.page.locator('input[name="username"]').fill('ann')
    await admin.page.locator('input[name="displayName"]').fill('小安')
    await admin.page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(admin.page)
    await signedIn(admin.page)
  })

  await step('管理員在「設定」產生給 bob 的邀請連結', async () => {
    await openSettings(admin.page, '帳號和邀請')
    await settingsDialog(admin.page).getByRole('button', { name: '邀請', exact: true }).click()
    await admin.page.getByLabel('帳號名稱（選填）').fill(BOB.username)
    await admin.page.getByRole('button', { name: '產生邀請連結' }).click()
    invite = await issuedLink(admin.page, '邀請連結')
    assert(invite.includes('/auth/invite/'), 'an invite link')
    await admin.page.getByRole('button', { name: '複製連結' }).click()
    await admin.page.getByRole('dialog', { name: '把連結傳給對方' }).getByText('已複製').waitFor()
    assert((await admin.page.evaluate(() => navigator.clipboard.readText())) === invite, 'copied the link')
    await shot(admin.page, 'admin-invite')
    await admin.page.getByRole('button', { name: '完成', exact: true }).click()
    await admin.page.getByRole('list', { name: '等待加入' }).getByText('給 bob').waitFor()
  })

  await step('bob 打開邀請連結，設定密碼建立帳號', async () => {
    await bob.page.goto(invite)
    await bob.page.getByRole('heading', { name: '加入 Aina' }).waitFor()
    const tz = await bob.page.locator('input[name="timezone"]').first().inputValue()
    assert(tz === 'Asia/Taipei', `time zone from the browser: ${tz}`)
    await bob.page.locator('input[name="displayName"]').fill(BOB.displayName)
    await bob.page.locator('input[name="password"]').fill(BOB.password)
    await shot(bob.page, 'invite-page')
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
    await signedIn(bob.page)
    await bob.page.getByRole('heading', { name: '還沒有專案', level: 1 }).waitFor()
  })

  await step('邀請連結只能用一次', async () => {
    const again = await bob.page.context().newPage()
    const r = await again.goto(invite)
    assert(r?.status() === 404, `a used invite is gone: ${r?.status()}`)
    await again.close()
  })

  await step('bob 登出，打錯密碼看到說明，再用密碼登入', async () => {
    await signOut(bob.page)
    await bob.page.getByLabel('帳號名稱').fill(BOB.username)
    await bob.page.getByLabel('密碼').fill('not-the-password')
    await bob.page.getByRole('button', { name: '登入', exact: true }).click()
    await refused(bob.page)
    await shot(bob.page, 'login-wrong-password')
    await bob.page.getByLabel('密碼').fill(BOB.password)
    await bob.page.getByRole('button', { name: '登入', exact: true }).click()
    await signedIn(bob.page)
  })

  await step('bob 在帳號設定新增 passkey', async () => {
    await openSettings(bob.page, '個人資料')
    assert(
      (await bob.page.getByRole('combobox', { name: '時區' }).inputValue()) === 'Asia/Taipei',
      'the invite saved the browser time zone',
    )
    await openSettings(bob.page, '登入方式')
    await bob.page.getByRole('button', { name: '新增 passkey' }).click()
    await bob.page.getByText('已新增 passkey').first().waitFor()
    const list = bob.page.getByRole('list', { name: 'Passkey' })
    await list.getByRole('listitem').first().waitFor()
    assert((await list.getByRole('listitem').count()) === 1, 'one passkey listed')
    const bad = await checkIconsOpaque(bob.page)
    assert(bad.length === 0, bad.join('; '))
    await list.getByRole('button', { name: /的其他動作$/ }).click()
    await bob.page.getByRole('menuitem', { name: '改名' }).click()
    await bob.page.getByLabel('Passkey 的名稱').fill('書房的電腦')
    await bob.page.keyboard.press('Enter')
    await list.getByText('書房的電腦').waitFor()
    await pickMore(bob.page, '書房的電腦', '改名')
    await bob.page.keyboard.press('Escape')
    await list.locator('button:focus[aria-label="「書房的電腦」的其他動作"]').waitFor()
    await shot(bob.page, 'settings-passkey')
  })

  const signedInAsBob = async () => {
    const me = await bob.page.evaluate(() =>
      fetch('/api/actions/account.me', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }).then((r) => r.json()),
    )
    assert(JSON.stringify(me).includes(BOB.displayName), `signed in as bob: ${JSON.stringify(me).slice(0, 120)}`)
  }

  await step('bob 登出，帳號欄位的自動填入提供 passkey 並登入', async () => {
    await closeSettings(bob.page)
    await signedIn(bob.page)
    // The virtual authenticator answers the autofill request on its own, as if the person picked it.
    const passkeyLogin = bob.page.waitForResponse(
      (r) => r.url().endsWith('/auth/passkey') && r.request().method() === 'POST',
    )
    await accountMenu(bob.page, '登出')
    assert((await passkeyLogin).status() === 200, 'the autofill passkey login succeeded')
    await signedIn(bob.page)
    await signedInAsBob()
  })

  await step('bob 登出，按「用 passkey 登入」登入', async () => {
    // A browser without passkey autofill: only the button is left. The init script applies from the
    // next document on, so reload before signing out: the current page still offers autofill, and the
    // virtual authenticator would answer it at once and sign bob straight back in.
    await bob.page.addInitScript(() => {
      Object.defineProperty(PublicKeyCredential, 'getClientCapabilities', {
        value: async () => ({ conditionalGet: false }),
      })
    })
    await bob.page.reload()
    await signedIn(bob.page)
    await signOut(bob.page)
    await bob.page.getByRole('button', { name: '用 passkey 登入' }).click()
    await signedIn(bob.page)
    await signedInAsBob()
  })

  await step('管理員停用 bob', async () => {
    await admin.page.reload()
    await settingsDialog(admin.page).waitFor()
    const row = admin.page
      .getByRole('list', { name: '帳號' })
      .getByRole('listitem')
      .filter({ hasText: BOB.displayName })
    await row.getByText(/passkey ×1/).waitFor()
    await pickMore(admin.page, BOB.displayName, '停用帳號')
    await row.getByText('已停用').waitFor()
  })

  await step('bob 的下一個動作回到登入頁', async () => {
    await bob.page.getByRole('button', { name: '新增專案' }).click()
    const dialog = bob.page.getByRole('dialog', { name: '新增專案' })
    await dialog.getByLabel('專案名稱').fill('停用後')
    await dialog.getByLabel('專案名稱').press('Enter')
    await bob.page.getByRole('heading', { name: '登入 Aina' }).waitFor()
    await bob.page.getByLabel('帳號名稱').fill(BOB.username)
    await bob.page.getByLabel('密碼').fill(BOB.password)
    await bob.page.getByRole('button', { name: '登入', exact: true }).click()
    await refused(bob.page)
    await shot(bob.page, 'disabled-login')
  })

  await step('管理員啟用 bob，產生重設連結', async () => {
    const row = admin.page
      .getByRole('list', { name: '帳號' })
      .getByRole('listitem')
      .filter({ hasText: BOB.displayName })
    await pickMore(admin.page, BOB.displayName, '啟用帳號')
    await row.getByText('已停用').waitFor({ state: 'detached' })
    await pickMore(admin.page, BOB.displayName, '產生重設連結')
    await admin.page.getByRole('dialog', { name: `給 ${BOB.displayName} 的重設連結` }).waitFor()
    reset = await issuedLink(admin.page, '重設連結')
    assert(reset.includes('/auth/reset/'), 'a reset link')
    await admin.page.getByRole('button', { name: '完成', exact: true }).click()
    await admin.page.getByRole('list', { name: '還沒使用的重設連結' }).getByText(`重設「${BOB.displayName}」`).waitFor()
    const bad = await checkIconsOpaque(admin.page)
    assert(bad.length === 0, bad.join('; '))
    await dismissToasts(admin.page)
    await row.scrollIntoViewIfNeeded()
    await shot(admin.page, 'admin-users')
  })

  await step('bob 用重設連結設新密碼並登入', async () => {
    await bob.page.goto(reset)
    await bob.page.getByRole('heading', { name: '重設登入方式' }).waitFor()
    await bob.page.locator('input[name="password"]').fill(BOB_RESET)
    await shot(bob.page, 'reset-page')
    await bob.page.getByRole('button', { name: '設定新密碼並登入' }).click()
    await signedIn(bob.page)
  })

  await step('bob 登入後看到帳號被重設的通知，打開帳號安全紀錄', async () => {
    const notice = bob.page.getByRole('alertdialog', { name: '你的帳號剛被重設過' })
    await notice.getByText(/管理員「小安」產生的重設連結/).waitFor()
    await shot(bob.page, 'reset-notice')
    await notice.getByRole('button', { name: '查看帳號安全紀錄' }).click()
    await settingsDialog(bob.page).waitFor()
    const log = bob.page.getByRole('list', { name: '帳號安全紀錄' })
    await log.getByText(/重設了帳號/).waitFor()
    for (const line of ['管理員「小安」產生了重設連結', '管理員「小安」停用了帳號', '管理員「小安」啟用了帳號']) {
      assert((await log.getByText(line).count()) === 1, `the record shows: ${line}`)
    }
    await log.getByText(/你新增了 passkey/).waitFor()
    await log.scrollIntoViewIfNeeded()
    await shot(bob.page, 'security-log')
    await bob.page.reload()
    await bob.page.getByRole('list', { name: '帳號安全紀錄' }).waitFor()
    assert((await bob.page.getByRole('alertdialog').count()) === 0, 'the notice shows once')
    await openSettings(bob.page, '登入方式')
    await bob.page.getByText('還沒有 passkey。').waitFor()
  })

  await step('重設連結用掉後從清單消失；有人沒有 passkey 時不能關閉密碼登入', async () => {
    await admin.page.reload()
    await admin.page.getByRole('list', { name: '帳號' }).waitFor()
    assert((await admin.page.getByText('還沒使用的重設連結').count()) === 0, 'the used link is listed no more')
    await openSettings(admin.page, '登入和 SSO')
    const toggle = admin.page.getByRole('switch', { name: '允許用密碼登入' })
    await toggle.click()
    await admin.page.getByText(/這些帳號還沒有 passkey.*小安、小布/).waitFor()
    assert(await toggle.isChecked(), 'password login stays on')
    await dismissToasts(admin.page)
  })

  await step('手機深色：設定', async () => {
    const phone = await open(browser, { scheme: 'dark', mobile: true })
    try {
      await phone.page.goto(BASE)
      await phone.page.getByLabel('帳號名稱').fill(BOB.username)
      await phone.page.getByLabel('密碼').fill(BOB_RESET)
      await phone.page.getByRole('button', { name: '登入', exact: true }).click()
      await phone.page.getByRole('button', { name: '打開側邊欄' }).waitFor()
      await phone.page.goto(`${BASE}/settings/devices`)
      await phone.page.getByRole('list', { name: '帳號安全紀錄' }).getByRole('listitem').first().waitFor()
      const bad = await checkIconsOpaque(phone.page)
      assert(bad.length === 0, bad.join('; '))
      await shot(phone.page, 'settings-mobile-dark')
    } finally {
      await phone.close()
    }
  })

  await step('HTTP 而且不是 localhost：登入頁不提供 passkey 並說明原因', async () => {
    await httpServer.setupLink
    const plain = await open(browser)
    try {
      await plain.page.goto(HTTP_BASE)
      await plain.page.getByRole('heading', { name: '登入 Aina' }).waitFor()
      assert(!(await plain.page.evaluate(() => isSecureContext)), 'plain HTTP is not a secure context')
      await plain.page.getByText(/這個網址是 HTTP，瀏覽器不允許 passkey/).waitFor()
      assert((await plain.page.getByRole('button', { name: '用 passkey 登入' }).count()) === 0, 'no passkey button')
      const methods = await plain.page.evaluate(() => fetch('/auth/methods').then((r) => r.json()))
      assert(methods.passkey === false && methods.password === true, `methods: ${JSON.stringify(methods)}`)
      await shot(plain.page, 'login-http')
    } finally {
      await plain.close()
    }
  })

  await admin.close()
  await bob.close()
  await browser.close()

  const okCount = steps.filter((s) => s.ok).length
  console.log(
    `\nauth: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors, ${expectedHttp} expected 401/404 responses`,
  )
  for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
  for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
  if (okCount !== steps.length || consoleErrors.length) failed = true

  mkdirSync(ASSETS, { recursive: true })
  for (const [from, to] of Object.entries(PUBLISH)) {
    const src = join(OUT, `${from}.png`)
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
} finally {
  server.proc.kill()
  httpServer.proc.kill()
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(httpDataDir, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
