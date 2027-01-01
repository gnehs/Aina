/**
 * The built web app in each of its languages (docs/decisions/59), in Chromium and WebKit against a real server:
 * the login page, a doc, a database and the settings all say something in that language, its own
 * numbers and font are used, and no other language is fetched. Then a person chooses another language while a
 * page they just made is still on its way: it arrives, and only then the page loads again. Beside that, a phone in
 * English follows what its person chose on the computer, when they log in and when they come back to an old page.
 * Screenshots go to web/out/languages/.
 *
 *   VERIFY_PORT=4000 bun scripts/verify-languages.ts   (after build:web; WebKit from PLAYWRIGHT_BROWSERS_PATH)
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContext, chromium, type Page, webkit } from 'playwright'
import { type Language, languageNames, languages } from '../../server/src/core/languages'
import { text as en } from '../src/languages/en'
import { text as ja } from '../src/languages/ja'
import { text as zhCN } from '../src/languages/zh-CN'
import { type WebWords, text as zhTW } from '../src/text'
import { assert, call, createScript, setupLink, signUp, startServer, startWorkspace, stopServer } from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3996)
const BASE = `http://localhost:${PORT}`
const words: Record<Language, WebWords> = { 'zh-TW': zhTW, en, ja, 'zh-CN': zhCN }
const fonts = { 'zh-TW': 'PingFang TC', en: '-apple-system', ja: 'Hiragino Sans', 'zh-CN': 'PingFang SC' }
const dates = {
  'zh-TW': /20\d\d\/\d+\/\d+ 週./,
  en: /(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d+, 20\d\d/,
  ja: /20\d\d\/\d+\/\d+\([月火水木金土日]\)/,
  'zh-CN': /20\d\d\/\d+\/\d+ 周./,
}
/** What BlockNote says itself in each. */
const packages = { 'zh-TW': '粗體', en: 'Bold', ja: '太字', 'zh-CN': '加粗' }

const { step, track, open, openTab, shot, measured, finish } = createScript({
  name: 'languages',
  expected: /status of 401/,
  pictures: {},
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-languages-'))
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' })
const link = await setupLink(server)
const password = 'verify-only-password-1'

/** Every script the page fetched, by the language its name says. */
function watchScripts(page: Page) {
  const seen = new Set<string>()
  page.on('response', (r) => {
    const name = r.url().match(/\/assets\/(.*)\.js$/)?.[1]
    if (name) seen.add(name)
  })
  return {
    languages: () => new Set([...seen].flatMap((n) => n.match(/^(?:words-)?(zh-TW|zh-CN|en|ja)-[\w-]{8}$/)?.[1] ?? [])),
    count: (l: Language) => [...seen].filter((n) => new RegExp(`^(words-)?${l}-[\\w-]{8}$`).test(n)).length,
  }
}

/** Someone whose browser, and page, are in `l`. */
async function visit(
  browser: Browser,
  l: Language,
  storageState?: Awaited<ReturnType<BrowserContext['storageState']>>,
) {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 860 },
    timezoneId: 'Asia/Taipei',
    locale: l,
    ...(storageState && { storageState }),
  })
  return { context, page: await openTab(context) }
}

