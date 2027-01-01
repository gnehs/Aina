/**
 * The calendar of all projects and what a calendar leaves out, in headless Chromium and WebKit against a
 * real server: what is on it and in which color, turning projects and databases off and seeing that from
 * another browser, a project that may only be looked at, others changing and removing, projects the sidebar
 * never opened, a save that fails or whose answer is lost, a slow server, nothing to show, a phone's width, and
 * subscribing to a calendar (decision 88).
 *
 * Screenshots go to web/out/calendar-all/, the chosen ones to docs/decisions/assets/calendar-all-*.png.
 * Exits non-zero on any failed step or console error.
 *
 * Each engine goes through it in five tracks at the same time, each with a server and a browser of its own. The people
 * and projects they start from are made once, and copied.
 *
 *   bun run --cwd web verify calendar-all     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-calendar-all.ts    takes that port and the ten after it
 *   VERIFY_TODAY=2027-01-31 bun scripts/verify-calendar-all.ts    as if it were that day in the browser
 */
import { spawnSync } from 'node:child_process'
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  chromium,
  type Dialog,
  type Locator,
  type Page,
  webkit,
} from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  lookAgain,
  must,
  signUp,
  startWorkspace,
  tool,
  withoutSamples,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3921)
const TODAY = process.env.VERIFY_TODAY
const REPO = new URL('../..', import.meta.url).pathname

const {
  track,
  openTab,
  shot: picture,
  finish,
} = createScript({
  name: 'calendar-all',
  // A connection that is taken away on purpose.
  expected:
    /ERR_INTERNET_DISCONNECTED|ERR_FAILED|Failed to load resource|Load failed|access control checks|using link preload/,
  expectedFrom: /\/healthz$|^web-inspector:/,
  pictures: {
    month: 'calendar-all-month',
    list: 'calendar-all-list',
    mobile: 'calendar-all-mobile',
    shown: 'calendar-all-shown',
    dark: 'calendar-all-dark',
  },
})

