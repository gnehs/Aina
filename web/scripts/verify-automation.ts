/**
 * Schedules, webhooks and secrets, with a real server and another service on this machine. 小安 has an
 * address called by a schedule and forwards what a webhook receives. Her agent makes an automation of its
 * own through MCP, which waits for her because it goes somewhere new. Archiving stops all of it and then
 * asks what to start again.
 * Logins and keys are kept in the password manager, in the settings and of the project. Then a phone in the dark
 * theme.
 *
 * Nothing goes to the internet. The schedules are run by hand: their times are for the server's tests,
 * which have a clock of their own.
 *
 * Screenshots go to web/out/automation/, the chosen ones to docs/decisions/assets/automation-*.png. Exits
 * non-zero on any failed step or console error (CSP violations included).
 *
 *   VERIFY_PORT=4000 bun scripts/verify-automation.ts    when the default port is taken
 */
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Locator, Page } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  must,
  signUp,
  startWorkspace,
  tool,
} from './harness'
import { closeSettings, itemDialog, openSettings, settingsDialog } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3987)
const PROJECT = '東京賞櫻'
const AGENT = 'Rakazo'
const OUT = new URL('../out/automation/', import.meta.url).pathname

const { track, open, shot, finish } = createScript({
  name: 'automation',
  expected: /status of 4(00|22)/,
  pictures: {
    form: 'automation-form',
    webhook: 'automation-webhook',
    asks: 'automation-asks',
    reopen: 'automation-reopen',
    secrets: 'automation-secrets',
    passwords: 'automation-passwords',
    'passwords-mobile-dark': 'automation-passwords-mobile-dark',
    'desktop-dark': 'automation-desktop-dark',
    'mobile-dark': 'automation-mobile-dark',
    'mobile-form': 'automation-mobile-form',
  },
})

type Received = { path: string; body: string }
const received: Received[] = []
let answer = () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })
const service = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const { pathname: path } = new URL(req.url)
    received.push({ path, body: await req.text() })
    return answer()
  },
})
const SERVICE = `127.0.0.1:${service.port}`

/**
 * 小安 with a project and an agent, on a server of their own: a track sees nothing of what the others make.
 * The first step of the track is getting there.
 */
async function arrive(nth: number, what: string) {
  const step = track()
  const at = await startWorkspace(PORT + nth, {
    env: { AINA_BROWSER: 'off', AINA_TERMINAL: 'off', AINA_AUTOMATION_ALLOW_PRIVATE: SERVICE },
  })
  const ann = await open(at.browser)
  const { page } = ann
  let projectId = ''
  let mcp: Client | null = null
  await step(page, `${what}：小安建立帳號和專案，接上一個 AI 夥伴`, async () => {
    await signUp(page, at.setup)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    const agentId = (await call<{ id: string }>(page, 'agents.create', { name: AGENT })).id
    const issue = { agentId, name: null, expiresAt: null }
    mcp = await connect(`${at.base}/mcp`, (await call<{ token: string }>(page, 'agents.issue_token', issue)).token)
  })
  const client = () => {
    assert(mcp, 'no MCP client')
    return mcp
  }
  const leave = async () => {
    await mcp?.close()
    await at.browser.close()
    await at.stop()
  }
  return { ...at, step, ann, page, projectId, client, leave, main: page.getByRole('main') }
}

const item = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('button', { name, exact: true }) })
/** What is beside the list, or over it on a phone, for the one that is open. */
const panel = (page: Page, name: string) =>
  page
    .getByRole('complementary', { name, exact: true })
    .or(page.getByRole('dialog', { name, exact: true }))
    .filter({ has: page.getByRole('heading', { name, exact: true }) })
async function until(what: string, ok: () => boolean) {
  const end = Date.now() + 8000
  while (!ok()) {
    if (Date.now() > end) throw new Error(`${what} did not happen`)
    await Bun.sleep(50)
  }
}

const PASSWORD = 'made-up-password-1'
const exact = { exact: true } as const
/** What a field holds, by the name of the field. */
const content = (at: Locator, field: string) => at.getByLabel(`「${field}」的內容`, exact)
const field = (at: Locator, name: string) => at.locator(`.secret-field[data-field="${name}"]`)
/** Fills the form that is open for a login. */
const fillLogin = async (at: Locator, name: string, username: string, site: string) => {
  await at.getByLabel('名稱', exact).fill(name)
  await content(at, '帳號').fill(username)
  await content(at, '密碼').fill(PASSWORD)
  await at.getByLabel('網站', exact).fill(site)
  await at.getByRole('button', { name: '儲存' }).click()
}
/** An item's sheet comes up from below: reaching into it on its way would drag it. */
const sheetUp = (p: Page) =>
  p.waitForFunction(
    () =>
      (document.querySelector('.aina-dialog:not(.settings)')?.getBoundingClientRect().bottom ?? Infinity) <
      innerHeight + 1,
  )
const discard = (p: Page) => p.getByRole('alertdialog', { name: '捨棄填好的內容？' })
const noValue = async (page: Page) => {
  const shown = await page.evaluate(
    () => document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((i) => i.value).join(' '),
  )
  assert(!shown.includes('made-up'), 'a password or a key is on the page')
}
/** The whole of the form that is open, which is often longer than the screen. */
const form = async (p: Page, name: string) => {
  const size = p.viewportSize()
  assert(size, 'no viewport')
  await p.setViewportSize({ width: size.width, height: 3000 })
  await p.locator('form.secret-form').screenshot({ path: join(OUT, `${name}.png`) })
  await p.setViewportSize(size)
}
const sentTo = (p: Page, action: string) => {
  const bodies: { agreed?: string[] }[] = []
  p.on('request', (r) => {
    if (r.url().endsWith(`/api/actions/${action}`)) bodies.push(r.postDataJSON())
  })
  return bodies
}

