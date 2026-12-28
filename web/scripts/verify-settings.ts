/**
 * The server's settings in headless Chromium, against a real server that is given nothing but its folder,
 * port and address, and the fake identity service of server/src/testing/idp.ts. 小安 goes through every
 * page, changes a size and takes it back, adds an address that works at once, cannot shut herself out,
 * and sees what a proxy setting would do. 儲存空間 shows her what each project takes, hers and those of
 * others. She sets SSO up without restarting anything: a wrong secret is refused, the right one is tried
 * with a real login, then saved. The server command undoes it all while the server runs. 小布, who is no
 * admin, sees none of it. Screenshots go to web/out/settings/, the chosen ones to
 * docs/decisions/assets/settings-*.png.
 *
 * Each part of it has a server and a browser of its own, at the same time: the 20th port after VERIFY_PORT and the
 * three after that.
 *
 *   bun run --cwd web verify     build, then check (this runs after scripts/verify-sso.ts)
 */
import { join } from 'node:path'
import type { Page } from 'playwright'
import { startIdp } from '../../server/src/testing/idp'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  createScript,
  dismissToasts,
  drawFinger,
  pullSheet,
  sheetRests,
  startWorkspace,
} from './harness'
import { openSettings, settingsDialog } from './settings'

const REPO = new URL('../..', import.meta.url).pathname
const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 20

/** Values the server does not take (422), an address it does not answer (403), a page not for them (404). */
const EXPECTED = /Failed to load resource: the server responded with a status of (401|403|404|409|422)/
const { track, open, shot, finish } = createScript({
  name: 'settings',
  expected: EXPECTED,
  pictures: {
    'sso-tried': 'settings-sso',
    address: 'settings-address',
    browser: 'settings-browser',
    other: 'settings-changes',
    'sso-mobile-dark': 'settings-sso-mobile-dark',
    usage: 'settings-usage',
    'usage-mobile-dark': 'settings-usage-mobile-dark',
  },
})

const idp = await startIdp()
const family = idp.addGroup('family', '家人')
const admins = idp.addGroup('aina-admins', 'Aina 管理員')
const ann = idp.addPerson('ann', { displayName: '小安', groups: [family, admins] })
const bob = idp.addPerson('bob', { displayName: '小布', groups: [family] })
const { clientId } = idp.config()

const serverPages = [
  '帳號和邀請',
  '登入和 SSO',
  '網址和代理',
  '檔案',
  '瀏覽器',
  '終端機',
  '內網和 DNS',
  '紀錄和其他',
] as const
const answers = (origin: string) => fetch(`${origin}/auth/methods`).then((r) => r.status)
async function eventually(what: string, holds: () => Promise<boolean>) {
  for (let i = 0; i < 40; i++) {
    if (await holds()) return
    await Bun.sleep(100)
  }
  throw new Error(what)
}
const region = (page: Page, name: string) => settingsDialog(page).getByRole('region', { name, exact: true })
const debugReport = (page: Page) => settingsDialog(page).getByRole('textbox', { name: '除錯資訊' })
const projectRow = (page: Page, name: string) => settingsDialog(page).locator('.usage-list summary', { hasText: name })
const save = (page: Page, title: string) =>
  region(page, title).getByRole('button', { name: '儲存', exact: true }).click()
const saved = async (page: Page) => {
  await page.locator('.aina-toast').getByText('已儲存，立刻生效').first().waitFor()
  await dismissToasts(page)
}

/** A server that is given nothing but its folder, port and address, and 小安 in front of it. */
async function desk(port: number) {
  const step = track()
  const { base: BASE, setup, browser, dataDir, stop, start } = await startWorkspace(port)
  const OTHER = `http://127.0.0.1:${port}`
  const { page } = await open(browser)
  const signUp = async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    // Her first look waits for her two sample projects to be made, and here four servers make them at once.
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor({ timeout: 30_000 })
  }
  const command = async (...args: string[]) => {
    const env = { ...process.env, AINA_DATA: dataDir, PORT: String(port), AINA_ORIGIN: BASE }
    const cwd = join(REPO, 'server')
    const run = Bun.spawn(['bun', 'src/cli.ts', 'settings', ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()])
    assert((await run.exited) === 0, `settings ${args.join(' ')}: ${err}`)
    return out
  }
  /** What another part of the check does by hand. */
  const set = async (changes: Record<string, string>) => {
    const answer = await call<{ saved: boolean }>(page, 'admin.update_server_settings', { changes })
    assert(answer.saved, `not saved: ${JSON.stringify(answer)}`)
  }
  const keepBooks = async () => {
    const made = await call<{ id: string }>(page, 'projects.create', { name: '小安的帳本' })
    await call(page, 'projects.retire', { projectId: made.id })
  }
  return {
    step,
    BASE,
    OTHER,
    browser,
    dataDir,
    stop,
    start,
    page,
    sso: region(page, 'SSO'),
    signUp,
    command,
    set,
    keepBooks,
  }
}

