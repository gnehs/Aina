/**
 * The built web app in each of its languages (docs/decisions/59), in Chromium and WebKit against a real server:
 * the login page, a doc, a database, a sheet and the settings all say something in that language, its own
 * numbers and font are used, and no other language is fetched. Then a person chooses another language while a
 * page they just made is still on its way: it arrives, and only then the page loads again.
 * Screenshots go to web/out/languages/.
 *
 *   VERIFY_PORT=4000 bun scripts/verify-languages.ts   (after build:web; WebKit from PLAYWRIGHT_BROWSERS_PATH)
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContext, chromium, type Page, webkit } from 'playwright'
import { type Language, languageNames, languages, original } from '../../server/src/core/languages'
import { text as en } from '../src/languages/en'
import { text as ja } from '../src/languages/ja'
import { text as zhCN } from '../src/languages/zh-CN'
import { type WebWords, text as zhTW } from '../src/text'
import { assert, call, createScript, setupLink, startServer, stopServer } from './harness'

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
/** What Univer and BlockNote say themselves in each. */
const packages = {
  'zh-TW': { sheet: '資料', doc: '粗體' },
  en: { sheet: 'Data', doc: 'Bold' },
  ja: { sheet: 'データ', doc: '太字' },
  'zh-CN': { sheet: '数据', doc: '加粗' },
}

const { step, open, openTab, shot, measured, finish } = createScript({
  name: 'languages',
  expected: /status of 401/,
  pictures: {},
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-languages-'))
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' })
const link = await setupLink(server)
const password = 'verify-only-password-1'

const pageFile = (l: Language) => join(import.meta.dir, '../dist', l === original ? 'index.html' : `index.${l}.html`)
/** The page of `l`, whichever the server would choose, under the headers it sends. */
async function speak(context: BrowserContext, l: Language) {
  await context.route(
    (url) => url.origin === BASE && !/\/(api|auth|assets|app)\//.test(url.pathname),
    async (route) => {
      if (route.request().resourceType() !== 'document') return route.continue()
      const response = await route.fetch()
      await route.fulfill({ response, body: readFileSync(pageFile(l), 'utf8') })
    },
  )
}

/** Every script the page fetched, by the language its name says. */
function watchScripts(page: Page) {
  const seen = new Set<string>()
  page.on('response', (r) => {
    const name = r.url().match(/\/assets\/(.*)\.js$/)?.[1]
    if (name) seen.add(name)
  })
  return {
    languages: () => new Set([...seen].flatMap((n) => n.match(/(?:words-)?(zh-TW|zh-CN|en|ja)-[\w-]{8}$/)?.[1] ?? [])),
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
  await speak(context, l)
  return { context, page: await openTab(context) }
}

const browser = await chromium.launch()
const ann = await open(browser)
type Tree = { basis: number; tree: { id: string; title: string; kind: string }[] }
const at = { projectId: '', doc: '', database: '', sheet: '' }

await step(ann.page, 'an account with a doc, a database and a sheet', async () => {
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
    const sheet = tree.find((n) => n.kind === 'sheet')
    if (!sheet) continue
    const of = (kind: string) => tree.find((n) => n.kind === kind)?.id ?? ''
    Object.assign(at, { projectId: id, doc: of('doc'), database: of('database'), sheet: sheet.id })
  }
  assert(at.doc && at.database && at.sheet, 'the sample trip has one of each')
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
    await step(page, `${engine.name} ${l}: a doc, a database, a sheet and the settings`, async () => {
      await go(`/p/${at.projectId}/n/${at.doc}`)
      const line = page.locator('.doc-editor .bn-block-content').first()
      await line.waitFor()
      await line.dblclick()
      await page.getByRole('button', { name: packages[l].doc, exact: true }).first().waitFor()
      if (engine.browser === browser) await shot(page, `doc-${l}`)

      await go(`/p/${at.projectId}/n/${at.database}`)
      await page.getByText('訂位', { exact: true }).first().click()
      const day = page.locator('.db-day-add').first()
      await day.waitFor({ state: 'attached' })
      const label = await day.getAttribute('aria-label')
      assert(label && dates[l].test(label), `a day is ${label}`)
      if (engine.browser === browser) await shot(page, `database-${l}`)

      await go(`/p/${at.projectId}/n/${at.sheet}`)
      await page.waitForFunction(() => document.querySelector('.sheet-host[data-status="ready"] canvas'))
      await page.locator('.sheet-host').getByText(packages[l].sheet, { exact: true }).first().waitFor()
      if (engine.browser === browser) await shot(page, `sheet-${l}`)

      await go('/settings')
      const choice = page.getByRole('combobox', { name: t.settings.language, exact: true })
      await choice.waitFor()
      const offered = await choice.locator('option').allTextContents()
      assert(offered.join() === [t.settings.languageOfBrowser, ...Object.values(languageNames)].join(), offered.join())
      if (engine.browser === browser) await shot(page, `settings-${l}`)
      assert([...scripts.languages()].join() === l, `fetched ${[...scripts.languages()].join()}`)
      assert(scripts.count(l) === 3, `${scripts.count(l)} scripts of words, not Aina's, BlockNote's and Univer's`)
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

for (const e of engines) await e.browser.close()
await stopServer(server)
rmSync(work, { recursive: true, force: true })
finish()
