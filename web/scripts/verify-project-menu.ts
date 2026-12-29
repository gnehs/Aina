/**
 * A project's actions where a page's are: its row's menu and ⋯, F2, and its name and icon on its own page
 * (docs/decisions/15-10), and everything that is set about it in one dialog (docs/decisions/70). 小安 owns the
 * project, 小開 develops in it, 小明 only looks. Keyboard, focus, an input method that is composing, addresses
 * and Back, a phone in the dark, and the deletion that still asks for all it asked for. Four tracks at the same
 * time, each with a server and a project of its own.
 *
 * Screenshots go to web/out/project-menu/, the chosen ones to docs/decisions/assets/project-settings*.png.
 *
 *   VERIFY_PORT=9700 bun scripts/verify-project-menu.ts    after a build
 */
import type { Locator, Page } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  lookAgain,
  must,
  removeSamples,
  signUp,
  startWorkspace,
  tool,
  type Viewer,
} from './harness'
import { invitePerson, itemDialog } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 41

const { track, open, shot, finish } = createScript({
  name: 'project-menu',
  // One rename is cut off on purpose.
  expected: /Failed to load resource: (the server responded with a status of (401|403|404)|net::ERR_FAILED)/,
  // Asking for a project that is not there, or no longer this person's.
  expectedFrom: /\/api\/actions\/projects\.get$/,
  pictures: {
    menu: 'project-settings-menu',
    general: 'project-settings',
    members: 'project-settings-members',
    'mobile-dark': 'project-settings-mobile-dark',
  },
})

const signedIn = (page: Page) => page.getByRole('navigation', { name: '側邊欄' }).waitFor()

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
async function pick(page: Page, item: string) {
  await page.getByRole('menuitem', { name: item }).click()
}
/** With no name given, whatever the project is called by now. */
const settings = (page: Page, of?: string) =>
  page.getByRole('dialog', { name: of ? `「${of}」的設定` : /^「.*」的設定$/, exact: true })
const sectionsOf = (dialog: Locator) =>
  dialog.getByRole('navigation', { name: '設定的分類' }).getByRole('button').allInnerTexts()
const onSection = (dialog: Locator, section: string) =>
  dialog.getByRole('heading', { level: 2, name: section }).waitFor()
const to = async (dialog: Locator, section: string) => {
  await dialog.getByRole('navigation').getByRole('button', { name: section, exact: true }).click()
  await onSection(dialog, section)
}
/** On the project's own page. */
const passwordsRow = (page: Page) => page.getByRole('main').getByRole('link', { name: /^密碼管理器/ })
const path = (page: Page) => new URL(page.url()).pathname
async function closeByEscape(page: Page, of?: string) {
  await page.keyboard.press('Escape')
  await settings(page, of).waitFor({ state: 'hidden' })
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
    await Bun.sleep(100)
  }
  assert(false, what)
}

/** 小安's project on a server of its own. `people`: with 小開 and 小明 in it. Steps change `its.name`. */
async function begin(nth: number, what: string, people = false) {
  const step = track()
  const { base, setup, browser } = await startWorkspace(PORT + nth)
  const [ann, dev, ming] = await Promise.all([open(browser), open(browser), open(browser)])
  let projectId = ''
  let url = ''
  const its = { name: '京都旅行' }
  const row = (page: Page) => page.locator(`[data-row-key="p:${projectId}"]`)
  const heading = (page: Page, level = its.name) => page.getByRole('heading', { name: level, level: 1 })
  const project = async () =>
    (await call<{ project: { name: string; icon: string | null } }>(ann.page, 'projects.get', { projectId })).project
  async function rowMenu(page: Page) {
    await row(page).getByText(its.name).click({ button: 'right' })
    await page.getByRole('menu').first().waitFor()
  }
  /** From the row's menu, by keys, so that the row is where the focus returns. */
  async function openSettingsOf(page: Page, id = projectId, of?: string) {
    await page.locator(`[data-row-key="p:${id}"]`).focus()
    await page.keyboard.press('Shift+F10')
    await pick(page, '專案設定…')
    await settings(page, of).waitFor()
  }

  await step(ann.page, people ? '小安是擁有者，小開能開發，小明只能檢視' : `小安有一個專案：${what}`, async () => {
    await signUp(ann.page, setup)
    projectId = (await call<{ id: string }>(ann.page, 'projects.create', { name: its.name })).id
    url = `${base}/p/${projectId}`
    const { basis } = await call<{ basis: number }>(ann.page, 'projects.get', { projectId })
    await call(ann.page, 'tree.create_node', { projectId, basis, parentId: null, kind: 'doc', title: '行程' })
    const join = async (who: Viewer, invite: string, displayName: string) => {
      await who.page.goto(invite)
      await who.page.locator('input[name="displayName"]').fill(displayName)
      await who.page.locator('input[name="password"]').fill('verify-only-password-3')
      await who.page.getByRole('button', { name: '用密碼建立帳號' }).click()
      await removeSamples(who.page)
      await signedIn(who.page)
    }
    if (people) {
      const kai = await invitePerson(ann.page, 'kai')
      // On its way out, its dialog still takes what is pressed.
      await ann.page.getByRole('textbox', { name: '邀請連結' }).waitFor({ state: 'detached' })
      const another = await invitePerson(ann.page, 'ming')
      await Promise.all([join(dev, kai, '小開'), join(ming, another, '小明')])
      await call(ann.page, 'members.add', { projectId, username: 'kai', role: 'develop' })
      await call(ann.page, 'members.add', { projectId, username: 'ming', role: 'view' })
    }
    await ann.page.goto(url)
    await heading(ann.page).waitFor()
  })
  return {
    ...{ step, base, browser, ann, dev, ming, projectId, url, its },
    ...{ row, heading, project, rowMenu, openSettingsOf },
  }
}