async function everyPage(port: number) {
  const { step, BASE, browser, page, signUp } = await desk(port)

  await step(page, '小安建立管理員帳號，設定分成個人和伺服器兩組', async () => {
    await signUp()
    for (const name of serverPages) {
      await openSettings(page, name)
      await settingsDialog(page).getByText('讀取中…').first().waitFor({ state: 'detached' })
      const bad = await checkIconsOpaque(page)
      assert(bad.length === 0, `${name}: ${bad.join('; ')}`)
    }
    const groups = await settingsDialog(page).getByRole('navigation').getByRole('heading').allTextContents()
    assert(groups.join() === '個人,伺服器', groups.join())
  })

  await step(page, '關於：版本和沒有 commit 的說法，複製到的就是畫面上那一段，寬窄和深淺都放得下', async () => {
    const { version } = (await Bun.file(join(REPO, 'package.json')).json()) as { version: string }
    for (const [name, mobile, dark] of [
      ['1280-light', false, false],
      ['1280-dark', false, true],
      ['390-light', true, false],
      ['390-dark', true, true],
    ] as const) {
      const state = await page.context().storageState()
      const screen = mobile ? undefined : { viewport: { width: 1280, height: 860 } }
      const about = await open(browser, { mobile, dark, state, ...(screen && { screen }) })
      await about.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
      await about.page.goto(`${BASE}/settings/about`)
      const dialog = settingsDialog(about.page)
      await dialog.getByText('沒有紀錄：這台 Aina 是自己建置的，或從原始碼執行').waitFor()
      assert((await dialog.locator('.about dd').first().innerText()) === version, 'the version')
      assert((await dialog.locator('a[href*="/commit/"]').count()) === 0, 'no link without a commit')
      const issues = await dialog.getByRole('link', { name: '到 GitHub 回報問題' }).getAttribute('href')
      assert(issues === 'https://github.com/gnehs/Aina/issues/new', String(issues))
      await dialog.getByRole('button', { name: '複製', exact: true }).click()
      await dialog.getByText('已複製', { exact: true }).waitFor()
      const shown = await debugReport(about.page).inputValue()
      const copied = await about.page.evaluate(() => navigator.clipboard.readText())
      assert(copied === shown, `copied ${copied}, shown ${shown}`)
      for (const line of [`aina: ${version}`, 'commit: unknown', 'server_bun: ', `color_scheme: ${name.split('-')[1]}`])
        assert(shown.includes(line), `${line} in ${shown}`)
      assert(!shown.includes('localhost'), shown)
      const cut = await debugReport(about.page).evaluate(
        (el) => el.scrollHeight - el.clientHeight + (el.scrollWidth - el.clientWidth),
      )
      assert(cut <= 0, `the block is cut by ${cut}px`)
      await checkNoOverflow(about.page, '.settings-body')
      const bad = await checkIconsOpaque(about.page)
      assert(bad.length === 0, bad.join('; '))
      await shot(about.page, `about-${name}-debug`)
      await dialog.locator('.settings-body').evaluate((el) => el.scrollTo(0, 0))
      await shot(about.page, `about-${name}`)
      await about.context.close()
    }
  })
}

