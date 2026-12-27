/**
 * The spreadsheet in headless Chromium against a real server (with its CSP) and a real MCP client:
 * create a sheet, type values and a formula, format, merge and freeze, insert a row and see the
 * formula follow, reload; an agent reads the range and writes a cell with a reason over MCP and the
 * browser shows the value and the recomputed formula; the change list names the agent and the cell;
 * undo it; two browsers edit different cells and then the same cell; a write by a position someone
 * else moved is refused with an explanation; a restore point, edits, rewind; a phone scrolls and
 * edits. Measures the round trips on the way. Screenshots go to web/out/sheet/, the chosen ones to
 * docs/decisions/assets/sheet-*.png. Exits non-zero on any failed step or console error.
 *
 * The steps run in five tracks at the same time, each with a server and a browser of its own.
 *
 *
 *   bun run --cwd web verify sheet     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-sheet.ts    takes that port and the four after it
 */
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Browser, Page } from 'playwright'
import {
  assert,
  call,
  calm,
  connect,
  createScript,
  dismissToasts,
  tool as outcome,
  signUp,
  startWorkspace,
  takePicture,
  type Viewer,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3950)
const PROJECT = '家庭旅行'
const AGENT = 'Rakazo'

const {
  out: OUT,
  track,
  open: openViewer,
  measured,
  finish,
} = createScript({
  name: 'sheet',
  // Answers the app gets on purpose: a refused write (409 conflict, 400 invalid), or none while a step cuts the connection.
  expected: /Failed to load resource: (the server responded with a status of (400|409)|net::ERR_FAILED)/,
  pictures: {
    'typed-formula': 'sheet-formula',
    formatted: 'sheet-formatted',
    'agent-wrote': 'sheet-agent-write',
    'changes-agent': 'sheet-agent-change',
    'conflict-same-cell': 'sheet-conflict',
    'conflict-moved-row': 'sheet-conflict-moved',
    'mobile-edit': 'sheet-mobile',
    'dark-desktop': 'sheet-dark',
  },
})
const MCP_LOG = join(OUT, 'mcp.log')

async function open(browser: Browser, opts: Parameters<typeof openViewer>[1] = {}): Promise<Viewer> {
  const viewer = await openViewer(browser, {
    screen: opts.mobile ? {} : { viewport: { width: 1280, height: 900 } },
    ...opts,
  })
  viewer.page.setDefaultTimeout(30_000)
  return viewer
}

const shot = (page: Page, name: string) => takePicture(page, join(OUT, `${name}.png`), 300)

async function checkIconsOpaque(page: Page): Promise<string[]> {
  await calm(page, 700)
  return page.evaluate(() => {
    const bad: string[] = []
    const alphaOf = (color: string) => {
      const m = color.match(/rgba?\(([^)]+)\)/)
      if (m?.[1]) {
        const parts = m[1].split(/[ ,/]+/).filter(Boolean)
        return parts.length === 4 ? Number(parts[3]) : 1
      }
      const c = color.match(/color\([^)]*\/\s*([\d.]+)\)/)
      return c?.[1] ? Number(c[1]) : 1
    }
    for (const svg of document.querySelectorAll('svg')) {
      const rect = svg.getBoundingClientRect()
      if (!rect.width || !svg.checkVisibility()) continue
      let el: Element | null = svg
      while (el && el !== document.documentElement) {
        const cs = getComputedStyle(el)
        // Fully transparent means not shown (Univer's closed popups), not a dimmed icon.
        if (Number(cs.opacity) === 0) break
        if (Number(cs.opacity) < 1 && !el.matches('[data-starting-style],[data-ending-style]')) {
          bad.push(`opacity ${cs.opacity} on ${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}`)
          break
        }
        el = el.parentElement
      }
      const color = getComputedStyle(svg).color
      if (alphaOf(color) < 1) bad.push(`translucent icon color ${color} in .${svg.parentElement?.className}`)
    }
    return [...new Set(bad)]
  })
}

/** The notice of an edit that was not saved, with the cell and the value in it. */
async function expectLost(page: Page, a1: string, value: string) {
  const line = page.locator('.sheet-lost dl > div', { hasText: `!${a1}` })
  await line.waitFor({ timeout: 8000 })
  const text = await line.innerText()
  assert(text.includes(value), `${a1} is listed with what was typed: ${text}`)
}

async function dismissLost(page: Page) {
  await page.locator('.sheet-lost').getByRole('button', { name: '知道了' }).click({ timeout: 2000 })
  await page.locator('.sheet-lost').waitFor({ state: 'detached' })
}