/** Its menu, its name and its icon, on the row, on the page and in its settings. */
async function naming() {
  const { step, ann, projectId, its, row, heading, project, rowMenu, openSettingsOf } = await begin(
    0,
    '選單、名稱和圖示',
  )

  await step(ann.page, '右鍵和 ⋯ 的項目和順序', async () => {
    await rowMenu(ann.page)
    const all = '打開|改名新增移到區段|檔案行事曆瀏覽器自動化修改紀錄|專案設定…'
    assert((await items(ann.page)).join('') === all, `owner: ${(await items(ann.page)).join('')}`)
    await shot(ann.page, 'menu')
    await closeMenu(ann.page)
    await ann.page.getByRole('button', { name: `「${its.name}」的動作` }).click()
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
    assert((await project()).name === its.name, 'nothing sent')
    await cdp.send('Input.insertText', { text: '家' })
    await field.fill('京都賞楓')
    await ann.page.keyboard.press('Enter')
    its.name = '京都賞楓'
    await heading(ann.page).waitFor()
    await until('the server has the name', async () => (await project()).name === its.name)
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
    await rename(row(page), its.name, '京都紅葉')
    its.name = '京都紅葉'
    await until('the server has the name', async () => (await project()).name === its.name)
  })

  await step(ann.page, '選單的改名、Escape 取消，和標題上改名', async () => {
    await rowMenu(ann.page)
    await pick(ann.page, '改名')
    const field = row(ann.page).getByRole('textbox')
    await field.waitFor()
    await field.fill('不要這個')
    await ann.page.keyboard.press('Escape')
    await field.waitFor({ state: 'detached' })
    assert((await project()).name === its.name, 'Escape keeps the name')
    await heading(ann.page).getByRole('button').click()
    const title = ann.page.locator('.page-title-input')
    await title.fill('京都五日')
    await ann.page.keyboard.press('Enter')
    its.name = '京都五日'
    await heading(ann.page).waitFor()
    await until('the server has the name', async () => (await project()).name === its.name)
    await ann.page.getByRole('button', { name: `「${its.name}」的動作` }).click()
    await pick(ann.page, '改名')
    await title.waitFor()
    assert(await title.evaluate((e) => e === document.activeElement), '⋯ on the page names in its title')
    await ann.page.keyboard.press('Escape')
  })

  const iconPicker = ann.page.getByRole('dialog', { name: '選擇圖示' })
  const chooseIcon = async (query: string, icon: string) => {
    await iconPicker.getByRole('searchbox').fill(query)
    await iconPicker.getByRole('group', { name: '搜尋結果' }).getByRole('option', { name: icon, exact: true }).click()
    await iconPicker.waitFor({ state: 'hidden' })
    await until(`icon ${icon}`, async () => (await project()).icon === icon)
    await row(ann.page).locator(`svg[data-icon="${icon}"]`).waitFor()
  }

  await step(ann.page, '圖示：標題旁點它能換，關掉後焦點回到原處', async () => {
    const onTitle = ann.page.getByRole('button', { name: `換「${its.name}」的圖示` })
    await onTitle.click()
    await iconPicker.waitFor()
    await ann.page.keyboard.press('Escape')
    await iconPicker.waitFor({ state: 'hidden' })
    await until('focus back on the icon', async () => (await focused(ann.page)) === `p:${projectId}`)
    await onTitle.click()
    await chooseIcon('行李', 'suitcase')
  })

  await step(ann.page, '專案設定：選單打開「一般」，有自己的網址，Esc 關掉焦點回到那一列', async () => {
    await dismissToasts(ann.page)
    await openSettingsOf(ann.page)
    const dialog = settings(ann.page)
    await onSection(dialog, '一般')
    assert(path(ann.page) === `/p/${projectId}/settings`, path(ann.page))
    const listed = await sectionsOf(dialog)
    assert(listed.join() === '一般,成員與 AI 夥伴,檢視連結,密碼管理器', listed.join())
    const bad = await checkIconsOpaque(ann.page)
    assert(bad.length === 0, bad.join('; '))
    await shot(ann.page, 'general')
    await closeByEscape(ann.page)
    assert(path(ann.page) === `/p/${projectId}`, path(ann.page))
    await until('focus back on the row', async () => (await focused(ann.page)) === `p:${projectId}`)
  })

  await step(ann.page, '「一般」換圖示，在對話框上面挑，對話框留著', async () => {
    await openSettingsOf(ann.page)
    const dialog = settings(ann.page)
    await dialog.getByRole('button', { name: `換「${its.name}」的圖示` }).click()
    await chooseIcon('行李', 'suitcase-tag')
    assert(await dialog.isVisible(), 'the dialog stays')
    await dialog.getByRole('button', { name: `換「${its.name}」的圖示` }).click()
    await iconPicker.waitFor()
    await ann.page.keyboard.press('Escape')
    await iconPicker.waitFor({ state: 'hidden' })
    assert(await dialog.isVisible(), 'one Escape closes only the icons')
  })

  await step(ann.page, '「一般」改名：選字的 Enter 不送出，Esc 還原，空白不存，Enter 和離開欄位就存', async () => {
    const dialog = settings(ann.page)
    const field = dialog.getByRole('textbox', { name: '名稱' })
    await field.fill('打到一半')
    await ann.page.keyboard.press('Escape')
    assert((await field.inputValue()) === its.name, 'Escape puts the name back')
    assert(await dialog.isVisible(), 'and leaves the dialog open')
    await field.fill('   ')
    await ann.page.keyboard.press('Enter')
    assert((await field.inputValue()) === its.name, 'blank is not a name')
    await field.click()
    await field.fill('京都')
    const cdp = await ann.context.newCDPSession(ann.page)
    await cdp.send('Input.imeSetComposition', { text: 'ㄒㄧㄥ', selectionStart: 3, selectionEnd: 3 })
    await ann.page.keyboard.press('Enter')
    await ann.page.waitForTimeout(300)
    assert((await project()).name === its.name, 'nothing sent while composing')
    await cdp.send('Input.insertText', { text: '行' })
    await field.fill('京都之旅')
    await ann.page.keyboard.press('Enter')
    its.name = '京都之旅'
    await settings(ann.page).waitFor()
    await until('the server has the name', async () => (await project()).name === its.name)
    await field.fill('京都慢遊')
    await to(dialog, '檢視連結')
    its.name = '京都慢遊'
    await until('leaving the field saves', async () => (await project()).name === its.name)
    await to(settings(ann.page), '一般')
  })

  await step(ann.page, '「一般」改名：別人同時改名不蓋掉正在打的字，失敗看得到', async () => {
    const field = settings(ann.page).getByRole('textbox', { name: '名稱' })
    await field.fill('我打的名字')
    await call(ann.page, 'projects.rename', { projectId, name: '別人改的' })
    await lookAgain(ann.page)
    await row(ann.page).getByText('別人改的').waitFor()
    its.name = '別人改的'
    assert((await field.inputValue()) === '我打的名字', 'what is typed stays')
    await ann.page.keyboard.press('Enter')
    its.name = '我打的名字'
    await until('the server has the name', async () => (await project()).name === its.name)
    await ann.page.route('**/api/actions/projects.rename', (route) => route.abort())
    await field.fill('存不進去')
    await ann.page.keyboard.press('Enter')
    await ann.page.locator('.aina-toast').first().waitFor()
    await until('the name it has is back', async () => (await field.inputValue()) === its.name)
    await ann.page.unroute('**/api/actions/projects.rename')
    await dismissToasts(ann.page)
    await field.fill('京都賞楓')
    await ann.page.keyboard.press('Enter')
    its.name = '京都賞楓'
    await until('the server has the name', async () => (await project()).name === its.name)
    await closeByEscape(ann.page)
  })
}

