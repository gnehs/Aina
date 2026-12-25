/**
 * Deleting a project, and what archiving it stops, in headless Chromium against a real server. 小安 owns a
 * project with a document and a published app; 小明 is in it. While it is in use it cannot be deleted. Once
 * archived, the app's address says so to both of them, and works again when it is taken back. Then 小安 types
 * a wrong name, then the right one; the page 小明 has open says there is nothing, the security record says
 * what was deleted, and the data folder names the project nowhere.
 *
 * Screenshots go to web/out/delete-project/, the chosen ones to docs/decisions/assets/delete-project-*.png.
 *
 *   VERIFY_PORT=4000 bun scripts/verify-delete-project.ts    after a build
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  createScript,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
} from './harness'
import { invitePerson, openSettings } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 27
const PROJECT = '京都旅行'
const MING = { username: 'ming', displayName: '小明', password: 'verify-only-password-3' }

const { step, open, shot, finish } = createScript({
  name: 'delete-project',
  // No login yet, an app that is stopped, a project that is gone. And Chromium's advice about iframes, which it
  // also gives for a page that sandboxes itself.
  expected:
    /Failed to load resource: the server responded with a status of (401|403|404)|^An iframe which has both allow-scripts and allow-same-origin/,
  pictures: {
    'archive-first': 'delete-project-archive-first',
    confirm: 'delete-project-confirm',
    'confirm-mobile-dark': 'delete-project-confirm-mobile-dark',
    'app-archived': 'delete-project-app-archived',
    record: 'delete-project-record',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-delete-'))
const dataDir = join(work, 'data')
const server = startServer(dataDir, PORT, {})
const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
const ann = await open(browser)
const ming = await open(browser)
const signedIn = (page: Page) => page.getByRole('navigation', { name: '側邊欄' }).waitFor()

let projectId = ''
let nodeId = ''
let projectUrl = ''
let appUrl = ''

const question = (page: Page) => page.getByRole('alertdialog', { name: `刪除「${PROJECT}」？` })
/** From the ⋯ of the project's own page, through its settings. */
async function chooseDelete(page: Page) {
  await page.getByRole('button', { name: `「${PROJECT}」的動作` }).click()
  await page.getByRole('menuitem', { name: '專案設定…' }).click()
  // A phone lists the sections first.
  const general = page.getByRole('dialog').getByRole('navigation').getByRole('button', { name: '一般' })
  await general.waitFor()
  if ((page.viewportSize()?.width ?? 0) < 700) await general.click()
  await page.getByRole('button', { name: /^刪除專案/ }).click()
  await question(page).waitFor()
}
const basis = async () => (await call<{ basis: number }>(ann.page, 'projects.get', { projectId })).basis
const move = (to: 'retire' | 'activate') => call(ann.page, `projects.${to}`, { projectId })

await step(ann.page, '小安和小明在同一個專案，裡面有文件和上線的 APP', async () => {
  await ann.page.goto(await setupLink(server))
  await ann.page.locator('input[name="username"]').fill('ann')
  await ann.page.locator('input[name="displayName"]').fill('小安')
  await ann.page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(ann.page)
  await signedIn(ann.page)
  await ming.page.goto(await invitePerson(ann.page, MING.username))
  await ming.page.locator('input[name="displayName"]').fill(MING.displayName)
  await ming.page.locator('input[name="password"]').fill(MING.password)
  await ming.page.getByRole('button', { name: '用密碼建立帳號' }).click()
  await removeSamples(ming.page)
  await signedIn(ming.page)

  projectId = (await call<{ id: string }>(ann.page, 'projects.create', { name: PROJECT })).id
  await call(ann.page, 'members.add', { projectId, username: MING.username, role: 'use' })
  const node = async (kind: string, title: string) =>
    (
      await call<{ id: string }>(ann.page, 'tree.create_node', {
        projectId,
        basis: await basis(),
        parentId: null,
        kind,
        title,
      })
    ).id
  await node('doc', '行程')
  nodeId = await node('app', '行程地圖')
  type App = { versions: { buildId: string }[]; live: { url: string } | null }
  const app = () => call<App>(ann.page, 'apps.get', { projectId, nodeId })
  for (let i = 0; i < 100 && !(await app()).versions[0]; i++) await ann.page.waitForTimeout(200)
  await call(ann.page, 'apps.publish', {
    projectId,
    nodeId,
    basis: await basis(),
    buildId: (await app()).versions[0]?.buildId,
  })
  // An app starts out open to its owner and developers, and 小明 is neither.
  await call(ann.page, 'apps.set_access', { projectId, nodeId, level: 'members', buildId: null })
  appUrl = (await app()).live?.url ?? ''
  assert(appUrl, 'the app has an address')
  projectUrl = `http://localhost:${PORT}/p/${projectId}`
  await ann.page.goto(projectUrl)
  await ann.page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
})