async function viewer(browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    ...options,
  })
  if (TODAY) await context.clock.install({ time: `${TODAY}T10:00:00+08:00` })
  await context.addInitScript(() => {
    // Chromium's word that a ResizeObserver could not keep up within one frame, which toasts arriving as a page is
    // opened bring about. Nothing is wrong by it: the rest is heard in the next frame.
    window.addEventListener('error', (e) => e.message.startsWith('ResizeObserver loop') && e.preventDefault())
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} at ${e.sourceFile}:${e.lineNumber}`)
    })
  })
  return { context, page: await openTab(context) }
}

const today = TODAY ?? new Date().toLocaleDateString('sv', { timeZone: 'Asia/Taipei' })
/** A day of this month, so that it is on the screen whatever the day is. */
const mid = (n: number) => `${today.slice(0, 8)}${String(n).padStart(2, '0')}`

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function until(what: string, ok: () => Promise<boolean>, within = 10_000) {
  const end = Date.now() + within
  while (!(await ok())) {
    assert(Date.now() < end, `timed out: ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** A project as `by` uses it on the server at `base`. */
function projectOf(by: Page, base: string, projectId: string) {
  const basis = async () => (await call<{ basis: number }>(by, 'projects.get', { projectId })).basis
  const write = async <T>(action: string, input: object) =>
    call<T>(by, action, { projectId, basis: await basis(), ...input })
  const databaseOf = ({ nodeId, tableId, columns }: Table) => {
    const column = (label: string) => columns.find((c) => c.name === label)?.id as string
    const rows = (list: Record<string, string>[]) =>
      write('database.write_rows', { nodeId, table: tableId, rows: list.map((cells) => ({ cells })) })
    const cell = async (title: string, label: string) =>
      (await call<Read>(by, 'database.rows', { projectId, nodeId })).rows.find((r) => r.cells[column('名稱')] === title)
        ?.cells[column(label)]
    return { nodeId, tableId, columns, column, rows, cell }
  }
  const database = async (title: string, dates: readonly string[] = [], timeline = false) => {
    const nodeId = (await write<{ id: string }>('tree.create_node', { parentId: null, kind: 'database', title })).id
    for (const column of dates)
      await write('database.change_schema', { nodeId, ops: [{ op: 'add', name: column, type: 'date' }] })
    const { tableId, columns } = await call<Read>(by, 'database.rows', { projectId, nodeId })
    const made = databaseOf({ nodeId, tableId, columns })
    const { viewId } = await write<{ viewId: string }>('database.change_view', {
      nodeId,
      change: { op: 'add', name: '版面', type: timeline ? 'timeline' : 'calendar' },
    })
    if (timeline)
      await write('database.change_view', {
        nodeId,
        change: { op: 'set', viewId },
        config: { date: made.column('日期'), end: made.column(dates[0] as string) },
      })
    return made
  }
  return { projectId, write, database, databaseOf, url: `${base}/p/${projectId}/calendar` }
}

type Table = { nodeId: string; tableId: string; columns: { id: string; name: string }[] }
type Read = Omit<Table, 'nodeId'> & { rows: { id: string; cells: Record<string, string> }[] }

const create = async (by: Page, base: string, name: string) =>
  projectOf(by, base, (await call<{ id: string }>(by, 'projects.create', { name })).id)

/** The people and the projects every track goes on from, in a folder to be copied, and who is logged in there. */
async function prepare(port: number) {
  const { base, setup, browser, dataDir, stop } = await startWorkspace(port)
  const { page, context } = await viewer(browser)
  await signUp(page, setup)
  const invited = async (username: string, name: string) => {
    const { path } = await call<{ path: string }>(page, 'admin.create_invite', { username, isAdmin: false })
    const made = await viewer(browser)
    await withoutSamples(made.context)
    await made.page.goto(`${base}${path}`)
    await made.page.locator('input[name="displayName"]').fill(name)
    await made.page.locator('input[name="password"]').fill('correct horse battery')
    await made.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await made.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    return made
  }
  const joining = Promise.all([invited('bob', '阿柏'), invited('carol', '小卡')])
  const project = (name: string, by: Page = page) => create(by, base, name)

  const trip = await project('京都旅行')
  const plans = await trip.database('行程')
  await plans.rows([
    { 名稱: '清水寺', 日期: mid(10) },
    { 名稱: '嵐山小火車', 日期: `${mid(12)}T10:30` },
  ])
  const stays = await trip.database('住宿', ['退房'], true)
  await stays.rows([{ 名稱: '祇園町家', 日期: mid(14), 退房: mid(17) }])
  const work = await project('工作')
  const todo = await work.database('待辦')
  await todo.rows([{ 名稱: '交季報', 日期: mid(20) }])
  // What a row of 待辦 links to, shown by name in its window.
  const people = await work.database('聯絡人')
  await people.rows([{ 名稱: '會計小林', 日期: mid(3) }])
  await work.write('database.change_schema', {
    nodeId: todo.nodeId,
    ops: [{ op: 'add', name: '窗口', type: 'relation', table: people.tableId, database: people.nodeId }],
  })
  await work.write('database.write_rows', {
    nodeId: todo.nodeId,
    table: todo.tableId,
    rows: [{ cells: { 名稱: '對帳', 日期: mid(21), 窗口: '會計小林' } }],
  })
  const [bob, carol] = await joining
  const club = await project('社團', bob.page)
  const events = await club.database('活動')
  await events.rows([{ 名稱: '迎新', 日期: mid(18) }])
  await call(bob.page, 'members.add', { projectId: club.projectId, username: 'ann', role: 'view' })
  const over = await project('去年的案子')
  await (await over.database('時程')).rows([{ 名稱: '封存的事', 日期: mid(11) }])
  await call(page, 'projects.retire', { projectId: over.projectId })
  // A draft is something only an AI partner makes.
  const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })).id
  await call(page, 'agents.update', { agentId, name: 'Rakazo', canCreateProjects: true, canBrowse: false })
  const issued = await call<{ token: string }>(page, 'agents.issue_token', { agentId, name: null, expiresAt: null })
  const mcp = await connect(`${base}/mcp`, issued.token)
  const draft = must(await tool<{ id: string }>(mcp, 'create_project', { name: '草稿企劃', reason: '測試' }))
  const node = must(
    await tool<{ id: string }>(mcp, 'create_node', {
      ...{ projectId: draft.id, basis: 0, parentId: null, kind: 'database', title: '草稿行程', reason: '測試' },
    }),
  )
  const draftBasis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId: draft.id })).basis
  must(
    await tool(mcp, 'change_view', {
      ...{ projectId: draft.id, basis: await draftBasis(), nodeId: node.id, reason: '測試' },
      change: { op: 'add', name: '月曆', type: 'calendar' },
    }),
  )
  must(
    await tool(mcp, 'write_rows', {
      ...{ projectId: draft.id, basis: await draftBasis(), nodeId: node.id, reason: '測試' },
      rows: [{ cells: { 名稱: '草稿的事', 日期: mid(13) } }],
    }),
  )
  await mcp.close()
  // Where 小安 is not, until a step takes her in.
  const choir = await project('合唱團', bob.page)
  const songs = await choir.database('練唱')
  await songs.rows([{ 名稱: '開嗓', 日期: mid(9) }])
  const readers = await project('讀書會', bob.page)
  await (await readers.database('書單')).rows([{ 名稱: '讀完第一章', 日期: mid(4) }])
  const hike = await project('登山', bob.page)
  await (await hike.database('路線')).rows([{ 名稱: '陽明山', 日期: mid(5) }])

  /** Logged in, and nothing else remembered. */
  const login = async (who: { context: BrowserContext }) => ({
    cookies: (await who.context.storageState()).cookies,
    origins: [],
  })
  const logins = { ann: await login({ context }), bob: await login(bob), carol: await login(carol) }
  await browser.close()
  await stop()
  return { dataDir, logins, trip, plans, stays, work, todo, people, club, events, choir, songs, readers, hike }
}

type Made = Awaited<ReturnType<typeof prepare>>

type Engine = 'chromium' | 'webkit'

