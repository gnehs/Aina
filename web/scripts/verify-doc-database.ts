/**
 * Databases shown in a doc, in headless Chromium and WebKit against a real server: the four views, a row
 * opened and changed, a new one, two views of one table, another browser's change arriving without a
 * timer, a view that was deleted, reads that fail or are slow, a restore point and a view link's visitor,
 * and the ways a press inside the block could have damaged the doc around it. Also measured: opening a doc
 * with five databases, one of ten thousand rows, typing in it, and the requests it makes while nothing changes.
 *
 * Screenshots go to web/out/doc-database/, the chosen ones to docs/decisions/assets/doc-database-*.png.
 * Exits non-zero on any failed step or console error.
 *
 * Each engine goes through it in four tracks at the same time, each with a server and a browser of its own.
 * The account they start from is made once, and copied.
 *
 *   bun run --cwd web verify doc-database     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-doc-database.ts    takes that port and the eight after it
 */
import { type Browser, type BrowserContextOptions, chromium, type Locator, type Page, webkit } from 'playwright'
import {
  type Account,
  addRow,
  assert,
  atRest,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  createScript,
  prepareAccount,
  startWorkspace,
  withoutSamples,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3910)

const {
  track,
  openTab,
  shot: picture,
  finish,
} = createScript({
  name: 'doc-database',
  // A database a visitor may not see. While a request is being intercepted, WebKit also fetches past what the page
  // preloaded; Chromium says it in other words, which are not expected.
  expected: /the server responded with a status of (404|409)|make sure it wasn't preloaded for nothing/,
  // WebKit's own inspector styles the bare /healthz page, which that page's policy then refuses aloud.
  // And the save that one step turns away.
  expectedFrom: /\/healthz$|^web-inspector:|database\.save_rows$/,
  pictures: {
    'table-and-calendar': 'doc-database-table-calendar',
    'timeline-and-gallery': 'doc-database-timeline-gallery',
    'row-window': 'doc-database-row',
    'view-gone': 'doc-database-view-gone',
    'mobile-dark': 'doc-database-mobile-dark',
  },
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

const today = new Date()
const day = (n: number) =>
  `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(n).padStart(2, '0')}`

/** The embeds of the doc in order, as laid out below. */
const embed = (page: Page, i: number) => page.locator('.doc-editor .doc-embed-database').nth(i)
/** Scrolls there, which is what has it read, and waits for what it shows. */
async function shown(block: Locator, sel = '.db-embed-body') {
  await block.scrollIntoViewIfNeeded()
  await block.locator(sel).waitFor()
}

/** The doc's blocks as the server has them. */
const blocksOf = (page: Page, projectId: string, nodeId: string) =>
  call<{ ids: string[] }>(page, 'doc.blocks', { projectId, nodeId }).then((r) => r.ids)

async function until(what: string, ok: () => Promise<boolean>, within = 8000) {
  const end = Date.now() + within
  while (!(await ok())) {
    assert(Date.now() < end, `timed out: ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

type Engine = 'chromium' | 'webkit'

/** A row of steps with a server, a browser and 小安 to itself, and the doc with its five databases. */
async function desk(engine: Engine, port: number, account: Account) {
  const step = track()
  const { base, browser } = await startWorkspace(port, {
    engine: { chromium, webkit }[engine],
    data: account.data,
  })
  const say = (s: string) => `${engine}: ${s}`
  // Pictures from one engine: taking one in WebKit puts a stylesheet in the page, which its policy refuses aloud.
  const shot = async (page: Page, name: string) => {
    if (engine === 'chromium') await picture(page, name)
  }
  const { page, context } = await viewer(browser, { storageState: account.login })
  // Playwright's WebKit still goes back a page on Backspace outside a field, which Safari no longer does.
  // Heard after everything on the page has had the key.
  if (engine === 'webkit') {
    await context.addInitScript(() =>
      addEventListener('keydown', (e) => {
        const at = e.target as HTMLElement
        if ((e as KeyboardEvent).key === 'Backspace' && !at.isContentEditable && !/^(INPUT|TEXTAREA)$/.test(at.tagName))
          e.preventDefault()
      }),
    )
  }
  await page.goto(base)
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()

  const projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const write = async <T>(name: string, input: object) =>
    call<T>(page, name, { projectId, basis: await basis(), ...input })
  const node = async (kind: string, title: string, parentId: string | null = null) =>
    (await write<{ id: string }>('tree.create_node', { parentId, kind, title })).id

  const doc = await node('doc', '行程')
  const costs = await node('database', '花費', doc)
  await write('database.change_schema', {
    nodeId: costs,
    ops: [
      { op: 'add', name: '金額', type: 'number' },
      { op: 'add', name: '收據', type: 'file' },
    ],
  })
  const { tables } = await call<{ tables: { id: string }[] }>(page, 'database.table_names', {
    projectId,
    nodeId: costs,
  })
  const table = tables[0]?.id ?? ''
  await write('database.write_rows', {
    nodeId: costs,
    table,
    rows: Array.from({ length: 25 }, (_, i) => ({
      cells: { 名稱: `花費 ${i + 1}`, 日期: day(i + 1), 金額: (i + 1) * 100 },
    })),
  })
  const addView = async (name: string, type: string) =>
    (await write<{ viewId: string }>('database.change_view', { nodeId: costs, change: { op: 'add', name, type } }))
      .viewId
  const calendar = await addView('行事曆', 'calendar')
  const timeline = await addView('時間軸', 'timeline')
  const gallery = await addView('收據牆', 'gallery')
  const doomed = await addView('快刪掉', 'table')
  const hidden = await node('database', '不公開')
  const at = (nodeId: string, view?: string) => `aina://database/${nodeId}${view ? `?view=${view}` : ''}`
  await write('doc.insert_blocks', {
    nodeId: doc,
    afterBlockId: null,
    markdown: [
      '出發前看一下花費。',
      `![花費](${at(costs, table)})`,
      `![花費](${at(costs, calendar)})`,
      `![花費](${at(costs, timeline)})`,
      `![花費](${at(costs, gallery)})`,
      `![花費](${at(costs, doomed)})`,
      `![不公開](${at(hidden)})`,
      '結尾。',
    ].join('\n\n'),
  })
  const url = `${base}/p/${projectId}/n/${doc}`
  const intact = await blocksOf(page, projectId, doc)
  const same = async (when: string) => {
    // Longer than a pause in typing takes to be saved.
    await page.waitForTimeout(1000)
    const now = await blocksOf(page, projectId, doc)
    assert(String(now) === String(intact), `${when} changed the doc's blocks: ${intact.length} -> ${now.length}`)
  }
  const rows = () =>
    call<{ rows: { id: string; cells: Record<string, unknown> }[] }>(page, 'database.rows', {
      projectId,
      nodeId: costs,
    }).then((r) => r.rows)
  const names = async () => (await rows()).map((r) => r.cells.col_name)
  const [tableBox, calendarBox, timelineBox, galleryBox, doomedBox] = [0, 1, 2, 3, 4].map((i) => embed(page, i))
  assert(tableBox && calendarBox && timelineBox && galleryBox && doomedBox, 'five embeds')
  const rowWindow = page.locator('.db-row-dialog')
  const tableRows = tableBox.locator('tbody tr')
  /** The doc without the block of the table, and with the view of the last one deleted: what comes first is the calendar. */
  const thinned = async () => {
    await write('doc.delete_blocks', { nodeId: doc, blockIds: [intact[1]] })
    await write('database.change_view', { nodeId: costs, change: { op: 'delete', viewId: doomed } })
  }
  /**
   * A page that has read nothing yet, and from there to the doc. What a step does to the reads starts in between:
   * WebKit, while requests are taken over, says of the page's own script that it was fetched for nothing.
   */
  const fresh = async () => {
    await page.goto(`${base}/p/${projectId}`)
    await page.getByRole('navigation', { name: '側邊欄' }).getByText('行程', { exact: true }).waitFor()
  }
  const toDoc = () => page.getByRole('navigation', { name: '側邊欄' }).getByText('行程', { exact: true }).click()
  /** Someone with an account of their own, in no project yet. */
  const invited = async (username: string, name: string) => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username, isAdmin: false })
    const made = await viewer(browser)
    await withoutSamples(made.context)
    await made.page.goto(`${base}${invite.path}`)
    await made.page.locator('input[name="displayName"]').fill(name)
    await made.page.locator('input[name="password"]').fill('correct horse battery')
    await made.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await made.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    return made
  }
  return {
    ...{ step, say, shot, base, browser, page, context, projectId, basis, write, node, at, url, doc, costs, table },
    ...{ doomed, intact, same, rows, names, tableBox, calendarBox, timelineBox, galleryBox, rowWindow, tableRows },
    ...{ thinned, invited, fresh, toDoc },
  }
}

/** What 小安 does in the doc, while someone else changes it. */
async function inTheDoc(engine: Engine, port: number, account: Account) {
  const {
    step,
    say,
    shot,
    browser,
    page,
    context,
    projectId,
    write,
    url,
    doc,
    costs,
    doomed,
    intact,
    same,

    names,
    tableBox,
    calendarBox,
    timelineBox,
    galleryBox,
    rowWindow,
    tableRows,
  } = await desk(engine, port, account)

  await step(page, say('舊寫法 tbl_ 的嵌入直接顯示表格的前 10 列，按「顯示更多」再多 20 列'), async () => {
    await page.goto(url)
    await shown(tableBox)
    await until('10 rows', async () => (await tableRows.count()) === 10)
    await tableBox.getByRole('button', { name: '顯示更多' }).click()
    await until('all 25 rows', async () => (await tableRows.count()) === 25)
    await same('show more')
  })

  await step(page, say('月曆、時間軸和圖庫各自顯示，不在裡面上下捲'), async () => {
    await shown(calendarBox, '.db-days')
    await calendarBox.locator('.db-event').first().waitFor()
    await shot(page, 'table-and-calendar')
    await shown(timelineBox, '.db-lines')
    await until('10 bars', async () => (await timelineBox.locator('.db-line').count()) === 10)
    // Its first rows may all be over by now, and then it opens where they are.
    const inSight = await timelineBox.locator('.db-lines-scroll').evaluate((el) => {
      const [box, corner] = [el, el.querySelector('.db-lines-corner')].map((x) => x?.getBoundingClientRect())
      return [...el.querySelectorAll('.db-bar')].filter((bar) => {
        const { left, right } = bar.getBoundingClientRect()
        return !!box && !!corner && right > corner.right && left < box.right
      }).length
    })
    assert(inSight > 0, 'no bar in sight in the timeline')
    await shown(galleryBox, '.db-cards')
    await until('6 cards', async () => (await galleryBox.locator('.db-card').count()) === 6)
    await timelineBox.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await shot(page, 'timeline-and-gallery')
    for (const box of [calendarBox, timelineBox, galleryBox]) {
      const scrolls = await box.evaluate((el) =>
        [...el.querySelectorAll('*')]
          .filter((x) => x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY))
          .map((x) => x.className),
      )
      assert(scrolls.length === 0, `scrolls up and down inside: ${scrolls.join()}`)
    }
    // The handle beside a block fades in where the pointer is.
    await atRest(page.locator('body'), { subtree: true })
    // A day's "+" is transparent until the pointer is over its day, as on the database's own page.
    const icons = (await checkIconsOpaque(page)).filter((said) => !said.includes('db-day-add'))
    assert(icons.length === 0, icons.join(', '))
    await checkNoOverflow(page, '.doc-embed-database > div > div > .db-embed-head')
  })

  await step(page, say('點一列打開視窗改名字，同一張表的另一個版面馬上跟著變，重新整理後還在'), async () => {
    await shown(tableBox)
    await tableRows.first().locator('button').click()
    await rowWindow.getByRole('button', { name: /名稱/ }).click()
    await rowWindow.locator('input, textarea').first().fill('清水寺門票')
    await page.keyboard.press('Enter')
    // Well within the two seconds the clock is asked at: the calendar shares the table, not the server's answer.
    await calendarBox.getByText('清水寺門票').waitFor({ timeout: 1000 })
    await shot(page, 'row-window')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await rowWindow.waitFor({ state: 'hidden' })
    await until('saved', async () => (await names()).includes('清水寺門票'))
    await page.reload()
    await shown(tableBox)
    await tableBox.getByText('清水寺門票').waitFor()
  })

  await step(
    page,
    say('點過一列再按 Backspace、全選、剪下，文件一塊都沒少；視窗裡按 Cmd+Z、貼圖片也不動文件'),
    async () => {
      await tableRows.nth(1).locator('button').click()
      await rowWindow.getByRole('button', { name: /名稱/ }).click()
      await rowWindow.locator('input, textarea').first().waitFor()
      for (let i = 0; i < 4; i++) await page.keyboard.press('ControlOrMeta+z')
      await page.evaluate(() => {
        const data = new DataTransfer()
        data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' }))
        document.activeElement?.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        )
      })
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await rowWindow.waitFor({ state: 'hidden' })
      for (const key of ['Backspace', 'Delete']) await page.keyboard.press(key)
      await same('keys after a row')
      // On the block itself, where nothing in particular is pressed.
      await tableBox.locator('.db-embed-name').click()
      for (const key of ['Backspace', 'ControlOrMeta+a', 'Backspace', 'ControlOrMeta+a', 'ControlOrMeta+x']) {
        await page.keyboard.press(key)
      }
      await same('keys on the block')
    },
  )

  await step(page, say('按「新增」開出新的一列，打完名字就在這一塊裡'), async () => {
    await addRow(tableBox.getByRole('button', { name: '新增' }))
    await rowWindow.locator('input, textarea').first().fill('新的花費')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await rowWindow.waitFor({ state: 'hidden' })
    await tableBox.getByText('新的花費').waitFor()
    await until('saved', async () => (await names()).includes('新的花費'))
  })

  await step(page, say('視窗打到一半時區塊被別人搬走、再刪掉，視窗還在，打的字存得進去'), async () => {
    await tableRows.nth(3).locator('button').click()
    await rowWindow.getByRole('button', { name: /名稱/ }).click()
    const input = rowWindow.locator('input, textarea').first()
    await input.fill('打到一半')
    // Someone else moves the words above the block to below it, so the block moves up.
    const other = await viewer(browser, { storageState: await context.storageState() })
    await other.page.goto(url)
    await other.page.getByText('出發前看一下花費。').click()
    await other.page.keyboard.press('ControlOrMeta+Shift+ArrowDown')
    await until('moved here too', async () =>
      page.evaluate(() => {
        const block = document.querySelector('.doc-editor .doc-embed-database')
        const words = [...document.querySelectorAll('.doc-editor [data-content-type="paragraph"]')].find((p) =>
          p.textContent?.startsWith('出發前'),
        )
        return !!block && !!words && !!(block.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING)
      }),
    )
    assert((await input.inputValue()) === '打到一半', 'what was typed is still there after the move')
    await other.context.close()
    const [, first] = intact
    await write('doc.delete_blocks', { nodeId: doc, blockIds: [first] })
    await until('the block is gone', async () => (await page.locator('.doc-embed-database').count()) === 5)
    assert((await input.inputValue()) === '打到一半', 'what was typed is still there')
    await page.keyboard.press('Enter')
    await until('saved', async () => (await names()).includes('打到一半'))
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await rowWindow.waitFor({ state: 'hidden' })
  })

  await step(page, say('存不進去時表頭寫「有修改還沒存好」，存好後自己消失'), async () => {
    const turnedAway = '**/api/actions/database.save_rows'
    await page.route(turnedAway, (route) => route.fulfill({ status: 500, body: '' }))
    // The table's block went in the step above, so the calendar leads now.
    const first = embed(page, 0)
    await shown(first, '.db-days')
    await first.locator('.db-event').nth(5).click()
    await rowWindow.getByRole('button', { name: /名稱/ }).click()
    await rowWindow.locator('input, textarea').first().fill('晚點才存得進去')
    await page.keyboard.press('Enter')
    await rowWindow.getByText('有修改還沒存好').waitFor()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await rowWindow.waitFor({ state: 'hidden' })
    await first.getByText('有修改還沒存好').waitFor()
    await page.unroute(turnedAway)
    await until('saved', async () => (await names()).includes('晚點才存得進去'), 20000)
    await first.getByText('有修改還沒存好').waitFor({ state: 'hidden' })
  })

  await step(page, say('Markdown 模式的預覽也顯示資料庫'), async () => {
    await page.getByRole('button', { name: 'Markdown' }).click()
    const preview = page.locator('.doc-embed-database').first()
    await preview.scrollIntoViewIfNeeded()
    await preview.locator('.db-embed-body').waitFor()
    await page.getByRole('button', { name: 'Markdown' }).click()
    assert((await blocksOf(page, projectId, doc)).length === intact.length - 1, 'the preview changed the doc')
  })

  await step(page, say('版面被刪掉後寫「這個版面已經刪除」，不換成別的版面'), async () => {
    // One block fewer since the step above.
    const last = embed(page, 3)
    await shown(last)
    await write('database.change_view', { nodeId: costs, change: { op: 'delete', viewId: doomed } })
    await last.getByText('這個版面已經刪除').waitFor({ timeout: 8000 })
    assert((await last.locator('table').count()) === 0, 'no other view in its place')
    await shot(page, 'view-gone')
    await last.getByRole('button', { name: '打開' }).waitFor()
  })
}