async function automations() {
  const { base, browser, step, ann, page, projectId, client, leave, main } = await arrive(0, '自動化')
  let hookUrl = ''
  const show = (p: Page = page) => p.goto(`${base}/p/${projectId}/automation`)

  await step(page, '專案選單和首頁都找得到自動化，沒有的時候就能新增', async () => {
    await page.goto(`${base}/p/${projectId}`)
    await main.getByRole('heading', { name: PROJECT }).waitFor()
    await main.getByRole('link', { name: '自動化 還沒有自動化' }).waitFor()
    await main.getByRole('button', { name: `「${PROJECT}」的動作` }).click()
    await page.getByRole('menuitem', { name: '自動化' }).click()
    await main.getByText('還沒有自動化').waitFor()
    await shot(page, 'empty')
  })

  await step(page, '填到一半要離開會先問：側邊欄、上一頁和 ⌘K 都一樣；沒改過、按取消都不問', async () => {
    const asks = page.getByRole('alertdialog', { name: '捨棄填好的內容？' })
    const name = main.getByLabel('名稱')
    const home = page.locator(`[data-row-key="p:${projectId}"] .tree-label`).first()
    const here = async () => {
      await asks.getByRole('button', { name: '取消' }).click()
      await asks.waitFor({ state: 'hidden' })
      assert(new URL(page.url()).pathname === `/p/${projectId}/automation`, page.url())
      assert((await name.inputValue()) === '填到一半', 'what was typed is gone')
    }
    await main.getByRole('button', { name: '新增', exact: true }).click()
    assert((await main.getByLabel('時區').inputValue()) === 'Asia/Taipei', 'not the time zone of the profile')
    await home.click()
    await main.getByRole('link', { name: '自動化 還沒有自動化' }).click()
    await main.getByRole('button', { name: '新增', exact: true }).click()
    await name.fill('填到一半')
    await home.click()
    await asks.waitFor()
    await shot(page, 'leaving')
    await here()
    for (let i = 0; i < 2; i++) {
      await page.goBack()
      await here()
    }
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' }).fill(PROJECT)
    await page.getByRole('option', { name: PROJECT }).first().click()
    await here()
    const closing = page.waitForEvent('dialog')
    // Not page.reload(): called off, it waits for the page until its time is up.
    const reloading = page.evaluate(() => location.reload())
    const dialog = await closing
    assert(dialog.type() === 'beforeunload', dialog.type())
    await dialog.dismiss()
    await reloading
    await page.goBack()
    await asks.getByRole('button', { name: '捨棄' }).click()
    await main.getByRole('heading', { name: PROJECT }).waitFor()
    await main.getByRole('link', { name: '自動化 還沒有自動化' }).click()
    await main.getByRole('button', { name: '新增', exact: true }).click()
    assert((await name.inputValue()) === '', 'what was thrown away is back')
    await main.getByLabel('時間', { exact: true }).fill('09:30')
    await home.click()
    await asks.getByRole('button', { name: '取消' }).click()
    await asks.waitFor({ state: 'hidden' })
    await main.getByRole('button', { name: '取消' }).click()
    await main.getByText('還沒有自動化').waitFor()
    assert((await asks.count()) === 0, 'the button asked')
  })

  await step(page, '用選的設定排程，儲存前就看到接下來三次', async () => {
    await main.getByRole('button', { name: '新增', exact: true }).click()
    await main.getByLabel('名稱').and(page.locator(':focus')).waitFor()
    await main.getByLabel('名稱').fill('每天早上查票價')
    // With no key yet, the form says where one is added.
    await main.getByRole('link', { name: '到密碼管理器新增金鑰' }).waitFor()
    await main.getByLabel('時間', { exact: true }).fill('07:00')
    await main.getByText(/接下來：.*07:00、.*07:00、.*07:00/).waitFor()
    await main.getByLabel('多久一次').selectOption({ label: '自訂' })
    assert((await main.getByLabel('cron 表示式').inputValue()) === '0 7 * * *', 'what was picked is lost')
    await main.getByLabel('cron 表示式').fill('0 0 31 2 *')
    await main.getByText('看不懂這個排程，或它永遠不會發生。').waitFor()
    await main.getByLabel('cron 表示式').fill('0 7 * * 1-5')
    await main.getByText(/接下來：.*07:00/).waitFor()
    await main.getByLabel('網址', { exact: true }).fill(`http://${SERVICE}/fares`)
    await main.getByLabel('內容（選填）').fill('{"route":"TPE-HND"}')
    await shot(page, 'form')
    await main.getByRole('button', { name: '儲存' }).click()
    await item(page, '每天早上查票價').getByText(`平日 07:00 · POST ${SERVICE}`).waitFor()
  })

  await step(page, '現在執行：對方收到請求，紀錄自己更新', async () => {
    const it = panel(page, '每天早上查票價')
    await it.getByRole('button', { name: '現在執行' }).click()
    await until('calling', () => received.length === 1)
    const [got] = received
    assert(got?.path === '/fares' && got.body === '{"route":"TPE-HND"}', JSON.stringify(got))
    await it.getByText('手動 · 小安').waitFor()
    await it.locator('[data-state="done"]').waitFor()
    await dismissToasts(page)
  })

  await step(page, 'Webhook：轉送收到的內容，同一個事件只做一次，可以重播', async () => {
    await main.getByRole('button', { name: '新增', exact: true }).click()
    await main.getByLabel('名稱').fill('訂位通知')
    await main.getByLabel('Webhook').check()
    await main.getByLabel('網址', { exact: true }).fill(`http://${SERVICE}/notify`)
    await main.getByLabel('標頭（選填）').fill('Authorization: Bearer abc')
    await main.getByLabel('把 webhook 收到的內容原樣轉送').check()
    await main.getByRole('button', { name: '儲存' }).click()
    await main.getByText('登入用的標頭請改用金鑰').waitFor()
    await main.getByLabel('標頭（選填）').and(page.locator(':focus')).waitFor()
    await main.getByLabel('標頭（選填）').fill('X-Source: aina')
    await main.getByRole('button', { name: '儲存' }).click()
    const it = panel(page, '訂位通知')
    hookUrl = await it.getByLabel('Webhook 網址').inputValue()
    assert(hookUrl.startsWith(`${base}/hooks/trg_`), hookUrl)
    const post = () =>
      fetch(hookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-event-id': 'booking-1' },
        body: '{"餐廳":"鮨 さいとう","人數":2}',
      }).then((r) => r.json())
    assert(JSON.stringify(await post()) === '{"ok":true}', 'not accepted')
    assert(JSON.stringify(await post()) === '{"ok":true,"duplicate":true}', 'accepted twice')
    await until('forwarding', () => received.length === 2)
    assert(received[1]?.body === '{"餐廳":"鮨 さいとう","人數":2}', JSON.stringify(received[1]))
    await it.locator('[data-state="done"]').click()
    await it.getByText('鮨 さいとう').waitFor()
    await dismissToasts(page)
    await shot(page, 'webhook')
    await it.getByRole('button', { name: '重播' }).click()
    await until('replaying', () => received.length === 3)
    await it.getByText('重播 · 小安').waitFor()
    await dismissToasts(page)
  })

  await step(page, '更換網址後舊的失效；要求簽章後沒簽的退回', async () => {
    const it = panel(page, '訂位通知')
    await it.getByRole('button', { name: '更換網址' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '更換網址' }).click()
    await page.getByText('已更換網址').waitFor()
    assert((await fetch(hookUrl, { method: 'POST', body: 'x' })).status === 404, 'the old address still works')
    // Exact: the question fades out inside the panel, and its title 更換 webhook 網址？ has the same words in it.
    hookUrl = await it.getByLabel('Webhook 網址', { exact: true }).inputValue()
    await it.getByRole('button', { name: '要求簽章' }).click()
    await it.getByLabel('簽章密鑰').waitFor()
    assert((await fetch(hookUrl, { method: 'POST', body: 'x' })).status === 401, 'takes an unsigned request')
    await it.getByRole('button', { name: '不再要求簽章' }).click()
    await it.getByText('請求要用 HMAC-SHA256 簽章').waitFor({ state: 'detached' })
    await dismissToasts(page)
  })

  await step(page, '失敗的原因直接寫在清單上', async () => {
    answer = () => new Response('壞了', { status: 500 })
    await fetch(hookUrl, { method: 'POST', body: 'x' })
    await item(page, '訂位通知')
      .getByText(/失敗：對方回應失敗/)
      .waitFor()
    answer = () => new Response('ok')
  })

  await step(page, 'AI 夥伴建立的自動化要送到新的網站，等小安允許', async () => {
    const site = 'hooks.example.com'
    const made = must(
      await tool<{ standing: { code: string } }>(client(), 'save_trigger', {
        projectId,
        name: '每週整理行程',
        source: { kind: 'cron', cron: '0 20 * * 0' },
        action: { kind: 'call', method: 'POST', url: `https://${site}/weekly`, body: '{}' },
        reason: '小安要每週寄一次行程',
      }),
    )
    assert(made.standing.code === 'needs_site', JSON.stringify(made))
    // That the list keeps up by itself is seen where a call fails, above.
    await show()
    await main.getByText(`「每週整理行程」要把資料送到 ${site}`).waitFor()
    await shot(page, 'asks')
    await main.getByRole('button', { name: `允許送到 ${site}` }).click()
    await main.getByText('等專案擁有者核准這個網站').waitFor({ state: 'detached' })
    await main.getByRole('heading', { name: '可以送到的網站' }).waitFor()
    await dismissToasts(page)
  })

  await step(page, '封存後 webhook 回 410，取消封存後讓人勾選要開哪些', async () => {
    await call(page, 'projects.retire', { projectId })
    assert((await fetch(hookUrl, { method: 'POST', body: 'x' })).status === 410, 'still takes requests')
    await call(page, 'projects.activate', { projectId })
    await show()
    await main.getByText('封存時停下了這些').waitFor()
    await main
      .getByRole('group', { name: /封存時停下了這些/ })
      .getByLabel('每週整理行程')
      .uncheck()
    await shot(page, 'reopen')
    await main.getByRole('button', { name: '開啟 2 個' }).click()
    await main.getByLabel('開啟「訂位通知」').and(page.locator(':checked')).waitFor()
    assert(!(await main.getByLabel('開啟「每週整理行程」').isChecked()), 'opened one that was left out')
    await main.getByText('修改紀錄').click()
    await main.getByText('允許送到 hooks.example.com').waitFor()
    await dismissToasts(page)
  })

  await step(page, '專案首頁有一行入口，深色也看得清楚', async () => {
    await page.goto(`${base}/p/${projectId}`)
    const card = main.getByRole('link', { name: /3 個，2 個需要處理/ })
    await card.waitFor()
    await page.emulateMedia({ colorScheme: 'dark' })
    await card.click()
    await item(page, '訂位通知').getByRole('button', { name: '訂位通知', exact: true }).click()
    await panel(page, '訂位通知').locator('[data-state="failed"]').waitFor()
    await shot(page, 'desktop-dark')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
    await page.emulateMedia({ colorScheme: 'light' })
  })

  await step(page, '手機深色：清單、詳細內容和表單都放得下', async () => {
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    const m = phone.page
    await show(m)
    await item(m, '訂位通知').getByRole('button', { name: '訂位通知', exact: true }).tap()
    await panel(m, '訂位通知').locator('[data-state="failed"]').waitFor()
    await checkNoOverflow(m, 'main')
    await shot(m, 'mobile-dark')
    await panel(m, '訂位通知').getByRole('button', { name: '編輯' }).tap()
    await m.getByRole('heading', { name: '編輯自動化' }).waitFor()
    await checkNoOverflow(m, 'main')
    await shot(m, 'mobile-form')
    const icons = await checkIconsOpaque(m)
    assert(icons.length === 0, icons.join('; '))
    await phone.context.close()
  })

  await leave()
}

