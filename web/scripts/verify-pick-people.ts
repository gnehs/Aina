/**
 * Picking who to add to a project (docs/decisions/60): 小安 adds people from the list without knowing their
 * usernames, finds one by a part of a display name, tells two 阿明 apart, sees who is in already, does it all
 * from the keyboard, and on a phone from a sheet. Screenshots go to web/out/pick-people/, the chosen ones to
 * docs/decisions/assets/pick-people-*.png.
 *
 *   VERIFY_PORT=9800 bun scripts/verify-pick-people.ts    after a build
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type BrowserContext, chromium, type Page } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  createScript,
  dismissToasts,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 57
const BASE = `http://localhost:${PORT}`
const PROJECT = '家庭旅行'

const { step, open, shot, finish } = createScript({
  name: 'pick-people',
  expected: /status of (401|404|409)|ERR_FAILED/,
  pictures: { search: 'pick-people-search', 'mobile-dark': 'pick-people-mobile-dark' },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-pick-people-'))
const server = startServer(join(work, 'data'), PORT, {})
const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
const ann = await open(browser)
const { page } = ann
let projectId = ''
let projectUrl = ''

const dialog = (p: Page) => p.getByRole('dialog', { name: /^「.*」的設定$/ })
const openShare = async (p: Page) => {
  await p.getByRole('button', { name: '成員與分享' }).click()
  await dialog(p).getByRole('list', { name: '成員' }).waitFor()
}
const field = (p: Page) => p.getByRole('combobox', { name: '名稱或帳號名稱' })
const option = (p: Page, username: string) => p.getByRole('option').filter({ hasText: username })
const usernames = (p: Page) => p.locator('.pick-person .share-about').allTextContents()
const add = (p: Page) => dialog(p).getByRole('button', { name: '加入', exact: true })
const listed = async () =>
  (await call<{ members: { username: string }[] }>(page, 'members.list', { projectId })).members.map((m) => m.username)
const added = async (username: string) => {
  for (let i = 0; i < 50 && !(await listed()).includes(username); i++) await page.waitForTimeout(100)
  assert((await listed()).includes(username), `${username} is a member: ${(await listed()).join()}`)
  await dismissToasts(page)
}

await step(page, '伺服器上只有自己時，清單說明要先邀請', async () => {
  await page.goto(await setupLink(server))
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(page)
  projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
  projectUrl = `${BASE}/p/${projectId}`
  await page.goto(projectUrl)
  await openShare(page)
  await field(page).click()
  await page.getByText('這台伺服器上還沒有其他人。請管理員先邀請').waitFor()
  await shot(page, 'empty')
})

await step(page, '沒打字就列出人，一起用專案的在前面', async () => {
  for (const [username, displayName] of [
    ['ming', '小明'],
    ['ming.a', '阿明'],
    ['ming.b', '阿明'],
    ['ming.bb', '阿明明'],
    ['zhe', '小哲'],
  ] as const) {
    const { path } = await call<{ path: string }>(page, 'admin.create_invite', { username, isAdmin: false })
    const other = await open(browser)
    await other.page.goto(`${BASE}${path}`)
    await other.page.locator('input[name="displayName"]').fill(displayName)
    await other.page.locator('input[name="password"]').fill('verify-only-password-1')
    await other.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await other.page.waitForURL(/\/p\//, { timeout: 30_000 })
    await (other.context as BrowserContext).close()
  }
  const second = await call<{ id: string }>(page, 'projects.create', { name: '讀書會' })
  await call(page, 'members.add', { projectId: second.id, username: 'zhe', role: 'use' })
  await page.goto(projectUrl)
  await openShare(page)
  await field(page).click()
  await option(page, 'ming.bb').waitFor()
  assert((await usernames(page))[0] === 'zhe', `the one worked with first: ${await usernames(page)}`)
  await shot(page, 'list')
})

await step(page, '標亮的是別人時，Enter 選標亮的那個，不把打的字送出去', async () => {
  await field(page).fill('ming')
  await page.waitForFunction(() => document.querySelectorAll('.pick-person').length === 4)
  await page.locator('.pick-person', { has: page.getByText('ming.b', { exact: true }) }).hover()
  await field(page).press('Enter')
  assert((await field(page).inputValue()) === '阿明（ming.b）', `picked: ${await field(page).inputValue()}`)
  assert((await listed()).length === 0, `nobody is added yet: ${(await listed()).join()}`)
  // Coming back to the field and typing starts over, not after the picked name.
  await field(page).blur()
  await field(page).click()
  await field(page).pressSequentially('z')
  assert((await field(page).inputValue()) === 'z', `typed over the pick: ${await field(page).inputValue()}`)
  await field(page).fill('')
})

await step(page, '打顯示名稱的一部分找到沒共用過專案的人，點一下再加入', async () => {
  await field(page).pressSequentially('小明')
  await option(page, 'ming').first().waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.pick-person').length === 1)
  await option(page, 'ming').click()
  assert((await field(page).inputValue()) === '小明（ming）', `the field: ${await field(page).inputValue()}`)
  await add(page).click()
  await added('ming')
  assert((await field(page).inputValue()) === '', 'the field is empty again')
})

await step(page, '同名的兩個人各自加對', async () => {
  await field(page).click()
  await field(page).pressSequentially('阿明')
  await page.waitForFunction(() => document.querySelectorAll('.pick-person').length === 3)
  await shot(page, 'search')
  assert((await checkIconsOpaque(page)).length === 0, (await checkIconsOpaque(page)).join())
  await page.locator('.pick-person', { has: page.getByText('ming.b', { exact: true }) }).click()
  await add(page).click()
  await added('ming.b')
  assert(!(await listed()).includes('ming.a'), 'the other 阿明 is not in')
})

await step(page, '已經在專案裡的人標出來，不能選', async () => {
  await field(page).click()
  await field(page).pressSequentially('小明')
  await page.waitForFunction(() => document.querySelectorAll('.pick-person').length === 1)
  const row = page.locator('.pick-person')
  await row.getByText('已經是成員').waitFor()
  assert((await row.getAttribute('aria-disabled')) === 'true', 'disabled')
  await shot(page, 'member')
  // The whole username of a member and Enter: told so, and nothing changes.
  await field(page).fill('ming')
  await field(page).press('Enter')
  await dialog(page).getByRole('alert').getByText('小明已經是成員').waitFor()
})

await step(page, '找不到時說要先邀請；顯示名稱直接送出不會猜是誰', async () => {
  await field(page).fill('沒有這個人')
  await page.getByText('找不到這個人。還沒有帳號的話，請管理員先邀請').waitFor()
  await shot(page, 'no-match')
  await add(page).click()
  await dialog(page).getByRole('alert').getByText('沒有「沒有這個人」這個帳號').waitFor()
})

await step(page, '清單還沒回來就按 Enter 不會選到別人', async () => {
  let fail = false
  await page.route('**/api/actions/members.candidates', async (route) => {
    await new Promise((r) => setTimeout(r, 1200))
    return fail ? route.abort() : route.continue().catch(() => undefined)
  })
  await field(page).click()
  await field(page).fill('阿明明')
  await field(page).press('Enter')
  assert((await field(page).inputValue()) === '阿明明', `while waiting: ${await field(page).inputValue()}`)
  await page.waitForFunction(() => document.querySelectorAll('.pick-person').length === 1)
  fail = true
  await field(page).fill('小哲')
  await page.getByText('讀不到名單').waitFor()
  await field(page).press('Enter')
  assert((await field(page).inputValue()) === '小哲', `after a failure: ${await field(page).inputValue()}`)
  await page.unroute('**/api/actions/members.candidates')
})