/** What is asked of the server while nothing changes, and while it is slow and everything does. */
async function asking(engine: Engine, port: number, account: Account) {
  const {
    step,
    say,
    base,
    browser,
    page,
    context,
    projectId,
    basis,
    write,
    url,
    costs,
    table,
    rows,
    tableBox,
    thinned,
    fresh,
    toDoc,
  } = await desk(engine, port, account)

  await page.goto(url)
  await shown(tableBox)
  await step(page, say('沒有人改東西時不多問；另一個瀏覽器改了，這邊自己更新'), async () => {
    await tableBox.scrollIntoViewIfNeeded()
    await page.waitForTimeout(3000)
    let asked = 0
    const count = (r: { url(): string }) => {
      if (/database\.(rows|table_names)$/.test(r.url())) asked++
    }
    page.on('request', count)
    // Longer than any of the turns something is asked for at.
    await page.waitForTimeout(4500)
    page.off('request', count)
    assert(asked === 0, `${asked} requests about databases while nothing changed`)
    const other = await viewer(browser, { storageState: await context.storageState() })
    await other.page.goto(`${base}/p/${projectId}/n/${costs}`)
    const third = (await rows())[2]?.id
    await call(other.page, 'database.write_rows', {
      projectId,
      basis: await basis(),
      nodeId: costs,
      table,
      rows: [{ rowId: third, cells: { 名稱: '別人改的' } }],
    })
    await tableBox.getByText('別人改的').waitFor({ timeout: 8000 })
    await other.context.close()
  })

  await thinned()
  await step(page, say('讀得慢又一直有人在改時，照樣讀得出來'), async () => {
    const slow = '**/api/actions/database.table_names'
    await fresh()
    await page.route(slow, async (route) => {
      await new Promise((r) => setTimeout(r, 5000))
      await route.fallback()
    })
    await toDoc()
    const first = embed(page, 0)
    await first.scrollIntoViewIfNeeded()
    let changing = true
    const others = (async () => {
      for (let i = 0; changing; i++) {
        await write('database.write_rows', { nodeId: costs, table, rows: [{ cells: { 名稱: `一直在改 ${i}` } }] })
        await new Promise((r) => setTimeout(r, 700))
      }
    })()
    try {
      await first.locator('.db-days').waitFor({ timeout: 15000 })
    } finally {
      changing = false
      await others
      await page.unroute(slow)
    }
  })
}