async function herPasswords() {
  const { step, page, client, leave } = await arrive(1, '她的密碼')
  const saves = sentTo(page, 'secrets.save_mine')

  await step(page, '密碼管理器在設定裡：先選類型，帳號密碼存好後看不到密碼，改網站要先重填', async () => {
    await openSettings(page, '密碼管理器')
    const dialog = settingsDialog(page)
    const editor = itemDialog(page)
    const adds = dialog.getByRole('button', { name: '新增', exact: true })
    await adds.click()
    await editor.getByLabel('名稱', exact).and(page.locator(':focus')).waitFor()
    // Esc closes only what is on top, and the focus goes back to where it was opened from.
    await page.keyboard.press('Escape')
    await editor.waitFor({ state: 'hidden' })
    assert(await dialog.isVisible(), 'the settings closed with it')
    await adds.and(page.locator(':focus')).waitFor()
    await adds.click()
    await editor.getByRole('heading', { name: '新增項目' }).waitFor()
    assert(await editor.getByRole('radio', { name: '帳號密碼' }).isChecked(), 'a login is not first')
    assert(await editor.getByRole('radio', { name: '只在這些網站' }).isChecked(), 'a login goes anywhere')
    await shot(page, 'secrets-add')
    await form(page, 'form-login')
    await fillLogin(editor, '電子發票', 'ann@example.com', 'localhost')
    await editor.getByText('「localhost」不是網域').waitFor()
    assert((await editor.getByLabel('名稱', exact).inputValue()) === '電子發票', 'what was typed is gone')
    await editor.getByLabel('網站', exact).fill('www.example.com')
    await editor.getByRole('button', { name: '儲存' }).click()
    await editor.waitFor({ state: 'hidden' })
    await adds.and(page.locator(':focus')).waitFor()
    await dialog.getByText('帳號 ann@example.com').waitFor()
    await dialog.getByText('能用在 www.example.com').waitFor()
    await noValue(page)

    await dialog.getByRole('button', { name: '修改「電子發票」' }).click()
    assert((await editor.getByRole('radio', { name: '身分資料' }).count()) === 0, 'the kind can be changed')
    assert((await content(editor, '密碼').getAttribute('placeholder')) === '已存，要換才填', 'not told it is kept')
    await editor.getByLabel('網站', exact).fill('other.example.com')
    await field(editor, '密碼').getByText('改了能用的網站，要重新填這一欄。').waitFor()
    const before = saves.length
    await editor.getByRole('button', { name: '儲存' }).click()
    await content(editor, '密碼').and(page.locator(':invalid:focus')).waitFor()
    assert(saves.length === before, 'it was sent for the server to turn down')
    await editor.getByRole('button', { name: '取消' }).click()
    await editor.waitFor({ state: 'hidden' })
    await dialog.getByRole('button', { name: '修改「電子發票」' }).and(page.locator(':focus')).waitFor()
  })

  await step(page, '填了一半不會誤關：Esc 和點外面先問，按鈕照舊直接關', async () => {
    const dialog = settingsDialog(page)
    const editor = itemDialog(page)
    const adds = dialog.getByRole('button', { name: '新增', exact: true })
    const asks = discard(page)
    const name = editor.getByLabel('名稱', exact)
    await adds.click()
    await name.fill('填到一半')
    await page.keyboard.press('Escape')
    await asks.getByRole('button', { name: '取消' }).and(page.locator(':focus')).waitFor()
    await shot(page, 'passwords-discard')
    await asks.getByRole('button', { name: '取消' }).click()
    await asks.waitFor({ state: 'hidden' })
    await editor.locator('form :focus').waitFor()
    assert((await name.inputValue()) === '填到一半', 'what was typed is gone')
    // Esc twice in a row: the second one answers the question, and the dialog still holds after that.
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('Escape')
      await asks.waitFor()
      await page.keyboard.press('Escape')
      await asks.waitFor({ state: 'hidden' })
      await editor.locator('form :focus').waitFor()
    }
    await page.mouse.click(5, 5)
    await asks.getByRole('button', { name: '捨棄' }).click()
    await editor.waitFor({ state: 'hidden' })
    await asks.waitFor({ state: 'hidden' })
    assert(await dialog.isVisible(), 'the settings closed with it')
    await adds.and(page.locator(':focus')).waitFor()

    // Back to how it began, and another kind: nothing to lose.
    await adds.click()
    assert((await name.inputValue()) === '', 'what was thrown away is back')
    await name.fill('改回去')
    await name.fill('')
    await page.keyboard.press('Escape')
    await editor.waitFor({ state: 'hidden' })
    await adds.click()
    await editor.getByRole('radio', { name: '身分資料' }).check()
    await page.mouse.click(5, 5)
    await editor.waitFor({ state: 'hidden' })

    for (const button of ['取消', '關閉']) {
      await adds.click()
      await name.fill('不要了')
      await editor.getByRole('button', { name: button, exact: true }).click()
      await editor.waitFor({ state: 'hidden' })
      assert((await asks.count()) === 0, `「${button}」asked`)
    }

    // A field taken away counts as a change.
    await dialog.getByRole('button', { name: '修改「電子發票」' }).click()
    await editor.getByRole('button', { name: '刪除欄位「帳號」' }).click()
    await page.keyboard.press('Escape')
    await asks.getByRole('button', { name: '捨棄' }).click()
    await editor.waitFor({ state: 'hidden' })

    // The save arrives while the question is up, and takes both along.
    let arrive = () => {}
    const held = new Promise<void>((resolve) => {
      arrive = resolve
    })
    await page.route('**/api/actions/secrets.save_mine', async (route) => {
      await held
      await route.continue()
    })
    await adds.click()
    await fillLogin(editor, '暫時的', 'tmp@example.com', 'tmp.example.com')
    await page.keyboard.press('Escape')
    await asks.waitFor()
    arrive()
    await editor.waitFor({ state: 'hidden' })
    await asks.waitFor({ state: 'hidden' })
    await adds.and(page.locator(':focus')).waitFor()
    await page.unroute('**/api/actions/secrets.save_mine')
    await dialog.getByRole('button', { name: '刪除「暫時的」' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '刪除' }).click()
    await dialog.getByRole('button', { name: '刪除「暫時的」' }).waitFor({ state: 'detached' })
    await dismissToasts(page)
  })

  await step(page, '身分資料：預設不限網站；欄位能改名、換種類、加和刪，沒填的不存', async () => {
    const dialog = settingsDialog(page)
    const editor = itemDialog(page)
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await editor.getByRole('radio', { name: '身分資料' }).check()
    // Choosing with the keys stays on the choice.
    await editor.getByRole('radio', { name: '身分資料' }).and(page.locator(':focus')).waitFor()
    assert((await editor.locator('.secret-field').count()) === 12, 'not the twelve fields')
    assert(await editor.getByRole('radio', { name: '不限網站' }).isChecked(), 'an identity lists sites')
    await editor.getByText('AI 夥伴第一次在某個網站填隱藏欄位前會先問你。').waitFor()
    for (const name of ['護照號碼', '身分證字號']) {
      assert((await content(editor, name).getAttribute('type')) === 'password', `${name} is in the open`)
    }
    await editor.getByLabel('名稱', exact).fill('我的護照')
    await content(editor, '護照英文姓').fill('WANG')
    await content(editor, '護照號碼').fill('made-up-passport-9')
    await field(editor, '電話').getByLabel('欄位名稱').fill('手機')
    await content(editor, '手機').fill('0900000000')
    await editor.getByRole('button', { name: '刪除欄位「地址」' }).click()
    await editor.getByRole('button', { name: '加欄位' }).click()
    // The new one has the focus, and is hidden until she says otherwise.
    const added = editor.locator('.secret-field').last()
    await added.getByLabel('欄位名稱').and(page.locator(':focus')).waitFor()
    await page.keyboard.type('常客編號')
    assert((await added.getByRole('combobox').inputValue()) === 'hidden', 'a new field is in the open')
    await added.getByRole('combobox').selectOption({ label: '文字：AI 夥伴看得到' })
    await content(editor, '常客編號').fill('1234')
    await content(editor, '身分證字號').fill('12')
    await field(editor, '身分證字號').getByText('網站把它顯示出來時可能遮不住。').waitFor()
    await content(editor, '身分證字號').fill('')
    await form(page, 'form-identity')
    await editor.getByRole('button', { name: '儲存' }).click()
    await editor.waitFor({ state: 'hidden' })
    await noValue(page)

    await dialog.getByRole('button', { name: '修改「我的護照」' }).click()
    const names = await editor
      .locator('.secret-field')
      .evaluateAll((all) => all.map((e) => e.getAttribute('data-field')))
    assert(names.join() === '護照英文姓,護照號碼,手機,常客編號', `saved: ${names}`)
    // Text that is hidden stays as it is; read again, it has to be typed.
    const surname = field(editor, '護照英文姓').getByRole('combobox')
    await surname.selectOption('hidden')
    assert((await content(editor, '護照英文姓').getAttribute('required')) === null, 'asked to type it again')
    await field(editor, '護照號碼').getByRole('combobox').selectOption('text')
    await field(editor, '護照號碼').getByText('要改成文字，得重新填內容。').waitFor()
    assert((await content(editor, '護照號碼').inputValue()) === '', 'what was hidden is shown')
    await field(editor, '護照號碼').getByRole('combobox').selectOption('hidden')
    await editor.getByRole('button', { name: '儲存' }).click()
    await editor.waitFor({ state: 'hidden' })
    await dialog.getByRole('button', { name: '修改「我的護照」' }).click()
    assert((await surname.inputValue()) === 'hidden', 'it is still text')
    await editor.getByRole('button', { name: '取消' }).click()
  })

  await step(page, '自訂：欄位自己取名，可以不限網站，也可以不給 AI 夥伴用', async () => {
    const dialog = settingsDialog(page)
    const editor = itemDialog(page)
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await editor.getByRole('radio', { name: '自訂' }).check()
    await editor.getByLabel('名稱', exact).fill('社區門禁')
    await editor.getByLabel('欄位名稱').fill('住戶代碼')
    await content(editor, '住戶代碼').fill('A-12-7')
    assert(await editor.getByRole('radio', { name: '只在這些網站' }).isChecked(), 'goes anywhere unasked')
    await editor.getByRole('radio', { name: '不限網站' }).check()
    assert((await editor.getByLabel('網站', exact).count()) === 0, 'still asks for sites')
    await editor.getByRole('checkbox', { name: 'AI 夥伴可以使用' }).uncheck()
    await form(page, 'form-custom')
    await editor.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText('AI 夥伴不能使用').waitFor()
  })

  await step(page, '金鑰：一定列網站，金鑰欄不能刪也不能改成文字', async () => {
    const dialog = settingsDialog(page)
    const editor = itemDialog(page)
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await editor.getByRole('radio', { name: '金鑰', exact: true }).check()
    assert((await editor.getByRole('radio', { name: '不限網站' }).count()) === 0, 'a key may go anywhere')
    assert((await editor.getByRole('button', { name: /^刪除欄位/ }).count()) === 0, 'the key can be deleted')
    assert(await field(editor, '金鑰').getByRole('combobox').isDisabled(), 'the key can be made text')
    await editor.getByLabel('名稱', exact).fill('GitHub（只能讀）')
    await content(editor, '金鑰').and(page.locator('input[type="password"]')).fill('ghp_made-up-for-this-test')
    await editor.getByLabel('網站', exact).fill('api.github.com')
    await form(page, 'form-key')
    await editor.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText('能用在 api.github.com').waitFor()
    // What was typed goes with the dialog, once it has finished closing.
    await editor.waitFor({ state: 'hidden' })
    await noValue(page)
    await dismissToasts(page)
    await shot(page, 'secrets')
    await closeSettings(page)
  })

  await step(page, '同意過的網站列在項目裡，可以逐一移除；AI 夥伴讀文字欄位有紀錄', async () => {
    type Listed = { secrets: { id: string; name: string }[] }
    const listed = must(await tool<Listed>(client(), 'list_secrets', {})).secrets
    const seen = JSON.stringify(listed)
    for (const name of ['GitHub', '電子發票', '我的護照']) assert(seen.includes(name), seen)
    // Not the one she keeps from agents, and no content of any.
    assert(!seen.includes('社區門禁') && !seen.includes('made-up') && !seen.includes('@example.com'), seen)
    const passport = listed.find((x) => x.name === '我的護照')
    assert(passport, 'the agent does not see it')
    const read = JSON.stringify(must(await tool(client(), 'list_secrets', { secretId: passport.id })))
    assert(read.includes('0900000000') && !read.includes('made-up'), read)
    // Sites are agreed to by answering an agent in its browser, which there is none of here.
    const origins = ['https://www.example.com:8443', 'https://checkin.example.com']
    await page.route('**/api/actions/secrets.all', async (route) => {
      const response = await route.fetch()
      const body = (await response.json()) as { value: { mine: { name: string; agreed: object[] }[] } }
      for (const item of body.value.mine) {
        if (item.name === '我的護照') {
          item.agreed = origins.map((origin) => ({ origin, by: '小安', at: new Date().toISOString() }))
        }
      }
      await route.fulfill({ response, json: body })
    })
    await openSettings(page, '密碼管理器')
    const dialog = settingsDialog(page)
    const editor = itemDialog(page)
    await dialog.getByText(/讀了「/).waitFor({ state: 'attached' })
    await dialog.getByRole('button', { name: '修改「我的護照」' }).click()
    await editor.getByRole('button', { name: `移除 ${origins[0]}` }).click()
    await editor.getByRole('button', { name: `移除 ${origins[0]}` }).waitFor({ state: 'detached' })
    await editor.getByRole('button', { name: '儲存' }).click()
    await editor.waitFor({ state: 'hidden' })
    assert(saves.at(-1)?.agreed?.join() === origins[1], JSON.stringify(saves.at(-1)?.agreed))
    await page.unroute('**/api/actions/secrets.all')
    await dismissToasts(page)
    await closeSettings(page)
  })

  await leave()
}