async function tool<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const got = await outcome<T>(client, name, args)
  appendFileSync(MCP_LOG, `## callTool ${name} ${JSON.stringify(args)}\n${JSON.stringify(got, null, 2)}\n\n`)
  assert(got.ok, `${name}: ${JSON.stringify(got)}`)
  return got.value
}

/**
 * Waits until the editor on this page takes typing and has sent everything typed so far. The grid shows about
 * 150 ms before Univer's hidden input is there; nobody clicks and types that fast, this script does.
 */
async function settled(page: Page, within = 15_000) {
  await page.waitForFunction(
    () =>
      window.ainaSheet?.settled === true &&
      !document.querySelector('.sheet-overlay') &&
      document.getElementById('__editor___INTERNAL_EDITOR__DOCS_NORMAL') !== null &&
      [...document.querySelectorAll('.sheet-host canvas')].some((c) => c.clientWidth > 200 && c.clientHeight > 200),
    null,
    { timeout: within },
  )
}

/** What the editor on this page shows in a cell: the value (computed for formulas) and the formula. */
async function cell(page: Page, a1: string): Promise<{ v: unknown; f: string | null }> {
  return page.evaluate((ref) => {
    const range = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange(ref)
    return { v: range?.getValue() ?? null, f: range?.getFormula() || null }
  }, a1)
}