/** A server that does not answer, and the doc as it was at a restore point. */
async function failingAndPast(engine: Engine, port: number, account: Account) {
  const {
    step,
    say,
    shot,
    base,
    page,
    projectId,
    write,
    node,
    at,
    url,
    costs,
    table,
    rows,
    names,
    thinned,
    fresh,
    toDoc,
  } = await desk(engine, port, account)

  await thinned()
  await step(page, say('第一次讀不到時有「再試一次」，不用按也會自己恢復；已經刪除的版面不會一直重問'), async () => {
    const reads = /\/api\/actions\/database\.(rows|table_names)$/
    const down = new Set(['database.table_names', 'database.rows'])
    const turnedAway: string[] = []
    await fresh()
    await page.route(reads, async (route) => {
      const name = route.request().url().split('/').at(-1) ?? ''
      if (!down.has(name)) return route.fallback()
      turnedAway.push(name)
      await route.fulfill({ status: 409, body: '' })
    })
    await toDoc()
    const first = embed(page, 0)
    await first.scrollIntoViewIfNeeded()
    for (const name of ['database.table_names', 'database.rows']) {
      await until(
        `${name} is asked again by itself`,
        async () => turnedAway.filter((n) => n === name).length > 1,
        12000,
      )
      await first.getByRole('button', { name: '再試一次' }).waitFor()
      down.delete(name)
    }
    await first.locator('.db-days').waitFor()
    await page.unroute(reads)
    const last = embed(page, 3)
    await last.scrollIntoViewIfNeeded()
    await last.getByText('這個版面已經刪除').waitFor()
    await page.waitForTimeout(2500)
    let asked = 0
    const count = (r: { url(): string }) => {
      if (reads.test(r.url())) asked++
    }
    page.on('request', count)
    await page.waitForTimeout(4500)
    page.off('request', count)
    assert(asked === 0, `${asked} requests about a view that is gone`)
  })

  await step(page, say('還原點裡看到當時的內容，沒有「新增」'), async () => {
    const { id: point } = await call<{ id: string }>(page, 'timemachine.create_restore_point', {
      projectId,
      name: '出發前',
    })
    const fifth = (await rows())[4]?.id
    const was = (await names())[4]
    await write('database.write_rows', {
      nodeId: costs,
      table,
      rows: [{ rowId: fifth, cells: { 名稱: '還原點之後' } }],
    })
    await page.goto(`${url}?at=${point}`)
    const first = embed(page, 0)
    await shown(first, '.db-days')
    await first.getByText(String(was), { exact: true }).waitFor()
    assert((await page.getByText('還原點之後').count()) === 0, 'shows the past')
    assert((await first.getByRole('button', { name: '新增' }).count()) === 0, 'nothing to add')
    await page.goto(url)
  })

  await step(page, say('還原點裡看得到後來改名又刪掉的資料庫；當時不在的只說找不到'), async () => {
    const old = await node('doc', '舊行程')
    const hotels = await node('database', '住宿')
    const absent = await node('database', '當時在垃圾桶')
    await write('tree.set_icon', { nodeId: hotels, icon: 'map-point' })
    await write('database.write_rows', { nodeId: hotels, rows: [{ cells: { 名稱: '鴨川旅館' } }] })
    const { viewId } = await write<{ viewId: string }>('database.change_view', {
      nodeId: hotels,
      change: { op: 'add', name: '住哪裡', type: 'gallery' },
    })
    await write('doc.insert_blocks', {
      nodeId: old,
      afterBlockId: null,
      markdown: [at(hotels, viewId), at(absent), at(`${hotels.slice(0, -4)}0000`)].map((a) => `![](${a})`).join('\n\n'),
    })
    await write('tree.delete_node', { nodeId: absent })
    const { id: point } = await call<{ id: string }>(page, 'timemachine.create_restore_point', { projectId })
    await write('tree.restore_node', { nodeId: absent })
    await write('tree.rename_node', { nodeId: hotels, title: '飯店' })
    await write('tree.set_icon', { nodeId: hotels, icon: null })
    await write('tree.delete_node', { nodeId: hotels })

    await page.goto(`${base}/p/${projectId}/n/${old}?at=${point}`)
    const first = embed(page, 0)
    await shown(first, '.db-cards')
    await first.getByText('鴨川旅館').waitFor()
    const head = await first.locator('.db-embed-head').innerText()
    assert(head.includes('住宿') && head.includes('住哪裡') && !head.includes('飯店'), `called what it was: ${head}`)
    assert((await first.locator('.db-embed-head [data-icon="map-point"]').count()) === 1, 'with the icon it had')
    assert((await first.getByRole('button', { name: '新增' }).count()) === 0, 'nothing to add')
    const cards = page.locator('.doc-editor .doc-embed')
    await until('two that are not there', async () => (await cards.count()) === 2)
    const [trashed, never] = await cards.evaluateAll((all) => all.map((x) => x.outerHTML))
    assert(trashed === never && trashed?.includes('找不到這個節點'), `told apart: ${trashed} / ${never}`)
    await shot(page, 'past')
    await first.getByRole('button', { name: '打開' }).click()
    await page.waitForURL((u) => u.pathname.endsWith(`/n/${hotels}`) && u.searchParams.get('at') === point)
    await page.locator('.db-cards').getByText('鴨川旅館').waitFor()
    await page.getByRole('button', { name: /住哪裡/ }).waitFor()

    const lookedAt = '**/api/actions/timemachine.node_at'
    await page.route(lookedAt, (route) =>
      route.request().postDataJSON().nodeId === hotels ? route.fulfill({ status: 409, body: '' }) : route.fallback(),
    )
    await page.goBack()
    await page.locator('.doc-editor .doc-embed').getByRole('button', { name: '再試一次' }).waitFor()
    await page.unroute(lookedAt)
    await first.getByText('鴨川旅館').waitFor()
    await page.goto(url)
  })
}

