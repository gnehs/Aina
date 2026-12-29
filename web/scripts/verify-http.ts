/**
 * Aina at a plain HTTP address that is not localhost, as people open it on a home network. Browsers keep
 * the clipboard, crypto.randomUUID, passkeys and more away from such a page. 小安 logs in there, presses
 * every copy button and pastes what it took elsewhere, types in a doc, a sheet and a database, uploads a
 * file, opens an app, and uses the terminal and the browser where this machine can run them. 小明 joins by
 * a link and logs in with a password and with a one-time link, since passkeys do not work.
 *
 * Copies are all tried before the first that failed fails the script, so one run names every one of them.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-http.ts    when the default port is taken
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import {
  assert,
  call,
  connect,
  createScript,
  dismissToasts,
  must,
  openDetails,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
  tool,
  toPage,
} from './harness'
import { closeSettings, openSettings, settingsDialog } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3989)
const BASE = `http://aina.test:${PORT}`
/**
 * For the MCP client, which has no way to be told where aina.test is. It also makes this a server with
 * passkeys, opened where there are none, like one at an HTTPS address and at one on the home network.
 */
const LOCAL = `http://localhost:${PORT}`
const REPO = new URL('../..', import.meta.url).pathname
// Test values for a throwaway data folder.
const MING = { username: 'ming', displayName: '小明', password: 'verify-only-password-4' }

const { step, open, shot, measured, finish } = createScript({
  name: 'http',
  // Not logged in yet, writes this script has refused, and the server going away at the end. Without the
  // clipboard Univer writes out what it copies through elements with style attributes: refused where they
  // stand, they are still in what is copied.
  expected:
    /status of (401|422)|Applying inline style violates|style-src-attr blocked inline at \S+\/assets\/sheet-|WebSocket connection to .* failed|Failed to load resource: net::ERR_CONNECTION_REFUSED/,
  pictures: {},
})

/** Another site: where a copy is pasted to see what it took, and what the browser node opens. */
const got: string[] = []
const site = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    const { pathname } = new URL(req.url)
    if (pathname === '/got') got.push(await req.text())
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>便條</title><style>body{margin:0}a,textarea{position:absolute;left:40px}</style>
      <a href="/linked" style="top:40px;font-size:24px">連結</a>
      <textarea style="top:120px;width:400px;height:120px" oninput="fetch('/got',{method:'POST',body:this.value})" onpaste="this.dataset.html=event.clipboardData.getData('text/html')"></textarea>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    )
  },
})
const SITE = `http://localhost:${site.port}`

const work = mkdtempSync(join(tmpdir(), 'aina-verify-http-'))
const env = {
  AINA_ORIGIN: `${BASE},${LOCAL}`,
  AINA_BROWSER_ALLOW_PRIVATE: `localhost:${site.port}`,
  ...(process.platform === 'darwin' ? { AINA_TERMINAL: 'macos' } : {}),
}
const dataDir = join(work, 'data')
const server = startServer(dataDir, PORT, env)

const signedIn = (page: Page) => page.getByRole('navigation', { name: '側邊欄' }).waitFor()
/** A browser that lets a page copy in no way at all. */
const refuseCopies = (page: Page, on: boolean) =>
  page.evaluate((refuse) => {
    if (refuse) document.execCommand = () => false
    else Reflect.deleteProperty(document, 'execCommand')
  }, on)
async function until(what: string, check: () => Promise<boolean>) {
  const end = Date.now() + 8000
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`waited for ${what}`)
    await new Promise((r) => setTimeout(r, 80))
  }
}