async function byHand(port: number) {
  const { step, BASE, OTHER, page, signUp, stop, start } = await desk(port)
  await signUp()

  await step(page, '檔案上限：看不懂的值說明原因並移到那一格，好的值存了就看得到，也能改回預設', async () => {
    await openSettings(page, '檔案')
    const max = region(page, '檔案大小').getByLabel('單一檔案', { exact: true })
    assert((await max.inputValue()) === '2', await max.inputValue())
    const unit = region(page, '檔案大小').getByLabel('單一檔案：單位', { exact: true })
    assert((await unit.locator('option:checked').innerText()) === 'GB', 'in the unit it is whole in')
    await max.fill('很大')
    await save(page, '檔案大小')
    await region(page, '檔案大小')
      .getByText(/要填 1 MB 到 .* 之間的大小/)
      .waitFor()
    assert(await max.evaluate((el) => el === document.activeElement), 'the wrong field has the focus')
    await max.fill('1')
    assert(
      (await region(page, '檔案大小')
        .getByText(/要填 1 MB 到/)
        .count()) === 0,
      'the error goes as it is corrected',
    )
    await save(page, '檔案大小')
    await saved(page)
    await page.reload()
    assert((await max.inputValue()) === '1', 'it stays after a reload')
    await region(page, '檔案大小')
      .getByRole('button', { name: /^改回預設.*單一檔案$/ })
      .click()
    await saved(page)
    assert((await max.inputValue()) === '2', 'and goes back')
  })

  await step(page, '改到一半換分類、按上一頁或關掉設定都先問；放棄的按鈕不問', async () => {
    const asks = page.getByRole('alertdialog', { name: '捨棄填好的內容？' })
    const max = region(page, '檔案大小').getByLabel('單一檔案', { exact: true })
    const stay = async () => {
      await asks.getByRole('button', { name: '取消' }).click()
      await asks.waitFor({ state: 'hidden' })
      assert((await max.inputValue()) === '3', 'what was typed is gone')
    }
    await max.fill('3')
    await settingsDialog(page).getByRole('navigation').getByRole('button', { name: '網址和代理' }).click()
    await asks.waitFor()
    await shot(page, 'leaving')
    await stay()
    await page.keyboard.press('Escape')
    await stay()
    await page.mouse.click(5, 5)
    await stay()
    await settingsDialog(page).getByRole('button', { name: '關閉設定' }).click()
    await stay()
    await page.goBack()
    await stay()
    await region(page, '檔案大小').getByRole('button', { name: '捨棄' }).click()
    assert((await asks.count()) === 0, 'the button asked')
    await max.fill('3')
    await settingsDialog(page).getByRole('navigation').getByRole('button', { name: '網址和代理' }).click()
    await asks.getByRole('button', { name: '捨棄' }).click()
    await region(page, '網址和反向代理').waitFor()
  })

  await step(page, '網址：不能拿掉正在用的，加上去的立刻能用', async () => {
    await openSettings(page, '網址和代理')
    const form = region(page, '網址和反向代理')
    const origins = form.getByLabel('網址', { exact: true })
    await origins.fill(OTHER)
    await save(page, '網址和反向代理')
    await form.getByText(`要包含你現在用的網址 ${BASE}`).waitFor()
    assert((await answers(OTHER)) === 403, 'not open at the other address yet')
    await origins.fill(`${BASE}\n${OTHER}`)
    await save(page, '網址和反向代理')
    await saved(page)
    assert((await answers(OTHER)) === 200, 'open there at once')
    assert((await answers(BASE)) === 200, 'and still here')
  })

  await step(page, '反向代理：填的時候就看得到 Aina 會看到哪個位址，看不出來時先問', async () => {
    const form = region(page, '網址和反向代理')
    await form.getByText(/Aina 現在看到你的位址是 /).waitFor()
    await form.getByLabel('反向代理', { exact: true }).fill('1')
    await form.getByLabel('網址', { exact: true }).focus()
    await form.getByText('這樣設，Aina 看不出你的位址').waitFor()
    await save(page, '網址和反向代理')
    const ask = page.getByRole('alertdialog', { name: '儲存前請先確認' })
    await ask.getByText(/登入次數就不能依位址限制/).waitFor()
    await shot(page, 'address')
    await ask.getByRole('button', { name: '取消' }).click()
    await page.reload()
    assert((await form.getByLabel('反向代理', { exact: true }).inputValue()) === '', 'nothing was saved')
  })

  await step(page, '瀏覽器：關掉立刻生效，再打開也是', async () => {
    await openSettings(page, '瀏覽器')
    const form = region(page, '開關和上限')
    await form.getByRole('switch', { name: '提供瀏覽器' }).uncheck()
    await saved(page)
    await settingsDialog(page).getByText('還沒啟用瀏覽器').waitFor()
    await form.getByRole('switch', { name: '提供瀏覽器' }).check()
    await saved(page)
    await form.getByLabel('一個瀏覽器的記憶體', { exact: true }).fill('3')
    await save(page, '開關和上限')
    await saved(page)
    await settingsDialog(page).getByText('還沒啟用瀏覽器').waitFor({ state: 'detached' })
    await shot(page, 'browser')
  })

  await step(page, '重新啟動後都還在', async () => {
    // A page left open goes on asking for what changed, and would find nobody there.
    await page.goto('about:blank')
    await stop()
    await start()
    assert((await answers(OTHER)) === 200, 'the address')
    await page.goto(`${BASE}/admin/browser`)
    const memory = region(page, '開關和上限').getByLabel('一個瀏覽器的記憶體', { exact: true })
    assert((await memory.inputValue()) === '3', 'the limit')
  })
}

