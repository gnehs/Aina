/**
 * The sidebar of a wide screen can be put away, and the project's name in the title bar opens its list under
 * itself (docs/decisions/15-10). What only a browser can say: the content takes its full width in one step,
 * what fills it (sheet, timeline, terminal, the browser's picture) follows, Ctrl+\ goes where the focus is,
 * and nothing done inside the panel closes it early.
 *
 * Screenshots go to web/out/sidebar/, the chosen ones to docs/decisions/assets/sidebar-after*.png.
 *
 *   VERIFY_PORT=9750 bun scripts/verify-sidebar.ts    after a build
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  must,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
  tool,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 47
const BASE = `http://localhost:${PORT}`
const macos = process.platform === 'darwin'

/** A page that tells its server every key it is given. */
const got: string[] = []
const site = Bun.serve({
  port: 0,
  fetch: (request) => {
    const key = new URL(request.url).searchParams.get('key')
    if (key) got.push(key)
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>keys</title><body style="margin:0;font:20px sans-serif">
<p>按鍵測試頁</p><script>addEventListener('keydown', (e) => {
  if (e.key !== 'Control' && e.key !== 'Meta') fetch('/?key=' + (e.ctrlKey ? 'ctrl-' : '') + (e.metaKey ? 'meta-' : '') + e.code)
})</script>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    )
  },
})

