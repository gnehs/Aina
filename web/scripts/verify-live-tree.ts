/**
 * What an AI partner does in a project while 小安 has it open: the sidebar and the page follow by themselves,
 * and what she is in the middle of goes on. Says how long a change takes to show and what an idle page asks.
 *
 * Each part of it has a server and a browser of its own, on VERIFY_PORT and the three after it, at the same time.
 *
 * Screenshots go to web/out/live-tree/. Exits non-zero on any failed step or console error.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-live-tree.ts    when the default port is taken
 */
import type { Request } from 'playwright'
import { assert, call, connect, createScript, must, signUp, startWorkspace, tool } from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3989)
const PROJECT = '京都旅行'
/** Long enough for the page to have asked at least twice. */
const TWO_LOOKS = 4500
/** How often the page looks (web/src/state/workspace.ts). */
const LOOK_MS = 2000

const { track, open, shot, measured, finish } = createScript({
  name: 'live-tree',
  // Saving is cut off on purpose in the step about unsaved text.
  expected: /ERR_FAILED|status of 404/,
  pictures: {},
})

/** 小安 with a project that has 行程, 住宿 and 花費 in it, and an AI partner in the same one. */
async function desk(port: number) {
  const step = track()
  const { base, setup, browser } = await startWorkspace(port, { env: { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' } })
  const { page } = await open(browser)
  const sidebar = page.getByRole('navigation', { name: '側邊欄' })
  const rowOf = (title: string) => sidebar.getByRole('treeitem', { name: title, exact: true })
  const order = () =>
    sidebar.getByRole('treeitem').evaluateAll((rows) => rows.map((r) => r.getAttribute('aria-label') ?? ''))

  await signUp(page, setup)
  const { id: projectId } = await call<{ id: string }>(page, 'projects.create', { name: PROJECT })
  const { id: agentId } = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })
  const issue = { agentId, name: null, expiresAt: null }
  const { token } = await call<{ token: string }>(page, 'agents.issue_token', issue)
  const mcp = await connect(`${base}/mcp`, token)
  const agent = async (name: string, args: object = {}) => {
    const { basis } = must(await tool<{ basis: number }>(mcp, 'get_project', { projectId }))
    return must(await tool<{ id: string }>(mcp, name, { projectId, basis, reason: '準備行程', ...args })).id
  }
  const adds = (title: string, parentId: string | null = null) => agent('create_node', { parentId, kind: 'doc', title })
  // A project's name is not part of its tree, so this write takes no `basis`.
  const renames = async (name: string) => {
    must(await tool(mcp, 'rename_project', { projectId, name, reason: '準備行程' }))
  }
  const ids: Record<string, string> = {}
  for (const title of ['行程', '住宿', '花費']) ids[title] = await adds(title)
  const home = async () => {
    await page.goto(`${base}/p/${projectId}`)
    await rowOf('花費').waitFor()
  }
  return { step, base, page, sidebar, rowOf, order, projectId, agent, adds, renames, ids, home }
}

async function appears(port: number) {
  const { step, base, page, rowOf, projectId, adds, renames, ids, home } = await desk(port)
  await step(page, '小安打開專案，AI 夥伴用 token 連上', home)

  await step(page, 'AI 夥伴新增的文件自己出現在側邊欄和首頁，不用重新整理', async () => {
    ids['景點 1'] = await adds('景點 1', ids.行程)
    const from = performance.now()
    await rowOf('行程').locator('.tree-chevron[data-expanded], .tree-chevron:not([data-leaf])').waitFor()
    const took = [performance.now() - from]
    await rowOf('行程').locator('.tree-chevron').click()
    await rowOf('景點 1').waitFor({ timeout: 5000 })
    // Each is timed by itself, and they come at every part of the two seconds between looks.
    const shown: Promise<number>[] = []
    for (let i = 2; i <= 8; i++) {
      const title = `景點 ${i}`
      ids[title] = await adds(title, ids.行程)
      const from = performance.now()
      const row = rowOf(title).waitFor({ timeout: 5000 })
      shown.push(
        row.then(
          () => performance.now() - from,
          () => Infinity,
        ),
      )
      await page.waitForTimeout(650)
    }
    took.push(...(await Promise.all(shown)))
    ids.交通 = await adds('交通')
    await page.getByRole('main').getByRole('link', { name: /交通/ }).waitFor({ timeout: 5000 })
    const sorted = took.map(Math.round).sort((a, b) => a - b)
    measured.push(`agent's write answered → row on the screen, ms: ${sorted.join(', ')}`)
    assert((sorted.at(-1) ?? Infinity) < 3000, `at the latest after ${sorted.at(-1)} ms`)
    await shot(page, 'appeared')
  })

  await step(page, 'AI 夥伴替已啟用的專案改名：側邊欄自己換上新名字', async () => {
    await renames('京都和奈良')
    await rowOf('京都和奈良').waitFor({ timeout: 5000 })
    assert((await rowOf(PROJECT).count()) === 0, 'the old name is gone')
    await call(page, 'projects.set_icon', { projectId, icon: 'suitcase' })
    // The project's own page is where its menu is.
    await page.goto(`${base}/p/${projectId}`)
    await page
      .locator('.titlebar')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await page.getByRole('menuitem', { name: '修改紀錄' }).click()
    const record = page.getByRole('dialog', { name: /^修改紀錄/ })
    const line = record.locator('.change').filter({ hasText: `把專案「${PROJECT}」改名為「京都和奈良」` })
    await line.getByText(/Rakazo/).waitFor()
    await line.getByText(/準備行程/).waitFor()
    await record.locator('.change').filter({ hasText: '換了專案圖示' }).getByRole('img', { name: 'suitcase' }).waitFor()
    await shot(page, 'renamed-in-record')
  })
}

async function idle(port: number) {
  const { step, page, home } = await desk(port)
  await page.clock.install()
  await home()

  await step(page, '沒有改變時只問一個很小的請求', async () => {
    const asked = new Map<string, { times: number; sent: number; received: number }>()
    const sizes: Promise<void>[] = []
    const count = (r: Request) => {
      const name = new URL(r.url()).pathname.split('/api/actions/')[1]
      if (!name) return
      sizes.push(
        r.sizes().then((s) => {
          const seen = asked.get(name) ?? { times: 0, sent: 0, received: 0 }
          asked.set(name, {
            times: seen.times + 1,
            sent: seen.sent + s.requestBodySize,
            received: seen.received + s.responseBodySize,
          })
        }),
      )
    }
    // A minute of the page's own clock. It goes on once a look has been answered, as it would have been by then.
    const idles = async (ms: number) => {
      for (let passed = 0; passed < ms; passed += LOOK_MS) {
        const looked = page.waitForResponse('**/api/actions/projects.versions')
        await page.clock.runFor(LOOK_MS)
        await (await looked).finished()
        await Promise.all(sizes)
      }
    }
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
    await idles(2 * LOOK_MS)
    page.on('request', count)
    await idles(60_000)
    page.off('request', count)
    await Promise.all(sizes)
    for (const [name, s] of asked)
      measured.push(
        `idle, ${name}: ${s.times} a minute, body ${Math.round(s.sent / s.times)} B up, ${Math.round(s.received / s.times)} B down`,
      )
    assert(asked.has('projects.versions'), 'it looks')
    assert(!asked.has('projects.get') && !asked.has('projects.list'), 'nothing is read again')
  })
}

/** What she holds or has the focus on in the sidebar while the partner writes. */
async function inTheSidebar(port: number) {
  const { step, page, sidebar, rowOf, order, agent, adds, ids, home } = await desk(port)
  const focusedRow = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null)
  await adds('交通')
  await adds('景點', ids.行程)
  await home()
  await rowOf('行程').locator('.tree-chevron').click()
  await rowOf('景點').waitFor()

  await step(page, '改名到一半，AI 夥伴搬動了附近的東西：打的字、游標和位置都不變', async () => {
    await rowOf('住宿').focus()
    await page.keyboard.press('F2')
    const box = sidebar.getByRole('textbox', { name: '名稱' })
    await box.fill('住宿和')
    const at = await box.boundingBox()
    await agent('move_node', { nodeId: ids.花費, parentId: null, afterId: null })
    await adds('備忘')
    await page.waitForTimeout(TWO_LOOKS)
    assert((await box.inputValue()) === '住宿和', 'what was typed is there')
    assert(await box.evaluate((e) => e === document.activeElement), 'the name box has the focus')
    assert(JSON.stringify(await box.boundingBox()) === JSON.stringify(at), 'it did not move')
    await page.keyboard.type('早餐')
    await page.keyboard.press('Enter')
    await rowOf('住宿和早餐').waitFor()
    await rowOf('備忘').waitFor()
    const now = await order()
    assert(now.indexOf('花費') < now.indexOf('行程'), `the move shows: ${now.join()}`)
  })

  await step(page, '拖到一半，AI 夥伴加了東西：拖的那列不會掉，放開後兩邊都在', async () => {
    const from = await rowOf('交通').boundingBox()
    const to = await rowOf('花費').boundingBox()
    assert(from && to, 'rows have boxes')
    const x = from.x + 60
    await page.mouse.move(x, from.y + from.height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(x, from.y + from.height / 2 + ((to.y - from.y - 4) * i) / 12)
      await page.waitForTimeout(16)
    }
    await adds('拖拉時加的')
    await page.waitForTimeout(TWO_LOOKS)
    assert((await sidebar.locator('[role="treeitem"][data-moving]').count()) > 0, 'still being dragged')
    await page.mouse.up()
    await rowOf('拖拉時加的').waitFor()
    const now = await order()
    assert(now.indexOf('交通') < now.indexOf('花費'), `dropped where it was let go: ${now.join()}`)
  })

  await step(page, '展開、捲動位置和鍵盤焦點都留著；有焦點的那列被刪除時，焦點到旁邊', async () => {
    for (let i = 1; i <= 25; i++) ids[`清單 ${i}`] = await adds(`清單 ${i}`)
    await rowOf('清單 25').waitFor()
    await rowOf('清單 20').focus()
    // Far enough down that what is added comes in above what can be seen.
    await sidebar.locator('.sidebar-scroll').evaluate((e) => e.scrollTo(0, e.scrollHeight))
    const top = async () => Math.round((await rowOf('清單 20').boundingBox())?.y ?? -1)
    const before = await top()
    await adds('最上面加的', ids.行程)
    await rowOf('最上面加的').waitFor({ state: 'attached' })
    assert((await focusedRow()) === '清單 20', `focus stays, not on ${await focusedRow()}`)
    assert(Math.abs((await top()) - before) <= 1, `the row looked at stays: ${before} → ${await top()}`)
    assert((await rowOf('行程').getAttribute('aria-expanded')) === 'true', 'the branch stays open')
    await agent('delete_node', { nodeId: ids['清單 20'] })
    await rowOf('清單 20').waitFor({ state: 'detached' })
    await page.waitForTimeout(100)
    assert((await focusedRow()) === '清單 21', `focus goes to the next row, not ${await focusedRow()}`)
  })
}

