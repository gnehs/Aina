/**
 * Pasting into a sheet from other spreadsheet programs, in headless Chromium against a real server with
 * its CSP: the same sheet from Excel, Google Sheets, LibreOffice and Numbers (clipboard-samples.ts,
 * written by hand after each program's format) arrives with its values, number formats, merges and
 * looks, is still there after a reload, and is taken back by one undo; from the menu as from the
 * keyboard, on a phone, and as values only; into a cell being typed in; from one Aina sheet to another; next to someone else's edits, and
 * refused where their inserted row moved the place. A page that attacks whoever copies from it does
 * nothing. Screenshots go to web/out/sheet-paste/. Exits non-zero on any failed step or console error.
 *
 *   bun run --cwd web verify     build, then check (this runs after scripts/verify-sheet.ts)
 *   VERIFY_PORT=4000 ...         when the default port is taken; the port after it is used too
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright'
import { googleCell, hostile, longTable, type Sample, samples } from './clipboard-samples'
import { removeSamples } from './harness'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'sheet-paste')
const PORT = Number(process.env.VERIFY_PORT ?? 3965)
const BASE = `http://localhost:${PORT}`
const AWAY = `http://localhost:${PORT + 1}`

/** A write refused on purpose (409), and Chromium naming what it ignored in the hostile page: `@import` and `<base>`. */
const EXPECTED = /the server responded with a status of 409|@import rules are not allowed here|document's base URI/

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