const { step, open, shot, measured, finish } = createScript({
  name: 'sidebar',
  expected: /status of (401|403|404|422)/,
  pictures: {
    away: 'sidebar-after',
    panel: 'sidebar-after-panel',
    'panel-dark': 'sidebar-after-panel-dark',
    'long-path': 'sidebar-after-long-path',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-sidebar-'))
const server = startServer(join(work, 'data'), PORT, {
  AINA_BROWSER_ALLOW_PRIVATE: `localhost:${site.port}`,
  ...(macos ? { AINA_TERMINAL: 'macos' } : {}),
})
const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
const ann = await open(browser)
const { page, context } = ann
// Whether the sidebar was ever on the screen, from the first thing the page draws.
await context.addInitScript(() => {
  const watch = new MutationObserver(() => {
    const split = document.querySelector('.split')
    if (!split || split.hasAttribute('data-away')) return
    watch.disconnect()
    document.documentElement.dataset.sawSidebar = 'yes'
  })
  watch.observe(document, { subtree: true, childList: true, attributes: true })
})

const nodes: Record<string, string> = {}
let projectId = ''
const name = '京都旅行'
const at = (id: string) => `${BASE}/p/${projectId}/n/${id}`

const split = page.locator('.split')
const side = page.locator('.split-sidebar')
const hide = page.getByRole('button', { name: '收起側邊欄' })
const show = page.getByRole('button', { name: '展開側邊欄' })
const switcher = page.locator('.crumb-switch')
const panel = page.locator('.aina-popover.switcher')
const row = (key: string) => panel.locator(`[data-row-key="${key}"]`)
const nodeRow = (id: string) => row(`n:${id}`)

async function until(what: string, ok: () => Promise<boolean> | boolean, ms = 6000) {
  const end = Date.now() + ms
  while (!(await ok())) {
    assert(Date.now() < end, `never: ${what}`)
    await page.waitForTimeout(40)
  }
}
const isAway = async () => (await split.getAttribute('data-away')) !== null
const focusIs = (selector: string) => page.evaluate((s) => !!document.activeElement?.matches(s), selector)
const widthOf = (selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((e) => Math.round(e.getBoundingClientRect().width))
async function openPanel() {
  await switcher.click()
  await panel.waitFor()
}
async function panelStays(what: string) {
  await page.waitForTimeout(150)
  assert(await panel.isVisible(), `the panel closed: ${what}`)
}
async function closed() {
  await panel.waitFor({ state: 'detached' })
}
const create = async (kind: string, title: string, parentId: string | null = null) => {
  const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
  return (await call<{ id: string }>(page, 'tree.create_node', { projectId, basis, parentId, kind, title })).id
}

await step(page, '一個專案，五種頁面', async () => {
  await page.goto(await setupLink(server))
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(page)
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
  projectId = (await call<{ id: string }>(page, 'projects.create', { name })).id
  await call(page, 'projects.create', { name: '新家裝潢' })
  nodes.doc = await create('doc', '行程')
  nodes.sheet = await create('sheet', '預算')
  nodes.database = await create('database', '訂位')
  nodes.child = await create('doc', '第一天', nodes.doc)
  nodes.browser = await create('browser', '瀏覽器')
  if (macos) nodes.terminal = await create('terminal', '終端機')
  await page.goto(at(nodes.doc))
  await page.getByRole('heading', { level: 1, name: '行程' }).waitFor()
})

await step(page, '收起和展開：按鈕、焦點、寬度，重新整理後不閃出側邊欄', async () => {
  await page.locator('.split-handle').focus()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
  const own = await widthOf('.split-sidebar')
  assert(own > 256, `the handle widened it: ${own}`)
  const narrow = await widthOf('#main')
  await hide.click()
  await until('the focus is on the button that brings it back', () => focusIs('.sidebar-show'))
  await side.waitFor({ state: 'hidden' })
  const wide = await widthOf('#main')
  assert(wide >= narrow + own - 10, `the content took the room: ${narrow} + ${own} -> ${wide}`)
  await until('the list left the page', async () => (await side.locator('.sidebar').count()) === 0)
  await page.reload()
  await switcher.waitFor()
  assert(!(await page.locator('html').getAttribute('data-saw-sidebar')), 'the sidebar flashed before going away')
  await shot(page, 'away')
  await show.click()
  await until('the focus is on the button that puts it away', () => focusIs('.sidebar-hide'))
  assert((await widthOf('.split-sidebar')) === own, `its width was kept: ${await widthOf('.split-sidebar')} != ${own}`)
  measured.push(`content ${narrow}px beside the sidebar, ${wide}px with it away`)
})

await step(page, '內容只重排一次；側邊欄自己滑動；減少動態時不動', async () => {
  const watch = () =>
    page.evaluate(() => {
      const main = document.querySelector('#main') as HTMLElement
      const seen: number[] = []
      const sizes = new ResizeObserver(([e]) => seen.push(Math.round(e?.contentRect.width ?? 0)))
      sizes.observe(main)
      Object.assign(window, { seen, sizes })
    })
  const read = () => page.evaluate(() => (window as unknown as { seen: number[] }).seen.slice())
  for (const button of [hide, show]) {
    await watch()
    await page.waitForTimeout(100)
    await button.click()
    const sliding = await side.evaluate((e) => e.getAnimations().map((a) => (a as CSSTransition).transitionProperty))
    assert(sliding.includes('translate'), `it slides: ${sliding}`)
    await page.waitForTimeout(400)
    const widths = await read()
    // The first is the observer saying where it starts.
    assert(widths.length === 2, `the content was laid out ${widths.length - 1} times: ${widths}`)
    measured.push(`one press: content ${widths.join(' -> ')}px`)
    await page.evaluate(() => (window as unknown as { sizes: ResizeObserver }).sizes.disconnect())
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await hide.click()
  // The app's own rule leaves a millisecond of every transition.
  const longest = await side.evaluate((e) =>
    Math.max(0, ...e.getAnimations().map((a) => Number(a.effect?.getTiming().duration))),
  )
  assert(longest <= 1, `nothing moves with reduced motion: ${longest}ms`)
  await show.click()
  await page.emulateMedia({ reducedMotion: null })
})

await step(page, '⌘\\ 和 Ctrl+\\ 收起和展開，打字中的文件也一樣；⌘K 照常', async () => {
  await page.locator('.bn-editor').first().click()
  for (const key of ['Meta+Backslash', 'Control+Backslash']) {
    await page.keyboard.press(key)
    await until(`${key} puts it away`, isAway)
    await page.keyboard.press(key)
    await until(`${key} brings it back`, async () => !(await isAway()))
  }
  assert(!(await page.locator('.bn-editor').first().innerText()).includes('\\'), 'no backslash was typed')
  await page.keyboard.press('Control+Backslash')
  await page.keyboard.press('Meta+k')
  await page.getByRole('dialog').getByRole('combobox').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
})

await step(page, '面板：打開停在目前頁面並展開上層，方向鍵走樹，Esc 回到按鈕', async () => {
  await page.goto(at(nodes.child ?? ''))
  await switcher.waitFor()
  assert((await switcher.getAttribute('aria-expanded')) === 'false', 'says it is closed')
  assert((await switcher.getAttribute('aria-label')) === `${name}，切換專案和頁面`, 'its name')
  await switcher.focus()
  await page.keyboard.press('Enter')
  await panel.waitFor()
  assert((await switcher.getAttribute('aria-expanded')) === 'true', 'says it is open')
  await until('the focus is on the page being shown', () => focusIs(`[data-row-key="n:${nodes.child}"][data-current]`))
  await shot(page, 'panel')
  await page.keyboard.press('ArrowUp')
  assert(await focusIs(`[data-row-key="n:${nodes.doc}"]`), 'up goes to the parent row')
  await page.keyboard.press('ArrowLeft')
  await nodeRow(nodes.child ?? '').waitFor({ state: 'detached' })
  await page.keyboard.press('ArrowRight')
  await nodeRow(nodes.child ?? '').waitFor()
  await panelStays('folding and unfolding')
  await page.keyboard.press('Escape')
  await closed()
  await until('the focus is back on the button', () => focusIs('.crumb-switch'))
})

await step(page, '面板：右鍵、改名（選字的 Enter、Esc）、換圖示、新增、拖曳都不會關掉它', async () => {
  await openPanel()
  await nodeRow(nodes.doc ?? '').click({ button: 'right' })
  await page.getByRole('menu').first().waitFor()
  await panelStays('the row menu opened')
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await panelStays('the row menu closed')

  await nodeRow(nodes.sheet ?? '').focus()
  await page.keyboard.press('F2')
  const field = panel.getByRole('textbox')
  await field.waitFor()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'ㄐㄧㄚ', selectionStart: 3, selectionEnd: 3 })
  await page.keyboard.press('Enter')
  await panelStays('Enter while composing')
  assert(await field.isVisible(), 'still naming')
  await cdp.send('Input.insertText', { text: '家' })
  await field.fill('旅費')
  await page.keyboard.press('Enter')
  await nodeRow(nodes.sheet ?? '')
    .getByText('旅費')
    .waitFor()
  await panelStays('renamed')
  await nodeRow(nodes.sheet ?? '').focus()
  await page.keyboard.press('F2')
  await field.fill('不要這個')
  await page.keyboard.press('Escape')
  await field.waitFor({ state: 'detached' })
  await panelStays('Escape out of a name')

  await nodeRow(nodes.sheet ?? '').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '換圖示' }).click()
  const picker = page.getByRole('dialog', { name: '選擇圖示' })
  await picker.getByRole('searchbox').fill('行李')
  await picker.getByRole('option', { name: 'suitcase', exact: true }).click()
  await picker.waitFor({ state: 'hidden' })
  await nodeRow(nodes.sheet ?? '')
    .locator('svg[data-icon="suitcase"]')
    .waitFor()
  await panelStays('picked an icon')

  await nodeRow(nodes.database ?? '').hover()
  await nodeRow(nodes.database ?? '')
    .getByLabel('在「訂位」裡面新增')
    .click()
  await panelStays('the add menu')
  await page.getByRole('menuitem', { name: '文件', exact: true }).click()
  await field.waitFor()
  await panelStays('added a page')
  await field.fill('訂房')
  // Enter after a new doc's name goes on into the doc, so the panel is done with.
  await page.keyboard.press('Enter')
  await closed()
  await until('the caret is in the doc', () => focusIs('.bn-editor, .bn-editor *'))
  await openPanel()
  await panel.getByRole('treeitem', { name: '訂房' }).waitFor()

  const order = () =>
    panel
      .locator('[role="treeitem"][aria-level="2"]')
      .evaluateAll((all) => all.map((e) => e.getAttribute('data-row-key')))
  const before = await order()
  const from = await nodeRow(nodes.database ?? '').boundingBox()
  const to = await nodeRow(nodes.sheet ?? '').boundingBox()
  assert(from && to, 'rows to drag')
  await page.mouse.move(from.x + 60, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + 60, to.y + 4, { steps: 8 })
  await page.mouse.up()
  await until('the order changed', async () => (await order()).join() !== before.join())
  await panelStays('dragged')
})

await step(page, '面板：帳號、設定、新專案、分享、已封存都在；選了頁面就切過去並關閉', async () => {
  await dismissToasts(page)
  if (!(await panel.isVisible())) await openPanel()
  await panel.getByRole('button', { name: '帳號選單：小安' }).click()
  await page.getByRole('menuitem', { name: '設定' }).waitFor()
  await panelStays('the account menu')
  await page.getByRole('menuitem', { name: '設定' }).click()
  await closed()
  await page.getByRole('dialog', { name: '設定' }).waitFor()
  await page.goBack()
  await page.getByRole('dialog', { name: '設定' }).waitFor({ state: 'detached' })

  await openPanel()
  await panel.getByRole('button', { name: '新增專案' }).click()
  await closed()
  await page.getByRole('dialog', { name: '新增專案' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  await openPanel()
  await row(`p:${projectId}`).focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: '成員與分享…' }).click()
  await closed()
  const share = page.getByRole('dialog', { name: '成員與分享', exact: true })
  await share.getByRole('list', { name: '成員' }).waitFor()
  await page.keyboard.press('Escape')
  await share.waitFor({ state: 'detached' })
  await until('the focus is back on the button', () => focusIs('.crumb-switch'))

  const other = await call<{ id: string }>(page, 'projects.create', { name: '舊的專案' })
  await call(page, 'projects.retire', { projectId: other.id })
  await openPanel()
  await panel.getByText('已封存').waitFor()
  await nodeRow(nodes.sheet ?? '').click()
  await closed()
  await page.waitForURL(at(nodes.sheet ?? ''))
})

const resizes = async (what: string, selector: string, kind: string) => {
  await page.goto(at(nodes[kind] ?? ''))
  await page.locator(selector).first().waitFor()
  if (await isAway()) await page.keyboard.press('Meta+Backslash')
  await page.waitForTimeout(600)
  const beside = await widthOf(selector)
  const main = await widthOf('#main')
  await page.keyboard.press('Meta+Backslash')
  const gained = (await widthOf('#main')) - main
  await until(`${what} follows`, async () => Math.abs((await widthOf(selector)) - beside - gained) <= 24)
  const full = await widthOf(selector)
  measured.push(`${what}: ${beside} -> ${full}px`)
  await page.keyboard.press('Meta+Backslash')
  await until(`${what} goes back`, async () => Math.abs((await widthOf(selector)) - beside) <= 2)
}

await step(page, '試算表和資料庫時間軸跟著寬度', async () => {
  await resizes('試算表', '.main-scroll canvas', 'sheet')
  await page.goto(at(nodes.database ?? ''))
  const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
  await call(page, 'database.change_schema', {
    projectId,
    nodeId: nodes.database,
    basis,
    ops: [{ op: 'add', name: '出發日', type: 'date' }],
  })
  await page.getByRole('button', { name: /^版面：/ }).click()
  await page.getByRole('menuitem', { name: '新增版面' }).click()
  await page.getByRole('menuitem', { name: '時間軸', exact: true }).click()
  await page.locator('.db-timeline').waitFor()
  await resizes('資料庫時間軸', '.db-timeline', 'database')
})

if (macos) {
  await step(page, '終端機：尺寸正確；Ctrl+\\ 送進終端機，⌘\\ 收起側邊欄', async () => {
    await page.goto(at(nodes.terminal ?? ''))
    await page.locator('.terminal-pane, .terminal-screen, .main-scroll h2').first().waitFor()
    await page.getByRole('button', { name: /shell/i }).first().click()
    const rows = page.locator('.xterm-rows')
    const sees = (what: RegExp) => until(`${what} on the terminal`, async () => what.test(await rows.innerText()))
    await page.locator('.xterm-helper-textarea').focus()
    await page.keyboard.type('echo he""llo')
    await page.keyboard.press('Enter')
    await sees(/hello/)
    await page.keyboard.type('cat')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(300)
    const was = await isAway()
    await page.keyboard.press('Control+Backslash')
    // SIGQUIT ends `cat`, and the shell says so.
    await sees(/Quit/)
    assert((await isAway()) === was, 'Ctrl+\\ moved the sidebar')
    // Each answer has a word of its own, or the one already on the screen would be read again.
    const cols = async (word: string) => {
      await page.locator('.xterm-helper-textarea').focus()
      await page.keyboard.type(`clear; echo ${word}=$(tput cols)`)
      await page.keyboard.press('Enter')
      let found = 0
      await until('the width is said', async () => {
        found = Number((await rows.innerText()).match(new RegExp(`${word}=(\\d+)`))?.[1] ?? 0)
        return found > 0
      })
      return found
    }
    const beside = await cols('before')
    await page.keyboard.press('Meta+Backslash')
    await until('⌘\\ puts it away', isAway)
    await page.waitForTimeout(400)
    const full = await cols('after')
    assert(full > beside, `the shell got wider: ${beside} -> ${full}`)
    measured.push(`終端機: ${beside} -> ${full} 欄`)
    await page.keyboard.press('Meta+Backslash')
    await until('⌘\\ brings it back', async () => !(await isAway()))
  })
}

await step(page, '瀏覽器畫面：尺寸正確；Ctrl+\\ 交給網頁，⌘\\ 收起側邊欄', async () => {
  await page.goto(at(nodes.browser ?? ''))
  await page.locator('.browser-new input').fill(`localhost:${site.port}`)
  await page.keyboard.press('Enter')
  const screen = page.locator('.browser-screen canvas')
  await screen.waitFor()
  const title = page.locator('.browser-tab[data-shown] .browser-tab-title')
  await until('the page is there', async () => (await title.innerText()) === 'keys')
  await screen.click({ position: { x: 40, y: 80 } })
  await until('the page has the keyboard', () => focusIs('.browser-field'))
  const was = await isAway()
  await page.keyboard.press('Control+Backslash')
  await until('the page got Ctrl+\\', () => got.includes('ctrl-Backslash'))
  assert((await isAway()) === was, 'Ctrl+\\ moved the sidebar')
  const beside = await widthOf('.browser-screen canvas')
  await page.keyboard.press('Meta+Backslash')
  await until('⌘\\ puts it away', isAway)
  await until('the picture follows', async () => (await widthOf('.browser-screen canvas')) > beside + 100)
  measured.push(`瀏覽器畫面: ${beside} -> ${await widthOf('.browser-screen canvas')}px`)
  assert(got.join() === 'ctrl-Backslash', `⌘ reached the page too: ${got}`)
  await page.keyboard.press('Meta+Backslash')
  await until('⌘\\ brings it back', async () => !(await isAway()))
})

await step(page, '收起時有新草稿：切換按鈕有圓點，面板裡打開後消失', async () => {
  await page.goto(at(nodes.doc ?? ''))
  if (!(await isAway())) await page.keyboard.press('Meta+Backslash')
  await switcher.waitFor()
  assert((await switcher.locator('.new-dot').count()) === 0, 'nothing new')
  const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })).id
  const { token } = await call<{ token: string }>(page, 'agents.issue_token', { agentId, name: null, expiresAt: null })
  const mcp = await connect(`${BASE}/mcp`, token)
  const draft = must(await tool<{ id: string }>(mcp, 'create_project', { name: '讀書會書單', reason: '整理一下' })).id
  await mcp.close()
  await switcher.locator('.new-dot').waitFor()
  assert((await switcher.getAttribute('aria-label')) === `${name}，切換專案和頁面，有新草稿`, 'the dot is read')
  await openPanel()
  await row(`p:${draft}`).click()
  await closed()
  await page.getByRole('heading', { level: 1, name: '讀書會書單' }).waitFor()
  await switcher.locator('.new-dot').waitFor({ state: 'detached' })
})