/** Who else looks at the doc: each in a browser window of their own, so they do so at the same time. */
async function others(engine: Engine, port: number, account: Account) {
  const {
    say,
    shot,
    base,
    browser,
    page,
    context,
    projectId,
    write,
    node,
    at,
    url,
    doc,
    costs,
    table,
    rows,
    thinned,
    invited,
  } = await desk(engine, port, account)

  await thinned()
  // 小安's page stays where it is, and only asks the server for things.
  const removed = track()
  const looking = track()
  const phones = track()
  const stranded = async () => {
    await removed(page, say('打到一半時被移出那個專案：說的是不在專案裡，打的字還在'), async () => {
      const made = await call<{ id: string }>(page, 'projects.create', { name: '共用的旅費' })
      const shared = async <T>(name: string, input: object) =>
        call<T>(page, name, {
          projectId: made.id,
          basis: (await call<{ basis: number }>(page, 'projects.get', { projectId: made.id })).basis,
          ...input,
        })
      const { id: fares } = await shared<{ id: string }>('tree.create_node', {
        ...{ parentId: null, kind: 'database', title: '車資' },
      })
      await shared('database.write_rows', { nodeId: fares, rows: [{ cells: { 名稱: '新幹線' } }] })
      const trip = await node('doc', '交通')
      await write('doc.insert_blocks', { nodeId: trip, afterBlockId: null, markdown: `![](${at(fares)})` })
      const dan = await invited('dan', '小丹')
      const { members } = await call<{ members: { userId: string; username: string }[] }>(page, 'members.add', {
        ...{ projectId: made.id, username: 'dan', role: 'use' },
      })
      const userId = members.find((m) => m.username === 'dan')?.userId
      await call(page, 'members.add', { projectId, username: 'dan', role: 'use' })
      // Opened once, so its tree is among those this tab knows.
      await dan.page.goto(`${base}/p/${made.id}/n/${fares}`)
      await dan.page.getByText('新幹線').waitFor()
      await dan.page.goto(`${base}/p/${projectId}/n/${trip}`)
      const first = embed(dan.page, 0)
      await shown(first, 'tbody tr')
      await first.locator('tbody tr button').first().click()
      const window = dan.page.locator('.db-row-dialog')
      await window.getByRole('button', { name: /名稱/ }).click()
      await window.locator('input, textarea').first().fill('新幹線自由席')
      await call(page, 'members.remove', { projectId: made.id, userId })
      const card = dan.page.locator('.stranded')
      await card.waitFor()
      const said = (await card.textContent()) ?? ''
      assert(
        said.includes('車資') && said.includes('不在這個專案裡') && !said.includes('只能檢視'),
        `says why: ${said}`,
      )
      const kept = await card.getByRole('textbox').inputValue()
      assert(kept.includes('新幹線自由席'), `what was typed is kept: ${kept}`)
      await window.waitFor({ state: 'hidden' })
      await dan.page.locator('.doc-embed').getByText('找不到這個節點').waitFor()
      await dan.context.close()
    })
  }
  const readers = async () => {
    await looking(page, say('只能看的成員看得到、打得開列，不能改，沒有「新增」'), async () => {
      const bob = await invited('bob', '小布')
      await call(page, 'members.add', { projectId, username: 'bob', role: 'view' })
      await bob.page.goto(url)
      const first = embed(bob.page, 0)
      await shown(first, '.db-days')
      await first.locator('.db-event').first().click()
      const window = bob.page.locator('.db-row-dialog')
      await window.waitFor()
      assert((await window.getByRole('button', { name: '刪除這一列' }).count()) === 0, 'nothing to delete')
      await window.getByRole('button', { name: /名稱/ }).click()
      assert((await window.locator('input:not([type=radio]), textarea').count()) === 0, 'no editor')
      await bob.page.keyboard.press('Escape')
      const adds = bob.page.locator('.doc-editor').getByRole('button', { name: '新增', exact: true })
      assert((await adds.count()) === 0, 'nothing to add')
      await bob.context.close()
    })

    await looking(page, say('檢視連結的訪客看得到範圍內的、不能改，範圍外的只說找不到'), async () => {
      const made = await call<unknown>(page, 'links.open', { projectId, nodeId: doc, library: false })
      const link = JSON.stringify(made).match(/https?:[^"]+\/share#[A-Za-z0-9_-]+/)?.[0]
      assert(link, 'a link')
      const guest = await viewer(browser)
      await guest.page.goto(link)
      const first = embed(guest.page, 0)
      await shown(first, '.db-days')
      await first.locator('.db-event').first().click()
      const window = guest.page.locator('.db-row-dialog')
      await window.waitFor()
      assert((await window.getByRole('button', { name: '刪除這一列' }).count()) === 0, 'nothing to delete')
      await window.getByRole('button', { name: /名稱/ }).click()
      assert((await window.locator('input:not([type=radio]), textarea').count()) === 0, 'no editor')
      await guest.page.keyboard.press('Escape')
      assert((await guest.page.getByRole('button', { name: '新增' }).count()) === 0, 'nothing to add')
      await guest.page.locator('.doc-embed').getByText('找不到這個節點').waitFor()
      // Another browser's change reaches a visitor by the same clock.
      await write('database.write_rows', {
        nodeId: costs,
        table,
        rows: [{ rowId: (await rows())[6]?.id, cells: { 名稱: '訪客也看到' } }],
      })
      await first.getByText('訪客也看到').waitFor({ timeout: 12000 })
      await guest.context.close()
    })
  }
  const phone = async () => {
    await phones(page, say('手機寬度、深色：四種版面都不撐破，表格左右捲'), async () => {
      const phone = await viewer(browser, {
        storageState: await context.storageState(),
        viewport: { width: 390, height: 844 },
        colorScheme: 'dark',
        hasTouch: true,
        ...(engine === 'chromium' ? { isMobile: true } : {}),
      })
      await phone.page.goto(url)
      const first = embed(phone.page, 0)
      await shown(first, '.db-month[data-compact]')
      await shot(phone.page, 'mobile-dark')
      for (const i of [1, 2]) await shown(embed(phone.page, i))
      const wide = await phone.page.evaluate(() => document.documentElement.scrollWidth)
      assert(wide <= 390, `the page is ${wide} wide`)
      await first.locator('.db-day-cell[data-today]').tap()
      for (const lang of ['en', 'ja', 'zh-CN']) {
        await phone.page.goto(`${url}?lang=${lang}`)
        for (const i of [0, 1, 2, 3]) await shown(embed(phone.page, i), '.db-embed-head')
        await checkNoOverflow(phone.page, '.doc-embed-database .db-embed-head')
        const width = await phone.page.evaluate(() => document.documentElement.scrollWidth)
        assert(width <= 390, `in ${lang} the page is ${width} wide`)
      }
      await phone.context.close()
    })
  }
  await Promise.all([stranded(), readers(), phone()])
}

const tracks = (['chromium', 'webkit'] as const).flatMap((engine) =>
  [inTheDoc, asking, failingAndPast, others].map((run) => ({ engine, run })),
)
const account = await prepareAccount(PORT + tracks.length)
await Promise.all(tracks.map(({ engine, run }, i) => run(engine, PORT + i, account)))
finish()
