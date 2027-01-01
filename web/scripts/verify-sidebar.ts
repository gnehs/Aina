/**
 * The sidebar of a wide screen can be put away, and the project's name in the title bar opens its list under
 * itself (docs/decisions/15-10). What only a browser can say: the content takes its full width in one step,
 * what fills it (table, timeline, terminal, the browser's picture) follows, Ctrl+\ goes where the focus is,
 * and nothing done inside the panel closes it early.
 *
 * The terminal and the browser every project has (docs/decisions/84): no rows of the tree, reached from the rows
 * of the project's page and from the mark on its row here, and by the addresses they had as nodes.
 *
 * The person's own sections (docs/decisions/69): made, named, filled by the menu and by dragging, and gone
 * again, with the pointer, a finger and the keyboard.
 *
 * A project whose only top page is an app is one row (docs/decisions/89): what it opens, what is under it, and
 * how it splits and joins.
 *
 * Each part of it has a server and a browser of its own, at the same time: the 47th port after VERIFY_PORT and the
 * six after that.
 *
 * Screenshots go to web/out/sidebar/, the chosen ones to docs/decisions/assets/sidebar-after*.png.
 *
 *   VERIFY_PORT=9750 bun scripts/verify-sidebar.ts    after a build
 */
import { join } from 'node:path'
import type { Page } from 'playwright'
import { openDb } from '../../server/src/store/sqlite'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  must,
  pullSheet,
  removeSamples,
  sheetRests,
  signUp,
  startWorkspace,
  tool,
} from './harness'
import { invitePerson } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 47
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

const { track, open, shot, measured, finish } = createScript({
  name: 'sidebar',
  expected: /status of (401|403|404|422)/,
  pictures: {
    away: 'sidebar-after',
    panel: 'sidebar-after-panel',
    'panel-dark': 'sidebar-after-panel-dark',
    'long-path': 'sidebar-after-long-path',
    sections: 'sidebar-sections',
    'sections-dark': 'sidebar-sections-dark',
    'sections-phone': 'sidebar-sections-phone',
  },
})

const name = '京都旅行'

/** 小安 with a project that has the pages that fill the content, in a server and a browser of its own. */
async function desk(part: string, port: number, env: Record<string, string> = {}) {
  const step = track()
  const {
    base: BASE,
    setup,
    browser,
    dataDir,
  } = await startWorkspace(port, { env: { AINA_BROWSER: 'off', AINA_TERMINAL: 'off', ...env } })
  const { page, context } = await open(browser)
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

  await step(page, `${part}：一個專案，文件和資料庫`, async () => {
    await signUp(page, setup)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name })).id
    await call(page, 'projects.create', { name: '新家裝潢' })
    nodes.doc = await create('doc', '行程')
    nodes.budget = await create('database', '預算')
    nodes.database = await create('database', '訂位')
    nodes.child = await create('doc', '第一天', nodes.doc)
    await page.goto(at(nodes.doc))
    await page.getByRole('heading', { level: 1, name: '行程' }).waitFor()
  })

  /** The sections are checked in the sidebar beside the content, on a wide screen. */
  const nav = side.locator('.sidebar')
  const sectionOfName = (title: string) =>
    nav.locator('[data-drop-section]').filter({ has: page.locator(`.section-name:text-is("${title}")`) })
  const mine = nav.locator('[data-drop-section="mine"]')
  const toggle = (title: string) => sectionOfName(title).locator('.section-toggle')
  const sectionNames = () => nav.locator('.section-name').allInnerTexts()
  /** The projects a section shows, in order. */
  const inside = (section: ReturnType<typeof sectionOfName>) =>
    section.locator('[role="treeitem"][aria-level="1"] > .tree-row-inner .tree-label').allInnerTexts()
  const holds = (title: string, projects: string[]) =>
    until(`${title} holds ${projects}`, async () => (await inside(sectionOfName(title))).join() === projects.join())
  const projectRow = (title: string) =>
    nav.locator('[role="treeitem"][aria-level="1"]').filter({ has: page.locator(`.tree-label:text-is("${title}")`) })
  /** The "⋯" of a section comes with the pointer on its heading. */
  async function more(title: string) {
    await toggle(title).hover()
    await sectionOfName(title)
      .getByRole('button', { name: `「${title}」的更多動作` })
      .click()
  }
  const nameBox = nav.getByRole('textbox')
  const focused = () => page.evaluate(() => document.activeElement?.textContent ?? '')

  /** A new section from the button beside 「新增專案」. */
  async function addSection(title: string) {
    await nav.getByRole('button', { name: '新增區段' }).click()
    await nameBox.fill(title)
    await page.keyboard.press('Enter')
    await toggle(title).waitFor()
  }

  type Spot = ReturnType<typeof projectRow>
  /** Takes a project by its row and holds it over `to`, `at` of the way down it. */
  async function carry(project: string, to: Spot, at = 0.5) {
    const from = await projectRow(project).boundingBox()
    assert(from, `${project} to drag`)
    await page.mouse.move(from.x + 60, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, from.y + from.height / 2 + 8, { steps: 2 })
    // Measured while it is held: the list may have made room.
    await page.waitForTimeout(120)
    const box = await to.boundingBox()
    assert(box, 'somewhere to drag to')
    await page.mouse.move(box.x + 60, box.y + box.height * at, { steps: 10 })
    await page.waitForTimeout(120)
  }
  async function drag(project: string, to: Spot, at = 0.5) {
    await carry(project, to, at)
    await page.mouse.up()
  }

  /** The order the server has, which a reload shows. */
  const saved = async () => {
    const listed = await call<{
      projects: { name: string; sectionId: string | null; lifecycle: string }[]
      sections: { id: string; name: string }[]
    }>(page, 'projects.list', {})
    const named = (id: string | null) => listed.sections.find((s) => s.id === id)?.name ?? ''
    return listed.projects.filter((p) => p.lifecycle === 'active').map((p) => `${named(p.sectionId)}/${p.name}`)
  }
  const stored = (what: string, expected: string[]) =>
    until(what, async () => {
      const now = await saved()
      return expected.every((e) => now.includes(e))
    })

  return {
    step,
    BASE,
    browser,
    page,
    context,
    dataDir,
    nodes,
    projectId,
    at,
    split,
    side,
    hide,
    show,
    switcher,
    panel,
    row,
    nodeRow,
    until,
    isAway,
    focusIs,
    widthOf,
    openPanel,
    panelStays,
    closed,
    create,
    nav,
    sectionOfName,
    mine,
    toggle,
    sectionNames,
    inside,
    holds,
    projectRow,
    more,
    nameBox,
    focused,
    addSection,
    carry,
    drag,
    saved,
    stored,
  }
}