/** A row of steps with a browser and a server to itself, which goes on from what `prepare` made. */
async function desk(engine: Engine, port: number, made: Made) {
  const step = track()
  const { base, browser, dataDir } = await startWorkspace(port, {
    engine: { chromium, webkit }[engine],
    data: made.dataDir,
  })
  const say = (s: string) => `${engine}: ${s}`
  const shot = async (page: Page, name: string) => {
    if (engine === 'chromium') await picture(page, name)
  }
  const { page, context } = await viewer(browser, { storageState: made.logins.ann })
  const bob = await viewer(browser, { storageState: made.logins.bob })
  await Promise.all([page.goto(base), bob.page.goto(`${base}/healthz`)])
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()

  const project = (name: string, by: Page = page) => create(by, base, name)
  const [trip, work] = [made.trip, made.work].map((p) => projectOf(page, base, p.projectId)) as [Project, Project]
  const [club, choir, readers, hike] = [made.club, made.choir, made.readers, made.hike].map((p) =>
    projectOf(bob.page, base, p.projectId),
  ) as [Project, Project, Project, Project]
  const [plans, stays] = [trip.databaseOf(made.plans), trip.databaseOf(made.stays)]
  const [todo, people] = [work.databaseOf(made.todo), work.databaseOf(made.people)]
  const [events, songs] = [club.databaseOf(made.events), choir.databaseOf(made.songs)]

  const month = page.locator('.db-month')
  const event = (name: string, on: Page = page) => on.locator('.db-month .db-event', { hasText: name }).first()
  const dayCell = (day: string) => month.locator(`.db-day-cell[data-day="${day}"]`)
  const gone = (name: string, on: Page = page) => event(name, on).waitFor({ state: 'detached' })
  const link = () => page.locator('.sidebar-calendar')
  const panelButton = () => page.locator('.cal-tools').getByRole('button', { name: /顯示哪些/ })
  const panel = page.locator('.db-popover')
  const tick = (name: string) => panel.getByRole('checkbox', { name, exact: true })
  const openPanel = async () => {
    await panelButton().click()
    await panel.waitFor()
  }
  const closePanel = async () => {
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
  }
  const colors = () =>
    page
      .locator('.cal-legend li')
      .evaluateAll((all) => Object.fromEntries(all.map((li) => [li.textContent, li.querySelector('i')?.dataset.color])))
  const rowWindow = page.locator('.db-row-dialog')
  const closeWindow = () =>
    until('the window closes', async () => {
      await page.keyboard.press('Escape')
      return (await rowWindow.count()) === 0
    })
  const center = async (of: Locator) => {
    const box = await of.boundingBox()
    assert(box, 'not on the screen')
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const drag = async (what: Locator, to: string) => {
    const start = await center(what)
    const end = await center(dayCell(to))
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 8, start.y, { steps: 2 })
    await page.mouse.move(end.x, end.y, { steps: 8 })
    await page.mouse.up()
  }
  const all = `${base}/calendar`
  /** What the server keeps as turned off on the calendar of all projects. */
  const kept = async () => {
    const read = await call<{ hidden: { projectId: string; nodeId: string | null }[] }>(page, 'calendar.events', {
      from: today,
      to: new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10),
    })
    return read.hidden.map((h) => h.nodeId ?? h.projectId).sort()
  }
  /** As another device of the same person would. */
  const elsewhere = (projectId: string, shown: boolean, nodeId: string | null = null) =>
    call(page, 'calendar.show', { overall: true, projectId, nodeId, shown })
  const ann = await call<{ id: string }>(page, 'account.me', {})
  const join = (projectId: string, role: 'use' | 'view') =>
    call(bob.page, 'members.add', { projectId, username: 'ann', role })
  const leave = (projectId: string) => call(bob.page, 'members.remove', { projectId, userId: ann.id })
  return {
    ...{ step, say, shot, base, browser, dataDir, page, context, project, trip, plans, stays, work, todo, people },
    ...{ bob, club, events, choir, songs, readers, hike, month, event, dayCell, gone, link, panelButton, panel, tick },
    ...{ openPanel, closePanel, colors, rowWindow, closeWindow, drag, all, kept, elsewhere, ann, join, leave },
  }
}

type Project = ReturnType<typeof projectOf>