async function singleSignOn(port: number) {
  const { step, BASE, OTHER, browser, dataDir, page, sso, signUp, command, set, keepBooks } = await desk(port)
  await signUp()
  await set({ 'files.max_mb': '1024', origins: `${BASE},${OTHER}` })

  await step(page, '小安有一個封存的專案', keepBooks)
  await step(page, 'SSO：密鑰錯的測試不過，對的可以試登入，試完才儲存，不用重新啟動', async () => {
    await openSettings(page, '登入和 SSO')
    await sso.getByLabel('身分服務的網址', { exact: true }).fill(idp.issuer)
    await sso.getByLabel('Client ID', { exact: true }).fill(clientId)
    await sso.getByLabel('Client secret', { exact: true }).fill('not-the-secret')
    await sso.getByLabel('按鈕上的名稱', { exact: true }).fill('Pocket ID')
    await sso.getByText('群組', { exact: true }).click()
    await sso.getByLabel('可以自己加入的群組', { exact: true }).fill(family.name)
    await sso.getByLabel('管理員群組', { exact: true }).fill(admins.name)
    await sso.getByRole('button', { name: '測試連線' }).click()
    await sso.getByText('身分服務不接受這組 client ID 和 secret').waitFor()
    assert((await sso.getByRole('button', { name: '試登入一次' }).count()) === 0, 'nothing to try yet')

    await sso.getByLabel('Client secret', { exact: true }).fill(idp.clientSecret)
    await sso.getByRole('button', { name: '測試連線' }).click()
    idp.signIn(ann)
    await sso.getByRole('button', { name: '試登入一次' }).click()
    await sso.getByText('試登入成功：ann').waitFor()
    await sso.getByText(/他.*在可以自己加入的群組裡/).waitFor()
    assert(page.url() === `${BASE}/admin/login`, page.url())
    assert((await sso.getByLabel('Client ID', { exact: true }).inputValue()) === clientId, 'what was entered is back')
    await sso.getByText('試登入成功：ann').scrollIntoViewIfNeeded()
    await shot(page, 'sso-tried')
    const before = (await fetch(`${BASE}/auth/methods`).then((r) => r.json())) as { sso: unknown }
    assert(before.sso === null, 'not saved yet')
    await sso.getByRole('button', { name: '儲存 SSO 設定' }).click()
    await saved(page)
    const after = (await fetch(`${BASE}/auth/methods`).then((r) => r.json())) as { sso: { name: string } | null }
    assert(after.sso?.name === 'Pocket ID', JSON.stringify(after))
  })

  await step(page, '密鑰只說已設定，換身分服務時要重新填', async () => {
    await page.reload()
    await sso.getByText('已設定', { exact: true }).waitFor()
    const listed = JSON.stringify(await call(page, 'admin.server_settings', {}))
    assert(!listed.includes(idp.clientSecret), 'the answer has no secret')
    await sso.getByLabel('身分服務的網址', { exact: true }).fill('http://localhost:9/')
    await sso.getByRole('button', { name: '測試連線' }).click()
    await sso.getByText(/換了身分服務，請重新填 client secret/).waitFor()
    await page.reload()
  })

  await step(page, '小布用 SSO 登入就有帳號，但看不到也改不了伺服器的設定', async () => {
    const other = await open(browser)
    idp.signIn(bob)
    await other.page.goto(BASE)
    await other.page.getByRole('button', { name: '用 Pocket ID 登入' }).click()
    await other.page.getByRole('navigation', { name: '側邊欄' }).waitFor({ timeout: 30_000 })
    await openSettings(other.page, '個人資料')
    const names = await settingsDialog(other.page).getByRole('navigation').getByRole('button').allTextContents()
    assert(!names.some((n) => serverPages.some((p) => p === n.trim())), names.join())
    for (const [name, input] of [
      ['admin.server_settings', {}],
      ['admin.setting_changes', {}],
      ['admin.update_server_settings', { changes: { 'files.max_mb': '1' } }],
    ] as const) {
      const refused = await call(other.page, name, input).then(
        () => 'done',
        (e: Error) => e.message,
      )
      assert(refused.includes('not_found'), `${name}: ${refused}`)
    }
    await call(other.page, 'projects.create', { name: '小布的讀書會' })
    await openSettings(other.page, '儲存空間')
    await projectRow(other.page, '小布的讀書會').waitFor()
    const shown = (await settingsDialog(other.page).textContent()) ?? ''
    for (const theirs of ['小安的帳本', '其他人的專案', '磁碟剩餘空間']) assert(!shown.includes(theirs), theirs)
    await openSettings(other.page, '關於')
    const report = await debugReport(other.page).inputValue()
    assert(/^aina: \d+\.\d+\.\d+/.test(report) && !report.includes('server_'), report)
    await shot(other.page, 'about-not-admin')
    await other.context.close()
  })

  await step(page, '儲存空間：小安看得到自己的和別人的專案各占多少，展開一個看占在哪裡', async () => {
    await openSettings(page, '儲存空間')
    const mine = region(page, '我的專案')
    await mine.locator('.usage-list summary', { hasText: '小安的帳本' }).getByText('已封存').waitFor()
    await mine.getByText('磁碟剩餘空間').waitFor()
    const others = region(page, '其他人的專案')
    await others.locator('.usage-list summary', { hasText: '小布的讀書會' }).getByText('bob', { exact: true }).waitFor()
    await projectRow(page, '小安的帳本').click()
    const parts = mine.locator('details[open] dl')
    await parts.getByText('內容（文件、試算表、資料庫）').waitFor()
    assert((await parts.getByText('終端機的工作資料夾').count()) === 0, 'what takes nothing is left out')
    const sizes = await mine.locator('.usage-size').allTextContents()
    assert(sizes.length >= 2 && sizes.every((s) => / (B|KB|MB)$/.test(s)), sizes.join())
    await checkNoOverflow(page, '.settings-body')
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
    await shot(page, 'usage')
  })

  await step(page, '紀錄寫得出誰改了什麼，沒有密鑰的內容；啟動前決定的只能看', async () => {
    await openSettings(page, '紀錄和其他')
    const changes = region(page, '修改紀錄').getByRole('listitem')
    await changes.filter({ hasText: 'Client secret' }).getByText('更換了').waitFor()
    await changes.filter({ hasText: '單一檔案' }).getByText('從「2 GB」改成「1 GB」').waitFor()
    const all = (await settingsDialog(page).textContent()) ?? ''
    assert(!all.includes(idp.clientSecret), 'no secret in the record')
    const startup = region(page, '只能在啟動前決定的')
    await startup.getByText(`AINA_DATA = ${dataDir}`).waitFor()
    assert((await startup.locator('input, textarea, select, button').count()) === 0, 'read only')
    await shot(page, 'other')
  })

  await step(page, '換加入的群組：先列出只能靠群組登入的人，不同意就不存', async () => {
    await page.reload()
    await openSettings(page, '登入和 SSO')
    await sso.getByText('群組', { exact: true }).click()
    await sso.getByLabel('可以自己加入的群組', { exact: true }).fill('neighbours')
    await sso.getByRole('button', { name: '儲存 SSO 設定' }).click()
    const ask = page.getByRole('alertdialog', { name: '儲存前請先確認' })
    await ask.getByText(/這些人只能靠群組登入/).waitFor()
    await shot(page, 'sso-group')
    await ask.getByRole('button', { name: '取消' }).click()
    assert((await command()).includes(family.name), 'nothing was saved')
    await sso.getByRole('button', { name: '捨棄' }).click()
  })

  await step(page, '伺服器指令在執行中救得回來', async () => {
    assert((await answers(OTHER)) === 200, 'the other address is open')
    const list = await command()
    assert(list.includes('sso.issuer') && !list.includes(idp.clientSecret), 'the list names settings, not the secret')
    await command('reset', 'origins')
    await eventually('the other address is closed again', async () => (await answers(OTHER)) === 403)
    await command('reset', 'sso')
    await eventually('SSO is off again', async () =>
      fetch(`${BASE}/auth/methods`).then(async (r) => ((await r.json()) as { sso: unknown }).sso === null),
    )
    await openSettings(page, '紀錄和其他')
    await region(page, '修改紀錄')
      .getByText(/伺服器指令 · /)
      .first()
      .waitFor()
  })
}