async function putAway(port: number) {
  const {
    step,
    BASE,
    page,
    nodes,
    projectId,
    at,
    side,
    hide,
    show,
    switcher,
    panel,
    row,
    until,
    isAway,
    focusIs,
    widthOf,
    openPanel,
    closed,
    create,
  } = await desk('收起', port)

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
    assert(
      (await widthOf('.split-sidebar')) === own,
      `its width was kept: ${await widthOf('.split-sidebar')} != ${own}`,
    )
    measured.push(`content ${narrow}px beside the sidebar, ${wide}px with it away`)
  })

  await step(page, '內容只重排一次；側邊欄自己滑動；減少動態時不動', async () => {
    const watch = () =>
      page.evaluate(() => {
        const main = document.querySelector('#main') as HTMLElement
        const seen: number[] = []
        // Told as it starts: by the time a busy machine is asked, it may have ended.
        const slid: string[] = []
        document.querySelector('.split-sidebar')?.addEventListener('transitionrun', (e) => {
          if (e.target === e.currentTarget) slid.push((e as TransitionEvent).propertyName)
        })
        const sizes = new ResizeObserver(([e]) => seen.push(Math.round(e?.contentRect.width ?? 0)))
        sizes.observe(main)
        Object.assign(window, { seen, slid, sizes })
      })
    const read = () => page.evaluate(() => (window as unknown as { seen: number[] }).seen.slice())
    for (const button of [hide, show]) {
      await watch()
      await page.waitForTimeout(100)
      await button.click()
      await page.waitForTimeout(400)
      const sliding = await page.evaluate(() => (window as unknown as { slid: string[] }).slid)
      assert(sliding.includes('translate'), `it slides: ${sliding}`)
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

  const resizes = async (what: string, selector: string, kind: string) => {
    await page.goto(at(nodes[kind] ?? ''))
    await page.locator(selector).first().waitFor()
    if (await isAway()) await page.keyboard.press('Meta+Backslash')
    await page.waitForTimeout(600)
    // As wide as it stays: on a busy machine it is still being laid out by now.
    let beside = await widthOf(selector)
    await until(`${what} is laid out`, async () => {
      const was = beside
      await page.waitForTimeout(200)
      beside = await widthOf(selector)
      return beside === was
    })
    const main = await widthOf('#main')
    await page.keyboard.press('Meta+Backslash')
    const gained = (await widthOf('#main')) - main
    await until(`${what} follows`, async () => Math.abs((await widthOf(selector)) - beside - gained) <= 24)
    const full = await widthOf(selector)
    measured.push(`${what}: ${beside} -> ${full}px`)
    await page.keyboard.press('Meta+Backslash')
    await until(`${what} goes back`, async () => Math.abs((await widthOf(selector)) - beside) <= 2)
  }

  await step(page, '資料庫的表格和時間軸跟著寬度', async () => {
    await resizes('資料庫表格', '.db-scroll', 'budget')
    await page.goto(at(nodes.database ?? ''))
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    await call(page, 'database.change_schema', {
      projectId,
      nodeId: nodes.database,
      basis,
      ops: [{ op: 'add', name: '出發日', type: 'date' }],
    })
    await page.getByRole('button', { name: /^版面：/ }).click()
    await page.getByRole('button', { name: '新增版面' }).click()
    await page.getByRole('menuitem', { name: '時間軸', exact: true }).click()
    await page.locator('.db-timeline').waitFor()
    await resizes('資料庫時間軸', '.db-timeline', 'database')
  })

  await step(page, '收起時有新草稿：切換按鈕有圓點，啟用後消失', async () => {
    await page.goto(at(nodes.doc ?? ''))
    // The shortcut is heard once the workspace is drawn.
    await page.locator('.titlebar').waitFor()
    if (!(await isAway())) await page.keyboard.press('Meta+Backslash')
    await switcher.waitFor()
    assert((await switcher.locator('.new-dot').count()) === 0, 'nothing new')
    const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })).id
    const { token } = await call<{ token: string }>(page, 'agents.issue_token', {
      agentId,
      name: null,
      expiresAt: null,
    })
    const mcp = await connect(`${BASE}/mcp`, token)
    const draft = must(await tool<{ id: string }>(mcp, 'create_project', { name: '讀書會書單', reason: '整理一下' })).id
    await mcp.close()
    await switcher.locator('.new-dot').waitFor()
    // A draft waits for its owner (docs/decisions/76) until it is kept, opened or not.
    await until(
      'the dot is read',
      async () => (await switcher.getAttribute('aria-label')) === `${name}，切換專案和頁面，有事等你處理`,
    )
    await openPanel()
    await row(`p:${draft}`).click()
    await closed()
    await page.getByRole('heading', { level: 1, name: '讀書會書單' }).waitFor()
    await page.locator('#main').getByRole('button', { name: '啟用', exact: true }).click()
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
}

/** The list under the project's name, with the sidebar away. */
async function inThePanel(port: number) {
  const {
    step,
    page,
    context,
    nodes,
    projectId,
    at,
    hide,
    switcher,
    panel,
    row,
    nodeRow,
    until,
    focusIs,
    openPanel,
    panelStays,
    closed,
  } = await desk('面板', port)
  await hide.click()

  await step(page, '面板：打開停在目前頁面並展開上層，方向鍵走樹，Esc 回到按鈕', async () => {
    await page.goto(at(nodes.child ?? ''))
    await switcher.waitFor()
    assert((await switcher.getAttribute('aria-expanded')) === 'false', 'says it is closed')
    assert((await switcher.getAttribute('aria-label')) === `${name}，切換專案和頁面`, 'its name')
    await switcher.focus()
    await page.keyboard.press('Enter')
    await panel.waitFor()
    assert((await switcher.getAttribute('aria-expanded')) === 'true', 'says it is open')
    await until('the focus is on the page being shown', () =>
      focusIs(`[data-row-key="n:${nodes.child}"][data-current]`),
    )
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
    await until('the menus are gone', async () => (await page.getByRole('menu').count()) === 0)
    await panelStays('the row menu closed')

    await nodeRow(nodes.budget ?? '').focus()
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
    await nodeRow(nodes.budget ?? '')
      .getByText('旅費')
      .waitFor()
    await panelStays('renamed')
    await nodeRow(nodes.budget ?? '').focus()
    await page.keyboard.press('F2')
    await field.fill('不要這個')
    await page.keyboard.press('Escape')
    await field.waitFor({ state: 'detached' })
    await panelStays('Escape out of a name')

    await nodeRow(nodes.budget ?? '').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '換圖示' }).click()
    const picker = page.getByRole('dialog', { name: '選擇圖示' })
    await picker.getByRole('searchbox').fill('行李')
    // The search is applied a moment later; until then the icon stands in two of the groups.
    await picker.getByRole('group', { name: '搜尋結果' }).getByRole('option', { name: 'suitcase', exact: true }).click()
    await picker.waitFor({ state: 'hidden' })
    await nodeRow(nodes.budget ?? '')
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
    const to = await nodeRow(nodes.budget ?? '').boundingBox()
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
    await page.getByRole('menuitem', { name: '專案設定…' }).click()
    await closed()
    const share = page.getByRole('dialog', { name: /^「.*」的設定$/ })
    await share.getByRole('textbox', { name: '名稱' }).waitFor()
    await page.keyboard.press('Escape')
    await share.waitFor({ state: 'detached' })
    await until('the focus is back on the button', () => focusIs('.crumb-switch'))

    const other = await call<{ id: string }>(page, 'projects.create', { name: '舊的專案' })
    await call(page, 'projects.retire', { projectId: other.id })
    await openPanel()
    await panel.getByText('已封存').waitFor()
    await nodeRow(nodes.budget ?? '').click()
    await closed()
    await page.waitForURL(at(nodes.budget ?? ''))
  })
}