/** What is on it, turning things on and off here and in another browser, and what others change. */
async function onIt(engine: Engine, port: number, made: Made) {
  const {
    step,
    say,
    shot,
    base,
    browser,
    dataDir,
    page,
    context,
    trip,
    plans,
    stays,
    work,
    todo,
    club,
    events,
    month,
    event,
    dayCell,
    gone,
    link,
    panelButton,
    tick,
    openPanel,
    closePanel,
    colors,
    rowWindow,
    drag,
    all,
    leave,
  } = await desk(engine, port, made)

  await step(
    page,
    say('側邊欄的「行事曆」到得了，使用中的專案都在上面，草稿和封存的不在；上一頁、重新整理、⌘K 都對'),
    async () => {
      await page.goto(`${base}/p/${trip.projectId}`)
      await link().click()
      await month.waitFor()
      assert(page.url() === all, page.url())
      assert((await link().getAttribute('aria-current')) === 'page', 'marked where it is')
      assert((await page.locator('.breadcrumb li').allTextContents()).join() === '行事曆', 'breadcrumb')
      for (const name of ['清水寺', '祇園町家', '交季報', '迎新']) await event(name).waitFor()
      assert((await month.getByText('草稿的事').count()) === 0, 'a draft')
      assert((await month.getByText('封存的事').count()) === 0, 'an archived one')
      await until('three colors', async () => Object.keys(await colors()).length === 3)
      const colored = await colors()
      assert(new Set(Object.values(colored)).size === 3, JSON.stringify(colored))
      const said = await event('清水寺').getAttribute('aria-label')
      assert(said?.includes('京都旅行・行程'), `a screen reader hears the project: ${said}`)
      await dismissToasts(page)
      await shot(page, 'month')
      await checkNoOverflow(page, '.cal')
      const icons = (await checkIconsOpaque(page)).filter((found) => !found.includes('db-day-add'))
      assert(icons.length === 0, icons.join(', '))
      await page.goBack()
      await page.locator('.home-row', { hasText: '行事曆' }).waitFor()
      await page.goForward()
      await event('清水寺').waitFor()
      await page.reload()
      await event('清水寺').waitFor()
      await page.keyboard.press('ControlOrMeta+k')
      await page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' }).fill('行事曆')
      await page.getByRole('option', { name: /所有專案/ }).click()
      await event('清水寺').waitFor()
      assert(page.url() === all, page.url())
    },
  )

  await step(page, say('沒展開過的專案：打開有關聯的名稱、到得了資料庫、拖動和復原'), async () => {
    await page.evaluate(() => localStorage.removeItem('aina-expanded'))
    await page.goto(all)
    await event('對帳').click()
    await rowWindow.getByText('會計小林').first().waitFor()
    await rowWindow.getByRole('button', { name: '打開「待辦」' }).click()
    await page.waitForURL(new RegExp(`/p/${work.projectId}/n/${todo.nodeId}`))
    await page.goto(all)
    await dismissToasts(page)
    await drag(event('交季報'), mid(22))
    await until('saved', async () => (await todo.cell('交季報', '日期')) === mid(22))
    await page.locator('.aina-toast', { hasText: '「交季報」改到' }).getByRole('button', { name: '復原' }).click()
    await until('undone', async () => (await todo.cell('交季報', '日期')) === mid(20))
  })

  await step(page, say('只能檢視的專案不能拖；新增照專案分組、不列它，上次用的排最前面'), async () => {
    await event('迎新').focus()
    await page.keyboard.press('Shift+ArrowRight')
    await page.waitForTimeout(800)
    assert((await events.cell('迎新', '日期')) === mid(18), 'not moved')
    await page.locator('.cal-tools').getByRole('button', { name: '新增' }).click()
    const pick = page.locator('.cal-add-to')
    await pick.waitFor()
    const groups = await pick.locator('section h3').allTextContents()
    assert(groups.join() === '京都旅行,工作', `grouped by project: ${groups.join()}`)
    await pick.locator('section', { hasText: '工作' }).getByRole('button', { name: '待辦' }).click()
    const newRow = page.locator('.db-form-dialog')
    await newRow.locator('textarea').first().fill('新的待辦')
    await newRow.getByRole('button', { name: '新增', exact: true }).click()
    await newRow.waitFor({ state: 'hidden' })
    await event('新的待辦').waitFor()
    await until('saved', async () => (await todo.cell('新的待辦', '日期')) === today)
    await dayCell(mid(8)).hover()
    await dayCell(mid(8)).locator('.db-day-add').click()
    const first = pick.locator('button:not(.aina-dialog-close)').first()
    await first.waitFor()
    assert((await first.textContent()) === '待辦', 'the last one used comes first')
    assert((await pick.locator('section h3').first().textContent()) === '工作', 'and its project')
    await until('focus', () => first.evaluate((el) => el === document.activeElement))
    await page.keyboard.press('Escape')
  })

  const login = async () => {
    const env = { ...process.env, AINA_DATA: dataDir, PORT: String(port), AINA_ORIGIN: base }
    const made = spawnSync('bun', ['server/src/cli.ts', 'login-link', 'ann'], { cwd: REPO, env, encoding: 'utf8' })
    const url = made.stdout.match(/https?:\/\/\S+/)?.[0]
    assert(url, `no login link: ${made.stdout} ${made.stderr}`)
    const other = await viewer(browser)
    await other.page.goto(url)
    await other.page.getByRole('button', { name: /登入/ }).click()
    await other.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    return other
  }

  await step(page, say('顯示哪些：勾掉馬上不見、按鈕寫幾個、別的顏色不換；關掉專案再打開，底下照舊'), async () => {
    await page.goto(all)
    await event('祇園町家').waitFor()
    const before = await colors()
    await openPanel()
    await tick('住宿').uncheck()
    await gone('祇園町家')
    await event('清水寺').waitFor()
    await until('counted', async () => (await panelButton().textContent())?.includes('1') === true)
    await shot(page, 'shown')
    await tick('京都旅行').uncheck()
    await gone('清水寺')
    assert(await tick('行程').isDisabled(), 'the databases under it are off with it')
    assert(!(await tick('住宿').isChecked()) && (await tick('行程').isChecked()), 'each keeps its own')
    const without = await colors()
    assert(without.工作 === before.工作 && without.社團 === before.社團, 'no color moved')
    await tick('京都旅行').check()
    await event('清水寺').waitFor()
    assert((await month.getByText('祇園町家').count()) === 0, 'still off')
    // Pressed several times in a row: the last one is what stays.
    for (let i = 0; i < 5; i++) await tick('工作').click()
    await gone('交季報')
    await closePanel()
    await page.reload()
    await event('清水寺').waitFor()
    assert((await month.getByText('交季報').count()) === 0, 'saved as last said')
    await openPanel()
    await tick('工作').check()
    await event('交季報').waitFor()
    await closePanel()
  })

  await step(page, say('另一個瀏覽器登入仍然關著；兩邊各記各的；回到前景時跟上；專案頁的數字一致'), async () => {
    const other = await login()
    await other.page.goto(all)
    await event('清水寺', other.page).waitFor()
    assert((await other.page.locator('.db-month').getByText('祇園町家').count()) === 0, 'still off')
    // The project's own calendar has its own choice.
    await other.page.goto(trip.url)
    await event('祇園町家', other.page).waitFor()
    const theirs = other.page.locator('.db-popover')
    await other.page
      .locator('.cal-tools')
      .getByRole('button', { name: /顯示哪些/ })
      .click()
    await theirs.getByRole('checkbox', { name: '行程' }).uncheck()
    await gone('清水寺', other.page)
    await event('清水寺').waitFor()
    // Turned on over there: this tab hears of it when it is looked at again.
    await other.page.goto(all)
    await event('清水寺', other.page).waitFor()
    await other.page
      .locator('.cal-tools')
      .getByRole('button', { name: /顯示哪些/ })
      .click()
    await theirs.getByRole('checkbox', { name: '住宿' }).check()
    await event('祇園町家', other.page).waitFor()
    await lookAgain(page)
    await event('祇園町家').waitFor()
    // One of each today: the project's own calendar has 行程 off, so its page counts the other one only.
    await plans.rows([{ 名稱: '今天的行程', 日期: today }])
    await stays.rows([{ 名稱: '今晚的住宿', 日期: today, 退房: today }])
    await page.goto(`${base}/p/${trip.projectId}`)
    const row = page.locator('.home-row', { hasText: '行事曆' })
    // The stay in the middle of the month counts too on the days it is within the week.
    const week = new Date(Date.parse(today) + 7 * 86_400_000).toISOString().slice(0, 10)
    const soon = today <= mid(17) && week >= mid(14) ? 2 : 1
    await row.locator('.home-row-count', { hasText: `7 天內 ${soon} 項` }).waitFor()
    await other.context.close()
  })

  await step(page, say('別人改了沒展開過的專案，約兩秒內更新；被移出後馬上不見'), async () => {
    await page.evaluate(() => localStorage.removeItem('aina-expanded'))
    await page.goto(all)
    await event('迎新').waitFor()
    // Long enough for the clocks to have been asked once.
    await page.waitForTimeout(2500)
    await events.rows([{ 名稱: '社團聚餐', 日期: mid(19) }])
    await event('社團聚餐').waitFor({ timeout: 5000 })
    await leave(club.projectId)
    await gone('迎新')
    assert((await page.locator('.cal-legend li', { hasText: '社團' }).count()) === 0, 'no legend for it')
  })

  await step(page, say('斷線時在沒打開過的專案改期：留在放下的位置，恢復後存進去'), async () => {
    await dismissToasts(page)
    await page.goto(all)
    await event('交季報').waitFor()
    await context.setOffline(true)
    await drag(event('交季報'), mid(23))
    await dayCell(mid(23)).locator('.db-event', { hasText: '交季報' }).waitFor()
    await page.locator('.cal-notices', { hasText: '1 項改期還沒存進去' }).waitFor()
    await context.setOffline(false)
    await until('saved', async () => (await todo.cell('交季報', '日期')) === mid(23), 30_000)
  })

  await step(page, say('清單寫「專案・資料庫」；全部關掉時說明並可以打開「顯示哪些」'), async () => {
    await dismissToasts(page)
    await page.goto(all)
    await page.getByRole('radio', { name: '清單' }).check({ force: true })
    const list = page.locator('.cal-list')
    await list.locator('.cal-from', { hasText: '工作・待辦' }).first().waitFor()
    await shot(page, 'list')
    await checkNoOverflow(page, '.cal')
    await openPanel()
    await tick('京都旅行').uncheck()
    await tick('工作').uncheck()
    await closePanel()
    await page.getByText('行事曆上的來源都關掉了。').waitFor()
    assert((await page.locator('.cal-tools .cal-add').count()) === 0, 'nothing to add to')
    await page.getByRole('radio', { name: '月', exact: true }).check({ force: true })
    await page.getByText('行事曆上的來源都關掉了。').waitFor()
    assert((await month.locator('.db-day-add').count()) === 0, 'no plus')
    await page.locator('.cal-month-note').getByRole('button', { name: '顯示哪些' }).click()
    await tick('京都旅行').check()
    await tick('工作').check()
    await event('清水寺').waitFor()
    await closePanel()
  })
}