async function theirPasswords() {
  const { base, browser, step, ann, page, projectId, client, leave, main } = await arrive(2, '專案的密碼')
  const beside = track()

  await step(page, '專案的密碼管理器在專案設定裡，AI 夥伴只知道金鑰', async () => {
    // Of her own. How she fills them in is the other track's.
    const hers = { ...{ kind: 'login', name: '電子發票' }, sites: ['www.example.com'], agents: true }
    const typed = [
      { name: '帳號', kind: 'text', role: 'username', value: 'ann@example.com' },
      { name: '密碼', kind: 'hidden', role: 'password', value: PASSWORD },
    ]
    await call(page, 'secrets.save_mine', { ...hers, fields: typed })
    const passport = [{ name: '護照號碼', kind: 'hidden', value: 'made-up-passport-9' }]
    await call(page, 'secrets.save_mine', {
      ...{ kind: 'identity', name: '我的護照', sites: null, agents: true, fields: passport },
    })
    await page.goto(`${base}/p/${projectId}`)
    await main.getByRole('button', { name: `「${PROJECT}」的動作` }).click()
    await page.getByRole('menuitem', { name: '專案設定…' }).click()
    const vault = page.getByRole('dialog', { name: /^「.*」的設定$/ })
    await vault.getByRole('navigation').getByRole('button', { name: '密碼管理器' }).click()
    await vault.getByText('還沒有項目').waitFor()
    assert(page.url() === `${base}/p/${projectId}/passwords`, page.url())
    const editor = itemDialog(page)
    const adds = vault.getByRole('button', { name: '新增', exact: true })
    await adds.click()
    await fillLogin(editor, '訂房帳號', 'trip@example.com', 'booking.example.com')
    await vault.getByText('帳號 trip@example.com').waitFor()
    assert((await vault.getByRole('button', { name: '新增', exact: true }).count()) === 1, 'a second button to add')
    await adds.and(page.locator(':focus')).waitFor()
    await adds.click()
    await editor.getByRole('radio', { name: '金鑰', exact: true }).check()
    await editor.getByLabel('名稱', exact).fill('訂房網站')
    await content(editor, '金鑰').fill('another-made-up-key')
    await editor.getByLabel('網站', exact).fill('api.example.com')
    await dismissToasts(page)
    await shot(page, 'passwords-add')
    await editor.getByRole('button', { name: '儲存', exact: true }).click()
    await vault.getByText('能用在 api.example.com').waitFor()
    await editor.waitFor({ state: 'hidden' })
    await noValue(page)
    const seen = JSON.stringify(must(await tool(client(), 'list_secrets', {})))
    for (const name of ['訂房網站', '訂房帳號', '電子發票', '我的護照']) assert(seen.includes(name), seen)
    // No content of any.
    assert(!seen.includes('made-up') && !seen.includes('@example.com'), seen)
    await dismissToasts(page)
    await shot(page, 'passwords')
    // Each kind has its picture, which the build brings only for names it can read.
    assert((await vault.locator('.secrets .item > svg > *').count()) >= 2, 'no picture of the kind')
    await checkNoOverflow(page, '[role=dialog]')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))

    // The automations' page leads here, and no longer keeps keys itself.
    await page.goto(`${base}/p/${projectId}/automation`)
    assert((await main.getByText('能用在 api.example.com').count()) === 0, 'keys are still on the automations page')
    await main.getByRole('link', { name: '密碼管理器' }).click()
    await vault.getByText('帳號 trip@example.com').waitFor()
    await page.keyboard.press('Escape')
    await vault.waitFor({ state: 'hidden' })
    assert(page.url().endsWith('/automation'), `the automations stayed under it: ${page.url()}`)
  })

  const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
  const onPhone = beside(phone.page, '手機深色：往下滑就關，填了東西先問；長的表單按得到儲存', async () => {
    await phone.page.goto(`${base}/p/${projectId}/passwords`)
    const small = phone.page.getByRole('dialog', { name: /^「.*」的設定$/ })
    await small.getByRole('button', { name: '新增', exact: true }).tap()
    const sheet = itemDialog(phone.page)
    const up = () => sheetUp(phone.page)
    /** A finger on the title, drawn down to the foot of the screen. */
    const swipeDown = async () => {
      const box = await sheet.getByRole('heading', { name: '新增項目' }).boundingBox()
      assert(box, 'no title')
      const x = box.x + 60
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
        phone.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x, y }] })
      const from = box.y + box.height / 2
      await touch('touchStart', from)
      for (let i = 1; i <= 12; i++) {
        await touch('touchMove', from + ((830 - from) * i) / 12)
        await phone.page.waitForTimeout(16)
      }
      await touch('touchEnd')
    }
    await up()
    // With nothing filled in, it goes.
    await swipeDown()
    await sheet.waitFor({ state: 'hidden' })
    await small.getByRole('button', { name: '新增', exact: true }).tap()
    await up()
    await sheet.getByLabel('名稱', exact).fill('滑滑看')
    await swipeDown()
    await discard(phone.page).waitFor()
    await shot(phone.page, 'passwords-discard-mobile-dark')
    await discard(phone.page).getByRole('button', { name: '取消' }).tap()
    await discard(phone.page).waitFor({ state: 'hidden' })
    await up()
    assert((await sheet.getByLabel('名稱', exact).inputValue()) === '滑滑看', 'what was typed is gone')
    await sheet.getByRole('radio', { name: '身分資料' }).check()
    await content(sheet, '中文姓名').fill('王小安')
    await content(sheet, '身分證字號').fill('1234')
    await dismissToasts(phone.page)
    await checkNoOverflow(phone.page, '.aina-dialog:not(.settings)')
    const wide = await sheet.evaluate((f) => f.scrollWidth - f.clientWidth)
    assert(wide <= 0, `the form scrolls sideways by ${wide}`)
    await sheet.locator('.secret-field').first().scrollIntoViewIfNeeded()
    await shot(phone.page, 'passwords-mobile-dark')
    // Twelve fields are longer than the screen, and the button to save them can still be reached.
    const save = sheet.getByRole('button', { name: '儲存' })
    await save.scrollIntoViewIfNeeded()
    const box = await save.boundingBox()
    const screen = phone.page.viewportSize()
    assert(box && screen && box.y >= 0 && box.y + box.height <= screen.height, 'the save button is out of reach')
    await form(phone.page, 'form-identity-mobile-dark')
    const faded = await checkIconsOpaque(phone.page)
    assert(faded.length === 0, faded.join('; '))
    await phone.context.close()
  })

  await step(page, '設定裡管得到全部的密碼：新增時選好幾個專案，各存一份、各改各的', async () => {
    const make = async (name: string) => (await call<{ id: string }>(page, 'projects.create', { name })).id
    const archived = await make('去年的旅行')
    for (let i = 1; i <= 12; i++) await make(`專案 ${i}`)
    await make('公司報帳')
    const old = {
      ...{ kind: 'login', name: '舊訂房網', sites: ['old.example.com'], agents: true },
      fields: [{ name: '密碼', kind: 'hidden', role: 'password', value: PASSWORD }],
    }
    await call(page, 'secrets.save_project', { projectId: archived, ...old })
    await call(page, 'projects.retire', { projectId: archived })
    await page.goto(`${base}/p/${projectId}`)
    await openSettings(page, '密碼管理器')
    const dialog = settingsDialog(page)
    const editor = itemDialog(page)
    const group = (name: string) => dialog.getByRole('region', { name, exact: true })
    const asks = discard(page)
    await group('你的所有專案').getByText('我的護照').waitFor()
    await group(PROJECT).getByText('訂房帳號').waitFor()
    await group('去年的旅行').getByText('已封存').waitFor()
    assert((await group('去年的旅行').getByRole('button').count()) === 0, 'an archived project can be changed')
    assert((await group('公司報帳').count()) === 0, 'a project without items is listed')

    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    const some = editor.getByRole('radio', { name: '只在選的專案' })
    assert(await editor.getByRole('radio', { name: '所有專案' }).isChecked(), 'not for all projects at first')
    await some.check()
    // The choice alone is something to lose.
    await page.keyboard.press('Escape')
    await asks.getByRole('button', { name: '取消' }).click()
    await asks.waitFor({ state: 'hidden' })
    const picks = editor.getByRole('list', { name: '只在選的專案' })
    assert((await picks.getByText('去年的旅行').count()) === 0, 'an archived project is offered')
    const room = await picks.evaluate((e) => [e.scrollHeight, e.clientHeight] as const)
    assert(room[0] > room[1] && room[1] < 240, `the list of projects takes ${room}`)
    const gives = sentTo(page, 'secrets.save_to_projects')
    await fillLogin(editor, '訂房帳號', 'trip@example.com', 'booking.example.com')
    await picks.locator('input:invalid').and(page.locator(':focus')).waitFor()
    assert(gives.length === 0, 'sent without a project')
    await picks.getByRole('checkbox', { name: PROJECT }).check()
    await picks.getByRole('checkbox', { name: '公司報帳' }).check()
    // Another kind keeps the projects.
    await editor.getByRole('radio', { name: '金鑰', exact: true }).check()
    assert(await picks.getByRole('checkbox', { name: '公司報帳' }).isChecked(), 'the projects are gone')
    await editor.getByRole('radio', { name: '帳號密碼' }).check()
    await fillLogin(editor, '訂房帳號', 'trip@example.com', 'booking.example.com')
    await editor.getByText(`「${PROJECT}」已經有同名的了`).waitFor()
    assert((await group('公司報帳').count()) === 0, 'saved in one of the two')
    await dismissToasts(page)
    await editor.getByRole('group', { name: '能用的專案' }).evaluate((e) => e.scrollIntoView())
    await shot(page, 'passwords-projects-add')
    await editor.getByLabel('名稱', exact).fill('航空公司')
    await editor.getByRole('button', { name: '儲存' }).click()
    await editor.waitFor({ state: 'hidden' })
    for (const name of [PROJECT, '公司報帳']) await group(name).getByText('航空公司').waitFor()
    await noValue(page)

    await group('公司報帳').getByRole('button', { name: '修改「航空公司」' }).click()
    assert((await some.count()) === 0, 'asks a stored item for its projects')
    await editor.getByLabel('名稱', exact).fill('航空公司（公司）')
    await editor.getByRole('button', { name: '儲存' }).click()
    await editor.waitFor({ state: 'hidden' })
    await group('公司報帳').getByText('航空公司（公司）').waitFor()
    await group(PROJECT).getByRole('button', { name: '修改「航空公司」' }).waitFor()
    await group(PROJECT).getByRole('button', { name: '刪除「航空公司」' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '刪除' }).click()
    await group(PROJECT).getByRole('button', { name: '修改「航空公司」' }).waitFor({ state: 'detached' })
    assert(await group('公司報帳').getByText('航空公司（公司）').isVisible(), 'the other one went with it')
    await dismissToasts(page)
    await group(PROJECT).scrollIntoViewIfNeeded()
    await shot(page, 'passwords-all')
    await checkNoOverflow(page, '[role=dialog]')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))

    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    await phone.page.goto(`${base}/settings/secrets`)
    const small = settingsDialog(phone.page)
    await small.getByRole('region', { name: '公司報帳', exact: true }).getByText('航空公司（公司）').waitFor()
    await checkNoOverflow(phone.page, '[role=dialog]')
    await shot(phone.page, 'passwords-all-mobile-dark')
    await small.getByRole('button', { name: '新增', exact: true }).tap()
    const sheet = itemDialog(phone.page)
    await sheetUp(phone.page)
    await sheet.getByRole('radio', { name: '只在選的專案' }).check()
    await sheet.getByRole('checkbox', { name: '公司報帳' }).check()
    await checkNoOverflow(phone.page, '.aina-dialog:not(.settings)')
    await shot(phone.page, 'passwords-projects-mobile-dark')
    await phone.context.close()
    // The project's own settings do not ask.
    await page.goto(`${base}/p/${projectId}/passwords`)
    const vault = page.getByRole('dialog', { name: /^「.*」的設定$/ })
    await vault.getByRole('button', { name: '新增', exact: true }).click()
    await editor.getByLabel('名稱', exact).waitFor()
    assert((await some.count()) === 0, 'asks for projects in the settings of one')
    await page.keyboard.press('Escape')
    await editor.waitFor({ state: 'hidden' })
  })

  await onPhone
  await leave()
}

await Promise.all([automations(), herPasswords(), theirPasswords()])
service.stop(true)
finish()