/** What fills the content is drawn by another program. */
async function programs(port: number) {
  const the = await desk('程式', port, {
    AINA_BROWSER_ALLOW_PRIVATE: `localhost:${site.port}`,
    AINA_BROWSER: '',
    AINA_TERMINAL: macos ? 'macos' : '',
  })
  const { step, BASE, browser, page, context, dataDir, projectId, side, at, until, isAway, focusIs, widthOf } = the
  const toolAt = (which: string) => `${BASE}/p/${projectId}/${which}`
  const projectLine = side.locator('[role="treeitem"][aria-level="1"]').filter({ hasText: name })

  if (macos) {
    await step(page, '終端機：尺寸正確；Ctrl+\\ 送進終端機，⌘\\ 收起側邊欄', async () => {
      await page.goto(toolAt('terminal'))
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
      // `cat` says a line again once it runs; before that there is nothing for the key to end.
      await page.keyboard.type('meow')
      await page.keyboard.press('Enter')
      await sees(/meow\s+meow/)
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
    await page.goto(toolAt('browser'))
    await page.locator('.browser-new input').fill(`localhost:${site.port}`)
    await page.keyboard.press('Enter')
    const screen = page.locator('.browser-screen canvas')
    // The first page of all, which waits for that browser to start.
    await screen.waitFor({ timeout: 30_000 })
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

  await step(page, '終端機和瀏覽器不在樹上：從專案頁的列進去，舊網址也到得了', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    const main = page.getByRole('main')
    const rows = [main.getByRole('link', { name: `打開「${name}」的瀏覽器` })]
    if (macos) rows.push(main.getByRole('link', { name: `打開「${name}」的終端機` }))
    for (const link of rows) {
      await link.waitFor()
      // Its own icon and the arrow: an icon whose drawing the build did not bring is not there at all.
      assert((await link.locator('svg.aina-icon').count()) === 2, 'a row without its icon')
    }
    const inTree = await side.getByRole('treeitem', { name: /^(終端機|瀏覽器)/ }).count()
    assert(inTree === 0, `${inTree} rows of the tree are a terminal or a browser`)
    await rows[0]?.click()
    await page.waitForURL(toolAt('browser'))
    await until('the row of the project is the current one', async () => {
      const current = await side.locator('[role="treeitem"][data-current] .tree-label').allInnerTexts()
      return current.join() === name
    })

    // The project's menu, and the search.
    await page.goto(`${BASE}/p/${projectId}`)
    await page.getByRole('button', { name: `「${name}」的動作` }).click()
    await page.getByRole('menuitem', { name: '瀏覽器' }).click()
    await page.waitForURL(toolAt('browser'))
    await page.goto(`${BASE}/p/${projectId}`)
    await rows[0]?.waitFor()
    await page.keyboard.press('Meta+k')
    const palette = page.getByRole('dialog', { name: '搜尋' })
    await palette.getByRole('combobox').fill('瀏覽器')
    await palette
      .getByRole('option', { name: /^瀏覽器/ })
      .first()
      .click()
    await page.waitForURL(toolAt('browser'))

    // As a project from before holds it, once its terminal and its browser stopped being nodes.
    const old = 'nd_01JFORMERBROWSER000000000'
    const db = openDb(join(dataDir, 'projects', projectId, 'data.db'))
    db.run("INSERT INTO _aina_former_tools (id, kind, agents_saw, live) VALUES (?, 'browser', 1, 1)", [old])
    db.close()
    await page.goto(`${BASE}/p/${projectId}`)
    await page.goto(`${at(old)}?show=tab_gone`)
    await page.waitForURL(`${toolAt('browser')}?show=tab_gone`)
    await page.goBack()
    await page.waitForURL(`${BASE}/p/${projectId}`)
  })

  await step(page, 'AI 夥伴在用時，專案頁的列寫是誰；側邊欄的專案列收合展開都有標記，按下去就到', async () => {
    const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Momo' })).id
    const issue = { agentId, name: null, expiresAt: null }
    const { token } = await call<{ token: string }>(page, 'agents.issue_token', issue)
    const mcp = await connect(`${BASE}/mcp`, token)
    must(await tool(mcp, 'browser_open', { projectId, url: `http://localhost:${site.port}/` }))
    const doc = at(the.nodes.doc ?? '')
    await page.goto(doc)
    const badge = projectLine.locator('.tree-badge')
    await badge.waitFor()
    await shot(page, 'tool-mark')
    await page.emulateMedia({ colorScheme: 'dark' })
    await projectLine.hover()
    await shot(page, 'tool-mark-hover-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    for (const folded of [false, true]) {
      await page.goto(doc)
      await badge.waitFor()
      if (folded) {
        await projectLine.focus()
        await page.keyboard.press('ArrowLeft')
        await until('the project is folded', async () => (await projectLine.getAttribute('data-open')) === null)
        await badge.waitFor()
      }
      await badge.click()
      await page.waitForURL(toolAt('browser'))
    }
    await page.locator('.browser-screen canvas').waitFor({ timeout: 30_000 })
    await shot(page, 'tool-browser')
    await page.emulateMedia({ colorScheme: 'dark' })
    await shot(page, 'tool-browser-dark')
    await page.goto(`${BASE}/p/${projectId}`)
    const line = page.getByRole('main').getByRole('link', { name: `打開「${name}」的瀏覽器` })
    await line.getByText('Momo').waitFor()
    await shot(page, 'tool-rows-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    await shot(page, 'tool-rows')
    if (macos) {
      await page.goto(toolAt('terminal'))
      await page.locator('.xterm-rows').waitFor()
      await shot(page, 'tool-terminal')
      await page.emulateMedia({ colorScheme: 'dark' })
      await shot(page, 'tool-terminal-dark')
      await page.emulateMedia({ colorScheme: 'light' })
    }

    const phone = await open(browser, { mobile: true, state: await context.storageState() })
    await phone.page.goto(`${BASE}/p/${projectId}`)
    const small = phone.page.getByRole('main').getByRole('link', { name: `打開「${name}」的瀏覽器` })
    await small.getByText('Momo').waitFor()
    await checkNoOverflow(phone.page, '.home')
    await small.scrollIntoViewIfNeeded()
    await shot(phone.page, 'tool-rows-phone')
    await phone.page.getByRole('button', { name: '打開側邊欄' }).click()
    const drawer = phone.page.getByRole('dialog')
    await drawer.locator('.tree-badge').waitFor()
    await sheetRests(drawer)
    await shot(phone.page, 'tool-mark-phone')
    await drawer.locator('.tree-badge').tap()
    await phone.page.waitForURL(toolAt('browser'))
    await drawer.waitFor({ state: 'detached' })
    await phone.page.locator('.browser-screen canvas').waitFor({ timeout: 30_000 })
    await shot(phone.page, 'tool-browser-phone')
    if (macos) {
      await phone.page.goto(toolAt('terminal'))
      await phone.page.locator('.xterm-rows').waitFor()
      await shot(phone.page, 'tool-terminal-phone')
    }
    await phone.context.close()
    await mcp.close()
  })
}

async function sections(port: number) {
  const {
    step,
    page,
    context,
    nodes,
    at,
    hide,
    show,
    panel,
    until,
    isAway,
    openPanel,
    panelStays,
    closed,
    nav,
    sectionOfName,
    mine,
    toggle,
    sectionNames,
    inside,
    holds,
    projectRow,
    more,
    nameBox,
    focused,
    addSection,
    carry,
    drag,
    saved,
    stored,
  } = await desk('區段', port)

  await step(page, '區段：沒有區段時只多一個按鈕；就地命名，Esc 和空白不建立，注音的 Enter 不送出', async () => {
    await page.emulateMedia({ colorScheme: 'light' })
    if (await isAway()) await show.click()
    for (const extra of ['東京出差', '週末露營']) await call(page, 'projects.create', { name: extra })
    await page.goto(at(nodes.doc ?? ''))
    await projectRow('週末露營').waitFor()
    assert((await nav.locator('.section-toggle, .section-more').count()) === 0, 'no section yet')
    await nav.getByRole('button', { name: '新增區段' }).click()
    await nameBox.press('Escape')
    await nameBox.waitFor({ state: 'detached' })
    await nav.getByRole('button', { name: '新增區段' }).click()
    await nameBox.fill('  ')
    await page.keyboard.press('Enter')
    await nameBox.waitFor({ state: 'detached' })
    assert((await sectionNames()).length === 0, 'nothing was made')

    await nav.getByRole('button', { name: '新增區段' }).click()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.imeSetComposition', { text: 'ㄌㄩ', selectionStart: 2, selectionEnd: 2 })
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    assert(await nameBox.isVisible(), 'Enter while composing keeps the box')
    await cdp.send('Input.insertText', { text: '旅' })
    await nameBox.fill('旅行')
    await page.keyboard.press('Enter')
    await toggle('旅行').waitFor()
    await until('the focus is on the new heading', async () => (await focused()) === '旅行')
    await addSection('工作')
    assert((await sectionNames()).join() === '旅行,工作', `${await sectionNames()}`)
    assert((await sectionOfName('旅行').innerText()).includes('把專案拖到這裡'), 'an empty one says what to do')
  })

  await step(page, '區段：點標題收合展開，名字點兩下改名且不留在收合，F2 和選單也能改名', async () => {
    const open = () => toggle('旅行').getAttribute('aria-expanded')
    await toggle('旅行').click()
    await until('folded', async () => (await open()) === 'false')
    await page.reload()
    await toggle('旅行').waitFor()
    assert((await open()) === 'false', 'folded on this device')
    await toggle('旅行').click()
    await until('open', async () => (await open()) === 'true')

    // Both ways a double click comes: before the first press has folded it, and after.
    for (const delay of [60, 350]) {
      await toggle('旅行').locator('.section-name').dblclick({ delay })
      await nameBox.waitFor()
      await page.keyboard.press('Escape')
      await nameBox.waitFor({ state: 'detached' })
      await page.waitForTimeout(400)
      assert((await open()) === 'true', `still open after a double click (${delay}ms)`)
    }
    await toggle('旅行').focus()
    await page.keyboard.press('F2')
    await nameBox.fill('出遊')
    await page.keyboard.press('Enter')
    await toggle('出遊').waitFor()
    await more('出遊')
    await page.getByRole('menuitem', { name: '改名' }).click()
    await nameBox.waitFor()
    await page.waitForTimeout(300)
    await nameBox.fill('旅行')
    await page.keyboard.press('Enter')
    await toggle('旅行').waitFor()

    await more('工作')
    await page.getByRole('menuitem', { name: '往上移' }).click()
    await until('moved up', async () => (await sectionNames()).join() === '工作,旅行')
    await more('工作')
    await page.getByRole('menuitem', { name: '往下移' }).click()
    await until('moved down', async () => (await sectionNames()).join() === '旅行,工作')
  })

  await step(page, '區段：只用鍵盤從選單移入移出，焦點跟著走', async () => {
    const pick = async (name: RegExp) => {
      for (let i = 0; i < 20; i++) {
        if (name.test(await focused())) return
        await page.keyboard.press('ArrowDown')
      }
      throw new Error(`no ${name} in the menu`)
    }
    const file = async (project: string, to: RegExp) => {
      await projectRow(project).focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menu').first().waitFor()
      await pick(/^移到區段/)
      await page.keyboard.press('ArrowRight')
      await page.getByRole('menuitemradio').first().waitFor()
      await pick(to)
      await page.keyboard.press('Enter')
      await until('the menus are gone', async () => (await page.getByRole('menu').count()) === 0)
      await until(`the focus is on ${project}`, () =>
        page.evaluate((p) => !!document.activeElement?.querySelector('.tree-label')?.textContent?.includes(p), project),
      )
    }
    await file('東京出差', /^工作$/)
    await holds('工作', ['東京出差'])
    await file('東京出差', /^不放進區段$/)
    await holds('工作', [])
    await file('東京出差', /^工作$/)
    await stored('filed', ['工作/東京出差'])

    await projectRow('週末露營').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '移到區段' }).click()
    await page.getByRole('menuitem', { name: '新增區段…' }).click()
    await nameBox.waitFor()
    await page.waitForTimeout(300)
    assert((await nameBox.inputValue()) === '新區段', 'a name to change')
    await nameBox.fill('戶外')
    await page.keyboard.press('Enter')
    await holds('戶外', ['週末露營'])
    await stored('made with it inside', ['戶外/週末露營'])
  })

  await step(page, '區段：滑鼠拖到有東西的、空的、收合的區段，指定位置，拖回我的專案，Esc 取消', async () => {
    // Tall enough that nothing dragged to sits at the edge where the list scrolls by itself.
    await page.setViewportSize({ width: 1360, height: 900 })
    // To an empty one.
    await drag(name, sectionOfName('旅行').locator('.sidebar-empty'))
    await holds('旅行', [name])
    // In front of the one that is there, with a line to say so.
    await carry('新家裝潢', projectRow(name), 0.2)
    assert((await projectRow(name).getAttribute('data-project-drop')) === 'before', 'a line in front of it')
    assert((await sectionOfName('旅行').getAttribute('data-drop-target')) !== null, 'the section is marked')
    await shot(page, 'sections-drag')
    await page.mouse.up()
    await holds('旅行', ['新家裝潢', name])
    // After a row, in a section with something in it.
    await drag('東京出差', projectRow('新家裝潢'), 0.8)
    await holds('旅行', ['新家裝潢', '東京出差', name])
    // Within its own section a drag sorts, as it did.
    await drag(name, projectRow('新家裝潢'), 0.2)
    await holds('旅行', [name, '新家裝潢', '東京出差'])
    // To a folded one, by its heading.
    await toggle('工作').click()
    await drag('東京出差', toggle('工作'))
    await until('it left', async () => (await inside(sectionOfName('旅行'))).length === 2)
    assert((await toggle('工作').getAttribute('aria-expanded')) === 'false', 'it stays folded')
    await toggle('工作').click()
    await holds('工作', ['東京出差'])

    // Escape: nothing moves.
    const before = await saved()
    await carry(name, toggle('工作'))
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.waitForTimeout(500)
    assert((await saved()).join() === before.join(), 'nothing moved')
    await holds('旅行', [name, '新家裝潢'])
    assert((await nav.locator('[data-drop-target], [data-project-drop]').count()) === 0, 'no marks left')

    // Back out of every section.
    await drag('東京出差', mine.locator('h2'))
    await holds('工作', [])
    await until('it is among my projects', async () => (await inside(mine)).includes('東京出差'))
    await stored('moved', [`旅行/${name}`, '旅行/新家裝潢', '/東京出差'])
    await page.reload()
    await holds('旅行', [name, '新家裝潢'])
    await holds('戶外', ['週末露營'])
    await page.setViewportSize({ width: 1360, height: 860 })
    await shot(page, 'sections')
    await page.emulateMedia({ colorScheme: 'dark' })
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
    await shot(page, 'sections-dark')
    await page.emulateMedia({ colorScheme: 'light' })
  })

  await step(page, '區段：刪除後專案都在，復原後位置和裡面的專案都回來', async () => {
    await dismissToasts(page)
    await more('旅行')
    await page.getByRole('menuitem', { name: '刪除區段' }).click()
    await page.getByText('已刪除區段「旅行」，專案都還在').waitFor()
    await until('it is gone', async () => (await sectionNames()).join() === '工作,戶外')
    await until('its projects are with mine', async () => (await inside(mine)).includes('新家裝潢'))
    await until('the focus has somewhere to be', async () => (await focused()) === '工作')
    await page.getByRole('button', { name: '復原' }).click()
    await until('it is back where it was', async () => (await sectionNames()).join() === '旅行,工作,戶外')
    await holds('旅行', [name, '新家裝潢'])
    await stored('brought back', [`旅行/${name}`, '旅行/新家裝潢'])
  })

  await step(page, '區段：切換面板裡也能用', async () => {
    await dismissToasts(page)
    await hide.click()
    await openPanel()
    const head = panel.locator('.section-toggle').filter({ hasText: '旅行' })
    await head.click()
    await panelStays('folding')
    await head.click()
    await head.locator('.section-name').dblclick({ delay: 60 })
    await panel.getByRole('textbox').waitFor()
    await panelStays('naming')
    await page.keyboard.press('Escape')
    await panelStays('Escape out of a name')
    // Folded, so that the rows to drag between are on the screen.
    await head.click()
    await until('folded', async () => (await head.getAttribute('aria-expanded')) === 'false')
    const inPanel = panel.locator('[role="treeitem"][aria-level="1"]').filter({ hasText: '東京出差' })
    const onto = panel.locator('.section-toggle').filter({ hasText: '戶外' })
    const from = await inPanel.boundingBox()
    const to = await onto.boundingBox()
    assert(from && to, 'something to drag in the panel')
    await page.mouse.move(from.x + 60, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 10 })
    await page.waitForTimeout(120)
    await page.mouse.up()
    await stored('dragged in the panel', ['戶外/東京出差'])
    await panelStays('dragged to another section')
    await head.click()
    await page.keyboard.press('Escape')
    await closed()
    await page.getByRole('button', { name: '展開側邊欄' }).click()
  })
}