/** Turning things on and off while the server does not answer, or late, and the calendar on a phone. */
async function saving(engine: Engine, port: number, made: Made) {
  const {
    step,
    say,
    shot,
    base,
    browser,
    page,
    context,
    project,
    trip,
    plans,
    stays,
    work,
    todo,
    people,
    month,
    event,
    gone,
    tick,
    openPanel,
    closePanel,
    all,
    kept,
    elsewhere,
  } = await desk(engine, port, made)

  await step(page, say('存不進去：退回原本並說明'), async () => {
    await dismissToasts(page)
    await page.goto(all)
    await event('清水寺').waitFor()
    const writes = '**/api/actions/calendar.show'
    await page.route(writes, (route) => route.abort())
    await openPanel()
    await tick('京都旅行').click()
    await page.locator('.aina-toast', { hasText: '沒有存進去' }).waitFor()
    await until('back', () => tick('京都旅行').isChecked())
    await event('清水寺').waitFor()
    await page.unroute(writes)
    await closePanel()
    await dismissToasts(page)
  })

  await step(page, say('有存進去但回應沒到，接著又讀不到：恢復後和伺服器一致，不再說沒存進去'), async () => {
    const before = await kept()
    const writes = '**/api/actions/calendar.show'
    const reads = '**/api/actions/calendar.events'
    await page.route(reads, (route) => route.abort())
    await page.route(writes, async (route) => {
      await route.fetch()
      await route.abort()
    })
    await openPanel()
    await tick('工作').click()
    const said = page.locator('.aina-toast', { hasText: '沒有存進去' })
    await said.waitFor()
    await until('shown as before', () => tick('工作').isChecked())
    await page.unroute(writes)
    await page.unroute(reads)
    assert((await kept()).length === before.length + 1, 'the server has it')
    await until('as the server has it', async () => !(await tick('工作').isChecked()))
    await gone('交季報')
    await said.waitFor({ state: 'hidden', timeout: 3000 })
    await tick('工作').check()
    await event('交季報').waitFor()
    await until('saved', async () => (await kept()).length === before.length)
    await closePanel()
  })

  await step(page, say('讀取途中勾了一個：同時在別台裝置關掉的也會跟上'), async () => {
    const reads = '**/api/actions/calendar.events'
    let answering = 0
    await page.route(reads, async (route) => {
      const answer = await route.fetch()
      answering++
      await wait(1200)
      await route.fulfill({ response: answer }).catch(() => {})
    })
    await openPanel()
    await elsewhere(work.projectId, false)
    await lookAgain(page)
    await until('a read is on its way', async () => answering > 0)
    await tick('京都旅行').click()
    await gone('清水寺')
    await gone('交季報')
    await page.unroute(reads)
    await tick('京都旅行').check()
    await tick('工作').check()
    await event('清水寺').waitFor()
    await event('交季報').waitFor()
    await closePanel()
    await until('saved', async () => (await kept()).length === 0)
  })

  await step(page, say('連點四個馬上重新整理：離開前會問，四個都存進去'), async () => {
    await openPanel()
    let asked = 0
    const onDialog = (dialog: Dialog) => {
      asked++
      void dialog.accept()
    }
    page.on('dialog', onDialog)
    const names = ['行程', '住宿', '待辦', '聯絡人']
    const tickAndLeave = async (labels: readonly string[]) => {
      const loaded = page.waitForEvent('load')
      await page.evaluate((wanted) => {
        const boxes = [...document.querySelectorAll('.cal-shown li li label')]
        for (const name of wanted)
          boxes
            .find((b) => b.textContent === name)
            ?.querySelector('input')
            ?.click()
        location.reload()
      }, labels)
      await loaded
    }
    await tickAndLeave(names)
    const off = [plans, stays, todo, people].map((d) => d.nodeId).sort()
    await until(`all four kept, not ${await kept()}`, async () => (await kept()).join() === off.join(), 3000)
    await event('迎新').waitFor()
    assert((await month.getByText('清水寺').count()) === 0, 'off after loading again')
    await openPanel()
    for (const name of names) await tick(name).check()
    await event('清水寺').waitFor()
    await until('saved', async () => (await kept()).length === 0)

    // One whose answer is not there yet when the page goes.
    const writes = '**/api/actions/calendar.show'
    await page.route(writes, async (route) => {
      const answer = await route.fetch()
      await wait(1000)
      await route.fulfill({ response: answer }).catch(() => {})
    })
    asked = 0
    await tickAndLeave(['行程'])
    assert(asked === 1, `asked ${asked} times before it went`)
    page.off('dialog', onDialog)
    await page.unroute(writes)
    await event('祇園町家').waitFor()
    await elsewhere(trip.projectId, true, plans.nodeId)
    await lookAgain(page)
    await event('清水寺').waitFor()
  })

  await step(page, say('手機：抽屜裡點了收起來，預設清單，底部面板；很多專案時圖例不擠掉畫面'), async () => {
    // No spaces to break the last one at.
    const many = Array.from({ length: 18 }, (_, i) => ({
      title: `第 ${i + 1} 個出差行程和它很長的名稱`,
      databases: ['行程'],
      row: `出差 ${i + 1}`,
    }))
    const long = [1, 2].map((n) => `Deliverables${n}`.repeat(6))
    await Promise.all(
      [...many, { title: 'Quarterly'.repeat(8), databases: long, row: '長' }].map(async (made) => {
        const more = await project(made.title)
        for (const title of made.databases) await (await more.database(title)).rows([{ 名稱: made.row, 日期: today }])
      }),
    )
    const state = await context.storageState()
    // Chosen on the wide screen; a phone that never chose starts with the list.
    for (const origin of state.origins) origin.localStorage = []
    const phone = await viewer(browser, {
      storageState: state,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      ...(engine === 'chromium' && { isMobile: true }),
    })
    await phone.page.goto(`${base}/p/${trip.projectId}`)
    await phone.page
      .getByRole('button', { name: /側邊欄/ })
      .first()
      .click()
    await phone.page.locator('.nav-drawer .sidebar-calendar').click()
    await phone.page.locator('.nav-drawer').waitFor({ state: 'hidden' })
    const list = phone.page.locator('.cal-list')
    await list.locator('.cal-item').first().waitFor()
    const legend = await phone.page.locator('.cal-legend').boundingBox()
    assert(legend && legend.height <= 48, `the legend is ${legend?.height}px tall`)
    await checkNoOverflow(phone.page, '.cal')
    await dismissToasts(phone.page)
    await shot(phone.page, 'mobile')
    await phone.page
      .locator('.cal-tools')
      .getByRole('button', { name: /顯示哪些/ })
      .click()
    const sheet = phone.page.locator('.db-popover')
    await sheet.waitFor()
    assert((await sheet.getAttribute('data-presentation')) === 'sheet', 'from the bottom')
    await phone.page.waitForTimeout(500)
    await checkNoOverflow(phone.page, '.db-popover')
    await shot(phone.page, 'sheet')
    /** Names keep inside what they stand in, whose own edge may well be within the screen. */
    const within = async (selector: string) => {
      const over = await phone.page.locator(selector).evaluateAll((all) =>
        all.flatMap((el) => {
          const words = document.createRange()
          words.selectNodeContents(el)
          const by = words.getBoundingClientRect().right - el.getBoundingClientRect().right
          return by > 0.5 ? [`${el.textContent} by ${by}px`] : []
        }),
      )
      assert(over.length === 0, `out of its ${selector}: ${over.join(', ')}`)
    }
    await within('.cal-shown label')
    await within('.cal-legend li')
    await phone.page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'hidden' })
    await phone.page.locator('.cal-add').click()
    await phone.page.locator('.cal-add-to').waitFor()
    await phone.page.waitForTimeout(500)
    await within('.cal-pick button, .cal-add-to h3')
    await checkNoOverflow(phone.page, '.cal-add-to')
    await phone.page.locator('.cal-pick button').last().scrollIntoViewIfNeeded()
    await shot(phone.page, 'add-to')
    await phone.context.close()

    const dark = await viewer(browser, { storageState: await context.storageState(), colorScheme: 'dark' })
    await dark.page.goto(all)
    await event('清水寺', dark.page).waitFor()
    await dismissToasts(dark.page)
    await shot(dark.page, 'dark')
    await dark.context.close()
  })
}