await step(page, '只用鍵盤：方向鍵選人、Tab 到加入、Enter', async () => {
  // A dialog of its own: nothing left over from the failed search above.
  await page.goto(projectUrl)
  await openShare(page)
  await field(page).fill('')
  await field(page).focus()
  await field(page).pressSequentially('阿明明')
  await page.waitForFunction(
    () => document.querySelectorAll('.pick-person').length === 1 && !document.querySelector('.pick-list[aria-busy]'),
  )
  await field(page).press('ArrowDown')
  await field(page).press('Enter')
  assert((await field(page).inputValue()) === '阿明明（ming.bb）', `picked: ${await field(page).inputValue()}`)
  await add(page).focus()
  await page.keyboard.press('Enter')
  await added('ming.bb')
})

await step(page, '輸入法組字中的 Enter 不送出；完整帳號名稱按一次 Enter 就加入', async () => {
  await field(page).click()
  await field(page).fill('ming.a')
  await option(page, 'ming.a').waitFor()
  await field(page).evaluate((el) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })),
  )
  await page.waitForTimeout(500)
  assert(!(await listed()).includes('ming.a'), 'nothing was sent while composing')
  await field(page).press('Enter')
  await added('ming.a')
})

await step(page, '正在找和讀取失敗各說一句；較舊的回應晚到不蓋掉新的', async () => {
  await page.route('**/api/actions/members.candidates', async (route) => {
    const { query } = route.request().postDataJSON() as { query: string }
    if (query === '小') await new Promise((r) => setTimeout(r, 1500))
    if (query === '壞') return route.abort()
    return route.continue().catch(() => undefined)
  })
  await field(page).click()
  await field(page).fill('小')
  await page.getByText('正在找…').waitFor()
  await page.waitForTimeout(400)
  await field(page).fill('小哲')
  await page.waitForTimeout(2000)
  assert((await usernames(page)).join() === 'zhe', `the newer answer stands: ${await usernames(page)}`)
  await field(page).fill('壞')
  await page.getByText('讀不到名單').waitFor()
  await shot(page, 'failed')
  await page.unroute('**/api/actions/members.candidates')
  await field(page).press('Escape')
})