/** Sections by name, with the projects in each, those that are not there yet made for it. */
async function filed(page: Page, wanted: Record<string, string[]>) {
  const { projects } = await call<{ projects: { id: string; name: string }[] }>(page, 'projects.list', {})
  let afterId: string | null = null
  for (const [title, names] of Object.entries(wanted)) {
    const projectIds: string[] = []
    for (const n of names) {
      const there = projects.find((p) => p.name === n)
      projectIds.push((there ?? (await call<{ id: string }>(page, 'projects.create', { name: n }))).id)
    }
    const made: { id: string } = await call(page, 'sections.create', { name: title, afterId, projectIds })
    afterId = made.id
  }
}

async function seenByOthers(port: number) {
  const { step, browser, page, nodes, projectId, at, until } = await desk('別人', port)
  await filed(page, { 旅行: [name, '新家裝潢'], 工作: [], 戶外: ['週末露營', '東京出差'] })

  await step(page, '區段：別人看不到我的區段，分享給他的專案他自己分', async () => {
    const invite = await invitePerson(page, 'ming')
    await page.goto(at(nodes.doc ?? ''))
    const ming = await open(browser)
    await ming.page.goto(invite)
    await ming.page.locator('input[name="displayName"]').fill('阿明')
    await ming.page.locator('input[name="password"]').fill('a password for ming 2026')
    await ming.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(ming.page)
    await call(page, 'members.add', { projectId, username: 'ming', role: 'view' })
    const theirs = ming.page.locator('.split-sidebar .sidebar')
    await theirs.getByText(name).first().waitFor()
    assert((await theirs.locator('.section-toggle').count()) === 0, 'none of mine')
    const listed = await call<{ sections: unknown[] }>(ming.page, 'projects.list', {})
    assert(listed.sections.length === 0, 'none in the answer either')

    // Theirs to file; taken out again it goes back to what is shared with them, which is not there until then.
    await call(ming.page, 'sections.create', { name: '朋友的', afterId: null, projectIds: [projectId] })
    const filed = theirs.locator('.sidebar-section').filter({ has: ming.page.locator('.section-toggle') })
    await filed.locator(`[data-row-key="p:${projectId}"]`).waitFor()
    const shared = theirs.locator('[data-drop-section="shared"]')
    await shared.waitFor({ state: 'hidden' })
    const from = await filed.locator(`[data-row-key="p:${projectId}"]`).boundingBox()
    assert(from, 'their row')
    await ming.page.mouse.move(from.x + 60, from.y + from.height / 2)
    await ming.page.mouse.down()
    await ming.page.mouse.move(from.x + 60, from.y + from.height / 2 + 8, { steps: 2 })
    await shared.waitFor()
    const to = await shared.boundingBox()
    assert(to, 'what is shared with them, while the row is held')
    await ming.page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 10 })
    await ming.page.waitForTimeout(120)
    await ming.page.mouse.up()
    await shared.locator(`[data-row-key="p:${projectId}"]`).waitFor()
    await until('they took it out', async () => {
      const now = await call<{ projects: { sectionId: string | null }[] }>(ming.page, 'projects.list', {})
      return now.projects.every((p) => p.sectionId === null)
    })
    await ming.context.close()
  })
}