async function inTheDocument(port: number) {
  const { step, page, rowOf, agent, adds, ids, home } = await desk(port)
  await adds('備忘')
  await home()

  await step(page, '正在寫的文件被改名、搬走：標題和麵包屑跟著變，字繼續打', async () => {
    await rowOf('備忘').click()
    const editor = page.locator('.bn-editor[contenteditable="true"]')
    await editor.click()
    await page.keyboard.type('先寫一半')
    const nodeId = new URL(page.url()).pathname.split('/n/')[1]
    await agent('rename_node', { nodeId, title: '備忘錄' })
    await agent('move_node', { nodeId, parentId: ids.行程, afterId: null })
    await page.getByRole('heading', { name: '備忘錄', level: 1 }).waitFor()
    await page.getByRole('navigation', { name: '所在位置' }).getByRole('link', { name: '行程' }).waitFor()
    await page.keyboard.type('，再寫一半')
    assert((await editor.innerText()).includes('先寫一半，再寫一半'), 'typed in one go')
  })

  await step(page, '正在寫的文件被刪除：回到上一層，還沒存的字留在畫面上', async () => {
    await page.waitForTimeout(1500)
    const nodeId = new URL(page.url()).pathname.split('/n/')[1]
    await page.route('**/api/actions/doc.put_blocks', (r) => r.abort())
    await page.keyboard.type('，這句還沒存')
    await agent('delete_node', { nodeId })
    await page.getByRole('heading', { name: '行程', level: 1 }).waitFor()
    await page.unroute('**/api/actions/doc.put_blocks')
    const kept = page.locator('.stranded')
    await kept.waitFor({ timeout: 20_000 })
    assert((await kept.getByRole('textbox').inputValue()).includes('這句還沒存'), 'the unsaved text is there to copy')
    await shot(page, 'unsaved-kept')
  })
}

await Promise.all([appears(PORT), idle(PORT + 1), inTheSidebar(PORT + 2), inTheDocument(PORT + 3)])
finish()