/** Chosen on a computer, read on a phone whose browser is in English. */
async function phoneFollows() {
  const step = track()
  const { base, setup, browser, stop } = await startWorkspace(PORT + 1, {
    env: { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' },
  })
  const computer = await open(browser)
  const phone = await open(browser, { mobile: true, screen: { locale: 'en-US' } })
  const choose = (language: Language) =>
    call(computer.page, 'account.update_profile', { displayName: '小安', timezone: 'Asia/Taipei', language })
  /** The workspace, empty as it is, in words of `l`. */
  const reads = (l: Language) =>
    phone.page.getByRole('button', { name: words[l].main.createFirst, exact: true }).waitFor()

  await step(
    phone.page,
    'logging in on a phone in English opens Aina in the language chosen on the computer',
    async () => {
      await signUp(computer.page, setup)
      await call(computer.page, 'account.set_password', { newPassword: password })
      const { username } = await call<{ username: string }>(computer.page, 'account.me', {})
      await choose('zh-TW')
      await phone.page.goto(base)
      await phone.page.getByRole('heading', { name: en.signIn.title, exact: true }).waitFor()
      await phone.page.locator('input[name="username"]').fill(username)
      await phone.page.locator('input[type="password"]').fill(password)
      await phone.page.locator('button[type="submit"]').first().click()
      await reads('zh-TW')
    },
  )
  await step(phone.page, 'going back to a page from before another language was chosen', async () => {
    await phone.page.goto(`${base}/healthz`)
    await choose('ja')
    await phone.page.goBack()
    await reads('ja')
  })
  await browser.close()
  await stop()
}
const phone = phoneFollows()

const browser = await chromium.launch()
const ann = await open(browser)
type Tree = { basis: number; tree: { id: string; title: string; kind: string }[] }
const at = { projectId: '', doc: '', database: '' }

await step(ann.page, 'an account with a doc and a database', async () => {
  const { page } = ann
  await page.goto(link)
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('Ann')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await page.waitForURL(/\/p\/[^/]+\/n\//, { timeout: 30_000 })
  await call(page, 'account.set_password', { newPassword: password })
  const { projects } = await call<{ projects: { id: string }[] }>(page, 'projects.list', {})
  for (const { id } of projects) {
    const { tree } = await call<Tree>(page, 'projects.get', { projectId: id })
    // The sample trip is the one with more than one doc.
    if (tree.filter((n) => n.kind === 'doc').length < 2) continue
    const of = (kind: string) => tree.find((n) => n.kind === kind)?.id ?? ''
    Object.assign(at, { projectId: id, doc: of('doc'), database: of('database') })
  }
  assert(at.doc && at.database, 'the sample trip has one of each')
})
const state = await ann.context.storageState()

const engines = [{ name: 'chromium', browser }]
if (existsSync(webkit.executablePath())) engines.push({ name: 'webkit', browser: await webkit.launch() })
else measured.push('WebKit is not here, so it was not checked')

for (const engine of engines) {
  for (const l of languages) {
    const t = words[l]
    const stranger = await visit(engine.browser, l)
    const fetched = watchScripts(stranger.page)
    await step(stranger.page, `${engine.name} ${l}: the login page`, async () => {
      await stranger.page.goto(BASE)
      await stranger.page.getByRole('heading', { name: t.signIn.title, exact: true }).waitFor()
      assert((await stranger.page.locator('html').getAttribute('lang')) === l, 'the page says its language')
      assert([...fetched.languages()].join() === l, `fetched ${[...fetched.languages()].join()}`)
      const font = await stranger.page.evaluate(() => getComputedStyle(document.body).fontFamily)
      assert(font.replaceAll('"', '').startsWith(fonts[l]), `the font is ${font}`)
      if (engine.browser === browser) await shot(stranger.page, `login-${l}`)
    })
    await stranger.context.close()

    const { page, context } = await visit(engine.browser, l, state)
    const scripts = watchScripts(page)
    const go = (path: string) => page.goto(`${BASE}${path}`)
    await step(page, `${engine.name} ${l}: a doc, a database and the settings`, async () => {
      await go(`/p/${at.projectId}/n/${at.doc}`)
      const line = page.locator('.doc-editor .bn-block-content').first()
      await line.waitFor()
      await line.dblclick()
      await page.getByRole('button', { name: packages[l], exact: true }).first().waitFor()
      if (engine.browser === browser) await shot(page, `doc-${l}`)

      await go(`/p/${at.projectId}/n/${at.database}`)
      // The trip's first table also has a calendar, named in the language the sample was made in.
      await page.locator('button.db-view').click()
      await page.locator('.db-view-list').getByRole('button', { name: '月曆', exact: true }).click()
      const day = page.locator('.db-day-add').first()
      await day.waitFor({ state: 'attached' })
      const label = await day.getAttribute('aria-label')
      assert(label && dates[l].test(label), `a day is ${label}`)
      if (engine.browser === browser) await shot(page, `database-${l}`)

      await go('/settings')
      const choice = page.getByRole('combobox', { name: t.settings.language, exact: true })
      await choice.waitFor()
      const offered = await choice.locator('option').allTextContents()
      assert(offered.join() === [t.settings.languageOfBrowser, ...Object.values(languageNames)].join(), offered.join())
      if (engine.browser === browser) await shot(page, `settings-${l}`)
      assert([...scripts.languages()].join() === l, `fetched ${[...scripts.languages()].join()}`)
      assert(scripts.count(l) === 2, `${scripts.count(l)} scripts of words, not Aina's and BlockNote's`)
    })
    await context.close()
  }
}

await step(ann.page, 'choosing another language waits for a page on its way, then loads again', async () => {
  const { page } = ann
  await page.goto(`${BASE}/p/${at.projectId}`)
  const order: string[] = []
  await page.route('**/api/actions/tree.create_node', async (route) => {
    await Bun.sleep(1500)
    await route.continue()
  })
  page.on('response', (r) => {
    if (r.url().endsWith('/tree.create_node')) order.push('made')
    if (r.url().endsWith('/account.update_profile')) order.push(`chosen ${r.request().postDataJSON().language}`)
  })
  await page.evaluate(() => {
    ;(window as Window & { before?: boolean }).before = true
  })
  await page
    .getByRole('button', { name: /在「.*」裡面新增$/ })
    .first()
    .click({ force: true })
  await page.getByRole('menuitem', { name: '文件', exact: true }).click()
  await page.getByRole('button', { name: /帳號選單/ }).click()
  await page.getByRole('menuitem', { name: zhTW.settings.title, exact: true }).click()
  await page.getByRole('combobox', { name: '語言', exact: true }).selectOption('ja')
  await page.waitForFunction(() => !(window as Window & { before?: boolean }).before)
  assert(order.join() === 'chosen ja,made', order.join())
})

await phone
for (const e of engines) await e.browser.close()
await stopServer(server)
rmSync(work, { recursive: true, force: true })
finish()