for (const dark of [false, true]) {
  const name = dark ? '深色' : '淺色'
  const phone = await open(browser, { mobile: true, dark, state: await ann.context.storageState() })
  await step(phone.page, `手機${name}：從底部的清單選人，每一列好按，鍵盤起來也看得到`, async () => {
    const p = phone.page
    await p.goto(projectUrl)
    await openShare(p)
    await field(p).tap()
    const sheet = p.locator('.pick-popup[data-presentation="sheet"]')
    await sheet.getByRole('option').first().waitFor()
    await p.waitForTimeout(600)
    for (const row of await sheet.getByRole('option').all()) {
      const box = await row.boundingBox()
      assert(box && box.height >= 44, `a row ${box?.height}px high`)
    }
    // With the keyboard up the screen is about this high.
    await field(p).tap()
    await p.setViewportSize({ width: 390, height: 500 })
    await p.waitForTimeout(600)
    const box = await sheet.boundingBox()
    assert(box && box.y >= 0 && box.y + box.height <= 501, `the sheet is on the screen: ${JSON.stringify(box)}`)
    const first = await sheet.getByRole('option').first().boundingBox()
    assert(first && first.y + first.height <= 500, 'a row is above the keyboard')
    await p.setViewportSize({ width: 390, height: 844 })
    await field(p).fill('小')
    await p.waitForFunction(() => document.querySelectorAll('.pick-person').length === 2)
    await checkNoOverflow(p, '.pick-popup')
    const bad = await checkIconsOpaque(p)
    assert(bad.length === 0, bad.join('; '))
    await shot(p, dark ? 'mobile-dark' : 'mobile-light')
    await sheet.locator('.pick-person', { hasText: 'zhe' }).tap()
    assert((await field(p).inputValue()) === '小哲（zhe）', `picked: ${await field(p).inputValue()}`)
    await checkNoOverflow(p, '.share')
    await shot(p, dark ? 'picked-dark' : 'picked-light')
  })
}

await browser.close()
await stopServer(server)
rmSync(work, { recursive: true, force: true })
finish()