function startServer(dataDir: string): { proc: ChildProcess; setupLink: Promise<string> } {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: dataDir, PORT: String(PORT), AINA_ORIGIN: BASE },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  const setupLink = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no setup link in the startup log:\n${log}`)), 15000)
    const onData = (chunk: Buffer) => {
      log += chunk.toString()
      const m = log.match(/https?:\/\/\S+\/auth\/setup\/\S+/)
      if (!m) return
      clearTimeout(timer)
      resolve(m[0])
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
  })
  return { proc, setupLink }
}

const consoleErrors: string[] = []
type Viewer = { page: Page; context: BrowserContext }
type State = Awaited<ReturnType<BrowserContext['storageState']>>
async function open(browser: Browser, storageState?: State, phone = false): Promise<Viewer> {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    isMobile: phone,
    hasTouch: phone,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    ...(storageState ? { storageState } : {}),
  })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !EXPECTED.test(m.text()))
      consoleErrors.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  return { page, context }
}

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
}

/** One action through the same endpoint the app uses, as the signed-in person. */
async function call(page: Page, name: string, input: unknown): Promise<Record<string, unknown>> {
  const { status, body } = await page.evaluate(
    async ([n, i]) => {
      const headers = { 'content-type': 'application/json' }
      const r = await fetch(`/api/actions/${n}`, { method: 'POST', headers, body: JSON.stringify(i) })
      return { status: r.status, body: await r.json() }
    },
    [name, input] as const,
  )
  assert(status === 200, `${name}: ${JSON.stringify(body)}`)
  return body.value
}

/** Waits until the editor takes typing and has sent everything done so far. */
async function settled(page: Page) {
  await page.waitForFunction(
    () =>
      window.ainaSheet?.settled === true &&
      !document.querySelector('.sheet-overlay') &&
      document.getElementById('__editor___INTERNAL_EDITOR__DOCS_NORMAL') !== null &&
      [...document.querySelectorAll('.sheet-host canvas')].some((c) => c.clientWidth > 200 && c.clientHeight > 200),
    null,
    { timeout: 20000 },
  )
}

type Cell = {
  v: unknown
  shows: string
  formula: string | null
  bold: boolean
  underline: boolean
  color: string | null
  background: string | null
  align: string | null
  format: string | null
  /** The bottom border's colour. */
  border: string | null
}

/** What the editor on this page has in a cell. An empty text is no value. */
async function cell(page: Page, a1: string): Promise<Cell> {
  return page.evaluate((ref) => {
    const range = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange(ref)
    if (!range) throw new Error('no sheet on the page')
    const style = range.getCellStyleData()
    const v = range.getValue()
    return {
      v: v === '' ? null : v,
      shows: range.getDisplayValue(),
      formula: range.getFormula() || null,
      bold: style?.bl === 1,
      underline: style?.ul?.s === 1,
      color: style?.cl?.rgb ?? null,
      background: style?.bg?.rgb ?? null,
      align: [null, 'left', 'center', 'right'][style?.ht ?? 0] ?? null,
      format: style?.n?.pattern ?? null,
      border: style?.bd?.b?.cl?.rgb ?? null,
    }
  }, a1)
}

const merges = (page: Page): Promise<string[]> =>
  page.evaluate(
    () =>
      window.ainaSheet?.api
        .getActiveWorkbook()
        ?.getActiveSheet()
        .getMergedRanges()
        .map((r) => r.getA1Notation())
        .sort() ?? [],
  )

async function until(what: string, holds: () => Promise<boolean>, timeout = 8000) {
  const start = Date.now()
  while (!(await holds())) {
    if (Date.now() - start > timeout) throw new Error(`waited for ${what}`)
    await new Promise((r) => setTimeout(r, 50))
  }
}

async function click(page: Page, a1: string, options: { button?: 'right'; clickCount?: number } = {}) {
  const p = await page.evaluate((ref) => {
    const r = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange(ref).getCellRect()
    const canvas = [...document.querySelectorAll('.sheet-host canvas')].sort((a, b) => b.clientWidth - a.clientWidth)[0]
    const c = canvas?.getBoundingClientRect()
    if (!r || !c) throw new Error('no sheet on the page')
    return { x: c.left + r.left + r.width / 2, y: c.top + r.top + r.height / 2 }
  }, a1)
  await page.mouse.click(p.x, p.y, options)
  await page.waitForTimeout(100)
}

async function type(page: Page, a1: string, value: string) {
  await click(page, a1)
  await page.keyboard.type(value, { delay: 15 })
  await page.keyboard.press('Enter')
}

/**
 * Puts a sample on the clipboard as another program would: `navigator.clipboard.write` has the browser
 * rewrite the HTML, a copy event does not.
 */
async function copy(page: Page, sample: Sample) {
  await page.evaluate(({ html, text }) => {
    document.addEventListener(
      'copy',
      (e) => {
        e.preventDefault()
        e.stopImmediatePropagation()
        e.clipboardData?.setData('text/html', html)
        e.clipboardData?.setData('text/plain', text)
      },
      { capture: true, once: true },
    )
    document.execCommand('copy')
  }, sample)
}

async function paste(page: Page, sample: Sample, a1: string) {
  await copy(page, sample)
  await click(page, a1)
  await page.keyboard.press('ControlOrMeta+v')
}

function sampleOf(app: string): Sample {
  const found = samples.find((s) => s.app === app)
  assert(found, `a sample from ${app}`)
  return found
}

const RED = 'rgb(255,0,0)'
const BLUE = 'rgb(207,226,243)'
const BLACK = 'rgb(0,0,0)'
/** The sheet every sample holds, by the table at the top of clipboard-samples.ts. */
const TRIP: Record<string, Partial<Cell>> = {
  A1: { v: '京都行程 2027', bold: true, background: BLUE, align: 'center' },
  D1: { v: null, background: null, border: null },
  A2: { v: '項目', bold: true, border: BLACK },
  B2: { v: '金額', bold: true, border: BLACK },
  C2: { v: '日期', bold: true, border: BLACK },
  D2: { v: '訂位', bold: true, border: BLACK },
  A3: { v: '機票', bold: false, border: null, background: null },
  B3: { v: 18000, shows: '18,000', format: '#,##0', align: 'right', border: null },
  C3: { v: 46390, shows: '2027/1/3', align: 'right' },
  D3: { v: '北川', align: 'center' },
  A4: { v: '住宿\r兩晚' },
  B4: { v: 24000, shows: '24,000' },
  C4: { v: 46391, shows: '2027/1/4' },
  A5: { v: '電話' },
  B5: { v: '0225463000', shows: '0225463000' },
  C5: { v: 0.5, shows: '50%', format: '0%' },
  D5: { v: null },
  A6: { v: '合計' },
  B6: { v: 42000, shows: '42,000', bold: true, underline: true, color: RED },
  C6: { v: '不含市區的公車和地鐵', border: null },
  D6: { v: null },
  // Below what is pasted.
  A7: { v: '原本就在' },
}

async function expectCells(page: Page, want: Record<string, Partial<Cell>>, when: string) {
  const wrong: string[] = []
  for (const [a1, props] of Object.entries(want)) {
    const got = await cell(page, a1)
    for (const [k, v] of Object.entries(props)) {
      const have = got[k as keyof Cell]
      if (have !== v) wrong.push(`${a1} ${k} ${JSON.stringify(have)}, wanted ${JSON.stringify(v)}`)
    }
  }
  assert(wrong.length === 0, `${when}: ${wrong.join('; ')}`)
}

async function expectTrip(page: Page, when: string) {
  await expectCells(page, TRIP, when)
  const merged = (await merges(page)).join()
  assert(merged === 'A1:C1,D3:D4', `${when}: merged ${merged}`)
}

const steps: { step: string; ok: boolean; detail?: string }[] = []
const measures: string[] = []
/** Each step works on a sheet of its own, so one that fails does not stop the others. */
async function step(name: string, fn: () => Promise<void>) {
  try {
    await fn()
    steps.push({ step: name, ok: true })
  } catch (e) {
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 900) })
  }
}

const dataDir = mkdtempSync(join(tmpdir(), 'aina-verify-sheet-paste-'))
const server = startServer(dataDir)
const heard: string[] = []
const away = Bun.serve({
  port: PORT + 1,
  fetch: (r) => {
    heard.push(new URL(r.url).pathname)
    return new Response('')
  },
})
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
try {
  const ann = await open(browser)
  const { page } = ann
  await page.goto(await server.setupLink)
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(page)
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
  const projectId = String((await call(page, 'projects.create', { name: '家庭旅行' })).id)

  /** A new sheet, open on the page, with one cell filled in below where the samples go. */
  async function newSheet(title: string): Promise<string> {
    const { basis } = await call(page, 'projects.get', { projectId })
    const node = await call(page, 'tree.create_node', { projectId, basis, parentId: null, kind: 'sheet', title })
    const url = `${BASE}/p/${projectId}/n/${node.id}`
    await page.goto(url)
    await settled(page)
    await type(page, 'A7', '原本就在')
    await settled(page)
    return url
  }

  for (const sample of samples) {
    await step(`從 ${sample.app} 貼上：值、格式、合併、外觀都對，重新整理後還在，⌘Z 一次復原`, async () => {
      await newSheet(sample.app)
      await paste(page, sample, 'A1')
      await until('the paste', async () => (await cell(page, 'A1')).v !== null).catch(() => {})
      await expectTrip(page, 'pasted')
      await shot(page, sample.app)
      await page.keyboard.press('ControlOrMeta+z')
      await expectCells(page, { A1: { v: null, background: null }, B3: { v: null }, A7: { v: '原本就在' } }, 'undone')
      assert((await merges(page)).length === 0, 'the merges are undone')
      await page.keyboard.press('ControlOrMeta+Shift+z')
      await settled(page)
      await page.reload()
      await settled(page)
      await expectTrip(page, 'after a reload')
    })
  }

  await step('只複製 Google 試算表的一格：貼上的是日期，不是看起來像日期的文字', async () => {
    await newSheet('一格')
    await paste(page, googleCell, 'B2')
    await until('the paste', async () => (await cell(page, 'B2')).v !== null)
    const want = { v: 46390, shows: '1月3日', format: 'm"月"d"日"', bold: true }
    await expectCells(page, { B2: want, A2: { v: null }, B3: { v: null } }, 'pasted')
    await settled(page)
    await page.reload()
    await settled(page)
    await expectCells(page, { B2: want }, 'after a reload')
  })

  // Not with Excel's: the browser hands a page asking for the clipboard HTML without what only Excel knows, and
  // Univer tells the person to use the keyboard.
  await step('從右鍵選單貼上也一樣', async () => {
    await newSheet('選單')
    await copy(page, sampleOf('Google 試算表'))
    await click(page, 'A1')
    await click(page, 'A1', { button: 'right' })
    await page.getByText('貼上', { exact: true }).last().click()
    await until('the paste', async () => (await cell(page, 'A1')).v !== null)
    await expectTrip(page, 'pasted')
  })

  await step('貼上後改成只留值：電話的 0 還在，格式和合併不留', async () => {
    await newSheet('只留值')
    await paste(page, sampleOf('Excel（Windows）'), 'A1')
    await until('the paste', async () => (await cell(page, 'A1')).v !== null)
    await page.evaluate(() =>
      window.ainaSheet?.api.executeCommand('sheet.command.optional-paste', { type: 'SPECIAL_PASTE_VALUE' }),
    )
    const want = { A1: { v: '京都行程 2027', background: null }, B3: { v: 18000 }, B5: { v: '0225463000' } }
    await expectCells(page, want, 'values only')
    assert((await merges(page)).length === 0, 'nothing merged')
    await settled(page)
    await page.reload()
    await settled(page)
    await expectCells(page, want, 'after a reload')
  })

  // What the phone's menu runs: with a cell only selected, Univer's phone editor does not take ⌘V.
  await step('手機版的編輯器貼上也一樣', async () => {
    const url = await newSheet('手機')
    const phone = await open(browser, await ann.context.storageState(), true)
    await phone.page.goto(url)
    await settled(phone.page)
    await copy(phone.page, sampleOf('Google 試算表'))
    await click(phone.page, 'A1')
    await phone.page.evaluate(() => window.ainaSheet?.api.executeCommand('univer.command.paste'))
    await until('the paste', async () => (await cell(phone.page, 'A1')).v !== null)
    await expectTrip(phone.page, 'pasted')
    await phone.context.close()
  })

  await step('正在打字的格子裡貼上：只有文字進到那一格', async () => {
    await newSheet('打字中')
    await copy(page, { ...sampleOf('Excel（Windows）'), text: '北川' })
    await click(page, 'B2')
    await page.keyboard.type('訂位：', { delay: 15 })
    await page.keyboard.press('ControlOrMeta+v')
    await page.waitForTimeout(300)
    await page.keyboard.press('Enter')
    await expectCells(page, { B2: { v: '訂位：北川' }, A1: { v: null }, C2: { v: null } }, 'typed')
    assert((await merges(page)).length === 0, 'nothing merged')
  })

  await step('從一張 Aina 試算表貼到重新整理後的另一張：公式還是公式', async () => {
    await newSheet('來源')
    await type(page, 'A1', '10')
    await type(page, 'A2', '32')
    await type(page, 'A3', '=SUM(A1:A2)')
    await page.evaluate(() => {
      const ws = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet()
      ws?.getRange('A1:A3').setBackground('#cfe2f3')
      ws?.getRange('A1:A3').activate()
    })
    await page.keyboard.press('ControlOrMeta+c')
    await page.waitForTimeout(500)
    await newSheet('目的')
    await click(page, 'C1')
    await page.keyboard.press('ControlOrMeta+v')
    await until('the paste', async () => (await cell(page, 'C1')).v !== null)
    await expectCells(page, { C1: { v: 10, background: BLUE }, C3: { v: 42, formula: '=SUM(C1:C2)' } }, 'pasted')
  })

  await step('惡意的 HTML：不執行、不連線、不影響網頁，文字照樣貼上', async () => {
    await newSheet('惡意')
    const look = () =>
      page.evaluate(() => ({
        hacked: 'hacked' in window,
        // Not Aina's own, which are fetched ahead for other pages in the meantime.
        sheets:
          document.adoptedStyleSheets.length +
          [...document.styleSheets].filter((s) => !s.href?.startsWith(`${location.origin}/assets/`)).length,
        inBody: document.body.childElementCount,
        body: getComputedStyle(document.body).display + getComputedStyle(document.body).backgroundColor,
        host: getComputedStyle(document.querySelector('.sheet-host') ?? document.body).visibility,
      }))
    const before = JSON.stringify(await look())
    await paste(page, hostile(AWAY), 'A1')
    await until('the paste', async () => (await cell(page, 'A1')).v !== null)
    await expectCells(
      page,
      {
        A1: { v: '安全', color: 'rgb(18,52,86)' },
        B1: { v: '連結' },
        C1: { v: '影片' },
      },
      'pasted',
    )
    await page.waitForTimeout(1000)
    const after = JSON.stringify(await look())
    assert(after === before, `the page changed: ${before} → ${after}`)
    assert(heard.length === 0, `it asked the other server for ${heard.join(', ')}`)
    // The same page, looked at from its own server, does ask: the check above can see it.
    await (await ann.context.newPage()).setContent(hostile(AWAY).html)
    await until('requests when it is shown', async () => heard.length > 0)
  })

  await step('兩個人：一邊貼上、一邊改別格都留著；別人插入一列後，照舊位置貼上的被退回', async () => {
    const url = await newSheet('兩人')
    const bob = await open(browser, await ann.context.storageState())
    await bob.page.goto(url)
    await settled(bob.page)
    await Promise.all([paste(page, sampleOf('Excel（Windows）'), 'A1'), type(bob.page, 'F3', '別人寫的')])
    await Promise.all([settled(page), settled(bob.page)])
    for (const [who, p] of [
      ['ann', page],
      ['bob', bob.page],
    ] as const) {
      await until(
        `both on ${who}`,
        async () => (await cell(p, 'F3')).v === '別人寫的' && (await cell(p, 'B3')).v === 18000,
      )
      await expectTrip(p, who)
    }

    // Bob's page does not hear of the row in time.
    await bob.page.route('**/api/actions/projects.versions', (route) => route.abort())
    await page.evaluate(() => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().insertRowBefore(0))
    await settled(page)
    await paste(bob.page, googleCell, 'A7')
    await bob.page.locator('.sheet-lost').waitFor()
    await bob.page.unroute('**/api/actions/projects.versions')
    await settled(bob.page)
    for (const p of [page, bob.page])
      await expectCells(p, { A7: { v: '合計' }, A8: { v: '原本就在' } }, 'after the refusal')
    await bob.context.close()
  })

  await step('2000 列 × 10 欄', async () => {
    await newSheet('很長')
    await page.evaluate(() => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().setRowCount(2100))
    await settled(page)
    await copy(page, longTable(2000))
    await click(page, 'A1')
    const t0 = Date.now()
    await page.keyboard.press('ControlOrMeta+v')
    await until('the paste', async () => (await cell(page, 'A2000')).v !== null, 30000)
    measures.push(`2000×10 從 Excel 貼上到看得到：${Date.now() - t0} ms`)
    await settled(page)
    await expectCells(page, { A2000: { v: '項目 1999' }, B2000: { v: 200000, shows: '200,000' } }, 'pasted')
  })
} finally {
  await browser.close()
  server.proc.kill()
  away.stop(true)
}

console.log(
  `\nsheet paste: ${steps.filter((s) => s.ok).length}/${steps.length} steps, ${consoleErrors.length} console errors`,
)
for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
for (const m of measures) console.log(`  MEASURE ${m}`)
rmSync(dataDir, { recursive: true, force: true })
process.exit(steps.some((s) => !s.ok) || consoleErrors.length ? 1 : 0)