async function onPhone(port: number) {
  const { step, BASE, browser, page, context, nodes, projectId, at, stored } = await desk('手機', port)
  await filed(page, { 旅行: [name, '新家裝潢'], 工作: [], 戶外: ['週末露營', '東京出差'] })

  await step(page, '手機：搜尋打字時不變高，往下拖就關', async () => {
    const phone = await open(browser, { mobile: true, state: await context.storageState() })
    const p = phone.page
    await p.goto(at(nodes.doc ?? ''))
    await p.getByRole('button', { name: '打開側邊欄' }).tap()
    await p.getByRole('button', { name: /^搜尋/ }).first().tap()
    const palette = p.getByRole('dialog', { name: '搜尋' })
    await sheetRests(palette)
    const tall = (await palette.boundingBox())?.height
    await palette.getByRole('combobox').fill('沒有這種東西')
    await palette.getByText('找不到「沒有這種東西」').waitFor()
    assert((await palette.boundingBox())?.height === tall, 'it changes its height while someone types')
    await shot(p, 'palette-phone')
    await pullSheet(p, palette, 0.15)
    await sheetRests(palette)
    await pullSheet(p, palette, 0.3)
    await palette.waitFor({ state: 'hidden' })
    await phone.context.close()
  })

  await step(page, '區段：手機長按拖到別的區段', async () => {
    const phone = await open(browser, { mobile: true, state: await context.storageState() })
    await phone.page.goto(at(nodes.doc ?? ''))
    await phone.page.getByRole('button', { name: '打開側邊欄' }).click()
    const drawer = phone.page.locator('.nav-drawer')
    const from = drawer.locator('[role="treeitem"][aria-level="1"]').filter({ hasText: '週末露營' })
    // Folded, so that the rest of the list is on the screen.
    await drawer.locator('.section-toggle').filter({ hasText: '旅行' }).click()
    await from.scrollIntoViewIfNeeded()
    await phone.page.waitForTimeout(500)
    const start = await from.boundingBox()
    assert(start, 'a row to hold')
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
      phone.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    const x = start.x + 80
    let y = start.y + start.height / 2
    await touch('touchStart', x, y)
    await phone.page.waitForTimeout(500)
    await touch('touchMove', x, y - 8)
    await phone.page.waitForTimeout(150)
    const to = await drawer.locator('.section-toggle').filter({ hasText: '工作' }).boundingBox()
    assert(to, 'the section to hold it over')
    const end = to.y + to.height / 2
    while (y - 8 > end) {
      y -= 12
      await touch('touchMove', x, Math.max(y, end))
      await phone.page.waitForTimeout(30)
    }
    await touch('touchMove', x, end)
    await phone.page.waitForTimeout(150)
    await shot(phone.page, 'sections-phone-drag')
    await touch('touchEnd')
    await stored('dragged with a finger', ['工作/週末露營'])
    await drawer.waitFor()
    await dismissToasts(phone.page)
    await phone.page.waitForTimeout(500)
    await shot(phone.page, 'sections-phone')

    // From a page's "⋯", with the drawer closed: it opens to show the name being typed.
    await phone.page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'detached' })
    await phone.page.goto(`${BASE}/p/${projectId}`)
    await phone.page.getByRole('button', { name: `「${name}」的動作` }).click()
    await phone.page.getByRole('menuitem', { name: '移到區段' }).click()
    await phone.page.getByRole('menuitem', { name: '新增區段…' }).click()
    const box = drawer.getByRole('textbox')
    await box.waitFor()
    await phone.page.waitForTimeout(600)
    assert(await box.evaluate((e) => e === document.activeElement), 'the name is still being typed')
    await box.fill('手機建的')
    await phone.page.keyboard.press('Enter')
    await stored('made from the page', [`手機建的/${name}`])
    await phone.context.close()
  })
}