await step(ann.page, '使用中的專案先要封存才能刪除，成員沒有這個選項', async () => {
  await chooseDelete(ann.page)
  await question(ann.page).getByText('要先封存才能刪除').waitFor()
  assert((await question(ann.page).getByRole('button', { name: '永久刪除' }).count()) === 0, 'nothing to delete yet')
  await shot(ann.page, 'archive-first')
  await question(ann.page).getByRole('button', { name: '封存專案' }).click()
  await question(ann.page).getByLabel(`輸入「${PROJECT}」來確認`).waitFor()
  await ann.page.keyboard.press('Escape')
  await move('activate')
  await ming.page.goto(projectUrl)
  await ming.page.getByRole('button', { name: `「${PROJECT}」的動作` }).click()
  await ming.page.getByRole('menuitem', { name: '專案設定…' }).click()
  const his = ming.page.getByRole('dialog', { name: /^「.*」的設定$/ })
  await his.getByRole('heading', { level: 2, name: '一般' }).waitFor()
  assert((await his.getByRole('button', { name: /^刪除專案/ }).count()) === 0, '小明 is not offered it')
  await ming.page.keyboard.press('Escape')
})

await step(ming.page, '封存後 APP 的網址說「這個專案已封存」，取消封存又能用', async () => {
  const visit = await ming.context.newPage()
  await visit.goto(appUrl)
  await visit.waitForFunction(() => document.title === '行程地圖')
  await move('retire')
  await visit.reload()
  await visit.getByText('這個專案已封存').waitFor()
  assert((await visit.getByText('行程地圖').count()) === 0, 'it does not name the app')
  await shot(visit, 'app-archived')
  await move('activate')
  await visit.goto(appUrl)
  await visit.waitForFunction(() => document.title === '行程地圖')
  await move('retire')
  await visit.close()
  const phone = await open(browser, { mobile: true, dark: true, state: await ming.context.storageState() })
  await phone.page.goto(appUrl)
  await phone.page.getByText('這個專案已封存').waitFor()
  await checkNoOverflow(phone.page, 'body')
  await shot(phone.page, 'app-archived-mobile-dark')
  await phone.context.close()
  // Inside Aina, where the app stands in a frame over the main area.
  await ming.page.goto(`${projectUrl}/n/${nodeId}`)
  await ming.page.frameLocator('.app-frame iframe').getByText('這個專案已封存').waitFor()
  await shot(ming.page, 'app-archived-inside')
})

await step(ann.page, '名稱不對不會刪，桌面和手機、淺色和深色都放得下', async () => {
  for (const [name, look] of [
    ['confirm', {}],
    ['confirm-dark', { dark: true }],
    ['confirm-mobile', { mobile: true }],
    ['confirm-mobile-dark', { mobile: true, dark: true }],
  ] as const) {
    const v = await open(browser, { ...look, state: await ann.context.storageState() })
    await v.page.goto(projectUrl)
    await chooseDelete(v.page)
    const bad = await checkIconsOpaque(v.page)
    assert(bad.length === 0, bad.join('; '))
    const ask = question(v.page)
    const field = ask.getByLabel(`輸入「${PROJECT}」來確認`)
    await field.waitFor()
    assert(await field.evaluate((e) => e === document.activeElement), 'the field has the focus')
    await field.pressSequentially('京都')
    await ask.getByRole('button', { name: '永久刪除' }).click()
    await ask.getByText('和專案名稱不一樣').waitFor()
    await checkNoOverflow(v.page, '[role="alertdialog"]')
    await shot(v.page, name)
    await v.page.keyboard.press('Escape')
    await ask.waitFor({ state: 'hidden' })
    await v.context.close()
  }
  await call(ann.page, 'projects.get', { projectId })
})

await step(ann.page, '名稱對了就刪掉：回到首頁，小明開著的頁面也找不到了', async () => {
  await ming.page.goto(projectUrl)
  await ming.page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
  await ann.page.goto(projectUrl)
  await chooseDelete(ann.page)
  await question(ann.page).getByLabel(`輸入「${PROJECT}」來確認`).fill(PROJECT)
  await ann.page.keyboard.press('Enter')
  await ann.page.locator('.aina-toast').getByText(`已刪除「${PROJECT}」`).first().waitFor()
  await ann.page.waitForURL((u) => u.pathname === '/')
  assert((await ann.page.locator('nav').getByText(PROJECT).count()) === 0, 'the list has it no more')
  await shot(ann.page, 'deleted')
  // An archived project is read only, so what he does next is open something.
  await ming.page.getByRole('main').getByRole('link').filter({ hasText: '行程' }).first().click()
  await ming.page.getByRole('main').getByText('這份文件已經不在了，或你沒有權限看。').waitFor()
  await shot(ming.page, 'gone')
  const says = async (id: string) => {
    await ming.page.goto(`http://localhost:${PORT}/p/${id}`)
    await ming.page.getByRole('main').getByText('找不到這個頁面').waitFor()
    return ming.page.getByRole('main').innerText()
  }
  assert((await says(projectId)) === (await says('prj_01JEXAMPLE0000000000000000')), 'as for a project that never was')
})

await step(ann.page, '帳號安全紀錄寫著刪了哪個專案，資料夾裡什麼都不留', async () => {
  await openSettings(ann.page, '登入裝置')
  const line = ann.page.getByText(`你刪除了專案「${PROJECT}」`)
  await line.scrollIntoViewIfNeeded()
  await shot(ann.page, 'record')
  const named = () => (readdirSync(dataDir, { recursive: true }) as string[]).filter((p) => p.includes(projectId))
  for (let i = 0; i < 50 && named().length > 0; i++) await ann.page.waitForTimeout(100)
  assert(named().length === 0, `left: ${named().join(', ')}`)
})

await browser.close()
await stopServer(server)
rmSync(work, { recursive: true, force: true })
finish()