try {
  const setup = await setupLink(server)
  assert(setup.startsWith(BASE), `the setup link is at ${setup}`)
  const browser = await chromium.launch({
    args: ['--host-resolver-rules=MAP aina.test 127.0.0.1', '--proxy-server=direct://'],
  })
  const ann = await open(browser)
  const { page } = ann
  const paper = await ann.context.newPage()
  await paper.goto(SITE)
  const pasted = async () => {
    const field = paper.locator('textarea')
    await field.fill('')
    await field.focus()
    await paper.keyboard.press('ControlOrMeta+v')
    return field.inputValue()
  }
  const failures: string[] = []
  /** Presses a copy button and pastes elsewhere. `said` is what the page says when it worked. */
  async function copies(
    where: string,
    press: () => Promise<void>,
    said: () => Promise<void>,
    right: (s: string) => boolean,
  ) {
    await paper.locator('textarea').fill('—')
    await paper.locator('textarea').selectText()
    await paper.keyboard.press('ControlOrMeta+c')
    await press()
    const told = await said().then(
      () => true,
      () => false,
    )
    const text = await pasted()
    const ok = told && right(text)
    measured.push(
      `copy, ${where}: ${ok ? 'copied' : `FAILED, says so: ${told}, pasted ${JSON.stringify(text.slice(0, 60))}`}`,
    )
    if (!ok) failures.push(where)
  }

  let projectId = ''
  const create = async (kind: string, title: string) => {
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const made = await call<{ id: string }>(page, 'tree.create_node', { projectId, basis, parentId: null, kind, title })
    return `${BASE}/p/${projectId}/n/${made.id}`
  }
  const idOf = (url: string) => url.split('/n/')[1] ?? ''

  await step(page, '小安在 HTTP 網址建立帳號，這裡真的不是安全連線', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await signedIn(page)
    const has = await page.evaluate(() => [isSecureContext, 'clipboard' in navigator, 'randomUUID' in crypto])
    assert(
      has.every((x) => !x),
      `a secure context after all: ${has}`,
    )
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '搬家' })).id
  })

  let invite = ''
  let token = ''
  await step(page, '設定對話框裡：說明 passkey 不能用，複製邀請連結和 token', async () => {
    await page.goto(BASE)
    await openSettings(page, '登入方式')
    const dialog = settingsDialog(page)
    // She has no password yet, which Aina says once.
    await dismissToasts(page)
    await dialog.getByText('瀏覽器不允許 passkey').waitFor()
    assert((await dialog.getByRole('button', { name: '新增 passkey' }).count()) === 0, 'offers a passkey')
    // One toast is shown at a time, so each place is asked before the next puts its own behind it.
    const noToast = async (where: string) => {
      await page.waitForTimeout(500)
      const said = await page.locator('.aina-toast').allInnerTexts()
      assert(said.length === 0, `${where}: ${said}`)
    }
    await noToast('登入方式')
    await openSettings(page, '個人資料')
    for (const name of ['小安安', '小安']) {
      await dialog.getByLabel('顯示名稱').fill(name)
      await dialog.getByRole('button', { name: '儲存', exact: true }).click()
      await dialog.getByRole('button', { name: '儲存', exact: true }).waitFor({ state: 'detached' })
    }
    await page.locator('.aina-toast').getByText('已儲存個人資料').first().waitFor()
    await dismissToasts(page)
    await noToast('個人資料')
    await openSettings(page, '帳號和邀請')
    await dialog.getByRole('button', { name: '邀請', exact: true }).click()
    await page.getByLabel('帳號名稱（選填）').fill(MING.username)
    await page.getByRole('button', { name: '產生邀請連結' }).click()
    const inviting = page.getByRole('dialog', { name: '把連結傳給對方' })
    invite = await inviting.getByRole('textbox', { name: '邀請連結' }).inputValue()
    const button = inviting.getByRole('button', { name: '複製連結' })
    const said = inviting.getByRole('status')
    await copies(
      '邀請連結',
      () => button.click(),
      () => said.getByText('已複製').waitFor({ timeout: 1500 }),
      (s) => s === invite,
    )
    assert(await button.evaluate((el) => el === document.activeElement), 'the copy took the focus out of the dialog')
    await refuseCopies(page, true)
    await button.click()
    await said.getByText('複製失敗，請手動選取').waitFor()
    await refuseCopies(page, false)
    await inviting.getByRole('button', { name: '完成' }).click()
    await openSettings(page, 'AI 夥伴')
    const prompt = dialog.locator('.copy-field').first()
    await copies(
      '設定裡的 prompt',
      () => prompt.getByRole('button').click(),
      () => prompt.getByRole('status').getByText('已複製').waitFor({ timeout: 1500 }),
      (s) => s.includes(BASE),
    )
    await shot(page, 'settings')
    await closeSettings(page)
    const agent = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })
    const issue = { agentId: agent.id, name: null, expiresAt: null }
    token = (await call<{ token: string }>(page, 'agents.issue_token', issue)).token
  })

  await step(page, '小明用邀請連結設密碼加入，登出後用密碼和一次性連結登入', async () => {
    const ming = await open(browser)
    const p = ming.page
    await p.goto(invite)
    await p.locator('#passkey-note').getByText('HTTP').waitFor()
    await p.locator('input[name="displayName"]').fill(MING.displayName)
    await p.locator('input[name="password"]').fill(MING.password)
    await p.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(p)
    await signedIn(p)
    await p.getByRole('button', { name: /^帳號選單/ }).click()
    await p.getByRole('menuitem', { name: '登出' }).click()
    await p.getByText('瀏覽器不允許 passkey。請用帳號密碼登入').waitFor()
    assert((await p.getByRole('button', { name: /passkey/ }).count()) === 0, 'offers a passkey')
    await p.locator('.login-help summary').click()
    const command = await p.locator('.login-command code').first().innerText()
    await copies(
      '登入頁的指令',
      () => p.locator('.login-command button').first().click(),
      () => p.getByRole('button', { name: '已複製' }).waitFor({ timeout: 1500 }),
      (s) => s === command,
    )
    await refuseCopies(p, true)
    await p.locator('.login-command button').first().click()
    await p.getByRole('alert').getByText('複製失敗，請手動選取').waitFor()
    await shot(p, 'login')
    await p.getByLabel('帳號名稱').fill(MING.username)
    await p.getByLabel('密碼').fill(MING.password)
    await p.getByRole('button', { name: '登入', exact: true }).click()
    await signedIn(p)
    const printed = execFileSync('bun', ['server/src/cli.ts', 'login-link', MING.username], {
      cwd: REPO,
      env: { ...process.env, ...env, AINA_DATA: dataDir, PORT: String(PORT) },
    }).toString()
    const link = printed.match(/https?:\/\/\S+/)?.[0]
    assert(link, `no link in ${printed}`)
    assert(link.startsWith(BASE), `the login link is ${link}`)
    const again = await open(browser)
    await again.page.goto(link)
    await again.page.getByRole('button', { name: /登入/ }).click()
    await signedIn(again.page)
    await again.context.close()
    await ming.context.close()
  })

  await step(page, '文件：打字、複製貼上，重新整理後都在', async () => {
    const url = await create('doc', '搬家筆記')
    await page.goto(url)
    await page.locator('.doc-editor .bn-editor').click()
    await page.keyboard.type('# 要打包的東西')
    await page.keyboard.press('Enter')
    await page.keyboard.type('廚房的碗盤')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.press('ControlOrMeta+c')
    assert((await pasted()).includes('廚房的碗盤'), 'nothing came out of the doc')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await page.keyboard.press('ControlOrMeta+v')
    const blocks = async () => {
      const r = await call<{ blocks: unknown[] }>(page, 'doc.read', { projectId, nodeId: idOf(url) })
      return JSON.stringify(r).split('廚房的碗盤').length - 1
    }
    await until('both lines on the server', async () => (await blocks()) === 2)
    await page.reload()
    await page.locator('.doc-editor').getByText('廚房的碗盤').nth(1).waitFor()
    await shot(page, 'doc')
  })

  await step(page, '試算表：打字、算公式、複製貼上，退回的內容可以複製', async () => {
    const url = await create('sheet', '搬家費用')
    const settled = () =>
      page.waitForFunction(
        () =>
          window.ainaSheet?.settled === true &&
          !document.querySelector('.sheet-overlay') &&
          document.getElementById('__editor___INTERNAL_EDITOR__DOCS_NORMAL') !== null &&
          [...document.querySelectorAll('.sheet-host canvas')].some((c) => c.clientWidth > 200 && c.clientHeight > 200),
        null,
        { timeout: 15000 },
      )
    const press = async (a1: string, options: Parameters<Page['mouse']['click']>[2] = {}) => {
      const at = await page.evaluate((ref) => {
        const range = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange(ref)
        const canvas = [...document.querySelectorAll('.sheet-host canvas')].sort(
          (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
        )[0]
        if (!range || !canvas) throw new Error('no sheet on the page')
        const c = canvas.getBoundingClientRect()
        const r = range.getCellRect()
        return { x: c.left + r.left + r.width / 2, y: c.top + r.top + r.height / 2 }
      }, a1)
      await page.mouse.click(at.x, at.y, options)
      await page.waitForTimeout(80)
    }
    const type = async (a1: string, value: string) => {
      await press(a1)
      await page.keyboard.type(value, { delay: 15 })
      await page.keyboard.press('Enter')
    }
    const value = (a1: string) =>
      page.evaluate((ref) => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange(ref).getValue(), a1)
    await page.goto(url)
    await settled()
    await type('A1', '貨車')
    await type('B1', '4500')
    await type('B2', '=B1*2')
    await until('the formula', async () => (await value('B2')) === 9000)
    await press('A1')
    await page.keyboard.press('ControlOrMeta+b')
    await page.keyboard.press('ControlOrMeta+c')
    await page.waitForTimeout(300)
    const plain = (await pasted()).trim()
    assert(plain === '貨車', `copied ${JSON.stringify(plain)}`)
    const markup = (await paper.locator('textarea').getAttribute('data-html')) ?? ''
    assert(/font-weight:\s*bold/.test(markup), `copied without its looks: ${markup.slice(-300)}`)
    await press('A3')
    await page.keyboard.press('ControlOrMeta+v')
    await until('the pasted cell', async () => (await value('A3')) === '貨車')
    await settled()
    await press('B1', { button: 'right' })
    await page.waitForTimeout(300)
    await shot(page, 'sheet-menu')
    await page.keyboard.press('Escape')
    await page.reload()
    await settled()
    assert((await value('A3')) === '貨車' && (await value('B2')) === 9000, 'not kept')
    await page.route('**/api/actions/sheet.apply', (route) =>
      route.fulfill({ status: 422, json: { ok: false, error: { code: 'not_allowed', message: '測試：不收' } } }),
    )
    await type('C1', '沒收下的字')
    const lost = page.locator('.sheet-lost')
    await copies(
      '試算表退回的內容',
      () => lost.getByRole('button').first().click(),
      () => lost.getByRole('button', { name: '已複製' }).waitFor({ timeout: 1500 }),
      (s) => s.includes('沒收下的字'),
    )
    await shot(page, 'sheet-lost')
    await page.unroute('**/api/actions/sheet.apply')
    await lost.getByRole('button', { name: '知道了' }).click()
  })

  await step(page, '資料庫：新增一列、複製一列，退回的內容可以複製', async () => {
    const url = await create('database', '箱子')
    const rows = async () => JSON.stringify(await call(page, 'database.query', { projectId, nodeId: idOf(url) }))
    await page.goto(url)
    await page.getByRole('grid', { name: '資料表格' }).waitFor()
    await page.locator('.db-add-row').click()
    await page.locator('.db-input textarea').waitFor()
    await page.keyboard.type('一號箱')
    await page.keyboard.press('Enter')
    await until('the row on the server', async () => (await rows()).includes('一號箱'))
    await copies(
      '資料庫的一列',
      async () => {
        await page.locator('.db-body [aria-rowindex="2"] .db-gutter').click({ button: 'right' })
        await page.getByRole('menuitem', { name: '複製這一列' }).click()
      },
      () => page.locator('.aina-toast').getByText('已複製這一列').waitFor({ timeout: 1500 }),
      (s) => s.includes('一號箱'),
    )
    await dismissToasts(page)
    await page.route('**/api/actions/database.save_rows', (route) =>
      route.fulfill({ status: 422, json: { ok: false, error: { code: 'not_allowed', message: '測試：不收' } } }),
    )
    await page.locator('.db-body [aria-rowindex="2"] [aria-colindex="2"]').click()
    await page.keyboard.type('退回的箱子')
    await page.keyboard.press('Enter')
    const card = page.locator('.db-clash')
    await copies(
      '資料庫退回的內容',
      () => card.getByRole('button', { name: '複製沒存到的內容' }).click(),
      () => card.getByRole('status').getByText('已複製').waitFor({ timeout: 1500 }),
      (s) => s.includes('退回的箱子'),
    )
    await shot(page, 'database')
    await page.unroute('**/api/actions/database.save_rows')
    await card.getByRole('button').last().click()
    await until('the name after all', async () => (await rows()).includes('退回的箱子'))
  })

  await step(page, '檔案庫：上傳一個檔案，內容一樣', async () => {
    await page.goto(`${BASE}/p/${projectId}/files`)
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '上傳檔案' }).click()
    const body = '平面圖\n'.repeat(20_000)
    await (await chooser).setFiles([{ name: '平面圖.txt', mimeType: 'text/plain', buffer: Buffer.from(body) }])
    await page.locator('.uploads-summary').getByText('1 個檔案上傳完成').waitFor()
    const { files } = await call<{ files: { name: string; size: number }[] }>(page, 'files.list', { projectId })
    assert(files[0]?.size === Buffer.byteLength(body), JSON.stringify(files))
    await shot(page, 'files')
  })

  await step(page, 'APP：在 Aina 裡和自己的分頁都打得開', async () => {
    await page.goto(await create('app', '搬家進度'))
    // An app nobody has written yet is not offered in the middle, only among its versions.
    await toPage(await openDetails(page), 'versions')
    await page
      .locator('#node-details')
      .getByRole('button', { name: /^把第 .* 版上線$/ })
      .click()
    await page.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
    await page.frameLocator('.app-frame iframe').getByText('小安，你好').waitFor()
    const details = page.locator('#node-details')
    await toPage(details, 'dev')
    await copies(
      'APP 的 Git 位址',
      () => details.getByRole('button', { name: '複製 Git 位址' }).click(),
      () => details.getByRole('status').getByText('已複製').waitFor({ timeout: 1500 }),
      (s) => s.startsWith(`${BASE}/git/`),
    )
    await shot(page, 'app')
    await toPage(details, 'first')
    const [tab] = await Promise.all([
      page.waitForEvent('popup'),
      details.getByRole('link', { name: /^在新分頁開啟/ }).click(),
    ])
    // Browsers do not say `Sec-Fetch-Dest` on plain HTTP, and without it the server leaves out the page around the app.
    await until('the app in a tab of its own', async () => {
      const seen = await Promise.all(
        tab.frames().map((f) =>
          f
            .getByText('小安，你好')
            .count()
            .catch(() => 0),
        ),
      )
      return seen.some((n) => n > 0)
    })
    await tab.close()
  })

  const terminal = await call<{ problem: string | null }>(page, 'admin.terminal', {})
  if (terminal.problem) measured.push(`terminal: skipped, ${terminal.problem}`)
  else
    await step(page, '終端機：看得到輸出，能在自己的 shell 打字，手機上能複製輸出', async () => {
      const url = `${BASE}/p/${projectId}/terminal`
      await page.goto(url)
      await page.getByRole('button', { name: '開一個 shell' }).click()
      const screen = page.locator('.xterm-rows')
      await screen.getByText('$').first().waitFor()
      await page.keyboard.type('echo $((40+2))號箱')
      await page.keyboard.press('Enter')
      await screen.getByText('42號箱').waitFor()
      await shot(page, 'terminal')
      const client = await connect(`${LOCAL}/mcp`, token)
      must(await tool(client, 'run_command', { projectId, command: 'seq 1 5 | sed "s/$/ 號箱/"', reason: '數箱子' }))
      await client.close()
      const phone = await open(browser, { mobile: true, state: await ann.context.storageState() })
      await phone.page.goto(url)
      await phone.page.getByRole('tab').filter({ hasNotText: '我的 shell' }).first().tap()
      await phone.page.locator('.xterm-rows').getByText('5 號箱').waitFor()
      await copies(
        '終端機的輸出',
        () => phone.page.getByRole('button', { name: '複製輸出' }).tap(),
        () => phone.page.locator('.aina-toast').getByText('已複製輸出').waitFor({ timeout: 1500 }),
        (s) => s.startsWith('1 號箱\n2 號箱'),
      )
      await phone.context.close()
    })

  if (!terminal.problem)
    await step(page, '開發中的 APP：先打開畫面等著，啟動後自己出現，存檔馬上更新', async () => {
      const node = idOf(await create('app', '搬家清單'))
      const client = await connect(`${LOCAL}/mcp`, token)
      const use = async <T>(name: string, args: Record<string, unknown>) =>
        must(await tool<T>(client, name, { projectId, ...args }))
      const { folder, devUrl } = await use<{ folder: string; devUrl: string }>('get_app', { nodeId: node })
      const write = (path: string, content: string) =>
        use('write_file', { path: `app/${folder}/src/${path}`, content, reason: '寫 APP' })
      const tab = await ann.context.newPage()
      await tab.goto(devUrl.replace(LOCAL, BASE))
      await tab.getByText(`cd ~/app/${folder} && aina-dev`).waitFor()
      assert(tab.frames().length === 1, 'the page is in a frame, so this shows nothing about plain HTTP')
      // A command brings ~/app up to date first, which it is not once something in it was changed.
      await use('run_command', { command: `ls ~/app/${folder}`, reason: '看程式' })
      await write('words.ts', `export const words = '三個箱子'\n`)
      await write(
        'main.tsx',
        `import { createRoot } from 'react-dom/client'\nimport { List } from './List'\ncreateRoot(document.getElementById('root')!).render(<List />)\n`,
      )
      await write('List.tsx', `import { words } from './words'\nexport const List = () => <h1>{words}</h1>\n`)
      const dev = `cd ~/app/${folder} && aina-dev`
      await use('run_command', { command: dev, waitSeconds: 0, timeout: 600, reason: '邊改邊看' })
      await tab.getByRole('heading', { name: '三個箱子' }).waitFor({ timeout: 30_000 })
      await write('words.ts', `export const words = '四個箱子'\n`)
      await tab.getByRole('heading', { name: '四個箱子' }).waitFor()
      await shot(tab, 'app-dev')
      await tab.close()
      await client.close()
    })

  const remote = await call<{ problem: string | null }>(page, 'admin.browser', {})
  if (remote.problem) measured.push(`browser: skipped, ${remote.problem}`)
  else
    await step(page, '瀏覽器：看得到畫面、能操作和複製連結，選單的貼上說明要按鍵盤，按鍵盤就貼得上', async () => {
      await page.goto(`${BASE}/p/${projectId}/browser`)
      await page.getByRole('combobox', { name: '網址', exact: true }).fill(SITE)
      await page.keyboard.press('Enter')
      await page.getByRole('img', { name: '瀏覽器畫面：便條' }).waitFor()
      await page.waitForTimeout(500)
      const picture = page.locator('.browser-screen canvas')
      const menu = page.getByRole('menu', { name: '網頁選單' })
      await copies(
        '瀏覽器裡的連結',
        async () => {
          await picture.click({ button: 'right', position: { x: 60, y: 56 } })
          await menu.getByRole('menuitem', { name: '複製連結網址' }).click()
        },
        () => menu.waitFor({ state: 'detached', timeout: 1500 }),
        (s) => s === `${SITE}/linked`,
      )
      await picture.click({ position: { x: 100, y: 160 } })
      await picture.click({ button: 'right', position: { x: 100, y: 160 } })
      await menu.getByRole('menuitem', { name: '貼上' }).click()
      await page.locator('.aina-toast').getByText('請按 Ctrl+V 或 ⌘V 貼上').waitFor()
      await shot(page, 'browser')
      await page.keyboard.press('ControlOrMeta+v')
      await until('the paste in the page', async () => got.at(-1) === `${SITE}/linked`)
    })

  await step(page, '每個複製都成功', async () => {
    assert(failures.length === 0, `does not copy: ${failures.join('、')}`)
  })
  await browser.close()
} finally {
  await stopServer(server)
  site.stop(true)
  rmSync(work, { recursive: true, force: true })
}
finish()