/** The other sections of its settings, and what each of the three finds there. */
async function sections() {
  const { step, ann, dev, ming, projectId, url, its, row, heading, rowMenu, openSettingsOf } = await begin(1, '', true)

  await step(ann.page, '「檢視連結」建立的就是整個專案那一條，也能關掉', async () => {
    await openSettingsOf(ann.page)
    const dialog = settings(ann.page)
    await to(dialog, '檢視連結')
    assert(path(ann.page) === `/p/${projectId}/settings/links`, path(ann.page))
    await dialog.getByText('看得到所有頁面').waitFor()
    await dialog.getByRole('checkbox', { name: /也顯示專案的「檔案」/ }).waitFor()
    await dialog.getByRole('button', { name: '建立連結' }).click()
    await dialog.getByRole('textbox', { name: '「整個專案」的連結' }).waitFor()
    const links = async () =>
      (await call<{ links: { nodeId: string | null }[] }>(ann.page, 'links.list', { projectId })).links
    assert((await links()).length === 1 && (await links())[0]?.nodeId === null, 'one link, of the whole project')
    await dialog.getByRole('button', { name: '關閉「整個專案」的連結' }).click()
    await ann.page.getByRole('alertdialog').getByRole('button', { name: '關閉連結' }).click()
    await until('closed', async () => (await links()).length === 0)
    await dialog.getByRole('button', { name: '建立連結' }).waitFor()
    await dismissToasts(ann.page)
  })

  await step(ann.page, '「成員與 AI 夥伴」：角色和所有 AI 夥伴的權限在這裡改', async () => {
    const dialog = settings(ann.page)
    await to(dialog, '成員與 AI 夥伴')
    await dialog.getByRole('list', { name: '成員' }).waitFor()
    assert((await dialog.getByRole('textbox', { name: '「整個專案」的連結' }).count()) === 0, 'links are elsewhere')
    await shot(ann.page, 'members')
    const role = dialog.getByRole('combobox', { name: '小明的角色' })
    const roleOfMing = async () =>
      (
        await call<{ members: { username: string; role: string }[] }>(ann.page, 'members.list', { projectId })
      ).members.find((m) => m.username === 'ming')?.role
    await role.selectOption('use')
    await until('小明 may use', async () => (await roleOfMing()) === 'use')
    await role.selectOption('view')
    await until('小明 may view', async () => (await roleOfMing()) === 'view')
    const access = async () =>
      (
        await call<{ projects: { id: string; agentAccess?: { mine: string } }[] }>(ann.page, 'projects.list', {})
      ).projects.find((p) => p.id === projectId)?.agentAccess?.mine
    await dialog.getByRole('radio', { name: /^只讀/ }).click()
    await until('agents may read', async () => (await access()) === 'read')
    await dialog.getByRole('radio', { name: /^可以寫入/ }).click()
    await until('agents may write', async () => (await access()) === 'write')
    await dismissToasts(ann.page)
  })

  await step(ann.page, '「密碼管理器」沿用 /passwords，新增得了項目', async () => {
    const dialog = settings(ann.page)
    await to(dialog, '密碼管理器')
    assert(path(ann.page) === `/p/${projectId}/passwords`, path(ann.page))
    await dialog.getByText('還沒有項目').waitFor()
    const add = dialog.getByRole('button', { name: '新增', exact: true })
    const editor = itemDialog(ann.page)
    // One Escape closes only the dialog on top, and the keys go back to what opened it.
    await add.click()
    await editor.getByLabel('名稱', { exact: true }).waitFor()
    await ann.page.keyboard.press('Escape')
    await editor.waitFor({ state: 'hidden' })
    assert(await dialog.isVisible(), 'the settings stay')
    await add.and(ann.page.locator(':focus')).waitFor()
    await add.click()
    await editor.getByRole('radio', { name: '金鑰' }).check()
    await editor.getByLabel('名稱', { exact: true }).fill('訂房網站')
    await editor.locator('form.secret-form input[type="password"]').fill('made-up-key')
    await editor.getByLabel('網站', { exact: true }).fill('api.example.com')
    await editor.getByRole('button', { name: '儲存', exact: true }).click()
    await dialog.getByText('能用在 api.example.com').waitFor()
    await editor.waitFor({ state: 'hidden' })
    await dismissToasts(ann.page)
  })

  await step(ann.page, '網址重新整理回到同一類，蓋在專案頁上；返回鍵關掉', async () => {
    await ann.page.reload()
    await settings(ann.page).getByText('能用在 api.example.com').waitFor()
    await closeByEscape(ann.page)
    assert(path(ann.page) === `/p/${projectId}`, path(ann.page))
    await heading(ann.page).waitFor()
    for (const [tail, section] of [
      ['settings', '一般'],
      ['settings/members', '成員與 AI 夥伴'],
      ['settings/links', '檢視連結'],
      ['passwords', '密碼管理器'],
    ]) {
      await ann.page.goto(`${url}/${tail}`)
      await onSection(settings(ann.page), section ?? '')
    }
    await ann.page.goto(url)
    await heading(ann.page).waitFor()
    await openSettingsOf(ann.page)
    await to(settings(ann.page), '檢視連結')
    await ann.page.goBack()
    await settings(ann.page).waitFor({ state: 'hidden' })
    assert(path(ann.page) === `/p/${projectId}`, 'one Back closes it, whichever sections were seen')
  })

  await step(ann.page, '專案頁列出「密碼管理器」和項目數，打開再關掉後數字跟上', async () => {
    const entry = passwordsRow(ann.page)
    await entry.getByText('1 項', { exact: true }).waitFor()
    await entry.click()
    const dialog = settings(ann.page)
    await onSection(dialog, '密碼管理器')
    assert(path(ann.page) === `/p/${projectId}/passwords`, path(ann.page))
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    const editor = itemDialog(ann.page)
    await editor.getByRole('radio', { name: '金鑰' }).check()
    await editor.getByLabel('名稱', { exact: true }).fill('天氣')
    await editor.locator('form.secret-form input[type="password"]').fill('made-up-key')
    await editor.getByLabel('網站', { exact: true }).fill('weather.example.com')
    await editor.getByRole('button', { name: '儲存', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    await dismissToasts(ann.page)
    await closeByEscape(ann.page)
    assert(path(ann.page) === `/p/${projectId}`, path(ann.page))
    await entry.getByText('2 項', { exact: true }).waitFor()
    await entry.and(ann.page.locator(':focus')).waitFor()
  })

  await step(ann.page, '分享按鈕和 ⌘K 打開「成員與 AI 夥伴」，⌘K 也有「專案設定」', async () => {
    await ann.page.getByRole('button', { name: '成員與分享' }).click()
    await onSection(settings(ann.page), '成員與 AI 夥伴')
    await closeByEscape(ann.page)
    for (const [item, section] of [
      ['成員與分享', '成員與 AI 夥伴'],
      ['專案設定', '一般'],
    ] as const) {
      await ann.page.keyboard.press('ControlOrMeta+k')
      await ann.page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' }).fill(item)
      await ann.page.getByRole('option', { name: new RegExp(`^${item}`) }).click()
      await onSection(settings(ann.page), section)
      await closeByEscape(ann.page)
    }
  })

  await step(ann.page, '從正在打字的文件打開再關掉：同一個編輯器，字還在', async () => {
    await ann.page.locator('[data-row-key^="n:"]').getByText('行程').click()
    const editor = ann.page.getByRole('main').locator('[contenteditable="true"]').first()
    await editor.click()
    await ann.page.keyboard.type('第一天去清水寺')
    await editor.evaluate((e) => {
      ;(e as HTMLElement).dataset.same = 'yes'
    })
    const at = path(ann.page)
    await openSettingsOf(ann.page)
    await to(settings(ann.page), '成員與 AI 夥伴')
    await closeByEscape(ann.page)
    assert(path(ann.page) === at, `still on the doc: ${path(ann.page)}`)
    await ann.page.getByRole('main').locator('[data-same="yes"]').getByText('第一天去清水寺').waitFor()
    await ann.page.goto(url)
    await heading(ann.page).waitFor()
  })

  await step(dev.page, '能開發的成員和只能檢視的成員：選單和對話框照他們的權限', async () => {
    for (const [who, expected, sections] of [
      [dev, '打開|新增移到區段|檔案行事曆瀏覽器自動化修改紀錄|專案設定…', '一般,成員與 AI 夥伴,密碼管理器'],
      [ming, '打開|移到區段|檔案行事曆|專案設定…', '一般,成員與 AI 夥伴'],
    ] as const) {
      await who.page.goto(url)
      await heading(who.page).waitFor()
      if (who === dev) await passwordsRow(who.page).getByText('2 項', { exact: true }).waitFor()
      else {
        // The rows come together: the one beside it is there, so this one is not late.
        await who.page
          .getByRole('main')
          .getByRole('link', { name: `打開「${its.name}」的檔案` })
          .waitFor()
        assert((await passwordsRow(who.page).count()) === 0, 'not for who may only view')
      }
      await rowMenu(who.page)
      const got = (await items(who.page)).join('')
      // 小明 sees history only where the server lets a viewer.
      assert(got === expected || got === expected.replace('檔案|', '檔案修改紀錄|'), got)
      await pick(who.page, '專案設定…')
      const dialog = settings(who.page)
      await onSection(dialog, '一般')
      assert((await sectionsOf(dialog)).join() === sections, (await sectionsOf(dialog)).join())
      await dialog.getByText(its.name, { exact: true }).waitFor()
      assert((await dialog.getByRole('textbox').count()) === 0, 'the name is only read')
      for (const gone of [/的圖示$/, /^封存專案/, /^刪除專案/])
        assert((await dialog.getByRole('button', { name: gone }).count()) === 0, `no ${gone}`)
      await to(dialog, '成員與 AI 夥伴')
      await dialog.getByRole('list', { name: '成員' }).waitFor()
      // Their own agents' setting, or why there is none to set.
      await dialog.getByRole('radio', { name: /^只讀/ }).or(dialog.getByText('你的 AI 夥伴還進不來')).first().waitFor()
      await closeByEscape(who.page)
      // Addresses of sections that are not theirs.
      for (const tail of who === ming ? ['settings/links', 'passwords'] : ['settings/links']) {
        await who.page.goto(`${url}/${tail}`)
        await onSection(settings(who.page), '一般')
        await until('the address says so', async () => path(who.page) === `/p/${projectId}/settings`)
        await closeByEscape(who.page)
      }
      await row(who.page).focus()
      await who.page.keyboard.press('F2')
      assert((await row(who.page).getByRole('textbox').count()) === 0, 'F2 does nothing')
      await row(who.page).getByText(its.name).dblclick()
      assert((await row(who.page).getByRole('textbox').count()) === 0, 'nor does a double click')
      assert((await heading(who.page).getByRole('button').count()) === 0, 'the title is not pressed')
      assert((await who.page.getByRole('button', { name: `換「${its.name}」的圖示` }).count()) === 0, 'nor the icon')
    }
    await ming.page.goto(`${url.replace(projectId, 'no-such-project')}/settings`)
    await ming.page.getByRole('main').getByText('找不到').first().waitFor()
    assert((await ming.page.getByRole('dialog').count()) === 0, 'no dialog for what is not there')
  })

  await step(ming.page, '在對話框裡離開專案，或被移出：對話框關掉，不再跳出來', async () => {
    await ming.page.goto(url)
    await heading(ming.page).waitFor()
    await openSettingsOf(ming.page)
    await to(settings(ming.page), '成員與 AI 夥伴')
    await settings(ming.page).getByRole('button', { name: '「小明」的其他動作' }).click()
    await pick(ming.page, '離開專案')
    await ming.page.getByRole('alertdialog').getByRole('button', { name: '離開專案' }).click()
    await settings(ming.page).waitFor({ state: 'detached' })
    await row(ming.page).waitFor({ state: 'detached' })
    await until('not left on its page', async () => !path(ming.page).includes(projectId))
    await dev.page.goto(url)
    await heading(dev.page).waitFor()
    await openSettingsOf(dev.page)
    const { members } = await call<{ members: { userId: string; username: string }[] }>(ann.page, 'members.list', {
      projectId,
    })
    const kai = members.find((m) => m.username === 'kai')
    assert(kai, '小開 is a member')
    await call(ann.page, 'members.remove', { projectId, userId: kai.userId })
    await lookAgain(dev.page)
    await dev.page.getByRole('dialog').waitFor({ state: 'detached' })
    assert(!path(dev.page).endsWith('/settings'), path(dev.page))
  })
}

/** Archived, a draft, deleted here and elsewhere. */
async function leaving() {
  const { step, base, ann, projectId, url, its, row, heading, project, rowMenu, openSettingsOf } = await begin(
    2,
    '封存、草稿和刪除',
  )

  const question = (page: Page) => page.getByRole('alertdialog', { name: `刪除「${its.name}」？` })

  const lifecycle = async () =>
    (await call<{ project: { lifecycle: string } }>(ann.page, 'projects.get', { projectId })).project.lifecycle

  await step(ann.page, '封存和取消封存在對話框裡完成，對話框留著看得到狀態', async () => {
    await ann.page.goto(url)
    await heading(ann.page).waitFor()
    await openSettingsOf(ann.page)
    const dialog = settings(ann.page)
    await dialog.getByRole('button', { name: '封存專案' }).click()
    await dialog.getByRole('button', { name: '取消封存' }).waitFor()
    assert((await lifecycle()) === 'retired', 'archived')
    assert((await dialog.getByRole('textbox').count()) === 0, 'an archived name is only read')
    await dialog.getByRole('button', { name: '取消封存' }).click()
    await dialog.getByRole('button', { name: '封存專案' }).waitFor()
    assert((await lifecycle()) === 'active', 'active')
    await dismissToasts(ann.page)
    await closeByEscape(ann.page)
  })

  await step(ann.page, '使用中的專案：刪除先說要封存；封存後仍要輸入名稱', async () => {
    await openSettingsOf(ann.page)
    const dialog = settings(ann.page)
    await dialog.getByRole('button', { name: /^刪除專案/ }).click()
    const ask = question(ann.page)
    await ask.getByText('要先封存才能刪除').waitFor()
    assert((await ask.getByRole('textbox').count()) === 0, 'nothing to type yet')
    assert((await ask.getByRole('button', { name: '永久刪除' }).count()) === 0, 'nothing to delete yet')
    await ann.page.keyboard.press('Escape')
    await ask.waitFor({ state: 'detached' })
    assert(await dialog.isVisible(), 'the question closes alone')
    await dialog.getByRole('button', { name: /^刪除專案/ }).click()
    await ask.getByRole('button', { name: '封存專案' }).click()
    const field = ask.getByLabel(`輸入「${its.name}」來確認`)
    await field.waitFor()
    await until('the field has the focus', () => field.evaluate((e) => e === document.activeElement))
    await ask.getByRole('button', { name: '永久刪除' }).click()
    await project()
    await ask.getByRole('button', { name: '取消' }).click()
    await ask.waitFor({ state: 'detached' })
    await dialog.getByRole('button', { name: '取消封存' }).waitFor()
    await dismissToasts(ann.page)
    await closeByEscape(ann.page)
  })

  await step(ann.page, '封存的專案：取消封存留在選單，不能改名和換圖示', async () => {
    // The row moved into 已封存, which is open while the page on screen is in it.
    await rowMenu(ann.page)
    assert(
      (await items(ann.page)).join('') === '打開|檔案行事曆瀏覽器自動化修改紀錄|專案設定…取消封存',
      (await items(ann.page)).join(''),
    )
    await closeMenu(ann.page)
    await row(ann.page).focus()
    await ann.page.keyboard.press('F2')
    assert((await row(ann.page).getByRole('textbox').count()) === 0, 'F2 does nothing')
    assert((await heading(ann.page).getByRole('button').count()) === 0, 'the title is not pressed')
    assert((await ann.page.getByRole('button', { name: `換「${its.name}」的圖示` }).count()) === 0, 'nor the icon')
    await rowMenu(ann.page)
    await pick(ann.page, '取消封存')
    await until('active again', async () => (await lifecycle()) === 'active')
    await dismissToasts(ann.page)
  })

  const make = async (n: string) => (await call<{ id: string }>(ann.page, 'projects.create', { name: n })).id
  const line = (id: string) => ann.page.locator(`[data-row-key="p:${id}"]`)

  await step(ann.page, '草稿：啟用留在選單', async () => {
    const agentId = (await call<{ id: string }>(ann.page, 'agents.create', { name: '小幫手' })).id
    const { token } = await call<{ token: string }>(ann.page, 'agents.issue_token', {
      agentId,
      name: null,
      expiresAt: null,
    })
    const mcp = await connect(`${base}/mcp`, token)
    const draft = must(await tool<{ id: string }>(mcp, 'create_project', { name: '搬家打包', reason: '整理一下' })).id
    await lookAgain(ann.page)
    await line(draft).click({ button: 'right' })
    assert((await items(ann.page)).at(-2) === '專案設定…', (await items(ann.page)).join(''))
    assert((await items(ann.page)).at(-1) === '啟用', (await items(ann.page)).join(''))
    await pick(ann.page, '專案設定…')
    await settings(ann.page, '搬家打包').getByRole('button', { name: '啟用' }).waitFor()
    await closeByEscape(ann.page, '搬家打包')
    await mcp.close()
  })

  await step(ann.page, '在對話框裡刪除：對話框和問題一起關掉，回到還在的專案', async () => {
    const doomed = await make('用完就刪')
    await ann.page.goto(url.replace(projectId, doomed))
    await heading(ann.page, '用完就刪').waitFor()
    await openSettingsOf(ann.page, doomed, '用完就刪')
    const dialog = settings(ann.page, '用完就刪')
    await dialog.getByRole('button', { name: '封存專案' }).click()
    await dialog.getByRole('button', { name: '取消封存' }).waitFor()
    await dialog.getByRole('button', { name: /^刪除專案/ }).click()
    const ask = ann.page.getByRole('alertdialog')
    await ask.getByRole('textbox').fill('用完就刪')
    await ask.getByRole('button', { name: '永久刪除' }).click()
    await ask.waitFor({ state: 'detached' })
    await line(doomed).waitFor({ state: 'detached' })
    await ann.page.getByRole('dialog').waitFor({ state: 'hidden' })
    await until(
      'on a project that is there',
      async () => /^\/p\/[^/]+$/.test(path(ann.page)) && !path(ann.page).includes(doomed),
    )
    await ann.page.getByRole('heading', { level: 1 }).waitFor()
    assert(await ann.page.evaluate(() => document.activeElement !== null), 'the focus is somewhere')
    await dismissToasts(ann.page)
  })

  await step(ann.page, '對話框開著時專案被別處刪掉：不留到下一次，也不會自己跳出來', async () => {
    const gone = await make('要消失的')
    await lookAgain(ann.page)
    await line(gone).waitFor()
    await openSettingsOf(ann.page, gone, '要消失的')
    await settings(ann.page, '要消失的')
      .getByRole('button', { name: /^刪除專案/ })
      .click()
    await ann.page.getByRole('alertdialog').waitFor()
    await call(ann.page, 'projects.retire', { projectId: gone })
    await call(ann.page, 'projects.delete', { projectId: gone, name: '要消失的' })
    await lookAgain(ann.page)
    await line(gone).waitFor({ state: 'detached' })
    await ann.page.getByRole('alertdialog').waitFor({ state: 'detached' })
    await ann.page.getByRole('dialog').waitFor({ state: 'hidden' })
    // The list changes again: nothing comes up by itself.
    const later = await make('之後才有的')
    await lookAgain(ann.page)
    await line(later).waitFor()
    assert((await ann.page.getByRole('dialog').count()) === 0, 'no dialog by itself')
    assert((await ann.page.getByRole('alertdialog').count()) === 0, 'no question by itself')
  })
}

/** On a phone in the dark. */
async function onPhone() {
  const { step, browser, ann, projectId, url, its, row, heading, project } = await begin(3, '手機')

  await step(ann.page, '手機深色：點標題改名、點圖示換；設定先是分類的列表，返回鍵一步一步退', async () => {
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    const page = phone.page
    await page.goto(url)
    await heading(page).waitFor()
    await page.getByRole('button', { name: `換「${its.name}」的圖示` }).tap()
    await page.getByRole('dialog', { name: '選擇圖示' }).waitFor()
    await page.keyboard.press('Escape')
    await heading(page).getByRole('button').tap()
    await page.locator('.page-title-input').fill('京都')
    await page.keyboard.press('Enter')
    its.name = '京都'
    await heading(page).waitFor()
    await checkNoOverflow(page, '.main')
    // On a busy phone the row's menu can be opened again while the one before is still leaving, and then gives the
    // focus back to the page behind the drawer. Slowed animations make that happen every time.
    const animations = await phone.context.newCDPSession(page)
    await animations.send('Animation.enable')
    const speed = (playbackRate: number) => animations.send('Animation.setPlaybackRate', { playbackRate })
    await page.getByRole('button', { name: '打開側邊欄' }).tap()
    await row(page).getByLabel(`「${its.name}」的更多動作`).tap()
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
    await speed(0.05)
    await pick(page, '改名')
    await row(page).getByRole('textbox').fill('京都行')
    await page.keyboard.press('Enter')
    its.name = '京都行'
    await until('the server has the name', async () => (await project()).name === its.name)
    await row(page).getByLabel(`「${its.name}」的更多動作`).tap()
    await page.getByRole('menuitem', { name: '專案設定…' }).waitFor()
    await speed(1)
    // Fully open before it is chosen from: leaving, it then takes no time, and the drawer is closed after it.
    await page.waitForFunction(() => {
      const menu = document.querySelector('.aina-menu')
      return !!menu && !menu.matches('[data-starting-style]') && menu.getAnimations().length === 0
    })
    await pick(page, '專案設定…')
    const dialog = settings(page)
    const nav = dialog.getByRole('navigation')
    await nav.waitFor()
    // The drawer went first: the dialog is all there is.
    assert((await page.getByRole('tree').count()) === 0, 'the drawer is put away')
    await checkNoOverflow(page, '[role="dialog"]')
    await nav.getByRole('button', { name: '成員與 AI 夥伴' }).tap()
    await dialog.getByRole('list', { name: '成員' }).waitFor()
    await checkNoOverflow(page, '[role="dialog"]')
    await page.goBack()
    await nav.waitFor()
    await nav.getByRole('button', { name: '一般' }).tap()
    await dialog.getByRole('textbox', { name: '名稱' }).waitFor()
    await checkNoOverflow(page, '[role="dialog"]')
    const faded = await checkIconsOpaque(page)
    assert(faded.length === 0, faded.join('; '))
    await shot(page, 'mobile-dark')
    await dialog.getByRole('button', { name: '回到設定的分類' }).tap()
    await nav.waitFor()
    await page.goBack()
    await dialog.waitFor({ state: 'hidden' })
    assert(path(page) === `/p/${projectId}`, path(page))
    const onOpener = () =>
      page.evaluate(() => document.activeElement?.getAttribute('aria-label')?.startsWith('打開側邊欄') ?? false)
    await until('the focus is where it opens the drawer', onOpener)
    // The account's settings use the same dialog, and are left the same way.
    await page.getByRole('button', { name: '打開側邊欄' }).tap()
    await page.getByRole('button', { name: /^帳號選單/ }).tap()
    await pick(page, '設定')
    const account = page.getByRole('dialog', { name: '設定', exact: true })
    await account.waitFor()
    await page.keyboard.press('Escape')
    await account.waitFor({ state: 'hidden' })
    await until('the focus is where it opens the drawer, after the account settings', onOpener)
    await phone.context.close()
  })
}

await Promise.all([naming(), sections(), leaving(), onPhone()])
finish()
