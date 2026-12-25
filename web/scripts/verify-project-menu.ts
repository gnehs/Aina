/**
 * A project's actions where a page's are: its row's menu and ⋯, F2, and its name and icon on its own page
 * (docs/decisions/15-10). 小安 owns the project, 小開 develops in it, 小明 only looks. Keyboard, focus, an input
 * method that is composing, a phone in the dark, and the deletion that still asks for all it asked for.
 *
 * Screenshots go to web/out/project-menu/, the chosen ones to docs/decisions/assets/project-menu-after*.png.
 *
 *   VERIFY_PORT=9700 bun scripts/verify-project-menu.ts    after a build
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright'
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
import { invitePerson } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 41

const { step, open, shot, finish } = createScript({
  name: 'project-menu',
  expected: /Failed to load resource: the server responded with a status of (401|403|404)/,
  pictures: {
    menu: 'project-menu-after',
    page: 'project-menu-after-page',
    share: 'project-menu-after-share',
    'archive-first': 'project-menu-after-archive-first',
    'mobile-dark': 'project-menu-after-mobile-dark',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-menu-'))
const server = startServer(join(work, 'data'), PORT, {})
const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
const ann = await open(browser)
const dev = await open(browser)
const ming = await open(browser)
const signedIn = (page: Page) => page.getByRole('navigation', { name: '側邊欄' }).waitFor()

let projectId = ''
let url = ''
let name = '京都旅行'
const row = (page: Page) => page.locator(`[data-row-key="p:${projectId}"]`)
const heading = (page: Page, level = name) => page.getByRole('heading', { name: level, level: 1 })
const project = async () =>
  (await call<{ project: { name: string; icon: string | null } }>(ann.page, 'projects.get', { projectId })).project
const items = (page: Page) =>
  page
    .getByRole('menu')
    .first()
    .locator('[role^="menuitem"], [role="separator"]')
    .evaluateAll((all) =>
      all.map((e) =>
        e.getAttribute('role') === 'separator' ? '|' : (e.textContent ?? '').replace(/F2|Del$/, '').trim(),
      ),
    )
async function rowMenu(page: Page) {
  await row(page).getByText(name).click({ button: 'right' })
  await page.getByRole('menu').first().waitFor()
}
async function pick(page: Page, item: string) {
  await page.getByRole('menuitem', { name: item }).click()
}
async function closeMenu(page: Page) {
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'hidden' })
}
const focused = (page: Page) =>
  page.evaluate(() => {
    const e = document.activeElement
    return e?.getAttribute('data-row-key') ?? e?.getAttribute('data-icon-of') ?? e?.textContent ?? ''
  })
async function until(what: string, ok: () => Promise<boolean>) {
  for (let i = 0; i < 50; i++) {
    if (await ok()) return
    await ann.page.waitForTimeout(100)
  }
  assert(false, what)
}

await step(ann.page, '小安是擁有者，小開能開發，小明只能檢視', async () => {
  await ann.page.goto(await setupLink(server))
  await ann.page.locator('input[name="username"]').fill('ann')
  await ann.page.locator('input[name="displayName"]').fill('小安')
  await ann.page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(ann.page)
  await signedIn(ann.page)
  projectId = (await call<{ id: string }>(ann.page, 'projects.create', { name })).id
  url = `http://localhost:${PORT}/p/${projectId}`
  const { basis } = await call<{ basis: number }>(ann.page, 'projects.get', { projectId })
  await call(ann.page, 'tree.create_node', { projectId, basis, parentId: null, kind: 'doc', title: '行程' })
  for (const [who, username, displayName, role] of [
    [dev, 'kai', '小開', 'develop'],
    [ming, 'ming', '小明', 'view'],
  ] as const) {
    await who.page.goto(await invitePerson(ann.page, username))
    await who.page.locator('input[name="displayName"]').fill(displayName)
    await who.page.locator('input[name="password"]').fill('verify-only-password-3')
    await who.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(who.page)
    await signedIn(who.page)
    await call(ann.page, 'members.add', { projectId, username, role })
  }
  await ann.page.goto(url)
  await heading(ann.page).waitFor()
})

await step(ann.page, '右鍵和 ⋯ 的項目和順序', async () => {
  await rowMenu(ann.page)
  const all =
    '打開|改名換圖示新增|移到區段|行事曆檔案自動化密碼管理器修改紀錄|AI 夥伴權限成員與分享…檢視連結…|封存專案刪除專案…'
  assert((await items(ann.page)).join('') === all, `owner: ${(await items(ann.page)).join('')}`)
  await shot(ann.page, 'menu')
  await closeMenu(ann.page)
  await ann.page.getByRole('button', { name: `「${name}」的動作` }).click()
  assert((await items(ann.page)).join('') === all.slice('打開|'.length), `page ⋯: ${await items(ann.page)}`)
  await closeMenu(ann.page)
  await row(ann.page).focus()
  await ann.page.keyboard.press('Shift+F10')
  assert((await items(ann.page)).join('') === all, 'Shift+F10 opens the same menu')
  await closeMenu(ann.page)
  // A page's menu keeps the same things in the same places.
  await row(ann.page).focus()
  await ann.page.keyboard.press('ArrowRight')
  await ann.page.locator('[data-row-key^="n:"]').getByText('行程').click({ button: 'right' })
  const node = (await items(ann.page)).join('')
  assert(node.startsWith('打開|改名換圖示新增|修改紀錄匯出…|'), `node: ${node}`)
  await closeMenu(ann.page)
})

await step(ann.page, 'F2 原地改名：選字時的 Enter 不送出，改完焦點回到那一列', async () => {
  await row(ann.page).focus()
  await ann.page.keyboard.press('F2')
  const field = row(ann.page).getByRole('textbox')
  await field.waitFor()
  const cdp = await ann.context.newCDPSession(ann.page)
  await cdp.send('Input.imeSetComposition', { text: 'ㄐㄧㄚ', selectionStart: 3, selectionEnd: 3 })
  await ann.page.keyboard.press('Enter')
  await ann.page.waitForTimeout(200)
  assert(await field.isVisible(), 'still naming after Enter during composition')
  assert((await project()).name === name, 'nothing sent')
  await cdp.send('Input.insertText', { text: '家' })
  await field.fill('京都賞楓')
  await ann.page.keyboard.press('Enter')
  name = '京都賞楓'
  await heading(ann.page).waitFor()
  await until('the server has the name', async () => (await project()).name === name)
  await until('focus back on the row', async () => (await focused(ann.page)) === `p:${projectId}`)
})

await step(ann.page, '名字點兩下原地改名：專案和頁面都可以，頁面照樣打開', async () => {
  const page = ann.page
  const node = page.locator('[data-row-key^="n:"]')
  const rename = async (target: Locator, from: string, to: string) => {
    await target.getByText(from, { exact: true }).dblclick()
    const field = target.getByRole('textbox')
    await field.waitFor()
    // The page that the first press opened must not take the focus: that would end the rename.
    await heading(page, from).waitFor()
    await page.waitForTimeout(500)
    assert(await field.evaluate((e) => e === document.activeElement), 'the field keeps the focus')
    await field.fill(to)
    await page.keyboard.press('Enter')
    await heading(page, to).waitFor()
  }
  await rename(node, '行程', '每日行程')
  await rename(node, '每日行程', '行程')
  await rename(row(page), name, '京都紅葉')
  name = '京都紅葉'
  await until('the server has the name', async () => (await project()).name === name)
})

await step(ann.page, '選單的改名、Escape 取消，和標題上改名', async () => {
  await rowMenu(ann.page)
  await pick(ann.page, '改名')
  const field = row(ann.page).getByRole('textbox')
  await field.waitFor()
  await field.fill('不要這個')
  await ann.page.keyboard.press('Escape')
  await field.waitFor({ state: 'detached' })
  assert((await project()).name === name, 'Escape keeps the name')
  await heading(ann.page).getByRole('button').click()
  const title = ann.page.locator('.page-title-input')
  await title.fill('京都五日')
  await ann.page.keyboard.press('Enter')
  name = '京都五日'
  await heading(ann.page).waitFor()
  await until('the server has the name', async () => (await project()).name === name)
  await ann.page.getByRole('button', { name: `「${name}」的動作` }).click()
  await pick(ann.page, '改名')
  await title.waitFor()
  assert(await title.evaluate((e) => e === document.activeElement), '⋯ on the page names in its title')
  await ann.page.keyboard.press('Escape')
})

await step(ann.page, '圖示：標題旁點它、選單也能換，關掉後焦點回到原處', async () => {
  const picker = ann.page.getByRole('dialog', { name: '選擇圖示' })
  const choose = async (query: string, icon: string) => {
    await picker.getByRole('searchbox').fill(query)
    await picker.getByRole('group', { name: '搜尋結果' }).getByRole('option', { name: icon, exact: true }).click()
    await picker.waitFor({ state: 'hidden' })
    await until(`icon ${icon}`, async () => (await project()).icon === icon)
    await row(ann.page).locator(`svg[data-icon="${icon}"]`).waitFor()
  }
  const onTitle = ann.page.getByRole('button', { name: `換「${name}」的圖示` })
  await onTitle.click()
  await picker.waitFor()
  await ann.page.keyboard.press('Escape')
  await picker.waitFor({ state: 'hidden' })
  await until('focus back on the icon', async () => (await focused(ann.page)) === `p:${projectId}`)
  await onTitle.click()
  await choose('行李', 'suitcase')
  await rowMenu(ann.page)
  await pick(ann.page, '換圖示')
  await choose('行李', 'suitcase-tag')
  // From the page it opens at the icon there: the row in the sidebar may be scrolled away.
  await ann.page.getByRole('button', { name: `「${name}」的動作` }).click()
  await pick(ann.page, '換圖示')
  await picker.waitFor()
  await ann.page.waitForTimeout(400)
  const [at, icon] = [await picker.boundingBox(), await onTitle.boundingBox()]
  assert(at && icon && Math.abs(at.x - icon.x) < 60 && at.y >= icon.y, `beside the icon: ${JSON.stringify(at)}`)
  await ann.page.keyboard.press('Escape')
  await picker.waitFor({ state: 'hidden' })
  await dismissToasts(ann.page)
  const bad = await checkIconsOpaque(ann.page)
  assert(bad.length === 0, bad.join('; '))
  await shot(ann.page, 'page')
})

await step(ann.page, '選單的「檢視連結…」建立的就是整個專案那一條', async () => {
  await rowMenu(ann.page)
  await pick(ann.page, '檢視連結…')
  const dialog = ann.page.getByRole('dialog', { name: `「${name}」的檢視連結` })
  await dialog.getByRole('checkbox', { name: /也顯示專案的「檔案」/ }).waitFor()
  await dialog.getByRole('button', { name: '建立連結' }).click()
  await dialog.getByRole('textbox', { name: `「${name}」的連結` }).waitFor()
  const { links } = await call<{ links: { nodeId: string | null }[] }>(ann.page, 'links.list', { projectId })
  assert(links.length === 1 && links[0]?.nodeId === null, 'one link, of the whole project')
  await ann.page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
})

await step(ann.page, '成員與分享沒有名稱、圖示和刪除', async () => {
  await row(ann.page).focus()
  await ann.page.keyboard.press('Shift+F10')
  await pick(ann.page, '成員與分享…')
  const dialog = ann.page.getByRole('dialog', { name: '成員與分享', exact: true })
  await dialog.getByRole('list', { name: '成員' }).waitFor()
  await dialog.getByRole('textbox', { name: '「整個專案」的連結' }).waitFor()
  assert((await dialog.getByLabel('專案名稱').count()) === 0, 'no name field')
  assert((await dialog.getByText('刪除專案').count()) === 0, 'no deletion')
  await shot(ann.page, 'share')
  await ann.page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await until('focus back on the row', async () => (await focused(ann.page)) === `p:${projectId}`)
})

await step(dev.page, '能開發的成員和只能檢視的成員：沒有改名、換圖示、封存和刪除', async () => {
  for (const [who, expected] of [
    [dev, '打開|新增|移到區段|行事曆檔案自動化密碼管理器修改紀錄|AI 夥伴權限成員與分享…'],
    [ming, '打開|移到區段|行事曆檔案|AI 夥伴權限成員與分享…'],
  ] as const) {
    await who.page.goto(url)
    await heading(who.page).waitFor()
    await rowMenu(who.page)
    const got = (await items(who.page)).join('')
    // 小明 sees history only where the server lets a viewer.
    assert(got === expected || got === expected.replace('檔案|', '檔案修改紀錄|'), got)
    await pick(who.page, '成員與分享…')
    await who.page
      .getByRole('dialog', { name: '成員與分享', exact: true })
      .getByRole('list', { name: '成員' })
      .waitFor()
    await who.page.keyboard.press('Escape')
    await row(who.page).focus()
    await who.page.keyboard.press('F2')
    assert((await row(who.page).getByRole('textbox').count()) === 0, 'F2 does nothing')
    await row(who.page).getByText(name).dblclick()
    assert((await row(who.page).getByRole('textbox').count()) === 0, 'nor does a double click')
    assert((await heading(who.page).getByRole('button').count()) === 0, 'the title is not pressed')
    assert((await who.page.getByRole('button', { name: `換「${name}」的圖示` }).count()) === 0, 'nor the icon')
  }
})

const question = (page: Page) => page.getByRole('alertdialog', { name: `刪除「${name}」？` })

await step(ann.page, '使用中的專案：刪除先說要封存；封存後仍要輸入名稱', async () => {
  await row(ann.page).focus()
  await ann.page.keyboard.press('Shift+F10')
  await pick(ann.page, '刪除專案…')
  const ask = question(ann.page)
  await ask.getByText('要先封存才能刪除').waitFor()
  assert((await ask.getByRole('textbox').count()) === 0, 'nothing to type yet')
  assert((await ask.getByRole('button', { name: '永久刪除' }).count()) === 0, 'nothing to delete yet')
  await shot(ann.page, 'archive-first')
  await ann.page.keyboard.press('Escape')
  await ask.waitFor({ state: 'hidden' })
  await until('focus back on the row', async () => (await focused(ann.page)) === `p:${projectId}`)
  await ann.page.keyboard.press('Shift+F10')
  await pick(ann.page, '刪除專案…')
  await ask.getByRole('button', { name: '封存專案' }).click()
  const field = ask.getByLabel(`輸入「${name}」來確認`)
  await field.waitFor()
  await until('the field has the focus', () => field.evaluate((e) => e === document.activeElement))
  await ask.getByRole('button', { name: '永久刪除' }).click()
  await project()
  await ask.getByRole('button', { name: '取消' }).click()
  await ask.waitFor({ state: 'hidden' })
})

await step(ann.page, '封存的專案不能改名和換圖示', async () => {
  await dismissToasts(ann.page)
  // The row moved into 已封存, which is open while the page on screen is in it.
  await rowMenu(ann.page)
  assert(
    (await items(ann.page)).join('') ===
      '打開|行事曆檔案自動化密碼管理器修改紀錄|AI 夥伴權限成員與分享…檢視連結…|取消封存刪除專案…',
    (await items(ann.page)).join(''),
  )
  await closeMenu(ann.page)
  await row(ann.page).focus()
  await ann.page.keyboard.press('F2')
  assert((await row(ann.page).getByRole('textbox').count()) === 0, 'F2 does nothing')
  assert((await heading(ann.page).getByRole('button').count()) === 0, 'the title is not pressed')
  assert((await ann.page.getByRole('button', { name: `換「${name}」的圖示` }).count()) === 0, 'nor the icon')
  await call(ann.page, 'projects.activate', { projectId })
})

await step(ann.page, '對話框開著時專案被別處刪掉：不留到下一次，也不會自己跳出來', async () => {
  const make = async (n: string) => (await call<{ id: string }>(ann.page, 'projects.create', { name: n })).id
  const gone = await make('要消失的')
  const other = await make('另一個')
  const line = (id: string) => ann.page.locator(`[data-row-key="p:${id}"]`)
  const choose = async (id: string, item: string) => {
    await line(id).focus()
    await ann.page.keyboard.press('Shift+F10')
    await pick(ann.page, item)
  }
  const asked = ann.page.getByRole('alertdialog')
  await line(other).waitFor()
  await choose(gone, '刪除專案…')
  await asked.waitFor()
  await call(ann.page, 'projects.retire', { projectId: gone })
  await call(ann.page, 'projects.delete', { projectId: gone, name: '要消失的' })
  await line(gone).waitFor({ state: 'detached' })
  await asked.waitFor({ state: 'detached' })
  // The list changes again: nothing comes up by itself.
  const later = await make('之後才有的')
  await line(later).waitFor()
  assert((await asked.count()) === 0, 'no question by itself')
  await choose(other, '刪除專案…')
  await ann.page.getByRole('alertdialog', { name: '刪除「另一個」？' }).waitFor()
  await ann.page.keyboard.press('Escape')
  await asked.waitFor({ state: 'detached' })
  await choose(other, '成員與分享…')
  const share = ann.page.getByRole('dialog', { name: '成員與分享', exact: true })
  await share.waitFor()
  await call(ann.page, 'projects.retire', { projectId: other })
  await call(ann.page, 'projects.delete', { projectId: other, name: '另一個' })
  await share.waitFor({ state: 'detached' })
  await choose(later, '成員與分享…')
  await share.waitFor()
  await ann.page.keyboard.press('Escape')
  await share.waitFor({ state: 'hidden' })
})

await step(ann.page, '手機深色：點標題改名、點圖示換、側邊欄的 ⋯ 打開分享', async () => {
  const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
  const page = phone.page
  await page.goto(url)
  await heading(page).waitFor()
  await page.getByRole('button', { name: `換「${name}」的圖示` }).tap()
  await page.getByRole('dialog', { name: '選擇圖示' }).waitFor()
  await page.keyboard.press('Escape')
  await heading(page).getByRole('button').tap()
  await page.locator('.page-title-input').fill('京都')
  await page.keyboard.press('Enter')
  name = '京都'
  await heading(page).waitFor()
  await checkNoOverflow(page, '.main')
  await page.getByRole('button', { name: '打開側邊欄' }).tap()
  await row(page).getByLabel(`「${name}」的更多動作`).tap()
  await page.getByRole('menu').first().waitFor()
  await shot(page, 'mobile-dark')
  await pick(page, '換圖示')
  await page.getByRole('dialog', { name: '選擇圖示' }).waitFor()
  await page.keyboard.press('Escape')
  await row(page).getByLabel(`「${name}」的更多動作`).tap()
  await pick(page, '改名')
  await row(page).getByRole('textbox').fill('京都行')
  await page.keyboard.press('Enter')
  name = '京都行'
  await until('the server has the name', async () => (await project()).name === name)
  await row(page).getByLabel(`「${name}」的更多動作`).tap()
  await pick(page, '成員與分享…')
  await page.getByRole('dialog', { name: '成員與分享', exact: true }).getByRole('list', { name: '成員' }).waitFor()
  await checkNoOverflow(page, '[role="dialog"]')
  await shot(page, 'share-mobile-dark')
  await phone.context.close()
})

await browser.close()
await stopServer(server)
rmSync(work, { recursive: true, force: true })
finish()