/** A project whose only top page is an app is one row (docs/decisions/89). */
async function oneApp(port: number) {
  const { step, browser, page, context, side, nav, until, focusIs } = await desk('併成一列', port)

  const made = async (title: string, pages: readonly (readonly [string, string])[]) => {
    const projectId = (await call<{ id: string }>(page, 'projects.create', { name: title })).id
    const add = async (kind: string, name: string, parentId: string | null) => {
      const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
      return (await call<{ id: string }>(page, 'tree.create_node', { projectId, basis, parentId, kind, title: name }))
        .id
    }
    const app = await add('app', title === '咖啡店' ? '今日菜單' : '行程表', null)
    const ids: Record<string, string> = {}
    for (const [kind, name] of pages) ids[name] = await add(kind, name, app)
    return { projectId, app, ids, add }
  }
  let trip: Awaited<ReturnType<typeof made>>
  let cafe: Awaited<ReturnType<typeof made>>

  const row = (key: string) => nav.locator(`[data-row-key="${key}"]`)
  const tripRow = () => row(`p:${trip.projectId}`)
  const chevron = () => tripRow().locator('.tree-chevron')
  const pathIs = (path: string) => until(`at ${path}`, () => new URL(page.url()).pathname === path)
  const appPath = (of: { projectId: string; app: string }) => `/p/${of.projectId}/n/${of.app}`
  const under = async () => {
    const { tree } = await call<{ tree: { id: string; parentId: string | null; title: string }[] }>(
      page,
      'projects.get',
      { projectId: trip.projectId },
    )
    return tree.filter((n) => n.parentId === trip.app).map((n) => n.title)
  }
  const level = (key: string) => row(key).getAttribute('aria-level')

  await step(page, '併成一列：只有一個 APP 的專案只佔一列，沒有子頁面就沒有箭頭，預設收合', async () => {
    trip = await made('週末露營', [
      ['database', '裝備'],
      ['database', '花費'],
    ])
    cafe = await made('咖啡店', [])
    await page.reload()
    await tripRow().waitFor()
    await tripRow().click()
    await pathIs(appPath(trip))
    await until('the row is the current one', async () => (await tripRow().getAttribute('aria-current')) === 'page')
    assert((await tripRow().getAttribute('aria-expanded')) === 'false', 'visiting the project leaves it folded')
    assert((await row(`n:${trip.app}`).count()) === 0, 'the app has no row of its own')
    await row(`p:${cafe.projectId}`).click()
    await pathIs(appPath(cafe))
    assert((await row(`p:${cafe.projectId}`).getAttribute('aria-expanded')) === null, 'no arrow with nothing under')
  })

  await step(page, '併成一列：箭頭列出 APP 底下的頁面，Enter 打開 APP，選單可以到專案首頁和改名', async () => {
    await chevron().click()
    await row(`n:${trip.ids.裝備}`).waitFor()
    assert((await level(`n:${trip.ids.裝備}`)) === '2', 'right under the project')
    await tripRow().focus()
    await page.keyboard.press('Enter')
    await pathIs(appPath(trip))

    await tripRow().click({ button: 'right' })
    await page.getByRole('menuitem', { name: '專案首頁' }).click()
    await pathIs(`/p/${trip.projectId}`)
    assert((await tripRow().getAttribute('aria-current')) === 'page', 'current on the project’s page too')
    await tripRow().click({ button: 'right' })
    await page.getByRole('menuitem', { name: '打開' }).click()
    await pathIs(appPath(trip))

    await tripRow().focus()
    await page.keyboard.press('F2')
    const box = nav.getByRole('textbox')
    assert((await box.inputValue()) === '週末露營', 'F2 names the project')
    await page.keyboard.press('Escape')
    await box.waitFor({ state: 'detached' })
  })

  await step(page, '併成一列：拖動底下的資料庫仍在 APP 底下，滑鼠和鍵盤一樣', async () => {
    const gear = row(`n:${trip.ids.裝備}`)
    const cost = row(`n:${trip.ids.花費}`)
    const from = await cost.boundingBox()
    const to = await gear.boundingBox()
    assert(from && to, 'two rows to drag between')
    await page.mouse.move(from.x + 60, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, to.y + to.height * 0.2, { steps: 10 })
    await page.mouse.up()
    await until('the order changed under the app', async () => (await under()).join() === '花費,裝備')
    await cost.focus()
    await page.keyboard.press(' ')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press(' ')
    await until('and back with the keyboard', async () => (await under()).join() === '裝備,花費')
  })

  await step(page, '併成一列：新增就變回兩列以上，刪到只剩 APP 又併回，焦點留在這一列', async () => {
    await tripRow().hover()
    await tripRow().locator('.tree-action-add').click()
    await page.getByRole('menuitem', { name: '資料庫' }).click()
    const box = nav.getByRole('textbox')
    await box.waitFor()
    await box.fill('集合時間')
    await page.keyboard.press('Enter')
    await row(`n:${trip.app}`).waitFor()
    const added = nav.getByRole('treeitem', { name: '集合時間', exact: true })
    assert((await level(`n:${trip.app}`)) === '2', 'the app has a row again')
    assert((await row(`n:${trip.app}`).getAttribute('aria-expanded')) === 'true', 'still open, as it was')
    await added.focus()
    await page.keyboard.press('Delete')
    await row(`n:${trip.app}`).waitFor({ state: 'detached' })
    await until('the focus is still on a row', () => focusIs('[role="treeitem"]'))
    assert((await tripRow().getAttribute('aria-expanded')) === 'true', 'and open')

    // With the focus on the app's own row, which is about to go: someone else deletes the other page.
    const plan = await trip.add('doc', '備忘', null)
    await row(`n:${trip.app}`).focus()
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId: trip.projectId })
    await call(page, 'tree.delete_node', { projectId: trip.projectId, basis, nodeId: plan })
    await row(`n:${trip.app}`).waitFor({ state: 'detached' })
    await until('the project’s row has the focus', () => focusIs(`[data-row-key="p:${trip.projectId}"]`))
  })

  await step(page, '併成一列：APP 在側邊欄改名時自己一列，改完併回，焦點不掉', async () => {
    await call(page, 'projects.create', { name: '讀書會' })
    const clubRow = nav.getByRole('treeitem', { name: '讀書會', exact: true })
    await clubRow.waitFor()
    await clubRow.click()
    await clubRow.hover()
    await clubRow.locator('.tree-action-add').click()
    await page.getByRole('menuitem', { name: 'APP' }).click()
    const box = nav.getByRole('textbox')
    await box.waitFor()
    await box.fill('簽到表')
    await page.keyboard.press('Enter')
    await until('one row again, with the focus', async () =>
      (await nav.getByRole('treeitem', { name: '簽到表' }).count()) === 0
        ? focusIs('[data-kind="project"][aria-label="讀書會"]')
        : false,
    )
  })

  await step(page, '併成一列：樹還沒讀的專案，快的直接到 APP，慢的先有反應，按箭頭讀完是展開的', async () => {
    const away = async () => {
      await page.evaluate(() => localStorage.removeItem('aina-expanded'))
      await page.goto(new URL('/calendar', page.url()).href)
      await tripRow().waitFor()
      assert((await row(`n:${trip.ids.裝備}`).count()) === 0, 'folded')
    }
    /** Whether the project's own page was drawn, even for a moment, from here on. */
    const watchHome = () =>
      page.evaluate(() => {
        delete document.documentElement.dataset.sawHome
        new MutationObserver(() => {
          if (document.querySelector('.home')) document.documentElement.dataset.sawHome = 'yes'
        }).observe(document, { subtree: true, childList: true })
      })
    const sawHome = () => page.locator('html').getAttribute('data-saw-home')
    const isRead = '**/api/actions/projects.get'
    const ofTrip = (body: string | null) => !!body?.includes(trip.projectId)

    // The pointer resting on the row reads the tree, so the press goes straight to the app.
    await away()
    await watchHome()
    const read = page.waitForResponse((r) => r.url().endsWith('projects.get') && ofTrip(r.request().postData()))
    await tripRow().hover()
    await (await read).finished()
    const steps = await page.evaluate(() => history.length)
    await tripRow().click()
    await pathIs(appPath(trip))
    assert((await page.evaluate(() => history.length)) === steps + 1, 'one step of the history')
    assert(!(await sawHome()), 'the project’s page on the way')

    // A slow one: the address and the row answer at once, and the app follows.
    await away()
    await watchHome()
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let reads = 0
    await page.route(isRead, async (route) => {
      if (ofTrip(route.request().postData())) {
        reads++
        await held
      }
      await route.continue()
    })
    await tripRow().click()
    await pathIs(`/p/${trip.projectId}`)
    await until('the row is the current one', async () => (await tripRow().getAttribute('aria-current')) === 'page')
    assert(!(await sawHome()), 'loading, not the project’s page')
    assert(reads === 1, `one read of the tree: ${reads}`)
    release()
    await pathIs(appPath(trip))
    assert(!(await sawHome()), 'the project’s page as the tree arrived')
    await page.goBack()
    await pathIs('/calendar')
    await page.unroute(isRead)

    await away()
    await chevron().click()
    await row(`n:${trip.ids.裝備}`).waitFor()
    assert(new URL(page.url()).pathname === '/calendar', 'the arrow goes nowhere')
  })

  await step(page, '併成一列：桌面和手機、淺色和深色', async () => {
    await dismissToasts(page)
    await tripRow().click()
    await pathIs(appPath(trip))
    await page.setViewportSize({ width: 1280, height: 800 })
    await side.waitFor()
    await shot(page, 'one-app')
    await page.emulateMedia({ colorScheme: 'dark' })
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
    await shot(page, 'one-app-dark')
    await page.emulateMedia({ colorScheme: 'light' })

    const phone = await open(browser, { mobile: true, state: await context.storageState() })
    const p = phone.page
    await p.goto(new URL('/calendar', page.url()).href)
    await p.getByRole('button', { name: '打開側邊欄' }).tap()
    const drawer = p.locator('.nav-drawer')
    const theirs = drawer.locator(`[data-row-key="p:${trip.projectId}"]`)
    await theirs.waitFor()
    // Open already, as it was left on this device.
    assert((await theirs.getAttribute('aria-expanded')) === 'true', 'open as it was left')
    await drawer.locator(`[data-row-key="n:${trip.ids.裝備}"]`).waitFor()
    await sheetRests(drawer)
    await dismissToasts(p)
    await shot(p, 'one-app-phone')
    await p.emulateMedia({ colorScheme: 'dark' })
    await shot(p, 'one-app-phone-dark')
    await theirs.tap()
    await drawer.waitFor({ state: 'detached' })
    await until('the app', () => new URL(p.url()).pathname === appPath(trip))
    await checkNoOverflow(p, '.titlebar')
    await phone.context.close()
  })
}

const parts = [putAway, inThePanel, programs, sections, seenByOthers, onPhone, oneApp]
await Promise.all(parts.map((part, i) => part(PORT + i)))
site.stop(true)
finish()
