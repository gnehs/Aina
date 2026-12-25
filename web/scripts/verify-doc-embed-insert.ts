/**
 * Putting a database into a doc and picking another of its views there, in headless Chromium and WebKit
 * against a real server: the slash menu, the Markdown toolbar and the details column, the window that lists
 * views, the switch over an embed with what takes it back, and who is not offered it.
 *
 * Screenshots go to web/out/doc-embed-insert/, the chosen ones to docs/decisions/assets/doc-database-*.png.
 * Exits non-zero on any failed step or console error.
 *
 *   bun run --cwd web verify doc-embed-insert     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-doc-embed-insert.ts    when the default port is taken
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContextOptions, chromium, type Page, webkit } from 'playwright'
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

const PORT = Number(process.env.VERIFY_PORT ?? 3914)

const {
  step,
  openTab,
  shot: picture,
  finish,
} = createScript({
  name: 'doc-embed-insert',
  // The reading that one step turns away.
  expected: /the server responded with a status of 409/,
  // WebKit's own inspector styles the bare /healthz page, which that page's policy then refuses aloud.
  expectedFrom: /\/healthz$|^web-inspector:/,
  pictures: { insert: 'doc-database-insert', switch: 'doc-database-switch' },
})

async function viewer(browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    ...options,
  })
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} at ${e.sourceFile}:${e.lineNumber}`)
    })
  })
  return { context, page: await openTab(context) }
}

async function until(what: string, ok: () => Promise<boolean>, within = 8000) {
  const end = Date.now() + within
  while (!(await ok())) {
    assert(Date.now() < end, `timed out: ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

async function run(engine: 'chromium' | 'webkit', port: number) {
  const base = `http://localhost:${port}`
  const dataDir = mkdtempSync(join(tmpdir(), 'aina-verify-doc-embed-insert-'))
  const server = startServer(dataDir, port, {})
  const browser = await (engine === 'chromium' ? chromium : webkit).launch(
    engine === 'chromium' ? { args: ['--proxy-server=direct://'] } : {},
  )
  const say = (s: string) => `${engine}: ${s}`
  const shot = async (page: Page, name: string) => {
    if (engine === 'chromium') await picture(page, name)
  }
  try {
    const setup = await setupLink(server)
    const { page, context } = await viewer(browser)
    // Playwright's WebKit still goes back a page on Backspace outside a field, which Safari no longer does.
    if (engine === 'webkit') {
      await context.addInitScript(() =>
        addEventListener('keydown', (e) => {
          const at = e.target as HTMLElement
          const typing = at.isContentEditable || /^(INPUT|TEXTAREA)$/.test(at.tagName)
          if ((e as KeyboardEvent).key === 'Backspace' && !typing) e.preventDefault()
        }),
      )
    }
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()

    const project = async (name: string) => (await call<{ id: string }>(page, 'projects.create', { name })).id
    const projectId = await project('京都旅行')
    const write = async <T>(name: string, input: object, inProject = projectId) =>
      call<T>(page, name, {
        projectId: inProject,
        basis: (await call<{ basis: number }>(page, 'projects.get', { projectId: inProject })).basis,
        ...input,
      })
    const node = async (kind: string, title: string, inProject = projectId, parentId: string | null = null) =>
      (await write<{ id: string }>('tree.create_node', { parentId, kind, title }, inProject)).id

    const doc = await node('doc', '行程')
    // Under the doc, so that a view link to the doc takes it along.
    const costs = await node('database', '花費', projectId, doc)
    const hotels = await node('database', '住宿')
    type Tables = { tables: { id: string; name: string; views: { id: string; name: string }[] }[] }
    const tablesOf = (nodeId: string) =>
      call<Tables>(page, 'database.table_names', { projectId, nodeId }).then((r) => r.tables)
    const addView = async (nodeId: string, table: string, name: string, type: string) =>
      (
        await write<{ viewId: string }>('database.change_view', {
          nodeId,
          table,
          change: { op: 'add', name, type },
        })
      ).viewId
    const spent = (await tablesOf(costs))[0]?.id ?? ''
    await write('database.change_tables', {
      nodeId: costs,
      ops: [
        { op: 'rename', table: spent, name: '支出' },
        { op: 'add', name: '預算' },
      ],
    })
    await write('database.change_schema', {
      nodeId: costs,
      table: spent,
      ops: [{ op: 'add', name: '金額', type: 'number' }],
    })
    await write('database.write_rows', {
      nodeId: costs,
      table: spent,
      rows: [
        { cells: { 名稱: '清水寺門票', 日期: '2027-04-03', 金額: 400 } },
        { cells: { 名稱: '嵐山小火車', 日期: '2027-04-04', 金額: 880 } },
        { cells: { 名稱: '錦市場午餐', 日期: '2027-04-05', 金額: 2100 } },
      ],
    })
    const calendar = await addView(costs, spent, '付款月曆', 'calendar')
    const rooms = (await tablesOf(hotels))[0]?.id ?? ''
    await write('database.write_rows', { nodeId: hotels, rows: [{ cells: { 名稱: '鴨川旅館' } }] })
    const wall = await addView(hotels, rooms, '房間照片', 'gallery')
    // A table starts with a view called for its type; these are told apart in the pictures.
    for (const [nodeId, index, name] of [
      [costs, 0, '支出明細'],
      [costs, 1, '每日預算'],
      [hotels, 0, '住宿一覽'],
    ] as const) {
      const table = (await tablesOf(nodeId))[index]
      await write('database.change_view', {
        nodeId,
        table: table?.id,
        change: { op: 'rename', viewId: table?.views[0]?.id, name },
      })
    }
    await write('doc.insert_blocks', { nodeId: doc, afterBlockId: null, markdown: '出發前看一下花費和住宿。' })

    const url = `${base}/p/${projectId}/n/${doc}`
    const read = () => call<{ markdown: string }>(page, 'doc.read', { projectId, nodeId: doc }).then((r) => r.markdown)
    const viewsIn = async () =>
      [...(await read()).matchAll(/aina:\/\/database\/[^?)]+\?view=(view_\w+)/g)].map((m) => m[1])
    const embeds = page.locator('.doc-editor .doc-embed-database')
    const picker = page.getByRole('dialog', { name: '插入資料庫' })
    const option = (name: string) => picker.getByRole('button', { name, exact: true })
    const switchOf = (i: number) => embeds.nth(i).locator('.db-embed-switch')
    const item = (name: string) => page.getByRole('menuitemradio', { name, exact: true })
    const newLine = async () => {
      await page.locator('.doc-editor .bn-block-outer').last().click()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
    }
    const slash = async (query: string) => {
      await page.keyboard.type(`/${query}`)
      await page.getByRole('option', { name: '資料庫' }).waitFor()
      await page.keyboard.press('Enter')
    }

    await step(
      page,
      say('/ 選單用「資料庫」「data」「database」都找得到，一按版面就插入，接著打的字在下面'),
      async () => {
        await page.goto(url)
        await page.getByText('出發前看一下花費和住宿。').waitFor()
        for (const query of ['資料庫', 'data', 'database']) {
          await newLine()
          await page.keyboard.type(`/${query}`)
          await page.getByRole('option', { name: '資料庫' }).waitFor()
          await page.keyboard.press('Escape')
          // The slash, the word, and the line they were on.
          for (let i = 0; i <= query.length + 1; i++) await page.keyboard.press('Backspace')
        }
        await newLine()
        await slash('data')
        await picker.waitFor()
        // Eleven views or fewer: nothing to search.
        await option('花費、支出、付款月曆').waitFor()
        assert((await picker.getByRole('searchbox').count()) === 0, 'no search box for a few')
        const groups = await picker.locator('h3').allInnerTexts()
        assert(String(groups) === '花費,住宿', `as the tree has them: ${groups}`)
        const names = await picker.locator('h4').allInnerTexts()
        assert(String(names) === '支出,預算', `tables told apart only where there are two: ${names}`)
        await shot(page, 'insert')
        await option('花費、支出、付款月曆').click()
        await picker.waitFor({ state: 'hidden' })
        await embeds.first().locator('.db-days').waitFor()
        await page.keyboard.type('月曆下面的字。')
        await until('saved', async () => (await read()).includes('月曆下面的字。'))
        const md = await read()
        assert(md.indexOf(`view=${calendar}`) > 0, `the address names the view: ${md}`)
        assert(md.indexOf(`view=${calendar}`) < md.indexOf('月曆下面的字。'), `typed below: ${md}`)
      },
    )

    await step(page, say('只用鍵盤也能插入；超過 10 個版面有搜尋框，比對資料庫、資料表和版面'), async () => {
      for (let i = 0; i < 7; i++) await addView(hotels, rooms, `清單 ${i + 1}`, 'table')
      await newLine()
      await slash('資料庫')
      const search = picker.getByRole('searchbox')
      await search.waitFor()
      assert(await search.evaluate((el) => el === document.activeElement), 'the search box has the focus')
      await search.fill('住宿 房間')
      await until('one', async () => (await picker.locator('.db-picker-view').count()) === 1)
      await search.fill('預算')
      await until('the table by its name', async () => (await picker.locator('.db-picker-view').count()) === 1)
      await search.fill('沒有這個')
      await picker.getByText('找不到符合的版面').waitFor()
      await search.fill('房間')
      // WebKit moves to buttons with Alt held.
      await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab')
      await page.keyboard.press('Enter')
      await picker.waitFor({ state: 'hidden' })
      await embeds.nth(1).locator('.db-cards').waitFor()
      await until('saved', async () => String(await viewsIn()) === `${calendar},${wall}`)
    })

    await step(page, say('讀不到時可以再試一次；一個資料庫都沒有時說怎麼做'), async () => {
      const reads = '**/api/actions/database.table_names'
      const empty = await project('空專案')
      const note = await node('doc', '筆記', empty)
      await page.goto(`${base}/p/${empty}/n/${note}`)
      await page.route(reads, (route) => route.fulfill({ status: 409, body: '' }))
      await page.locator('.doc-editor .bn-editor').click()
      await slash('資料庫')
      await picker.getByRole('button', { name: '再試一次' }).waitFor()
      await page.unroute(reads)
      await picker.getByText('這個專案還沒有資料庫。先在側邊欄新增一個。').waitFor()
      await page.keyboard.press('Escape')
      await picker.waitFor({ state: 'hidden' })
    })

    await step(page, say('Markdown 模式的工具列也能插入，預覽沒有換版面的按鈕'), async () => {
      await page.goto(url)
      await embeds.first().waitFor()
      await page.getByRole('button', { name: 'Markdown' }).click()
      const source = page.getByRole('textbox', { name: 'Markdown 原文' })
      await source.click()
      await page.keyboard.press('ControlOrMeta+ArrowDown')
      await page.getByRole('toolbar').getByRole('button', { name: '資料庫', exact: true }).click()
      await option('花費、預算、每日預算').click()
      await until('in the text', async () => (await source.inputValue()).split('aina://database/').length === 4)
      await page.locator('.doc-preview .db-embed-head').first().waitFor()
      assert((await page.locator('.doc-preview .db-embed-switch').count()) === 0, 'no switch in the preview')
      await until('saved', async () => (await viewsIn()).length === 3)
      await page.getByRole('button', { name: 'Markdown' }).click()
    })

    await step(page, say('詳細資訊欄也能插入'), async () => {
      await embeds.first().waitFor()
      const details = page.getByRole('button', { name: '詳細資訊', exact: true })
      if (!(await page.getByRole('button', { name: '插入資料庫' }).isVisible())) await details.first().click()
      await page.getByRole('button', { name: '插入資料庫' }).click()
      await option('住宿、住宿一覽').click()
      await until('saved', async () => (await viewsIn()).length === 4)
    })

    await step(
      page,
      say('換版面：選單依表分組、現在的有標記，只改這一塊；焦點回按鈕，按 Backspace 不刪，Cmd+Z 回來'),
      async () => {
        await page.goto(url)
        const first = switchOf(0)
        await first.scrollIntoViewIfNeeded()
        const before = await viewsIn()
        await first.click()
        assert((await item('付款月曆').getAttribute('aria-checked')) === 'true', 'the one shown is marked')
        const groups = await page.locator('.db-embed-views .aina-menu-label').allInnerTexts()
        assert(String(groups) === '支出,預算', `by table: ${groups}`)
        await shot(page, 'switch')
        const budgetView = (await tablesOf(costs))[1]?.views[0]?.id
        await item('每日預算').click()
        await until('saved', async () => (await viewsIn())[0] === budgetView)
        assert(String((await viewsIn()).slice(1)) === String(before.slice(1)), 'only this block')
        const focused = () => first.evaluate((el) => el === document.activeElement)
        await until('focus back on the button', focused)
        const blocks = await embeds.count()
        await page.keyboard.press('Backspace')
        await page.keyboard.press('Delete')
        await page.waitForTimeout(1200)
        assert((await embeds.count()) === blocks, 'the block is still there')
        await page.keyboard.press('ControlOrMeta+z')
        await until('undone', async () => (await viewsIn())[0] === calendar)
        await embeds.first().locator('.db-days').waitFor()
        await until('focus again', focused)
        await page.keyboard.press('ControlOrMeta+Shift+z')
        await until('redone', async () => (await viewsIn())[0] === budgetView)
        await until('focus again', focused)
        await page.keyboard.press('ControlOrMeta+z')
        await until('undone again', async () => (await viewsIn())[0] === calendar)
        // Escape leaves the menu without a change.
        // Gone, and not only on its way out, before it is opened again here or in the next step.
        const menu = page.locator('.db-embed-views')
        await menu.waitFor({ state: 'hidden' })
        await first.click()
        // Escape is for the menu once the menu has the keyboard, which is a moment after the press.
        const inMenu = () => page.evaluate(() => !!document.activeElement?.closest('[role="menu"]'))
        await until('the menu has the keyboard', inMenu)
        await page.keyboard.press('Escape')
        await until('focus after Escape', focused)
        await menu.waitFor({ state: 'hidden' })
      },
    )

    await step(page, say('版面很多、視窗很矮時，選單在裡面捲，每一個都按得到'), async () => {
      await page.setViewportSize({ width: 1280, height: 360 })
      await switchOf(1).scrollIntoViewIfNeeded()
      await switchOf(1).click()
      const menu = page.locator('.db-embed-views:not([inert])')
      await menu.waitFor()
      // It grows into place.
      await page.waitForTimeout(400)
      const { top, bottom, more } = await menu.evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect()
        return { top, bottom, more: el.scrollHeight - el.clientHeight }
      })
      assert(top >= 0 && bottom <= 360 && more > 0, `the menu runs from ${top} to ${bottom}, ${more} more`)
      await item('清單 7').scrollIntoViewIfNeeded()
      await page.keyboard.press('Escape')
      await page.setViewportSize({ width: 1280, height: 900 })
    })

    await step(page, say('別的瀏覽器跟著變，重新整理後還在；別人剛建的版面選單裡看得到、選了就有內容'), async () => {
      const other = await viewer(browser, { storageState: await context.storageState() })
      await other.page.goto(url)
      const theirs = other.page.locator('.doc-editor .doc-embed-database').first()
      await theirs.locator('.db-days').waitFor()
      // Opened once before the view is made, so that only reading the list again finds it.
      await switchOf(0).click()
      await item('付款月曆').waitFor()
      await page.keyboard.press('Escape')
      await item('付款月曆').waitFor({ state: 'hidden' })
      const late = await addView(costs, spent, '剛剛建的', 'gallery')
      await switchOf(0).click()
      await item('剛剛建的').click()
      await embeds.first().locator('.db-cards').waitFor()
      assert((await embeds.first().getByText('這個版面已經刪除').count()) === 0, 'not said to be gone')
      await until('saved', async () => (await viewsIn())[0] === late)
      await theirs.locator('.db-cards').waitFor({ timeout: 12000 })
      await other.context.close()
      await page.reload()
      await embeds.first().locator('.db-cards').waitFor()
    })

    await step(page, say('版面刪掉後的卡片可以換一個'), async () => {
      const late = (await viewsIn())[0]
      await write('database.change_view', { nodeId: costs, table: spent, change: { op: 'delete', viewId: late } })
      await embeds.first().getByText('這個版面已經刪除').waitFor({ timeout: 8000 })
      await embeds.first().getByRole('button', { name: '換一個版面' }).click()
      await item('付款月曆').click()
      await embeds.first().locator('.db-days').waitFor()
      await until('saved', async () => (await viewsIn())[0] === calendar)
    })

    await step(page, say('手機寬度：詳細資訊欄插入、換版面，不撐破'), async () => {
      const phone = await viewer(browser, {
        storageState: await context.storageState(),
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        ...(engine === 'chromium' ? { isMobile: true } : {}),
      })
      const p = phone.page
      await p.goto(url)
      await p.locator('.doc-editor .doc-embed-database').first().waitFor()
      await p.getByRole('button', { name: '詳細資訊', exact: true }).first().tap()
      await p.getByRole('button', { name: '插入資料庫' }).tap()
      const window = p.getByRole('dialog', { name: '插入資料庫' })
      await window.locator('.db-picker-view').first().waitFor()
      await checkNoOverflow(p, '.db-picker-view')
      await window.getByRole('button', { name: '花費、支出、付款月曆' }).tap()
      await until('saved', async () => (await viewsIn()).length === 5)
      const mine = p.locator('.doc-editor .doc-embed-database').first()
      await mine.locator('.db-embed-switch').tap()
      await p.getByRole('menuitemradio', { name: '支出明細' }).tap()
      await mine.locator('.db-embed-table').waitFor()
      const wide = await p.evaluate(() => document.documentElement.scrollWidth)
      assert(wide <= 390, `the page is ${wide} wide`)
      const icons = (await checkIconsOpaque(p)).filter((said) => !said.includes('db-day-add'))
      assert(icons.length === 0, icons.join(', '))
      await phone.context.close()
    })

    await step(page, say('唯讀成員、檢視連結的訪客和還原點都沒有換版面的按鈕'), async () => {
      const switches = (on: Page) => on.locator('.db-embed-switch').count()
      const { id: point } = await call<{ id: string }>(page, 'timemachine.create_restore_point', { projectId })
      await page.goto(`${url}?at=${point}`)
      await embeds.first().locator('.db-embed-view').waitFor()
      assert((await switches(page)) === 0, 'none in a restore point')

      const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
      const bob = await viewer(browser)
      await bob.page.goto(`${base}${invite.path}`)
      await bob.page.locator('input[name="displayName"]').fill('小布')
      await bob.page.locator('input[name="password"]').fill('correct horse battery')
      await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
      await removeSamples(bob.page)
      await call(page, 'members.add', { projectId, username: 'bob', role: 'view' })
      await bob.page.goto(url)
      await bob.page.locator('.doc-editor .db-embed-view').first().waitFor()
      assert((await switches(bob.page)) === 0, 'none for one who may only look')
      await bob.context.close()

      const made = await call<unknown>(page, 'links.open', { projectId, nodeId: doc, library: false })
      const link = JSON.stringify(made).match(/https?:[^"]+\/share#[A-Za-z0-9_-]+/)?.[0]
      assert(link, 'a link')
      const guest = await viewer(browser)
      await guest.page.goto(link)
      await guest.page.locator('.doc-editor .db-embed-view').first().waitFor()
      assert((await switches(guest.page)) === 0, 'none for a visitor')
      await guest.context.close()
    })
  } finally {
    await browser.close()
    await stopServer(server)
    rmSync(dataDir, { recursive: true, force: true })
  }
}

await Promise.all((['chromium', 'webkit'] as const).map((engine, i) => run(engine, PORT + i)))
finish()
