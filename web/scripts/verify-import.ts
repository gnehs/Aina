/**
 * Importing files in headless Chromium against a real server: real drags from the disk onto the tree
 * (through the DevTools protocol), a Big5 CSV whose names and types are changed, a Word document whose
 * picture really loads, giving an import up, rows into a database that exists (added, then matched and
 * updated), the details column, the history, a broken file, someone who may only look, and a phone in the
 * dark theme.
 *
 * Screenshots go to web/out/import/, the chosen ones to docs/decisions/assets/import-*.png. Exits non-zero
 * on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-import.ts    when the default port is taken
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContext, type CDPSession, chromium, type Locator, type Page } from 'playwright'
import { atRest, dismissToasts, pressableHeight, pullSheet, removeSamples, sheetRests } from './harness'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'import')
const FIXTURES = join(WEB, 'scripts', 'fixtures', 'import')
const ASSETS = process.env.VERIFY_PICTURES ? join(REPO, 'docs/decisions/assets') : join(REPO, 'web/out/for-docs')
const PORT = Number(process.env.VERIFY_PORT ?? 3990)
const BASE = `http://localhost:${PORT}`
const PASSWORD = 'correct horse battery staple 7'

const PUBLISH: Record<string, string> = {
  'tree-drop': 'import-tree-drop',
  'dialog-database': 'import-dialog-database',
  'dialog-doc': 'import-dialog-doc',
  details: 'import-details',
  'rows-match': 'import-rows-match',
  'mobile-dark-database': 'import-mobile-dark',
}

/** A login that is not there yet, and the refusals the broken file is meant to get. */
const EXPECTED = /Failed to load resource: the server responded with a status of 401/
const REFUSED = /Failed to load resource: the server responded with a status of (400|409|422)/

type StepResult = { step: string; ok: boolean; detail?: string }
function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}
const same = (what: string, got: unknown, want: unknown) =>
  assert(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`)

const work = mkdtempSync(join(tmpdir(), 'aina-verify-import-'))
const local = join(work, 'local')

function startServer(): { proc: ChildProcess; setupLink: Promise<string> } {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: join(work, 'data'), PORT: String(PORT), AINA_ORIGIN: BASE },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  const setupLink = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no setup link in the startup log:\n${log}`)), 15000)
    const onData = (chunk: Buffer) => {
      log += chunk.toString()
      const m = log.match(/https?:\/\/\S+\/auth\/setup\/\S+/)
      if (!m || !log.includes('listening on')) return
      clearTimeout(timer)
      resolve(m[0])
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
  })
  return { proc, setupLink }
}

const consoleErrors: string[] = []
let refusalsExpected = false