/** A slow server, and people with nothing to see. */
async function slow(engine: Engine, port: number, made: Made) {
  const { step, say, base, browser, page, project, trip, todo, people, event, all } = await desk(engine, port, made)
  // Away from the app: the page of a project reads the calendar too, and would count as a second read below.
  await page.goto(`${base}/healthz`)

  await step(page, say('讀取要三秒、又一直有人在改：看得到內容，一次只問一個，最後是最新的'), async () => {
    const reads = '**/api/actions/calendar.events'
    let going = 0
    let most = 0
    await page.route(reads, async (route) => {
      most = Math.max(most, ++going)
      const answer = await route.fetch().catch(() => null)
      await wait(3000)
      going--
      if (answer) await route.fulfill({ response: answer }).catch(() => {})
    })
    await page.goto(all)
    let writing = true
    const others = (async () => {
      // Nothing with a date, so that the month stays as it is.
      for (let i = 1; writing; i++) {
        await people.rows([{ 名稱: `來賓 ${i}` }])
        await wait(1000)
      }
    })()
    try {
      await event('清水寺').waitFor({ timeout: 8000 })
      await wait(4000)
      assert(most === 1, `${most} reads at once`)
    } finally {
      writing = false
      await others
    }
    await todo.rows([{ 名稱: '最後一筆', 日期: mid(24) }])
    await event('最後一筆').waitFor({ timeout: 12_000 })
    await page.unroute(reads)
  })

  await step(page, say('沒有專案和沒有來源的人各有說法；訪客打網址只到登入頁'), async () => {
    const carol = await viewer(browser, { storageState: made.logins.carol })
    await withoutSamples(carol.context)
    await carol.page.goto(all)
    await carol.page.getByRole('heading', { name: '還沒有專案' }).waitFor()
    const empty = await project('空的專案', carol.page)
    await carol.page.getByText('專案裡月曆和時間軸版面上的日期').waitFor()
    await carol.page.getByRole('link', { name: '空的專案' }).click()
    await carol.page.waitForURL(empty.url)
    await carol.context.close()
    const listed = await call<object>(page, 'links.open', { projectId: trip.projectId, nodeId: null, library: false })
    const url = JSON.stringify(listed).match(/https?:[^"]+\/share#[\w-]+/)?.[0]
    assert(url, 'no link')
    const guest = await viewer(browser)
    await guest.page.goto(url)
    await guest.page.locator('.guest-nav').first().waitFor()
    assert((await guest.page.locator('.sidebar-calendar').count()) === 0, 'no row')
    await guest.page.goto(all)
    await guest.page.getByRole('button', { name: /登入/ }).first().waitFor()
    await guest.context.close()
  })
}

/** What happens to the projects she is in, also while she types. */
async function membership(engine: Engine, port: number, made: Made) {
  const {
    step,
    say,
    shot,
    page,
    bob,
    club,
    choir,
    songs,
    readers,
    hike,
    event,
    gone,
    rowWindow,
    all,
    ann,
    join,
    leave,
  } = await desk(engine, port, made)

  await step(page, say('專案改名、封存、變成只能檢視、新加入，都在幾秒內跟上'), async () => {
    await join(choir.projectId, 'use')
    await join(readers.projectId, 'view')
    await page.goto(all)
    await event('讀完第一章').waitFor()
    const movable = (name: string) => event(name).evaluate((el) => el.hasAttribute('aria-description'))
    assert(await movable('開嗓'), 'may be moved')
    // Long enough for the clocks to have been asked once.
    await page.waitForTimeout(2500)
    await call(bob.page, 'projects.rename', { projectId: club.projectId, name: '攝影社' })
    await call(bob.page, 'projects.retire', { projectId: readers.projectId })
    await call(bob.page, 'members.set_role', { projectId: choir.projectId, userId: ann.id, role: 'view' })
    await join(hike.projectId, 'view')
    const legend = page.locator('.cal-legend li')
    await Promise.all([
      legend.filter({ hasText: '攝影社' }).waitFor({ timeout: 5000 }),
      event('讀完第一章').waitFor({ state: 'detached', timeout: 5000 }),
      event('陽明山').waitFor({ timeout: 5000 }),
      until('may not be moved', async () => !(await movable('開嗓')), 5000),
    ])
    assert((await legend.filter({ hasText: '社團' }).count()) === 0, 'not by its old name')
    assert((await legend.filter({ hasText: '讀書會' }).count()) === 0, 'no legend for what is archived')
    await call(bob.page, 'projects.rename', { projectId: club.projectId, name: '社團' })
    await leave(hike.projectId)
    await gone('陽明山')
  })

  await step(page, say('正在打字時被移出專案：視窗關掉並說明，打的字留在上面，理由和能不能檢視分得清楚'), async () => {
    const typing = async (url: string, words: string) => {
      await page.goto(url)
      await event('開嗓').click()
      await rowWindow.getByRole('button', { name: /名稱/ }).click()
      await rowWindow.locator('input, textarea').first().fill(words)
    }
    const card = page.locator('.stranded')
    const text = async (words: string, why: string) => {
      await card.waitFor()
      assert((await card.locator('textarea, input').first().inputValue()).includes(words), 'what was typed')
      const says = await card.textContent()
      assert(says?.includes(why), `${says}`)
      await card.getByRole('button', { name: '複製文字' }).waitFor()
    }
    const removed = '你已經不在這個專案裡'
    await leave(choir.projectId)
    await join(choir.projectId, 'use')
    await dismissToasts(page)
    await typing(all, '開嗓改成合唱')
    await leave(choir.projectId)
    await rowWindow.waitFor({ state: 'hidden', timeout: 5000 })
    await page.locator('.aina-toast', { hasText: '你沒有權限看' }).waitFor()
    await text('開嗓改成合唱', removed)
    await event('清水寺').waitFor()
    await gone('開嗓')
    await shot(page, 'stranded')
    await checkNoOverflow(page, '.cal')
    await card.getByRole('button', { name: '不需要了' }).click()
    await card.waitFor({ state: 'detached' })

    // On the project's own calendar: only the role changes, then out of it.
    await join(choir.projectId, 'use')
    await typing(choir.url, '開嗓改成獨唱')
    await call(bob.page, 'members.set_role', { projectId: choir.projectId, userId: ann.id, role: 'view' })
    await page.locator('.cal .stranded').waitFor({ timeout: 5000 })
    await text('開嗓改成獨唱', '只能檢視')
    await call(bob.page, 'members.set_role', { projectId: choir.projectId, userId: ann.id, role: 'use' })
    await until('saved now', async () => (await songs.cell('開嗓改成獨唱', '日期')) === mid(9))
    await page.goto(all)
    await page.goto(choir.url)
    await event('開嗓改成獨唱').click()
    await rowWindow.getByRole('button', { name: /名稱/ }).click()
    await rowWindow.locator('input, textarea').first().fill('開嗓改成對唱')
    await leave(choir.projectId)
    await rowWindow.waitFor({ state: 'hidden', timeout: 5000 })
    await text('開嗓改成對唱', removed)
    await card.getByRole('button', { name: '不需要了' }).click()
  })
}

/** 訂閱: the address a calendar app reads, what goes in it, and an event's way back to its row (decision 88). */
async function subscribing(engine: Engine, port: number, made: Made) {
  const { step, say, shot, browser, page, trip, plans, event } = await desk(engine, port, made)
  const dialog = page.locator('.cal-feed')
  const address = (name: string) => dialog.getByRole('textbox', { name, exact: true }).inputValue()
  const fetched = async (url: string) => {
    const res = await page.request.get(url.replace(/^webcal:/, 'http:'))
    return { status: res.status(), body: await res.text() }
  }
  const open = async (on: Page = page) => {
    await on.locator('.cal-subscribe').click()
    await on.locator('.cal-feed').waitFor()
  }

  await step(page, say('訂閱：建立網址、複製、附上欄位、更換、關閉，行程的網址打開那一列'), async () => {
    await trip.write('database.change_schema', {
      nodeId: plans.nodeId,
      ops: [{ op: 'add', name: '備註', type: 'text' }],
    })
    await trip.write('database.write_rows', {
      nodeId: plans.nodeId,
      rows: [{ cells: { 名稱: '午餐', 日期: `${mid(12)}T12:00`, 備註: '靠窗的位子' } }],
    })
    await page.goto(trip.url)
    await event('午餐').waitFor()
    await open()
    await dialog.getByRole('button', { name: '建立網址' }).click()
    await dialog.getByRole('link', { name: '加到 iPhone、iPad 或 Mac' }).waitFor()
    const apple = await address('iPhone、iPad 和 Mac 用的網址')
    const other = await address('Google 日曆和其他用的網址')
    assert(apple.startsWith('webcal://') && apple.endsWith('/floating.ics'), apple)
    const first = await fetched(apple)
    assert(first.status === 200 && first.body.includes('SUMMARY:午餐'), `${first.status}`)
    assert(first.body.includes(`T120000\r\n`) && !first.body.includes('靠窗的位子'), 'as filled in, no columns')
    assert((await fetched(other)).body.includes('T040000Z'), 'UTC for the others')
    await dialog.getByRole('button', { name: '複製' }).last().click()
    await dialog.getByText('已複製').waitFor()

    await dialog.getByText('附上其他欄位').click()
    await dialog.getByRole('checkbox', { name: '備註' }).check()
    await until('the column is in the file', async () => (await fetched(apple)).body.includes('備註：靠窗的位子'))
    await shot(page, 'subscribe')
    await checkNoOverflow(page, '.cal-feed')

    const phone = await viewer(browser, {
      storageState: made.logins.ann,
      viewport: { width: 390, height: 780 },
      hasTouch: true,
      colorScheme: 'dark',
    })
    await phone.page.goto(trip.url)
    await open(phone.page)
    await phone.page.getByRole('link', { name: '加到 iPhone、iPad 或 Mac' }).waitFor()
    await shot(phone.page, 'subscribe-mobile-dark')
    await checkNoOverflow(phone.page, '.cal-feed')
    await phone.context.close()

    await dialog.getByRole('button', { name: '更換網址' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '更換網址' }).click()
    await until('a new address', async () => (await address('iPhone、iPad 和 Mac 用的網址')) !== apple)
    assert((await fetched(apple)).status === 404, 'the old one stopped')
    const replaced = await address('iPhone、iPad 和 Mac 用的網址')
    const now = await fetched(replaced)
    assert(now.body.includes('備註：靠窗的位子'), 'the columns stay')
    await dialog.getByRole('button', { name: '關閉訂閱' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '關閉訂閱' }).click()
    await dialog.getByRole('button', { name: '建立網址' }).waitFor()
    assert((await fetched(replaced)).status === 404, 'closed')

    // The address of the last one, not of the row the table would start on anyway.
    const lunch = now.body
      .replaceAll('\r\n ', '')
      .split('BEGIN:VEVENT')
      .find((e) => e.includes('SUMMARY:午餐'))
    const row = lunch?.match(/URL:(\S+row=\S+)/)?.[1]
    assert(row, 'no address of a row')
    await page.goto(row)
    await until('the row is where the focus is', () =>
      page.evaluate(
        () => document.activeElement?.closest('.db-body [data-at]')?.textContent?.includes('午餐') ?? false,
      ),
    )
    await until('the address no longer asks for the row', async () => !page.url().includes('row='))
  })
}

const tracks = (['chromium', 'webkit'] as const).flatMap((engine) =>
  [onIt, saving, slow, membership, subscribing].map((run) => ({ engine, run })),
)
const made = await prepare(PORT + tracks.length)
await Promise.all(tracks.map(({ engine, run }, i) => run(engine, PORT + i, made)))
finish()