await step(page, '沒有打開專案也打得開面板；長路徑時按得到；手機不變；深色', async () => {
  if (!(await isAway())) await page.keyboard.press('Meta+Backslash')
  await page.goto(`${BASE}/p/nothing-here`)
  await page.getByRole('button', { name: '切換專案' }).click()
  await panel.waitFor()
  await row(`p:${projectId}`).click()
  await closed()

  let parent = nodes.doc ?? ''
  for (const title of ['關西的住宿和交通安排整理', '京都市區的町家和旅館比較', '清水寺附近走路到得了的店家清單']) {
    parent = await create('doc', title, parent)
  }
  await page.setViewportSize({ width: 800, height: 700 })
  await page.goto(at(parent))
  await switcher.waitFor()
  const box = await switcher.boundingBox()
  assert(box && box.width >= 40, `the button keeps its icon and arrow: ${box?.width}`)
  await switcher.locator('.aina-icon').last().waitFor()
  await checkNoOverflow(page, '.titlebar')
  await openPanel()
  await shot(page, 'long-path')
  await page.keyboard.press('Escape')
  await closed()

  await openPanel()
  await page.setViewportSize({ width: 390, height: 844 })
  await closed()
  assert((await show.count()) === 0 && (await switcher.count()) === 0, 'a phone has its drawer and nothing new')
  await page.getByRole('button', { name: '打開側邊欄' }).click()
  await page.locator('.nav-drawer').waitFor()
  assert((await page.locator('.nav-drawer .sidebar-hide').count()) === 0, 'the drawer has no collapse button')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1360, height: 860 })
  await switcher.waitFor()
  assert(await isAway(), 'still away')

  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(at(nodes.doc ?? ''))
  await openPanel()
  const bad = await checkIconsOpaque(page)
  assert(bad.length === 0, bad.join('; '))
  await shot(page, 'panel-dark')
})

await browser.close()
await stopServer(server)
site.stop(true)
rmSync(work, { recursive: true, force: true })
finish()