async function onPhone(port: number) {
  const { step, BASE, browser, page, signUp, set, keepBooks } = await desk(port)
  await signUp()
  await keepBooks()
  await set({
    'sso.issuer': idp.issuer,
    'sso.client_id': clientId,
    'sso.client_secret': idp.clientSecret,
    'sso.name': 'Pocket ID',
    'sso.group': family.name,
    'sso.admin_group': admins.name,
  })

  await step(page, '手機和深色：每一頁都放得下', async () => {
    const phone = await open(browser, { mobile: true, dark: true, state: await page.context().storageState() })
    await phone.page.goto(`${BASE}/admin/login`)
    await settingsDialog(phone.page).waitFor()
    for (const name of serverPages) {
      await openSettings(phone.page, name)
      await phone.page.waitForTimeout(300)
      await checkNoOverflow(phone.page, '.settings-body')
      const bad = await checkIconsOpaque(phone.page)
      assert(bad.length === 0, `${name}: ${bad.join('; ')}`)
      await shot(phone.page, `mobile-${serverPages.indexOf(name)}`)
    }
    await openSettings(phone.page, '登入和 SSO')
    await region(phone.page, 'SSO').scrollIntoViewIfNeeded()
    await shot(phone.page, 'sso-mobile-dark')
    await openSettings(phone.page, '儲存空間')
    await projectRow(phone.page, '小安的帳本').click()
    await checkNoOverflow(phone.page, '.settings-body')
    await shot(phone.page, 'usage-mobile-dark')
    await phone.context.close()
  })

  await step(page, '手機：整頁的設定往下拖就關，捲到一半是捲內容，有沒儲存的先問', async () => {
    const phone = await open(browser, { mobile: true, state: await page.context().storageState() })
    const p = phone.page
    const dialog = settingsDialog(p)
    await p.goto(BASE)
    await p.getByRole('button', { name: '打開側邊欄' }).tap()
    await p.getByRole('button', { name: /^帳號選單/ }).tap()
    await p.getByRole('menuitem', { name: '設定' }).tap()
    await dialog.waitFor()
    await sheetRests(dialog)
    const box = await dialog.boundingBox()
    assert(box?.y === 0 && box.width === 390 && box.height === 844, `not the whole screen: ${JSON.stringify(box)}`)
    const list = dialog.locator('.settings-side')
    const from = await list.evaluate((el) => {
      el.scrollTo(0, el.scrollHeight)
      return el.scrollTop
    })
    assert(from > 40, `the list scrolls only ${from}px`)
    await drawFinger(p, 150, [300, 700])
    await sheetRests(dialog)
    assert((await list.evaluate((el) => el.scrollTop)) < from, 'the list did not scroll')

    await openSettings(p, '登入和 SSO')
    const field = dialog.locator('.settings-body input:not([type=checkbox], [readonly]):visible').first()
    const typed = `${await field.inputValue()}x`
    await field.fill(typed)
    await pullSheet(p, dialog, 0.8)
    const question = p.getByRole('alertdialog')
    await question.getByRole('button', { name: '取消' }).tap()
    await question.waitFor({ state: 'hidden' })
    await sheetRests(dialog)
    assert((await field.inputValue()) === typed, 'what was typed is gone')
    await pullSheet(p, dialog, 0.3)
    await question.getByRole('button', { name: '捨棄' }).tap()
    await dialog.waitFor({ state: 'hidden' })
    assert(!p.url().includes('/admin'), `still at ${p.url()}`)
    await phone.context.close()
  })
}

await Promise.all([everyPage(PORT), byHand(PORT + 1), singleSignOn(PORT + 2), onPhone(PORT + 3)])
await idp.stop()
finish()