/** The page coordinates of a cell's center, from Univer's own layout. */
async function cellPoint(page: Page, a1: string): Promise<{ x: number; y: number }> {
  await page.locator('.sheet-pane').scrollIntoViewIfNeeded()
  return page.evaluate((ref) => {
    const range = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange(ref)
    const canvas = [...document.querySelectorAll('.sheet-host canvas')].sort(
      (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
    )[0]
    if (!range || !canvas) throw new Error('no sheet on the page')
    const c = canvas.getBoundingClientRect()
    const r = range.getCellRect()
    return { x: c.left + r.left + r.width / 2, y: c.top + r.top + r.height / 2 }
  }, a1)
}

/** Clicks a cell and types into it like a person: the text, then Enter. */
async function typeInto(page: Page, a1: string, value: string) {
  const p = await cellPoint(page, a1)
  await page.mouse.click(p.x, p.y)
  await page.waitForTimeout(80)
  await page.keyboard.type(value, { delay: 15 })
  // After 300 ms without a key the sheet lists functions, and Enter then takes the first. Where a slow machine had it
  // list those for half a name, that goes as long after the last key. Counted by the page, which sets that timer.
  if (value.startsWith('=')) await page.evaluate(() => new Promise((done) => setTimeout(done, 400)))
  await page.keyboard.press('Enter')
}

async function waitCell(page: Page, a1: string, want: unknown, timeout = 10000) {
  const start = Date.now()
  let got: unknown
  while (Date.now() - start < timeout) {
    got = (await cell(page, a1)).v
    if (got === want) return Date.now() - start
    await page.waitForTimeout(50)
  }
  throw new Error(`${a1} shows ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)
}

/** A row of steps with a server, a browser and 小安 to itself. `at` is the sheet they are about, once there is one. */
async function desk(port: number) {
  const step = track()
  const { base, setup, browser } = await startWorkspace(port)
  const ann = await open(browser)
  const at = { projectId: '', nodeId: '', url: '' }
  const sheet = () => ({ projectId: at.projectId, nodeId: at.nodeId })
  /** Another tab of 小安, in a browser that knows nothing of the first one's edits but what the server says. */
  const another = async (opts: Parameters<typeof openViewer>[1] = {}) =>
    open(browser, { ...opts, state: await ann.context.storageState() })
  const create = async (title: string) => {
    const { basis } = await call<{ basis: number }>(ann.page, 'projects.get', { projectId: at.projectId })
    const made = { projectId: at.projectId, basis, parentId: null, kind: 'sheet', title }
    at.nodeId = (await call<{ id: string }>(ann.page, 'tree.create_node', made)).id
    at.url = `${base}/p/${at.projectId}/n/${at.nodeId}`
    await ann.page.goto(at.url)
    await settled(ann.page)
  }
  const begin = async () => {
    await signUp(ann.page, setup)
    at.projectId = (await call<{ id: string }>(ann.page, 'projects.create', { name: PROJECT })).id
  }
  /** The sheet as the steps of `byHand` leave it, for those that only go on from there. */
  const filled = async () => {
    await begin()
    await create('旅費')
    await ann.page.evaluate(() => {
      const ws = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet()
      ws?.getRange('A1:B5').setValues([
        ['項目', '金額'],
        ['機票', 18000],
        ['', ''],
        ['住宿', 24000],
        ['合計', '=SUM(B2:B4)'],
      ])
      ws?.getRange('A1:B1').setFontWeight('bold')
      ws?.getRange('A5:B5').setBackground('#FFF2CC')
      ws?.getRange('C1:D1').merge()
      ws?.setFrozenRows(1)
    })
    await settled(ann.page)
    await waitCell(ann.page, 'B5', 42000)
  }
  return { step, base, setup, ann, at, sheet, another, create, begin, filled }
}

/** A sheet filled in by hand, changed by an agent, undone and rewound. */
async function byHand(port: number) {
  const { step, setup, ann, at, sheet, create } = await desk(port)

  await step(ann.page, '小安建立帳號、專案和一張試算表', async () => {
    await signUp(ann.page, setup)
    await ann.page.getByRole('button', { name: '新增專案' }).click()
    const dialog = ann.page.getByRole('dialog', { name: '新增專案' })
    await dialog.getByLabel('專案名稱').fill(PROJECT)
    await dialog.getByRole('button', { name: '建立' }).click()
    await ann.page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
    at.projectId = ann.page.url().split('/p/')[1]?.split('/')[0] ?? ''
    await create('旅費')
  })

  await step(ann.page, '打字輸入值和公式，看到算出的結果', async () => {
    await typeInto(ann.page, 'A1', '項目')
    await typeInto(ann.page, 'B1', '金額')
    await typeInto(ann.page, 'A2', '機票')
    await typeInto(ann.page, 'B2', '18000')
    await typeInto(ann.page, 'A3', '住宿')
    await typeInto(ann.page, 'B3', '24000')
    await typeInto(ann.page, 'A4', '合計')
    await typeInto(ann.page, 'B4', '=SUM(B2:B3)')
    await waitCell(ann.page, 'B4', 42000)
    await settled(ann.page)
    for (const [ref, want] of [
      ['A1', '項目'],
      ['B1', '金額'],
      ['A2', '機票'],
    ] as const) {
      const got = await cell(ann.page, ref)
      assert(got.v === want, `${ref} shows ${JSON.stringify(got.v)}, wanted ${want}`)
    }
    await shot(ann.page, 'typed-formula')
  })

  await step(ann.page, '單格編輯的來回時間', async () => {
    const before = (await call<{ version: number }>(ann.page, 'sheet.version', sheet())).version
    const p = await cellPoint(ann.page, 'C1')
    await ann.page.mouse.click(p.x, p.y)
    await ann.page.waitForTimeout(80)
    await ann.page.keyboard.type('備註', { delay: 15 })
    const t0 = Date.now()
    // Asked for before the key: an edit may be on the server again before the page is asked.
    const sending = ann.page.waitForFunction(() => window.ainaSheet?.settled === false, null, { timeout: 2000 })
    await Promise.all([sending.catch(() => {}), ann.page.keyboard.press('Enter')])
    await settled(ann.page)
    const ms = Date.now() - t0
    const after = (await call<{ version: number }>(ann.page, 'sheet.version', sheet())).version
    assert(after > before, 'the edit reached the server')
    measured.push(`單格編輯：按下 Enter 到伺服器確認 ${ms} ms（含 60 ms 批次等待）`)
  })

  await step(ann.page, '粗體、底色、合併、凍結', async () => {
    const p = await cellPoint(ann.page, 'A1')
    await ann.page.mouse.click(p.x, p.y)
    await ann.page.keyboard.press('ControlOrMeta+b')
    await ann.page.evaluate(() => {
      const ws = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet()
      ws?.getRange('B1').setFontWeight('bold')
      ws?.getRange('A4:B4').setBackground('#FFF2CC')
      ws?.getRange('C1:D1').merge()
      ws?.setFrozenRows(1)
    })
    await settled(ann.page)
    const look = await ann.page.evaluate(() => {
      const ws = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet()
      return {
        bold: ws?.getRange('A1').getCellStyleData()?.bl === 1 ? 'bold' : 'normal',
        merges: ws?.getMergedRanges().map((r) => r.getA1Notation()),
        frozen: ws?.getFrozenRows(),
      }
    })
    assert(look.bold === 'bold', `A1 bold by keyboard: ${JSON.stringify(look)}`)
    assert(look.merges?.includes('C1:D1') && look.frozen === 1, `merge and freeze: ${JSON.stringify(look)}`)
    const bad = await checkIconsOpaque(ann.page)
    assert(bad.length === 0, `icons: ${bad.join('; ')}`)
    await shot(ann.page, 'formatted')
  })

  await step(ann.page, '插入一列，公式的參照跟著移動；記下寫了幾列', async () => {
    const t0 = Date.now()
    await ann.page.evaluate(() => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().insertRowBefore(2))
    await settled(ann.page)
    const ms = Date.now() - t0
    const b5 = await cell(ann.page, 'B5')
    assert(b5.f === '=SUM(B2:B4)' && b5.v === 42000, `B5 after the insert: ${JSON.stringify(b5)}`)
    const changes = (
      await call<{ changes: { action: string; rows: unknown[] }[] }>(ann.page, 'history.read_changes', {
        projectId: at.projectId,
        limit: 1,
      })
    ).changes
    measured.push(`插入一列（小表）：${ms} ms，寫了 ${changes[0]?.rows.length} 列`)
  })

  await step(ann.page, '重新整理後一切都還在', async () => {
    await ann.page.reload()
    await settled(ann.page)
    await waitCell(ann.page, 'B5', 42000)
    const b5 = await cell(ann.page, 'B5')
    assert(b5.f === '=SUM(B2:B4)' && b5.v === 42000, `B5 after reload: ${JSON.stringify(b5)}`)
    const a1 = await cell(ann.page, 'A1')
    assert(a1.v === '項目', `A1 after reload: ${JSON.stringify(a1)}`)
    const look = await ann.page.evaluate(() => {
      const ws = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet()
      return {
        bold: ws?.getRange('A1').getCellStyleData()?.bl === 1 ? 'bold' : 'normal',
        bg: ws?.getRange('A5').getBackground(),
        merges: ws?.getMergedRanges().map((r) => r.getA1Notation()),
        frozen: ws?.getFrozenRows(),
      }
    })
    assert(
      look.bold === 'bold' &&
        look.bg?.toUpperCase() === '#FFF2CC' &&
        look.merges?.includes('C1:D1') &&
        look.frozen === 1,
      `formatting after reload: ${JSON.stringify(look)}`,
    )
  })

  await step(ann.page, 'MCP 客戶端讀同一個範圍，帶理由寫一格；瀏覽器看到新值和重算的公式', async () => {
    const agent = await call<{ id: string }>(ann.page, 'agents.create', { name: AGENT })
    const issued = await call<{ token: string; mcpUrl: string }>(ann.page, 'agents.issue_token', {
      agentId: agent.id,
      name: 'verify',
      expiresAt: null,
    })
    const mcp = await connect(issued.mcpUrl, issued.token)
    const read = await tool<{ basis: number; values: unknown[][] }>(mcp, 'read_sheet', { ...sheet(), range: 'A1:B5' })
    const { values } = read
    assert(values[4]?.[1] === 42000 && values[1]?.[0] === '機票', `read values: ${JSON.stringify(values)}`)
    const t0 = Date.now()
    await tool(mcp, 'edit_sheet', {
      ...sheet(),
      basis: read.basis,
      range: 'B2',
      values: [[20000]],
      reason: '機票漲價，改成兩萬',
    })
    const agentMs = Date.now() - t0
    const t1 = Date.now()
    await waitCell(ann.page, 'B2', 20000, 8000)
    await waitCell(ann.page, 'B5', 44000, 4000)
    measured.push(`AI 夥伴寫一格（含伺服器重算）：${agentMs} ms；瀏覽器在 ${Date.now() - t1} ms 後顯示（輪詢 2 秒）`)
    await settled(ann.page)
    await shot(ann.page, 'agent-wrote')
    await mcp.close()
  })

  await step(ann.page, '修改紀錄寫出是哪個 AI 夥伴改了哪一格，並撤銷它', async () => {
    await ann.page.getByRole('button', { name: '詳細資訊', exact: true }).click()
    await ann.page
      .locator('#node-details')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await ann.page.getByRole('menuitem', { name: '修改紀錄' }).click()
    const entry = ann.page.locator('.change').filter({ hasText: 'B2' }).filter({ hasText: AGENT }).first()
    await entry.waitFor({ timeout: 8000 })
    await entry.getByText('機票漲價，改成兩萬').waitFor()
    await entry.scrollIntoViewIfNeeded()
    await shot(ann.page, 'changes-agent')
    await entry.getByRole('button', { name: /^撤銷：/ }).click()
    await waitCell(ann.page, 'B2', 18000, 8000)
    await waitCell(ann.page, 'B5', 42000, 4000)
    await ann.page.reload()
    await settled(ann.page)
    await ann.page.getByRole('button', { name: '關閉詳細資訊' }).click()
    await dismissToasts(ann.page)
  })

  await step(ann.page, '建立還原點、修改、倒回，內容回來', async () => {
    const before = [await cell(ann.page, 'A2'), await cell(ann.page, 'B2'), await cell(ann.page, 'B5')]
    const { projectId } = at
    const point = await call<{ id: string }>(ann.page, 'timemachine.create_restore_point', {
      projectId,
      name: '改之前',
    })
    await typeInto(ann.page, 'A2', '改掉的機票')
    await ann.page.evaluate(() => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().deleteRows(4, 2))
    await settled(ann.page)
    await waitCell(ann.page, 'A2', '改掉的機票')
    await call(ann.page, 'timemachine.rewind', { projectId, pointId: point.id })
    await waitCell(ann.page, 'A2', before[0]?.v, 8000)
    await waitCell(ann.page, 'B5', before[2]?.v, 4000)
    const after = [await cell(ann.page, 'A2'), await cell(ann.page, 'B2'), await cell(ann.page, 'B5')]
    assert(JSON.stringify(after) === JSON.stringify(before), `back as it was: ${JSON.stringify([before, after])}`)
  })
}

/** Two browsers write to the same sheet. */
async function together(port: number) {
  const { step, ann, at, another, filled } = await desk(port)
  await filled()
  const other = await another()
  await step(other.page, '兩個瀏覽器改不同格都成功', async () => {
    await other.page.goto(at.url)
    await settled(other.page)
    await typeInto(ann.page, 'E2', '安')
    await typeInto(other.page, 'E3', '另一邊')
    await settled(ann.page)
    await settled(other.page)
    assert((await cell(ann.page, 'E2')).v === '安', `typed E2 here: ${JSON.stringify(await cell(ann.page, 'E2'))}`)
    assert((await cell(other.page, 'E3')).v === '另一邊', 'typed E3 there')
    await waitCell(ann.page, 'E3', '另一邊', 8000)
    await waitCell(other.page, 'E2', '安', 8000)
  })

  await step(other.page, '兩個瀏覽器改同一格：後送的看到衝突說明，換成先送的內容', async () => {
    await settled(ann.page)
    await settled(other.page)
    const pa = await cellPoint(ann.page, 'E4')
    const pb = await cellPoint(other.page, 'E4')
    await ann.page.mouse.click(pa.x, pa.y)
    await other.page.mouse.click(pb.x, pb.y)
    await ann.page.waitForTimeout(80)
    await ann.page.keyboard.type('先', { delay: 15 })
    await other.page.keyboard.type('後', { delay: 15 })
    await ann.page.keyboard.press('Enter')
    await settled(ann.page)
    await other.page.keyboard.press('Enter')
    await expectLost(other.page, 'E4', '後')
    await waitCell(other.page, 'E4', '先', 8000)
    await shot(other.page, 'conflict-same-cell')
    // Refusing to name a range brings out a toast, which must leave the buttons free.
    await other.page.evaluate(() => {
      try {
        window.ainaSheet?.api.getActiveWorkbook()?.insertDefinedName('總額', '工作表1!$A$1')
      } catch {
        // Univer throws when a command is cancelled from outside its own menus.
      }
    })
    await other.page.locator('.aina-toast', { hasText: '這裡沒有這個功能' }).waitFor()
    await dismissLost(other.page)
    assert((await other.page.locator('.aina-toast').count()) > 0, 'the toast was still showing')
  })

  await step(other.page, '一邊插入列之後，另一邊照舊位置寫入被退回並說明', async () => {
    await settled(ann.page)
    await settled(other.page)
    const pb = await cellPoint(other.page, 'F3')
    await other.page.mouse.click(pb.x, pb.y)
    await other.page.waitForTimeout(80)
    await other.page.keyboard.type('舊位置', { delay: 15 })
    await ann.page.evaluate(() => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().insertRowBefore(0))
    await settled(ann.page)
    await other.page.keyboard.press('Enter')
    await expectLost(other.page, 'F3', '舊位置')
    await settled(other.page)
    const f = await cell(other.page, 'F3')
    const f4 = await cell(other.page, 'F4')
    assert(f.v !== '舊位置' && f4.v !== '舊位置', `the refused write is gone: ${JSON.stringify([f, f4])}`)
    await waitCell(other.page, 'A3', '機票', 4000)
    await shot(other.page, 'conflict-moved-row')
    await dismissLost(other.page)
  })

  await step(other.page, '別人改了別處，自己連續改同一格都存到；重新載入途中改的格子撞到別人會看得到', async () => {
    await settled(ann.page)
    await settled(other.page)
    // Slow enough that both edits below happen on the old screen.
    await other.page.route('**/api/actions/sheet.load', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      // The step may have stopped slowing loads down meanwhile.
      await route.continue().catch(() => {})
    })
    await typeInto(ann.page, 'H8', '安的')
    await settled(ann.page)
    await typeInto(other.page, 'G8', '第一次')
    await other.page.waitForTimeout(250)
    await typeInto(other.page, 'G8', '第二次')
    await other.page.waitForTimeout(250)
    await typeInto(other.page, 'H8', '沒看到安的')
    await expectLost(other.page, 'H8', '沒看到安的')
    assert(!(await other.page.locator('.sheet-lost').innerText()).includes('第二次'), 'only the collision is lost')
    await other.page.unroute('**/api/actions/sheet.load')
    await waitCell(other.page, 'H8', '安的', 8000)
    await waitCell(ann.page, 'G8', '第二次', 8000)
    assert((await cell(ann.page, 'H8')).v === '安的', 'nothing was overwritten')
    await dismissLost(other.page)
  })
}

/** The connection goes, and she leaves with something still on its way. */
async function cutOff(port: number) {
  const { step, ann, at, another, filled } = await desk(port)
  await filled()
  const other = await another()
  await other.page.goto(at.url)
  await settled(other.page)

  await step(other.page, '斷線時修改留著、不能搬動列欄，連上後全部存到；回應遺失的不會寫兩次', async () => {
    await settled(other.page)
    const writes = '**/api/actions/sheet.*'
    const wrote = async () =>
      (
        await call<{ changes: { action: string; rows: unknown[] }[] }>(ann.page, 'history.read_changes', {
          projectId: at.projectId,
          limit: 200,
        })
      ).changes.filter((c) => c.action === 'sheet.apply').length
    const before = await wrote()
    await other.page.route(writes, (route) => route.abort())
    await typeInto(other.page, 'G9', '斷線一')
    await other.page.locator('.sheet-waiting').waitFor({ timeout: 8000 })
    await other.page.locator('.titlebar').getByText('沒存到').waitFor()
    await typeInto(other.page, 'G10', '斷線二')
    const rowsBefore = await other.page.evaluate(() =>
      window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getMaxRows(),
    )
    await other.page.evaluate(() => {
      try {
        window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().insertRowBefore(0)
      } catch {
        // Univer throws when a command is cancelled from outside its own menus.
      }
    })
    await other.page.getByText('先不要搬動列、欄').first().waitFor()
    const rowsAfter = await other.page.evaluate(() =>
      window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getMaxRows(),
    )
    assert(rowsAfter === rowsBefore, `no row was inserted: ${rowsBefore} → ${rowsAfter}`)
    await shot(other.page, 'offline')
    await other.page.unroute(writes)
    await settled(other.page)
    await waitCell(ann.page, 'G9', '斷線一', 8000)
    await waitCell(ann.page, 'G10', '斷線二', 8000)
    await other.page.locator('.sheet-waiting').waitFor({ state: 'detached' })
    await other.page.locator('.titlebar').getByText('已儲存').waitFor()
    assert((await wrote()) - before <= 2, 'each edit was written once')

    // The server writes it, the answer never arrives.
    let dropped = 0
    await other.page.route('**/api/actions/sheet.apply', async (route) => {
      if (dropped++ > 0) return route.continue()
      await route.fetch()
      await route.abort()
    })
    const count = await wrote()
    await other.page.evaluate(() => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().insertRowBefore(10))
    await settled(other.page)
    await other.page.unroute('**/api/actions/sheet.apply')
    assert(dropped === 2 && (await wrote()) === count + 1, `sent ${dropped} times, written ${(await wrote()) - count}`)
    assert((await other.page.locator('.sheet-lost').count()) === 0, 'and not reported as lost')
    await other.page.evaluate(() => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().deleteRows(10, 1))
    await settled(other.page)
    await dismissToasts(other.page)
  })

  await step(other.page, '打完馬上離開，連還沒按 Enter 的都存到；斷線時關閉頁面會先問', async () => {
    const away = other.page.getByRole('navigation', { name: '側邊欄' }).getByText(PROJECT, { exact: true }).first()
    await typeInto(other.page, 'G11', '馬上離開')
    await away.click()
    await other.page.locator('.sheet-host').waitFor({ state: 'detached' })
    await waitCell(ann.page, 'G11', '馬上離開', 8000)
    await other.page.goBack()
    await settled(other.page)
    await waitCell(other.page, 'G11', '馬上離開')
    const p = await cellPoint(other.page, 'G12')
    await other.page.mouse.click(p.x, p.y)
    await other.page.waitForTimeout(80)
    await other.page.keyboard.type('沒按 Enter', { delay: 15 })
    await away.click()
    await waitCell(ann.page, 'G12', '沒按 Enter', 8000)
    await other.page.goBack()
    await settled(other.page)

    await other.page.route('**/api/actions/sheet.apply', (route) => route.abort())
    await typeInto(other.page, 'G13', '還在路上')
    const asked = other.page.waitForEvent('dialog', { timeout: 8000 })
    await other.page.close({ runBeforeUnload: true })
    const dialog = await asked
    assert(dialog.type() === 'beforeunload', `asked before closing: ${dialog.type()}`)
    await dialog.dismiss()
    await other.page.unroute('**/api/actions/sheet.apply')
    await settled(other.page)
    await waitCell(ann.page, 'G13', '還在路上', 8000)
  })
}

/** What the menus leave out, and the sheet in a window of any size and color. */
async function looks(port: number) {
  const { step, ann, at, another, filled } = await desk(port)
  await filled()

  await step(ann.page, '選單裡沒有保護範圍和表格主題，從別處叫出來也不會做', async () => {
    const shown: string[] = []
    const look = async (where: string) => {
      const words = await ann.page.evaluate(() =>
        [...document.querySelectorAll('body *')]
          .filter((e) => e.childElementCount === 0 && e.checkVisibility())
          .map((e) => e.textContent?.trim() ?? '')
          .filter((t) => /保護|權限|主題|名稱/.test(t)),
      )
      const labels = await ann.page.locator('[aria-label*="保護"], [title*="保護"], [aria-label*="主題"]').count()
      if (words.length || labels) shown.push(`${where}: ${words.join('、')} ${labels}`)
    }
    for (const tab of ['插入', '公式', '資料', '視圖', '開始']) {
      await ann.page.locator('.sheet-host').getByText(tab, { exact: true }).first().click()
      await ann.page.waitForTimeout(300)
      const more = ann.page.locator('.sheet-host button[aria-label="更多"]:visible').last()
      const overflows = await more.isVisible()
      if (overflows) await more.click()
      await ann.page.waitForTimeout(300)
      await shot(ann.page, `ribbon-${tab}`)
      await look(tab)
      if (overflows) await ann.page.keyboard.press('Escape')
    }
    const p = await cellPoint(ann.page, 'C6')
    await ann.page.mouse.click(p.x, p.y, { button: 'right' })
    await ann.page.waitForTimeout(500)
    await shot(ann.page, 'context-menu')
    await look('格子的右鍵選單')
    await ann.page.keyboard.press('Escape')
    await ann.page.locator('[data-u-comp="slide-tab-item"]').first().click({ button: 'right' })
    await ann.page.waitForTimeout(500)
    await look('工作表的右鍵選單')
    await shot(ann.page, 'tab-menu')
    await ann.page.keyboard.press('Escape')
    await ann.page.mouse.click(p.x, p.y)
    assert(shown.length === 0, shown.join('; '))
    const done = await ann.page.evaluate(() => {
      try {
        const book = window.ainaSheet?.api.getActiveWorkbook()
        return (
          book?.insertDefinedName('總額', '工作表1!$A$1') !== undefined && (book?.getDefinedNames().length ?? 0) > 0
        )
      } catch {
        return false
      }
    })
    assert(!done, 'naming a range did nothing')
    await ann.page.getByText('這裡沒有這個功能').first().waitFor()
    await settled(ann.page)
    await dismissToasts(ann.page)
  })

  await step(ann.page, '試算表填滿標題列以下的畫面，開關詳細資訊時跟著縮放', async () => {
    const gaps = () =>
      ann.page.evaluate(() => {
        const box = (s: string) => document.querySelector(s)?.getBoundingClientRect()
        const [paper, bar, host, side] = [box('.main'), box('.titlebar'), box('.sheet-host'), box('.details')]
        const canvas = [...document.querySelectorAll('.sheet-host canvas')].map((c) => c.getBoundingClientRect().right)
        if (!paper || !bar || !host) throw new Error('no sheet on the page')
        const right = side?.left ?? paper.right
        return [host.top - bar.bottom, paper.bottom - host.bottom, host.left - bar.left, right - Math.max(...canvas)]
      })
    const snug = (g: number[]) => g.every((n) => Math.abs(n) <= 1)
    assert(snug(await gaps()), `fills the main area: ${await gaps()}`)
    await ann.page.getByRole('button', { name: '詳細資訊', exact: true }).click()
    await ann.page.waitForTimeout(500)
    assert(snug(await gaps()), `fills what the details leave: ${await gaps()}`)
    await ann.page.getByRole('button', { name: '關閉詳細資訊' }).click()
  })

  await step(ann.page, '深色模式', async () => {
    const dark = await another({ dark: true })
    try {
      await dark.page.goto(at.url)
      await settled(dark.page)
      const bad = await checkIconsOpaque(dark.page)
      assert(bad.length === 0, `icons: ${bad.join('; ')}`)
      await shot(dark.page, 'dark-desktop')
    } finally {
      await dark.context.close()
    }
  })

  await step(ann.page, '手機寬度：捲動並編輯一格', async () => {
    const phone = await another({ mobile: true })
    try {
      const t0 = Date.now()
      await phone.page.goto(at.url)
      await settled(phone.page)
      measured.push(`手機開啟試算表到可編輯：${Date.now() - t0} ms`)
      const host = await phone.page.locator('.sheet-host').boundingBox()
      assert(host, 'the sheet is on the page')
      const x = host.x + host.width / 2
      const y = host.y + host.height / 2
      await phone.page.mouse.move(x, y)
      await phone.page.mouse.wheel(0, 600)
      await phone.page.waitForTimeout(400)
      const scrolled = await phone.page.evaluate(
        () => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getScrollState().sheetViewStartRow ?? 0,
      )
      assert(scrolled > 0, `scrolled down: start row ${scrolled}`)
      await phone.page.evaluate(() => window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().scrollToCell(0, 0))
      await phone.page.waitForTimeout(300)
      const p = await cellPoint(phone.page, 'A8')
      await phone.page.mouse.click(p.x, p.y)
      await phone.page.mouse.dblclick(p.x, p.y)
      await phone.page.waitForTimeout(200)
      await phone.page.keyboard.type('手機', { delay: 20 })
      await phone.page.keyboard.press('Enter')
      await settled(phone.page)
      await waitCell(ann.page, 'A8', '手機', 8000)
      const bad = await checkIconsOpaque(phone.page)
      assert(bad.length === 0, `icons: ${bad.join('; ')}`)
      await shot(phone.page, 'mobile-edit')
    } finally {
      await phone.context.close()
    }
  })

  await step(ann.page, '視窗拉窄換成手機的工具列，拉寬換回來，剛打的字還在', async () => {
    const other = await another()
    try {
      await other.page.goto(at.url)
      await settled(other.page)
      const touch = other.page.locator('.sheet-host [data-u-comp="mobile-compact-top-bar"]')
      assert((await touch.count()) === 0, 'the touch workbench on a wide screen')
      await typeInto(other.page, 'A9', '拉窗')
      await other.page.setViewportSize({ width: 600, height: 900 })
      await touch.waitFor()
      await settled(other.page)
      await waitCell(other.page, 'A9', '拉窗')
      await other.page.setViewportSize({ width: 1280, height: 900 })
      await touch.waitFor({ state: 'detached' })
      await settled(other.page)
      await waitCell(other.page, 'A9', '拉窗')
    } finally {
      await other.context.close()
    }
  })
}

/** Sheets of their own: one that gets its name slowly, and a large one. */
async function newSheets(port: number) {
  const { step, base, ann, at, another, create, begin } = await desk(port)
  await begin()

  await step(ann.page, '慢慢打新試算表的名稱不會被載入打斷，打完就能填格子', async () => {
    const other = await another()
    try {
      await other.page.goto(`${base}/p/${at.projectId}`)
      await other.page
        .getByRole('main')
        .getByRole('button', { name: /^在「.*」裡面新增$/ })
        .click()
      await other.page.getByRole('menuitem', { name: '試算表', exact: true }).click()
      const name = other.page.getByRole('main').getByRole('textbox', { name: '名稱' })
      await name.waitFor()
      await other.page.waitForTimeout(2000)
      await other.page.keyboard.type('慢慢取名')
      await other.page.keyboard.press('Enter')
      await other.page.getByRole('heading', { name: '慢慢取名', level: 1 }).waitFor()
      await settled(other.page)
      await typeInto(other.page, 'A1', 'hello')
      await settled(other.page)
      await waitCell(other.page, 'A1', 'hello')
    } finally {
      await other.context.close()
    }
  })

  await step(ann.page, '5000×20 的試算表載入', async () => {
    const rows = Array.from({ length: 5000 }, (_, r) => [
      `item-${r}`,
      ...Array.from({ length: 18 }, (_, c) => r * 100 + c),
      `=SUM(B${r + 1}:S${r + 1})`,
    ])
    await create('大表')
    await ann.page.evaluate((data) => {
      const ws = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet()
      ws?.setRowCount(5010)
      ws?.getRange(0, 0, 5000, 20).setValues(data)
    }, rows)
    // A hundred thousand cells in one go, which a server beside others takes its time for.
    await settled(ann.page, 60_000)
    const t0 = Date.now()
    await ann.page.reload()
    await settled(ann.page)
    await waitCell(ann.page, 'T5000', rows.length ? 4999 * 100 * 18 + 153 : 0, 20000)
    measured.push(`5000×20 重新整理到畫面可用、公式算完：${Date.now() - t0} ms`)
  })
}

await Promise.all([byHand, together, cutOff, looks, newSheets].map((run, i) => run(PORT + i)))
finish()