type Viewer = { page: Page; context: BrowserContext; cdp: CDPSession }
async function open(
  browser: Browser,
  opts: { mobile?: boolean; state?: Awaited<ReturnType<BrowserContext['storageState']>> } = {},
): Promise<Viewer> {
  const mobile = opts.mobile ?? false
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 },
    colorScheme: mobile ? 'dark' : 'light',
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    ...(opts.state ? { storageState: opts.state } : {}),
  })
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} at ${e.sourceFile}:${e.lineNumber}`)
    })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return
    if (EXPECTED.test(m.text()) || (refusalsExpected && REFUSED.test(m.text()))) return
    consoleErrors.push(`${m.type()}: ${m.text()} ${m.location().url}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  return { page, context, cdp: await context.newCDPSession(page) }
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }
/** One action through the same endpoint the app uses, as the signed-in person. */
async function call<T>(page: Page, name: string, input: unknown): Promise<T> {
  const r = await page.evaluate(
    async ([n, i]) => {
      const res = await fetch(`/api/actions/${n}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(i),
      })
      return res.text()
    },
    [name, input] as const,
  )
  const out = JSON.parse(r) as Outcome<T>
  if (!out.ok) throw new Error(`${name}: ${out.error.code} ${out.error.message}`)
  return out.value
}

/** Drags real files from the disk to a point of an element, the way a file manager does. */
async function dropFiles(
  { page, cdp }: Viewer,
  paths: string[],
  onto: Locator,
  down = 0.5,
  beforeDrop?: () => Promise<void>,
) {
  const box = await onto.boundingBox()
  assert(box, 'nothing to drop onto')
  const at = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height * down) }
  const data = { items: [], files: paths, dragOperationsMask: 1 }
  await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...at, data })
  await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...at, data })
  await page.waitForTimeout(50)
  await beforeDrop?.()
  await cdp.send('Input.dispatchDragEvent', { type: 'drop', ...at, data })
}

const write = (name: string, body: string | Uint8Array) => {
  mkdirSync(local, { recursive: true })
  const path = join(local, name)
  writeFileSync(path, body)
  return path
}
const fixture = (name: string, as = name) => write(as, readFileSync(join(FIXTURES, name)))

const steps: StepResult[] = []
let broken = false
async function step(page: Page, name: string, fn: () => Promise<void>) {
  if (broken) {
    steps.push({ step: name, ok: false, detail: 'skipped after an earlier failure' })
    return
  }
  const started = Date.now()
  try {
    await fn()
    steps.push({ step: `${name} [${((Date.now() - started) / 1000).toFixed(1)}s]`, ok: true })
  } catch (e) {
    broken = true
    await shot(page, 'failure').catch(() => undefined)
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 400) })
  }
}

type Node = { id: string; title: string; kind: string; parentId: string | null; pos: string }
type Columns = { columns: { id: string; name: string; type: string }[]; rows: { cells: Record<string, unknown> }[] }

const server = startServer()
let failed = false
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
try {
  const setup = await server.setupLink
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  let projectId = ''
  let docId = ''
  let databaseId = ''

  const sidebar = page.getByRole('navigation', { name: '側邊欄' })
  const item = (name: string) => sidebar.getByRole('treeitem', { name, exact: true })
  const dialog = page.getByRole('dialog').filter({ has: page.locator('.import-form') })
  const submit = dialog.getByRole('button', { name: '匯入', exact: true })
  const tree = async () => (await call<{ tree: Node[]; basis: number }>(page, 'projects.get', { projectId })).tree
  const topTitles = async () =>
    (await tree())
      .filter((n) => n.parentId === null)
      .sort((a, b) => (a.pos < b.pos ? -1 : 1))
      .map((n) => n.title)
  const files = async (deleted = false) =>
    (await call<{ files: { name: string; version: number }[] }>(page, 'files.list', { projectId, deleted })).files.map(
      (f) => f.name,
    )
  const table = async () => {
    const t = await call<Columns>(page, 'database.rows', { projectId, nodeId: databaseId })
    const of = (name: string) => t.columns.find((c) => c.name === name)?.id ?? ''
    return { ...t, values: (name: string) => t.rows.map((r) => r.cells[of(name)] ?? null) }
  }
  const nodeIdInAddress = () => page.url().split('/n/')[1] ?? ''
  const notice = (words: string) => page.getByRole('region', { name: '通知' }).getByText(words).first().waitFor()
  const waitForNode = async () => {
    await dialog.waitFor({ state: 'hidden' })
    await page.waitForURL(/\/n\//)
  }
  const chooseFile = async (press: () => Promise<void>, path: string) => {
    const chooser = page.waitForEvent('filechooser')
    await press()
    await (await chooser).setFiles([path])
  }

  await step(page, '小安建立帳號、專案和兩份文件', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await sidebar.waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    for (const title of ['出發前', '回來後']) {
      const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
      await call(page, 'tree.create_node', { projectId, basis, parentId: null, kind: 'doc', title })
    }
    await page.goto(`${BASE}/p/${projectId}`)
    await item('回來後').waitFor()
  })

  await step(page, '把 xlsx 拖到兩個節點之間，匯入成試算表，落在那個位置', async () => {
    await dropFiles(ann, [fixture('行程.xlsx')], item('出發前'), 0.9, async () => {
      same('the line', await item('出發前').getAttribute('data-file-drop'), 'after')
      await shot(page, 'tree-drop')
    })
    await dialog.getByRole('heading', { name: '匯入檔案' }).waitFor()
    await dialog.getByRole('radio', { name: '試算表' }).waitFor()
    assert(await dialog.getByRole('radio', { name: '試算表' }).isChecked(), 'a sheet is suggested')
    await dialog.locator('.import-table td').first().waitFor()
    await shot(page, 'dialog-sheet')
    await submit.click()
    await waitForNode()
    same('order', await topTitles(), ['出發前', '行程', '回來後'])
  })

  await step(page, '從「匯入檔案…」匯入 Big5 CSV，改欄名、類型，少匯一欄', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    await chooseFile(async () => {
      await page
        .getByRole('main')
        .getByRole('button', { name: /^在「.*」裡面新增$/ })
        .click()
      await page.getByRole('menuitem', { name: '匯入檔案…' }).click()
    }, fixture('客戶big5.csv'))
    const name = dialog.getByRole('textbox', { name: '「姓名」的欄位名稱' })
    await name.waitFor()
    same('the encoding found', await dialog.getByRole('combobox', { name: '文字編碼' }).inputValue(), 'big5')
    await name.fill('客戶')
    await name.press('Enter')
    await dialog.getByRole('combobox', { name: '「金額」的類型' }).selectOption('text')
    await dialog.getByRole('checkbox', { name: '匯入「郵遞區號」這一欄' }).uncheck()
    await dialog.getByText('沒有匯入的欄').waitFor()
    assert(await dialog.getByRole('cell', { name: '王小明' }).isVisible(), 'the first rows are shown')
    await shot(page, 'dialog-database')
    await submit.click()
    await waitForNode()
    databaseId = nodeIdInAddress()
    await page.getByRole('grid').getByText('王小明').waitFor()
    const t = await table()
    same(
      'columns',
      t.columns.map((c) => c.name),
      ['客戶', '電話', '統編', '金額', '到職日', '分類'],
    )
    same('the chosen type', t.columns.find((c) => c.name === '金額')?.type, 'text')
    same('rows', t.rows.length, 4)
  })

  await step(page, '把 Word 拖到專案列，圖片真的載入', async () => {
    await dropFiles(ann, [fixture('報告.docx')], item('京都旅行'))
    await dialog.getByText('1 張圖片').waitFor()
    await shot(page, 'dialog-doc')
    await dialog.getByRole('textbox', { name: '標題' }).fill('京都報告')
    await submit.click()
    await waitForNode()
    docId = nodeIdInAddress()
    same('last at the top', (await topTitles()).at(-1), '京都報告')
    await page.waitForFunction(
      () => (document.querySelector<HTMLImageElement>('.doc-image img')?.naturalWidth ?? 0) > 0,
    )
    assert((await page.locator('.doc-image img').getAttribute('alt')) !== null, 'the picture has words')
    await shot(page, 'doc-image')
  })

  await step(page, '詳細資訊列出原始檔和沒帶過來的東西，點原始檔到檔案庫', async () => {
    await page.locator('.titlebar').getByRole('button', { name: '詳細資訊' }).click()
    const details = page.getByRole('complementary', { name: '詳細資訊' })
    await details.getByRole('button', { name: '在檔案庫看「報告.docx」' }).waitFor()
    const lost = details.locator('summary')
    await lost.click()
    await details.locator('.import-lost li').first().waitFor()
    await shot(page, 'details')
    await details.getByRole('button', { name: '在檔案庫看「報告.docx」' }).click()
    await page
      .getByRole('grid', { name: '檔案清單' })
      .getByRole('row', { selected: true })
      .filter({ hasText: '報告.docx' })
      .waitFor()
  })

  await step(page, '修改紀錄顯示一筆匯入，不逐段展開', async () => {
    await page.goto(`${BASE}/p/${projectId}/n/${docId}`)
    await page.locator('.titlebar').getByRole('button', { name: '詳細資訊' }).waitFor()
    await item('京都報告').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '修改紀錄' }).click()
    const entry = page.locator('.change').filter({ hasText: '從「報告.docx」匯入' })
    await entry.waitFor()
    assert(/段）/.test((await entry.textContent()) ?? ''), 'says how much')
    same('blocks spelled out', await entry.locator('.change-blocks').count(), 0)
    await shot(page, 'history')
    await page.keyboard.press('Escape')
    await entry.waitFor({ state: 'hidden' })
  })

  await step(page, '按 Esc 放棄匯入，剛上傳的檔案移到已刪除', async () => {
    const before = await topTitles()
    await dropFiles(ann, [fixture('客戶big5.csv', '不要了.csv')], item('京都旅行'))
    await dialog.locator('.import-table').waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await notice('沒有匯入，「不要了.csv」已移到已刪除的檔案')
    assert((await files(true)).includes('不要了.csv'), 'it is in the trash')
    assert(!(await files()).includes('不要了.csv'), 'and not in the library')
    same('nothing was made', await topTitles(), before)
  })

  await step(page, '檔案庫裡的檔案可以匯入，取消不會動它', async () => {
    await page.goto(`${BASE}/p/${projectId}/files`)
    const row = page.getByRole('grid', { name: '檔案清單' }).getByRole('row').filter({ hasText: '行程.xlsx' })
    await row.waitFor()
    await row.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '匯入成頁面…' }).click()
    await dialog.getByRole('radio', { name: '資料庫' }).check()
    await dialog.locator('.import-table.columns').waitFor()
    assert(!(await dialog.getByRole('button', { name: '只放在檔案庫' }).isVisible()), 'it is in the library already')
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert((await files()).includes('行程.xlsx'), 'still there')
  })

  await step(page, '匯入到現有的資料庫：全部加在後面', async () => {
    await page.goto(`${BASE}/p/${projectId}/n/${databaseId}`)
    await page.getByRole('grid').getByText('王小明').waitFor()
    const csv = write('新客戶.csv', '客戶,電話,分類\n張三,0900000001,南區\n李四,0900000002,東區\n')
    await item('客戶big5').hover()
    await item('客戶big5').locator('[aria-label="「客戶big5」的更多動作"]').click()
    await chooseFile(() => page.getByRole('menuitem', { name: '匯入資料…' }).click(), csv)
    await dialog.getByText('新增 2 列、更新 0 列、0 列不變').waitFor()
    same('matched by name', await dialog.getByRole('combobox', { name: '檔案的「客戶」放到' }).inputValue(), '客戶')
    await submit.click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('grid').getByText('張三').waitFor()
    same('rows', (await table()).rows.length, 6)
  })

  await step(page, '把 CSV 拖到資料庫頁面上，用一欄比對更新，先建還原點', async () => {
    const csv = write('更新.csv', '客戶,電話,分類\n張三,0911111111,南區\n李四,0900000002,東區\n王五,0900000003,北區\n')
    const points = async () =>
      (await call<{ points: unknown[] }>(page, 'timemachine.list_restore_points', { projectId })).points.length
    const before = await points()
    await dropFiles(ann, [csv], page.locator('section.db'), 0.5, async () => {
      await page.locator('.db-drop').waitFor()
    })
    await dialog.getByText('新增 3 列、更新 0 列、0 列不變').waitFor()
    await dialog.getByRole('radio', { name: '用某一欄比對更新' }).check()
    await dialog.getByText('新增 1 列、更新 1 列、1 列不變').waitFor()
    await dialog.getByText('匯入前會先自動建立還原點').waitFor()
    await shot(page, 'rows-match')
    await submit.click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('grid').getByText('0911111111').waitFor()
    const t = await table()
    same('rows', t.rows.length, 7)
    assert(t.values('電話').includes('0911111111'), 'the row was updated')
    assert((await points()) > before, 'a restore point was taken')
  })

  await step(page, '多個檔案只放進檔案庫，並說明', async () => {
    await dropFiles(ann, [write('一.txt', '一\n'), write('二.txt', '二\n')], item('京都旅行'))
    await notice('沒有匯入，檔案放在檔案庫')
    await page.locator('.uploads-summary').getByText('2 個檔案上傳完成').waitFor()
    assert((await files()).includes('二.txt'), 'both are stored')
    await page.getByRole('button', { name: '關閉上傳清單' }).click()
  })

  await step(page, '壞掉的檔案顯示伺服器的說明，可以放棄', async () => {
    refusalsExpected = true
    const whole = readFileSync(join(FIXTURES, 'trip.xlsx'))
    await dropFiles(ann, [write('壞掉.xlsx', whole.subarray(0, 3000))], item('京都旅行'))
    const problem = dialog.getByRole('alert')
    await problem.waitFor()
    assert(/打不開|不能匯入|損毀/.test((await problem.textContent()) ?? ''), (await problem.textContent()) ?? '')
    assert(await submit.isDisabled(), 'nothing to import')
    same('no retry for a file that stays refused', await dialog.getByRole('button', { name: '再試一次' }).count(), 0)
    await shot(page, 'bad-file')
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await notice('已移到已刪除的檔案')
    refusalsExpected = false
  })

  await step(page, '只能檢視的人不能把檔案放進樹裡', async () => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'ming', isAdmin: false })
    const viewer = await open(browser)
    await viewer.page.goto(`${BASE}${invite.path}`)
    await viewer.page.locator('input[name="displayName"]').fill('阿明')
    await viewer.page.locator('input[name="password"]').fill(PASSWORD)
    await viewer.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(viewer.page)
    await viewer.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await call(page, 'members.add', { projectId, username: 'ming', role: 'view' })
    await viewer.page.goto(`${BASE}/p/${projectId}`)
    const theirs = viewer.page.getByRole('treeitem', { name: '京都旅行', exact: true })
    await theirs.waitFor()
    const before = (await files()).length
    await dropFiles(viewer, [write('偷放.csv', 'a\n1\n')], theirs, 0.5, async () => {
      same('no landing mark', await theirs.getAttribute('data-file-drop'), null)
    })
    await viewer.page.waitForTimeout(500)
    same('nothing was sent', (await files()).length, before)
    assert(viewer.page.url() === `${BASE}/p/${projectId}`, 'the page did not leave')
    same(
      'no way in from the menu',
      await viewer.page
        .getByRole('main')
        .getByRole('button', { name: /^在「.*」裡面新增$/ })
        .count(),
      0,
    )
    await viewer.context.close()
  })

  await step(page, '手機深色：全螢幕、控制項夠大、表格自己橫向捲動', async () => {
    const phone = await open(browser, { mobile: true, state: await ann.context.storageState() })
    const m = phone.page
    await m.goto(`${BASE}/p/${projectId}`)
    const chooser = m.waitForEvent('filechooser')
    await m
      .getByRole('main')
      .getByRole('button', { name: /^在「.*」裡面新增$/ })
      .tap()
    await m.getByRole('menuitem', { name: '匯入檔案…' }).tap()
    await (await chooser).setFiles([fixture('客戶big5.csv', '手機客戶.csv')])
    const sheet = m.getByRole('dialog').filter({ has: m.locator('.import-form') })
    await sheet.locator('.import-table.columns').waitFor()
    // It grows into place, which a busy machine takes longer over than reading the file.
    await atRest(sheet)
    const box = await sheet.boundingBox()
    same('full screen', [box?.width, box?.height], [390, 844])
    const small = await sheet.evaluate((root) =>
      [
        ...root.querySelectorAll(
          'button:not(.aina-button), select, input:not([type=checkbox]):not([type=radio]), label:has(input[type=radio])',
        ),
      ]
        .filter((el) => el.checkVisibility() && el.getBoundingClientRect().height < 43.5)
        .map((el) => `${el.tagName}.${el.className} ${el.getBoundingClientRect().height}`),
    )
    same('small controls', small, [])
    // A button is drawn shorter than what a finger can press.
    for (const button of await sheet.locator('.aina-button:visible').all()) {
      const height = await pressableHeight(button)
      assert(height === undefined || height >= 40, `a button ${height}px to press on a phone`)
    }
    const scroll = await sheet
      .locator('.import-scroll')
      .evaluate((el) => [el.scrollWidth > el.clientWidth, el.getBoundingClientRect().right <= 390])
    same('the table scrolls in its own box', scroll, [true, true])
    same(
      'the body does not scroll sideways',
      await sheet.locator('.import-body').evaluate((el) => el.scrollWidth > el.clientWidth),
      false,
    )
    await shot(m, 'mobile-dark-database')
    await dismissToasts(m)
    await pullSheet(m, sheet, 0.15)
    await sheetRests(sheet)
    // While it is written nothing takes it away, and it comes back from under the screen.
    let write = () => {}
    const asked = new Promise<void>((resolve) => {
      write = resolve
    })
    await m.route('**/api/actions/import.run', async (route) => {
      await asked
      await route.continue()
    })
    await sheet.getByRole('button', { name: '匯入', exact: true }).tap()
    await sheet.getByText('正在匯入').waitFor()
    await pullSheet(m, sheet, 0.8)
    await sheetRests(sheet)
    write()
    await m.waitForURL(/\/n\//)
    await sheet.waitFor({ state: 'hidden' })
    await m.getByRole('button', { name: '詳細資訊' }).tap()
    await m
      .getByRole('dialog', { name: '詳細資訊' })
      .getByRole('button', { name: '在檔案庫看「手機客戶.csv」' })
      .waitFor()
    await shot(m, 'mobile-dark-details')
    await phone.context.close()
  })

  await browser.close()
} finally {
  server.proc.kill()
  rmSync(work, { recursive: true, force: true })
}

console.log(
  `\nimport: ${steps.filter((s) => s.ok).length}/${steps.length} steps, ${consoleErrors.length} console errors`,
)
for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
if (steps.some((s) => !s.ok) || consoleErrors.length) failed = true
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
process.exit(failed ? 1 : 0)
