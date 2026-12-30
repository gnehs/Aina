/**
 * A project's calendar, in headless Chromium and WebKit against a real server: the ways in, the month and
 * the list, a row opened from it, dates moved by hand and by key, undone, changed by someone else and
 * moved while the server is out of reach, new rows, a table put on the calendar, a project that may only
 * be looked at, and a phone's width.
 *
 * Screenshots go to web/out/calendar/, the chosen ones to docs/decisions/assets/calendar-*.png.
 * Exits non-zero on any failed step or console error.
 *
 * Each engine goes through it in five tracks at the same time, each with a server and a browser of its own.
 * The account they start from is made once, and copied.
 *
 *   bun run --cwd web verify calendar     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-calendar.ts    takes that port and the ten after it
 *   VERIFY_TODAY=2027-01-31 bun scripts/verify-calendar.ts    as if it were that day in the browser
 */
import { type Browser, type BrowserContextOptions, chromium, type Locator, type Page, webkit } from 'playwright'
import {
  type Account,
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  lookAgain,
  must,
  prepareAccount,
  startWorkspace,
  tool,
  typeAsRead,
  withoutSamples,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3919)
const TODAY = process.env.VERIFY_TODAY

const {
  track,
  openTab,
  shot: picture,
  finish,
} = createScript({
  name: 'calendar',
  // A connection that is taken away on purpose, a row changed by two at once, and reads answered with an
  // error. While a request is being intercepted, WebKit also fetches past what the page preloaded.
  expected: /ERR_INTERNET_DISCONNECTED|Failed to load resource|status of (404|409|500)|Load failed|using link preload/,
  expectedFrom: /\/healthz$|^web-inspector:/,
  pictures: {
    month: 'calendar-month',
    list: 'calendar-list',
    'mobile-list': 'calendar-mobile-list',
    'mobile-month-dark': 'calendar-mobile-month-dark',
    empty: 'calendar-empty',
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
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} at ${e.sourceFile}:${e.lineNumber}`)
    })
  })
  return { context, page: await openTab(context) }
}

/** The day `n` days from today, as the pages have it. */
const dayFrom = (from: string, n: number) =>
  new Date(Date.parse(`${from}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const today = TODAY ?? new Date().toLocaleDateString('sv', { timeZone: 'Asia/Taipei' })
/** As the screen writes it, without the day of the week. */
const slashed = (day: string) => day.replaceAll('-', '/').replace(/\/0/g, '/')
/** A day of this month with room around it on the screen. */
const mid = (n: number) => `${today.slice(0, 8)}${String(n).padStart(2, '0')}`

async function until(what: string, ok: () => Promise<boolean>, within = 10_000) {
  const end = Date.now() + within
  while (!(await ok())) {
    assert(Date.now() < end, `timed out: ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

type Engine = 'chromium' | 'webkit'

/** A row of steps with a server, a browser and 小安 to itself, and what they do to a calendar. */
async function desk(engine: Engine, port: number, account: Account) {
  const step = track()
  const { base, browser } = await startWorkspace(port, {
    engine: { chromium, webkit }[engine],
    data: account.data,
  })
  const say = (s: string) => `${engine}: ${s}`
  const shot = async (page: Page, name: string) => {
    if (engine === 'chromium') await picture(page, name)
  }
  const { page, context } = await viewer(browser, { storageState: account.login })
  await page.goto(base)
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()

  /** A project with the writes a test makes to it. */
  async function project(name: string) {
    const projectId = (await call<{ id: string }>(page, 'projects.create', { name })).id
    const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
    const write = async <T>(action: string, input: object) =>
      call<T>(page, action, { projectId, basis: await basis(), ...input })
    const database = async (title: string, dates: readonly string[] = []) => {
      const nodeId = (await write<{ id: string }>('tree.create_node', { parentId: null, kind: 'database', title })).id
      for (const column of dates)
        await write('database.change_schema', { nodeId, ops: [{ op: 'add', name: column, type: 'date' }] })
      const read = () =>
        call<{
          tableId: string
          columns: { id: string; name: string }[]
          rows: { id: string; cells: Record<string, string> }[]
        }>(page, 'database.rows', { projectId, nodeId })
      const { tableId, columns } = await read()
      const column = (label: string) => {
        const found = columns.find((c) => c.name === label)
        assert(found, `no column ${label} in ${title}`)
        return found.id
      }
      const view = async (label: string, type: string, config: object = {}) => {
        const { viewId } = await write<{ viewId: string }>('database.change_view', {
          nodeId,
          change: { op: 'add', name: label, type },
        })
        await write('database.change_view', { nodeId, change: { op: 'set', viewId }, config })
      }
      const rows = (list: Record<string, string>[]) =>
        write('database.write_rows', { nodeId, table: tableId, rows: list.map((cells) => ({ cells })) })
      const row = async (title2: string) => {
        const found = (await read()).rows.find((r) => r.cells[column('名稱')] === title2)
        assert(found, `no row ${title2}`)
        return found
      }
      const cell = async (title2: string, label: string) => (await row(title2)).cells[column(label)]
      const change = async (title2: string, cells: Record<string, string>) =>
        write('database.write_rows', {
          nodeId,
          table: tableId,
          rows: [{ rowId: (await row(title2)).id, cells }],
        })
      return { nodeId, tableId, column, view, rows, row, cell, change, read }
    }
    return { projectId, basis, write, database, url: `${base}/p/${projectId}/calendar` }
  }

  /** The project most of the steps are about: two databases on one calendar. */
  const toKyoto = async () => {
    const trip = await project('京都旅行')
    const plans = await trip.database('行程', ['付款期限'])
    await plans.view('月曆', 'calendar', { date: plans.column('日期') })
    await plans.view('付款', 'calendar', { date: plans.column('付款期限') })
    await plans.rows([
      { 名稱: '清水寺', 日期: mid(10) },
      { 名稱: '嵐山小火車', 日期: `${mid(12)}T10:30`, 付款期限: mid(9) },
      { 名稱: '看夜景', 日期: mid(26) },
    ])
    const stays = await trip.database('住宿', ['退房'])
    await stays.view('時間軸', 'timeline', { date: stays.column('日期'), end: stays.column('退房') })
    await stays.rows([
      { 名稱: '祇園町家', 日期: mid(14), 退房: mid(17) },
      { 名稱: '已經住下的旅館', 日期: dayFrom(today, -2), 退房: dayFrom(today, 2) },
    ])
    const openCalendar = async () => {
      await page.goto(trip.url)
      await event('清水寺').waitFor()
    }
    return { trip, plans, stays, openCalendar }
  }

  const month = page.locator('.db-month')
  const dayCell = (day: string) => month.locator(`.db-day-cell[data-day="${day}"]`)
  const event = (name: string | RegExp) => month.locator('.db-event', { hasText: name }).first()
  const center = async (of: Locator) => {
    const box = await of.boundingBox()
    assert(box, 'not on the screen')
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  /** Picks `name` up under `from`, and puts it down in the middle of `to`. */
  const drag = async (what: Locator, to: string, from?: string) => {
    let start = await center(what)
    if (from) {
      // What lasts past a Sunday is one piece in each week.
      const pieces = month.locator('.db-event', { hasText: (await what.textContent()) ?? '' })
      const under = await center(dayCell(from))
      const half = ((await dayCell(from).boundingBox())?.height ?? 0) / 2
      for (const piece of await pieces.all()) {
        const at = await center(piece)
        if (Math.abs(at.y - under.y) < half) start = { x: under.x, y: at.y }
      }
    }
    const end = await center(dayCell(to))
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 8, start.y, { steps: 2 })
    await page.mouse.move(end.x, end.y, { steps: 8 })
    await page.mouse.up()
  }
  const rowWindow = page.locator('.db-row-dialog')
  /** The form a new row is filled in in. Its first question is the row's name. */
  const newRow = page.locator('.db-form-dialog')
  const addNamed = async (name: string) => {
    await newRow.locator('textarea').first().fill(name)
    await newRow.getByRole('button', { name: '新增', exact: true }).click()
    await newRow.waitFor({ state: 'hidden' })
  }
  const closeWindow = async () => {
    await page.keyboard.press('Escape')
    await rowWindow.waitFor({ state: 'hidden' })
  }

  const openCalendarAt = async (url: string, name: string) => {
    await page.goto(url)
    await event(name).waitFor()
  }

  /** A project of its own with one database, on a calendar view, and these rows. */
  const plain = async (name: string, rows: Record<string, string>[], dates: readonly string[] = []) => {
    const made = await project(name)
    const db = await made.database('行程', dates)
    if (dates[0]) await db.view('時間軸', 'timeline', { date: db.column('日期'), end: db.column(dates[0]) })
    else await db.view('月曆', 'calendar')
    if (rows.length) await db.rows(rows)
    return { ...made, db }
  }
  /** Closes what is open in the window first, and then the window. */
  const leaveWindow = () =>
    until('the window closes', async () => {
      await page.keyboard.press('Escape')
      return (await rowWindow.count()) === 0
    })
  const setDay = async (day: string) => {
    await rowWindow.getByRole('button', { name: /^日期/ }).click()
    await rowWindow.locator('input').first().fill(day)
    await page.keyboard.press('Enter')
  }
  const showAs = (name: '月' | '清單') => page.getByRole('radio', { name, exact: true }).check({ force: true })
  const toast = (words: string) => page.locator('.aina-toast', { hasText: words })
  const focused = () => page.evaluate(() => document.activeElement?.textContent ?? '')
  /** Something else done by the same person where the network is up. */
  const elsewhere = async (does: (other: Page) => Promise<unknown>) => {
    const other = await viewer(browser, { storageState: await context.storageState() })
    await other.page.goto(`${base}/healthz`)
    await does(other.page)
    await other.context.close()
  }
  /**
   * Holds these reads or writes back, until what it returns lets them and the rest through. Also for a button that
   * tries again: the page does so by itself after a while, and then there is nothing left to press.
   */
  const hold = async (action: string, only: (body: string) => boolean = () => true) => {
    const address = `**/api/actions/${action}`
    let open = () => {}
    const opened = new Promise<void>((resolve) => {
      open = resolve
    })
    await page.route(address, async (route) => {
      if (only(route.request().postData() ?? '')) await opened
      await route.continue().catch(() => {})
    })
    return async () => {
      open()
      await page.unroute(address)
    }
  }
  /** Fails if the event is anywhere but on this day for a while. */
  const keeps = async (name: string, day: string) => {
    for (let i = 0; i < 15; i++) {
      const on = await month
        .locator('.db-day-cell', { has: page.locator('.db-event', { hasText: name }) })
        .evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.day))
      assert(on.join() === day, `${name} jumped to ${on.join()}`)
      await page.waitForTimeout(60)
    }
  }
  return {
    ...{ step, say, shot, base, browser, page, context, project, toKyoto, month, dayCell, event, drag, rowWindow },
    ...{
      newRow,
      addNamed,
      closeWindow,
      openCalendarAt,
      plain,
      leaveWindow,
      setDay,
      showAs,
      toast,
      focused,
      elsewhere,
      hold,
      keeps,
    },
  }
}

/** One calendar of two databases: looked at, moved about, changed by others and out of reach. */
async function oneCalendar(engine: Engine, port: number, account: Account) {
  const {
    step,
    say,
    shot,
    base,
    browser,
    page,
    context,
    toKyoto,
    month,
    dayCell,
    event,
    drag,
    rowWindow,
    addNamed,
    closeWindow,
  } = await desk(engine, port, account)

  const { trip, plans, stays, openCalendar } = await toKyoto()

  await step(page, say('專案頁有「行事曆」一列寫 7 天內幾項，⌘K 和專案選單也到得了'), async () => {
    await page.goto(`${base}/p/${trip.projectId}`)
    const row = page.locator('.home-row', { hasText: '行事曆' })
    await row.locator('.home-row-count', { hasText: /7 天內 \d+ 項/ }).waitFor()
    await row.click()
    await month.waitFor()
    assert(page.url() === trip.url, page.url())
    await page.goto(`${base}/p/${trip.projectId}`)
    await row.waitFor()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' }).fill('行事曆')
    await page
      .getByRole('option', { name: /行事曆/ })
      .first()
      .click()
    await month.waitFor()
    await page.goto(`${base}/p/${trip.projectId}`)
    await page.locator('.titlebar-more').last().click()
    await page.getByRole('menuitem', { name: '行事曆' }).click()
    await month.waitFor()
  })

  await step(
    page,
    say('打開就是這個月，兩個資料庫各一種顏色，同一列的兩個日期欄各自出現，只有第二欄附名稱'),
    async () => {
      await openCalendar()
      await page.locator('.cal-legend li').nth(1).waitFor()
      const colors = await page.locator('.cal-legend .db-dot').evaluateAll((all) => all.map((x) => x.dataset.color))
      assert(new Set(colors).size === 2, `colors ${colors.join()}`)
      await dayCell(mid(9)).locator('.db-event', { hasText: '嵐山小火車・付款期限' }).waitFor()
      await dayCell(mid(12)).locator('.db-event', { hasText: '嵐山小火車' }).waitFor()
      assert((await month.locator('.db-event', { hasText: '・日期' }).count()) === 0, 'the main date is not named')
      const label = await event('祇園町家').getAttribute('aria-label')
      assert(label?.includes('住宿'), `a bar says where it is from: ${label}`)
      assert((await month.getByRole('button', { name: /有資料/ }).count()) === 0, 'no way to the nearest month')
      await shot(page, 'month')
      await checkNoOverflow(page, '.cal')
      const icons = (await checkIconsOpaque(page)).filter((said) => !said.includes('db-day-add'))
      assert(icons.length === 0, icons.join(', '))
    },
  )

  await step(page, say('拖單日的：寫進資料庫，有通知和復原'), async () => {
    const asked: string[] = []
    const count = (r: { url(): string }) => {
      if (r.url().endsWith('/database.rows')) asked.push(r.url())
    }
    page.on('request', count)
    await page.waitForTimeout(500)
    assert(asked.length === 0, 'no table is read before something is done with it')
    await drag(event('清水寺'), mid(11))
    await dayCell(mid(11)).locator('.db-event', { hasText: '清水寺' }).waitFor({ timeout: 1000 })
    await until('saved', async () => (await plans.cell('清水寺', '日期')) === mid(11))
    page.off('request', count)
    await page.locator('.aina-toast', { hasText: '「清水寺」改到' }).getByRole('button', { name: '復原' }).click()
    await until('undone', async () => (await plans.cell('清水寺', '日期')) === mid(10))
    await dayCell(mid(10)).locator('.db-event', { hasText: '清水寺' }).waitFor()
  })

  await step(page, say('抓長條中間拖：兩欄一起移，一次復原'), async () => {
    await dismissToasts(page)
    await drag(event('祇園町家'), mid(16), mid(15))
    await until('both ends', async () => (await stays.cell('祇園町家', '退房')) === mid(18))
    assert((await stays.cell('祇園町家', '日期')) === mid(15), 'the start moved as far')
    await page.locator('.aina-toast', { hasText: '祇園町家' }).getByRole('button', { name: '復原' }).click()
    await until('both back', async () => (await stays.cell('祇園町家', '退房')) === mid(17))
    assert((await stays.cell('祇園町家', '日期')) === mid(14), 'the start came back')
  })

  await step(page, say('Shift 加方向鍵改日期，重新整理後還在；長條只有一個 Tab 停點'), async () => {
    await event('清水寺').focus()
    await page.keyboard.press('Shift+ArrowRight')
    await until('saved', async () => (await plans.cell('清水寺', '日期')) === mid(11))
    const stops = await month
      .locator('.db-event', { hasText: '祇園町家' })
      .evaluateAll((all) => all.filter((x) => (x as HTMLElement).tabIndex >= 0).length)
    assert(stops === 1, `${stops} stops for one bar`)
    await openCalendar()
    await dayCell(mid(11)).locator('.db-event', { hasText: '清水寺' }).waitFor()
  })

  await step(page, say('翻到長條還碰得到的月份不跳走'), async () => {
    const last = dayFrom(`${today.slice(0, 8)}01`, -1)
    await stays.rows([{ 名稱: '跨月的住宿', 日期: dayFrom(last, -1), 退房: mid(2) }])
    await event('跨月的住宿').waitFor()
    const title = await month.locator('.db-laid-title').textContent()
    await event('跨月的住宿').focus()
    await page.keyboard.press('Shift+ArrowRight')
    await until('saved', async () => (await stays.cell('跨月的住宿', '退房')) === mid(3))
    assert((await month.locator('.db-laid-title').textContent()) === title, 'the month stayed')
  })

  await step(page, say('點一項就地打開那一列，改名稱後行事曆跟著變，可以到那個資料庫'), async () => {
    await event('清水寺').click()
    await rowWindow.getByRole('button', { name: /名稱/ }).click()
    await rowWindow.locator('input, textarea').first().fill('清水寺參拜')
    await page.keyboard.press('Enter')
    await rowWindow.getByRole('button', { name: '打開「行程」' }).waitFor()
    await closeWindow().catch(closeWindow)
    await event('清水寺參拜').waitFor()
    await until('saved', async () =>
      (await plans.read()).rows.some((r) => Object.values(r.cells).includes('清水寺參拜')),
    )
  })

  await step(page, say('別的地方改了，這邊自己更新，打開過的表和沒打開過的都是'), async () => {
    await plans.change('清水寺參拜', { [plans.column('日期')]: mid(20) })
    await stays.change('祇園町家', { [stays.column('名稱')]: '祇園町家（改）' })
    await dayCell(mid(20)).locator('.db-event', { hasText: '清水寺參拜' }).waitFor()
    await event('祇園町家（改）').waitFor()
  })

  await step(page, say('兩邊改同一列：斷線時改的不會蓋掉別人的，這裡說有修改沒存好'), async () => {
    await dismissToasts(page)
    await context.setOffline(true)
    await drag(event('清水寺參拜'), mid(21))
    await dayCell(mid(21)).locator('.db-event', { hasText: '清水寺參拜' }).waitFor()
    // From a tab that is still on line.
    const session = await viewer(browser, { storageState: await context.storageState() })
    await session.page.goto(`${base}/healthz`)
    const cells = { [plans.column('日期')]: mid(23) }
    const rowId = (await (async () => {
      const r = await call<{ rows: { id: string; cells: Record<string, string> }[] }>(session.page, 'database.rows', {
        projectId: trip.projectId,
        nodeId: plans.nodeId,
      })
      return r.rows.find((x) => Object.values(x.cells).includes('清水寺參拜'))?.id
    })()) as string
    const { basis } = await call<{ basis: number }>(session.page, 'projects.get', { projectId: trip.projectId })
    await call(session.page, 'database.write_rows', {
      projectId: trip.projectId,
      basis,
      nodeId: plans.nodeId,
      table: plans.tableId,
      rows: [{ rowId, cells }],
    })
    await session.context.close()
    await context.setOffline(false)
    await page.locator('.cal-notices', { hasText: '「行程」有修改沒存好' }).waitFor({ timeout: 25_000 })
    await dayCell(mid(23)).locator('.db-event', { hasText: '清水寺參拜' }).waitFor()
    await shot(page, 'clash')
    await page.locator('.cal-notices').getByRole('button', { name: '打開「行程」' }).click()
    await page.getByRole('button', { name: '改用對方的' }).click()
    await openCalendar()
  })

  await step(page, say('斷線時改期（表打開過），恢復後存進去'), async () => {
    await drag(event('清水寺參拜'), mid(22))
    await until('saved', async () => (await plans.cell('清水寺參拜', '日期')) === mid(22))
    await context.setOffline(true)
    await drag(event('清水寺參拜'), mid(24))
    await dayCell(mid(24)).locator('.db-event', { hasText: '清水寺參拜' }).waitFor()
    await context.setOffline(false)
    await until('saved', async () => (await plans.cell('清水寺參拜', '日期')) === mid(24), 30_000)
  })

  await step(page, say('斷線時改期（表還沒打開過）：留在放下的位置，恢復後存進去'), async () => {
    await dismissToasts(page)
    await openCalendar()
    await context.setOffline(true)
    await drag(event('祇園町家（改）'), mid(21), mid(14))
    await dayCell(mid(21)).locator('.db-event', { hasText: '祇園町家（改）' }).waitFor()
    await page.locator('.cal-notices', { hasText: '改期還沒存進去' }).waitFor()
    await context.setOffline(false)
    await until('saved', async () => (await stays.cell('祇園町家（改）', '日期')) === mid(21), 30_000)
    assert((await stays.cell('祇園町家（改）', '退房')) === mid(24), 'both ends')
    await page.locator('.cal-notices', { hasText: '改期還沒存進去' }).waitFor({ state: 'detached' })
  })

  await step(page, say('好幾個資料庫時新增先選，上次用的在最前面'), async () => {
    await openCalendar()
    await page.locator('.cal-tools').getByRole('button', { name: '新增' }).click()
    await page.locator('.cal-pick').getByRole('button', { name: '住宿' }).click()
    await addNamed('新的住宿')
    await dayCell(today).locator('.db-event', { hasText: '新的住宿' }).waitFor()
    await until('saved', async () => (await stays.read()).rows.some((r) => Object.values(r.cells).includes('新的住宿')))
    assert((await stays.cell('新的住宿', '日期')) === today, 'today')
    await dayCell(mid(8)).hover()
    await dayCell(mid(8)).locator('.db-day-add').click()
    const first = page.locator('.cal-pick button').first()
    await first.waitFor()
    assert((await first.textContent()) === '住宿', 'the last one used comes first')
    await until('focus', () => first.evaluate((el) => el === document.activeElement))
    await page.keyboard.press('Escape')
  })

  await step(page, say('視窗打到一半時那一列被刪掉，打的字沒有不見'), async () => {
    await event('看夜景').click()
    await rowWindow.getByRole('button', { name: /名稱/ }).click()
    await rowWindow.locator('input, textarea').first().fill('看夜景和煙火')
    const rowId = (await plans.row('看夜景')).id
    await trip.write('database.save_rows', { nodeId: plans.nodeId, table: plans.tableId, rows: [], deletes: [rowId] })
    await rowWindow.waitFor({ state: 'hidden' })
    await page.locator('.cal-notices', { hasText: '「行程」有修改沒存好' }).waitFor()
    await page.locator('.cal-notices').getByRole('button', { name: '打開「行程」' }).click()
    const card = page.locator('.db-clash', { hasText: '把這一列刪掉了' })
    await card.waitFor()
    const kept = await card.locator('input, textarea').first().inputValue()
    assert(kept === '看夜景和煙火', `what was typed: ${kept}`)
    await card.getByRole('button', { name: '知道了' }).click()
  })

  await step(page, say('清單：按天分組，跨天的寫到哪天，往前往後展開到 400 天為止'), async () => {
    await plans.rows([
      { 名稱: '早餐預約', 日期: `${dayFrom(today, 1)}T08:00` },
      { 名稱: '和服租借', 日期: `${dayFrom(today, 1)}T11:00` },
      { 名稱: '賞楓散步', 日期: dayFrom(today, 4) },
    ])
    await openCalendar()
    await dismissToasts(page)
    await page.getByRole('radio', { name: '清單' }).check({ force: true })
    const list = page.locator('.cal-list')
    const staying = list.locator('.cal-item', { hasText: '已經住下的旅館' })
    await staying.waitFor()
    assert((await staying.count()) === 1, 'once')
    const todays = list.locator(`.cal-day[data-day="${today}"]`)
    assert((await todays.locator('.cal-item', { hasText: '已經住下的旅館' }).count()) === 1, 'on today')
    await staying.locator('.cal-until', { hasText: '到' }).waitFor()
    await shot(page, 'list')
    await checkNoOverflow(page, '.cal')
    await list.getByRole('button', { name: '更早的' }).click()
    await list.locator(`.cal-day[data-day="${dayFrom(today, -2)}"] .cal-item`, { hasText: '旅館' }).waitFor()
    assert((await staying.count()) === 1, 'still once')
    const later = list.getByRole('button', { name: '顯示更多' })
    for (let i = 0; i < 12 && (await later.count()); i++) await later.click()
    await list.getByText('一次最多看 400 天。').waitFor()
    assert((await list.getByRole('button', { name: '更早的' }).count()) === 0, 'no further back either')
    await until('read', async () => (await list.locator('.cal-item').count()) > 0)
    // Chosen once, it is remembered.
    await page.reload()
    await list.waitFor()
  })

  await step(page, say('清單裡用鍵盤改到範圍外，說它在哪一天'), async () => {
    await dismissToasts(page)
    const list = page.locator('.cal-list')
    const item = list.locator('.cal-item', { hasText: '新的住宿' })
    await item.focus()
    await page.keyboard.press('Shift+ArrowDown')
    await until('saved', async () => (await stays.cell('新的住宿', '日期')) === dayFrom(today, 7))
    await list.locator(`.cal-day[data-day="${dayFrom(today, 7)}"] .cal-item`, { hasText: '新的住宿' }).waitFor()
    await until('focus follows', () => item.evaluate((el) => el === document.activeElement))
    await item.click()
    await rowWindow.getByRole('button', { name: /^日期/ }).click()
    const input = page.locator('.db-row-dialog input, .db-panel input').first()
    await input.fill(dayFrom(today, 200))
    await page.keyboard.press('Enter')
    await until('saved', async () => (await stays.cell('新的住宿', '日期')) === dayFrom(today, 200))
    await closeWindow().catch(closeWindow)
    await page.locator('.aina-toast', { hasText: '「新的住宿」在' }).waitFor()
    await page.getByRole('radio', { name: '月', exact: true }).check({ force: true })
    await month.waitFor()
  })
}

/** Who else looks at it, on which screens, when it cannot be read, and when the day is over. */
async function others(engine: Engine, port: number, account: Account) {
  const { step, say, shot, base, browser, page, context, toKyoto, plain, hold } = await desk(engine, port, account)

  const { trip, plans, stays } = await toKyoto()

  // His account is made while the steps before his are under way, from a tab that stays where it is.
  const made = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
  const joining = (async () => {
    const bob = await viewer(browser)
    await withoutSamples(bob.context)
    await bob.page.goto(`${base}${made.path}`)
    await bob.page.locator('input[name="displayName"]').fill('阿柏')
    await bob.page.locator('input[name="password"]').fill('correct horse battery')
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await bob.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    return bob
  })()

  await step(page, say('讀不到時說出來，自己會再試；重讀失敗時畫面留著舊的'), async () => {
    const reads = '**/api/actions/calendar.events'
    await page.route(reads, (route) => route.fulfill({ status: 500, body: '' }))
    await page.goto(trip.url)
    await page.getByText('行事曆讀不到。').waitFor()
    const answer = await hold('calendar.events')
    await page.getByRole('button', { name: '再試一次' }).click()
    await answer()
    const items = page.locator('.cal-item, .db-event')
    await items.first().waitFor()
    const had = await items.count()
    await page.route(reads, (route) => route.fulfill({ status: 500, body: '' }))
    await stays.rows([{ 名稱: '讀不到時加的', 日期: today }])
    await page.locator('.cal-notices', { hasText: '行事曆讀不到。' }).waitFor()
    assert((await items.count()) === had, 'what was there stays')
    await page.unroute(reads)
    await page.locator('.cal-item, .db-event', { hasText: '讀不到時加的' }).first().waitFor({ timeout: 30_000 })
  })

  await step(page, say('手機橫放看月：顏色說明不和星期疊在一起，當天清單捲得到'), async () => {
    const phone = await viewer(browser, {
      ...{ viewport: { width: 740, height: 360 }, hasTouch: true },
      ...(engine === 'chromium' ? { isMobile: true } : {}),
      storageState: { cookies: (await context.storageState()).cookies, origins: [] },
    })
    await phone.page.goto(trip.url)
    await phone.page.getByRole('radio', { name: '月', exact: true }).check({ force: true })
    const all = phone.page.locator('.db-month[data-compact]')
    await all.waitFor()
    await phone.page.locator(`.db-day-cell[data-day="${mid(9)}"]`).click()
    const [legend, weekdays] = [
      await phone.page.locator('.cal-legend').boundingBox(),
      await phone.page.locator('.db-weekdays').boundingBox(),
    ]
    await shot(phone.page, 'mobile-lying')
    assert(
      legend && weekdays && legend.y + legend.height <= weekdays.y + 1,
      `one over the other: ${JSON.stringify([legend, weekdays])}`,
    )
    const box = await all.boundingBox()
    assert(box, 'no month')
    const last = phone.page.locator('.db-agenda .db-event', { hasText: '付款期限' })
    await all.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    const at = await last.boundingBox()
    assert(at && at.y >= box.y && at.y + at.height <= 360, `out of reach at ${at?.y}`)
    await shot(phone.page, 'mobile-lying-list')
    await checkNoOverflow(phone.page, '.cal')
    await phone.context.close()
  })

  await step(page, say('手機：預設清單，月有點和當天清單；深色也不撐破'), async () => {
    const phone = await viewer(browser, {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      ...(engine === 'chromium' ? { isMobile: true } : {}),
      colorScheme: 'light',
      storageState: { cookies: (await context.storageState()).cookies, origins: [] },
    })
    await phone.page.goto(trip.url)
    await phone.page.locator('.cal-list .cal-item').first().waitFor()
    await dismissToasts(phone.page)
    await shot(phone.page, 'mobile-list')
    await checkNoOverflow(phone.page, '.cal')
    await phone.page.emulateMedia({ colorScheme: 'dark' })
    await phone.page.getByRole('radio', { name: '月', exact: true }).check({ force: true })
    await phone.page.locator('.db-month[data-compact]').waitFor()
    await phone.page.locator(`.db-day-cell[data-day="${mid(9)}"]`).click()
    await phone.page.locator('.db-agenda .db-event', { hasText: '付款期限' }).waitFor()
    await shot(phone.page, 'mobile-month-dark')
    await checkNoOverflow(phone.page, '.cal')
    await phone.page.locator('.db-agenda .db-event', { hasText: '付款期限' }).click()
    await phone.page.locator('.db-row-dialog').waitFor()
    await phone.context.close()
  })

  await step(page, say('只能檢視的人看得到，不能拖、不能新增；沒有權限的網址說找不到'), async () => {
    const bob = await joining
    await bob.page.goto(trip.url)
    await bob.page.getByText('找不到').first().waitFor()
    await call(page, 'members.add', { projectId: trip.projectId, username: 'bob', role: 'view' })
    await bob.page.goto(trip.url)
    const theirs = bob.page.locator('.db-month')
    const item = theirs.locator('.db-event', { hasText: '清水寺' })
    await item.waitFor()
    assert((await bob.page.locator('.cal-tools').getByRole('button', { name: '新增' }).count()) === 0, 'no new')
    assert((await theirs.locator('.db-day-add').count()) === 0, 'no plus')
    const had = await plans.cell('清水寺', '日期')
    await item.focus()
    await bob.page.keyboard.press('Shift+ArrowRight')
    await bob.page.waitForTimeout(1000)
    assert((await plans.cell('清水寺', '日期')) === had, 'not moved')
    await item.click()
    await bob.page.locator('.db-row-dialog').waitFor()
    assert((await bob.page.locator('.db-row-dialog').getByRole('button', { name: /刪除/ }).count()) === 0, 'no delete')
    await bob.context.close()
  })

  await step(page, say('檢視連結的訪客沒有入口，自己改網址到行事曆也只是回到頁面'), async () => {
    const listed = await call<object>(page, 'links.open', { projectId: trip.projectId, nodeId: null, library: false })
    const url = JSON.stringify(listed).match(/https?:[^"]+\/share#[\w-]+/)?.[0]
    assert(url, 'no link')
    const guest = await viewer(browser)
    await guest.page.goto(url)
    await guest.page.locator('.guest-nav').first().waitFor()
    assert((await guest.page.getByText('行事曆', { exact: true }).count()) === 0, 'no way in')
    await guest.context.close()
    // Somebody who writes the address themselves arrives as if the link had no page on it.
    const typed = await viewer(browser)
    await typed.page.goto(`${url}/calendar`)
    await typed.page.waitForURL(/\/n\//)
    await typed.page.locator('.guest-nav').first().waitFor()
    await typed.context.close()
  })

  await step(page, say('過了午夜：按「新增」是新的今天，回到前景時月也標新的今天，清單自己換日'), async () => {
    const it = await plain('午夜', [{ 名稱: '昨天的', 日期: today }])
    const night = await browser.newContext({
      ...{ viewport: { width: 1280, height: 860 }, locale: 'zh-TW', timezoneId: 'Asia/Taipei' },
      storageState: { cookies: (await context.storageState()).cookies, origins: [] },
    })
    const next = dayFrom(today, 1)
    await night.clock.install({ time: `${today}T23:58:00+08:00` })
    const late = await openTab(night)
    await late.goto(it.url)
    await late.locator('.db-event', { hasText: '昨天的' }).waitFor()
    await late.clock.setSystemTime(`${next}T00:05:00+08:00`)
    await late.locator('.cal-tools').getByRole('button', { name: '新增' }).click()
    await late.locator('.db-form-dialog textarea').first().fill('過了午夜的')
    await late.keyboard.press('ControlOrMeta+Enter')
    await until('saved', async () =>
      (await it.db.read()).rows.some((r) => Object.values(r.cells).includes('過了午夜的')),
    )
    assert((await it.db.cell('過了午夜的', '日期')) === next, 'on the day it was pressed')
    await late.locator('.db-form-dialog').waitFor({ state: 'hidden' })
    await lookAgain(late)
    // A month that ends today may have no cell for tomorrow.
    if (next.slice(0, 7) !== today.slice(0, 7)) await late.getByRole('button', { name: '今天', exact: true }).click()
    await until('marked', async () => (await late.locator('[data-today]').getAttribute('data-day')) === next)

    await late.clock.setSystemTime(`${next}T23:59:56+08:00`)
    await late.goto(it.url)
    await late.getByRole('radio', { name: '清單' }).check({ force: true })
    const after = dayFrom(today, 2)
    await it.db.rows([{ 名稱: '後天的', 日期: after }])
    const title = new RegExp(`今天.*${slashed(after)} `)
    await late.locator('.cal-day h3', { hasText: title }).waitFor({ timeout: 15_000 })
    assert((await late.locator('.cal-item', { hasText: '過了午夜的' }).count()) === 0, 'yesterday is left out')
    await night.close()
  })
}

/** Projects with one database, or none: what a new row gets, and what is put on the calendar. */
async function small(engine: Engine, port: number, account: Account) {
  const { step, say, shot, base, page, project, month, dayCell, event, drag, newRow, addNamed, openCalendarAt, plain } =
    await desk(engine, port, account)

  await step(page, say('只有一個資料庫：不列顏色，新增直接開'), async () => {
    const work = await project('工作')
    const todo = await work.database('待辦')
    await todo.view('月曆', 'calendar')
    await page.goto(work.url)
    await month.waitFor()
    assert((await page.locator('.cal-legend').count()) === 0, 'no legend')
    await page.getByText('這個月沒有東西。').waitFor()
    const add = page.locator('.cal-tools').getByRole('button', { name: '新增' })
    // Someone else's row has the table read again under the form.
    const others = (name: string) => () =>
      work.write('database.write_rows', { nodeId: todo.nodeId, table: todo.tableId, rows: [{ cells: { 名稱: name } }] })
    await add.click()
    await newRow.waitFor()
    await typeAsRead(page, others('別人的'), newRow.locator('textarea').first(), '第一件事')
    assert((await page.locator('.cal-pick').count()) === 0, 'nothing to pick')
    await typeAsRead(page, others('又一列'), newRow.locator('.aina-date input').first(), mid(15))
    assert((await newRow.locator('textarea').first().inputValue()) === '第一件事', 'and the name is still there')
    await page.keyboard.press('ControlOrMeta+Enter')
    await newRow.waitFor({ state: 'hidden' })
    await dayCell(mid(15)).locator('.db-event', { hasText: '第一件事' }).waitFor()
  })

  await step(page, say('版面有篩選時，新增的那一列帶著篩選的值；封存的專案只能看'), async () => {
    const club = await project('社團')
    const list = await club.database('活動')
    await club.write('database.change_schema', {
      nodeId: list.nodeId,
      ops: [{ op: 'add', name: '對象', type: 'select' }],
    })
    await club.write('database.write_rows', {
      nodeId: list.nodeId,
      table: list.tableId,
      addOptions: true,
      rows: [{ cells: { 名稱: '迎新', 日期: today, 對象: '公開' } }],
    })
    await list.view('公開活動', 'calendar', { filters: [{ column: '對象', op: 'eq', value: '公開' }] })
    await page.goto(club.url)
    await event('迎新').waitFor()
    await page.locator('.cal-tools').getByRole('button', { name: '新增' }).click()
    await addNamed('社課')
    await event('社課').waitFor()
    await until('saved', async () => (await list.read()).rows.length === 2)
    await openCalendarAt(club.url, '社課')
    assert((await page.locator('.aina-toast', { hasText: '篩掉' }).count()) === 0, 'not filtered away')

    await call(page, 'projects.retire', { projectId: club.projectId })
    await openCalendarAt(club.url, '迎新')
    assert((await page.locator('.cal-tools').getByRole('button', { name: '新增' }).count()) === 0, 'no new')
    assert((await month.locator('.db-day-add').count()) === 0, 'no plus')
  })

  await step(page, say('還沒有東西：放進行事曆就看得到，可以復原；沒有日期資料表時說明要先建立'), async () => {
    const bare = await project('搬家')
    await page.goto(bare.url)
    await page.getByText('先建立一個有日期欄的資料庫').waitFor()
    const boxes = await bare.database('打包清單')
    await boxes.rows([{ 名稱: '廚房', 日期: today }])
    await page.getByRole('button', { name: '放進行事曆' }).waitFor()
    assert((await page.locator('.cal-addable li span').textContent()) === '打包清單', 'its one table is not named')
    await shot(page, 'empty')
    await page.getByRole('button', { name: '放進行事曆' }).click()
    await event('廚房').waitFor()
    await page.locator('.aina-toast', { hasText: '打包清單' }).getByRole('button', { name: '復原' }).click()
    await page.getByRole('button', { name: '放進行事曆' }).waitFor()
    await page.getByRole('button', { name: '放進行事曆' }).click()
    await event('廚房').waitFor()
  })

  await step(page, say('草稿專案可以改'), async () => {
    const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })).id
    const issued = { agentId, name: null, expiresAt: null }
    const { token } = await call<{ token: string }>(page, 'agents.issue_token', issued)
    const mcp = await connect(`${base}/mcp`, token)
    const { id } = must(await tool<{ id: string }>(mcp, 'create_project', { name: '草稿旅行', reason: '整理' }))
    const made = async (name: string, input: object) => {
      const { basis } = must(await tool<{ basis: number }>(mcp, 'get_project', { projectId: id }))
      return must(await tool<{ id: string }>(mcp, name, { projectId: id, basis, reason: '整理', ...input }))
    }
    const nodeId = (await made('create_node', { parentId: null, kind: 'database', title: '行程' })).id
    await made('change_view', { nodeId, change: { op: 'add', name: '月曆', type: 'calendar' } })
    await made('write_rows', { nodeId, rows: [{ cells: { 名稱: '草稿的事', 日期: mid(10) } }] })
    await mcp.close()
    await openCalendarAt(`${base}/p/${id}/calendar`, '草稿的事')
    await page.locator('.cal-tools').getByRole('button', { name: '新增' }).waitFor()
    await drag(event('草稿的事'), mid(12))
    const day = async () =>
      (
        await call<{ rows: { cells: Record<string, string> }[] }>(page, 'database.rows', { projectId: id, nodeId })
      ).rows.some((r) => Object.values(r.cells).includes(mid(12)))
    await until('saved', day)
  })

  await step(page, say('放進行事曆的名單：同一個資料庫有兩張表時才寫表名'), async () => {
    const it = await plain('兩張表', [])
    await it.write('database.change_tables', { nodeId: it.db.nodeId, ops: [{ op: 'add', name: '備案' }] })
    await it.write('database.change_schema', {
      ...{ nodeId: it.db.nodeId, table: '備案' },
      ops: [{ op: 'add', name: '哪天', type: 'date' }],
    })
    await it.database('打包清單')
    await page.goto(it.url)
    await page
      .locator('.cal-tools')
      .getByRole('button', { name: /顯示哪些/ })
      .click()
    const names = page.locator('.cal-addable li span')
    await until('both listed', async () => (await names.count()) === 2)
    assert((await names.allTextContents()).join() === '行程・備案,打包清單', (await names.allTextContents()).join())
  })
}

/** An item whose window is closed, whose connection is cut or whose database is deleted, and a day with too many. */
async function after(engine: Engine, port: number, account: Account) {
  const {
    step,
    say,
    shot,
    page,
    context,
    dayCell,
    event,
    drag,
    rowWindow,
    openCalendarAt,
    plain,
    leaveWindow,
    setDay,
    toast,
    focused,
    elsewhere,
    hold,
  } = await desk(engine, port, account)

  await step(page, say('關掉列的視窗，焦點回到那一項；它改期了跟過去，刪掉了就到「新增」'), async () => {
    const it = await plain('焦點', [
      { 名稱: '午餐', 日期: mid(10) },
      { 名稱: '晚餐', 日期: mid(11) },
    ])
    await openCalendarAt(it.url, '午餐')
    const openByKey = async (name: string) => {
      await event(name).focus()
      await page.keyboard.press('Enter')
      await rowWindow.waitFor()
    }
    const deleteRow = () => rowWindow.getByRole('button', { name: '刪除這一列' }).click()
    const isOn = (name: string, day: string) => async () =>
      (await focused()) === name && (await dayCell(day).locator('.db-event:focus').count()) === 1
    await openByKey('午餐')
    await leaveWindow()
    await until('focus is back', isOn('午餐', mid(10)))
    // Code fetched ahead brings its stylesheet at any moment, also as the window closes.
    let styled = () => {}
    const arrives = new Promise<void>((resolve) => {
      styled = resolve
    })
    await page.route('**/assets/late.css', async (route) => {
      await arrives
      await route.fulfill({ contentType: 'text/css', body: '' })
    })
    await openByKey('午餐')
    await page.locator('[inert] .db-event').first().waitFor({ state: 'attached' })
    await page.evaluate(async () => {
      // Drawn as inert first: that is what is out of date while the stylesheet loads.
      await new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn)))
      const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/assets/late.css' })
      document.head.append(link)
    })
    await leaveWindow()
    await until('focus is back while a stylesheet loads', isOn('午餐', mid(10)))
    styled()
    await openByKey('午餐')
    await setDay(mid(20))
    const saves = await hold('database.save_rows')
    await leaveWindow()
    await until('focus followed it', isOn('午餐', mid(20)))
    // Opened while a change is on its way, the window has the item to give the focus back to, moved or gone by then.
    await openByKey('午餐')
    await leaveWindow()
    await until('focus is back while saving', isOn('午餐', mid(20)))
    await openByKey('午餐')
    await setDay(mid(21))
    await leaveWindow()
    await until('focus followed it while saving', isOn('午餐', mid(21)))
    await openByKey('晚餐')
    await deleteRow()
    await until('focus on what adds one while saving', async () => (await focused()) === '新增')
    await saves()
    await until('all is saved', async () => {
      const { rows } = await it.db.read()
      return rows.length === 1 && (await it.db.cell('午餐', '日期')) === mid(21)
    })
    assert((await focused()) === '新增', `the answer took the focus to ${await focused()}`)
    await openByKey('午餐')
    await deleteRow()
    await until('focus on what adds one', async () => (await focused()) === '新增')
  })

  await step(page, say('離線時按「復原」：馬上回到原來那天，連上後存的也是'), async () => {
    const it = await plain('離線復原', [{ 名稱: '午餐', 日期: mid(10) }])
    await openCalendarAt(it.url, '午餐')
    await drag(event('午餐'), mid(11))
    await until('saved', async () => (await it.db.cell('午餐', '日期')) === mid(11))
    await context.setOffline(true)
    // Saved before that, and asked back while out of reach.
    await toast('「午餐」改到').getByRole('button', { name: '復原' }).click()
    await dayCell(mid(10)).locator('.db-event', { hasText: '午餐' }).waitFor()
    // Never saved.
    await drag(event('午餐'), mid(16))
    await dayCell(mid(16)).locator('.db-event', { hasText: '午餐' }).waitFor()
    await toast('「午餐」改到').getByRole('button', { name: '復原' }).click()
    await dayCell(mid(10)).locator('.db-event', { hasText: '午餐' }).waitFor()
    await context.setOffline(false)
    await until('put back', async () => (await it.db.cell('午餐', '日期')) === mid(10), 30_000)
    await page.locator('.cal-notices', { hasText: '沒存好' }).waitFor({ state: 'detached' })
    assert((await it.db.cell('午餐', '日期')) === mid(10), 'and it stays there')
  })

  await step(page, say('長條在離線時改期，別人同時改了結束那天：兩格都沒改，都列出來選'), async () => {
    const stay = [{ 名稱: '町家', 日期: mid(14), 退房: mid(16) }]
    const it = await plain('長條衝突', stay, ['退房'])
    await openCalendarAt(it.url, '町家')
    await event('町家').click()
    await rowWindow.waitFor()
    await leaveWindow()
    const { id: rowId } = await it.db.row('町家')
    const basis = await it.basis()
    await context.setOffline(true)
    await drag(event('町家'), mid(21), mid(14))
    await dayCell(mid(21)).locator('.db-event', { hasText: '町家' }).waitFor()
    await elsewhere((other) =>
      call(other, 'database.write_rows', {
        ...{ projectId: it.projectId, basis, nodeId: it.db.nodeId, table: it.db.tableId },
        rows: [{ rowId, cells: { [it.db.column('退房')]: mid(17) } }],
      }),
    )
    await context.setOffline(false)
    await page.locator('.cal-notices', { hasText: '「行程」有修改沒存好' }).waitFor({ timeout: 25_000 })
    const now = [await it.db.cell('町家', '日期'), await it.db.cell('町家', '退房')].join()
    assert(now === [mid(14), mid(17)].join(), `half of it was moved: ${now}`)
    await dayCell(mid(14)).locator('.db-event', { hasText: '町家' }).waitFor()
    await page.locator('.cal-notices').getByRole('button', { name: '打開「行程」' }).click()
    const cards = page.locator('.db-clash')
    await until('both are asked about', async () => (await cards.count()) === 2)
    await cards.first().getByRole('button', { name: '改用對方的' }).click()
    await cards.first().getByRole('button', { name: '改用對方的' }).click()
  })

  await step(page, say('打開過的資料庫刪掉後，別的地方有修改時不再去讀它'), async () => {
    const it = await plain('刪掉的', [{ 名稱: '午餐', 日期: mid(10) }])
    const other = await it.database('住宿')
    await other.view('月曆', 'calendar')
    await openCalendarAt(it.url, '午餐')
    await event('午餐').click()
    await rowWindow.waitFor()
    await leaveWindow()
    await it.write('tree.delete_node', { nodeId: it.db.nodeId })
    await event('午餐').waitFor({ state: 'detached' })
    await page.waitForTimeout(500)
    const asked: string[] = []
    page.on('request', (r) => {
      if (r.url().endsWith('/database.rows') && r.postData()?.includes(it.db.nodeId)) asked.push(r.url())
    })
    for (const name of ['旅館', '民宿']) {
      await other.rows([{ 名稱: name, 日期: mid(11) }])
      await event(name).waitFor()
    }
    await page.waitForTimeout(500)
    assert(asked.length === 0, `asked ${asked.length} times for what is gone`)
  })

  await step(page, say('「還有 N 項」的清單有時間、顏色和來自哪個資料庫；資料庫自己的只有名稱'), async () => {
    const it = await plain(
      '很滿',
      ['08', '09', '10', '11', '12', '13', '14'].map((h) => ({ 名稱: `${h} 點的事`, 日期: `${mid(10)}T${h}:30` })),
    )
    const other = await it.database('住宿')
    await other.view('月曆', 'calendar')
    await other.rows([{ 名稱: '旅館', 日期: mid(10) }])
    await openCalendarAt(it.url, '旅館')
    const list = page.locator('.db-row-list')
    await dayCell(mid(10)).locator('.db-day-more').click()
    const said = async (name: string) =>
      (await list.locator('li', { hasText: name }).locator('span').allTextContents()).join('|')
    await list.locator('li', { hasText: '旅館' }).waitFor()
    assert((await said('旅館')) === '整天|旅館|住宿', await said('旅館'))
    assert((await said('14 點')) === '14:30|14 點的事|行程', await said('14 點'))
    assert((await list.locator('.db-dot[data-color]').count()) === 8, 'a color each')
    await shot(page, 'more')
    await checkNoOverflow(page, '.db-popover')
    await page.keyboard.press('Escape')
  })
}

/** What is shown while something is slow, gone or not read. */
async function late(engine: Engine, port: number, account: Account) {
  const {
    step,
    say,
    base,
    page,
    context,
    project,
    month,
    dayCell,
    event,
    drag,
    rowWindow,
    openCalendarAt,
    plain,
    leaveWindow,
    setDay,
    showAs,
    toast,
    hold,
    keeps,
  } = await desk(engine, port, account)

  await step(page, say('存好後不跳回舊日期：另一張表很慢時，和從資料庫頁面帶著沒存的修改過來時'), async () => {
    const it = await plain('不跳', [{ 名稱: '午餐', 日期: mid(10) }])
    const other = await it.database('住宿')
    await other.view('月曆', 'calendar')
    await other.rows([{ 名稱: '旅館', 日期: mid(9) }])
    await openCalendarAt(it.url, '午餐')
    for (const name of ['午餐', '旅館']) {
      await event(name).click()
      await rowWindow.waitFor()
      await leaveWindow()
    }
    await page.goto(`${base}/p/${it.projectId}`)
    await page.locator('.home-row', { hasText: '行事曆' }).click()
    for (const name of ['午餐', '旅館']) {
      await event(name).click()
      await rowWindow.waitFor()
      await leaveWindow()
    }
    const counted = () => page.waitForResponse((r) => r.url().endsWith('/calendar.events'))
    const first = counted()
    await page.goBack()
    await first
    // The page counts again once it hears of the change; from then on both tables are asked for what is new.
    const heard = counted()
    await other.change('旅館', { 名稱: '旅館（改）' })
    await heard
    const slow = await hold('database.rows', (body) => body.includes(other.nodeId))
    await page.goForward()
    await event('旅館（改）').waitFor()
    const reads = await hold('calendar.events')
    await drag(event('午餐'), mid(12))
    await until('saved', async () => (await it.db.cell('午餐', '日期')) === mid(12))
    await keeps('午餐', mid(12))
    await slow()
    await reads()

    // The database's own page shows its month: its table view is taken away.
    const { views } = await call<{ views: { id: string; type: string }[] }>(page, 'database.rows', {
      ...{ projectId: it.projectId, nodeId: it.db.nodeId },
    })
    const table = views.find((v) => v.type === 'table')?.id
    await it.write('database.change_view', { nodeId: it.db.nodeId, change: { op: 'delete', viewId: table } })
    // Straight there, so that no calendar in this tab has opened the table before.
    await openCalendarAt(`${base}/p/${it.projectId}/n/${it.db.nodeId}`, '午餐')
    const saves = await hold('database.save_rows')
    await drag(event('午餐'), mid(17))
    await page.locator('.titlebar a', { hasText: '不跳' }).click()
    await page.locator('.home-row', { hasText: '行事曆' }).click()
    await page.locator('.cal').waitFor()
    await keeps('午餐', mid(17))
    const again = await hold('calendar.events')
    await saves()
    await until('saved', async () => (await it.db.cell('午餐', '日期')) === mid(17))
    await keeps('午餐', mid(17))
    await again()
  })

  await step(page, say('翻到沒讀過的月份又讀不到：只說讀不到，不說沒有東西；清單也是'), async () => {
    const it = await plain('讀不到', [{ 名稱: '這個月的', 日期: today }])
    await openCalendarAt(it.url, '這個月的')
    const reads = '**/api/actions/calendar.events'
    await page.route(reads, (route) => route.fulfill({ status: 500, body: '' }))
    await month.getByRole('button', { name: '下個月' }).click()
    await month.getByRole('button', { name: '下個月' }).click()
    await page.locator('.cal-notices', { hasText: '行事曆讀不到。' }).waitFor()
    assert((await page.getByText('這個月沒有東西。').count()) === 0, 'it was not read')
    const answer = await hold('calendar.events')
    await page.locator('.cal-notices').getByRole('button', { name: '再試一次' }).click()
    await answer()
    await page.getByText('這個月沒有東西。').waitFor()

    await it.db.change('這個月的', { 日期: dayFrom(today, 200) })
    await page.goto(it.url)
    await showAs('清單')
    await page.getByText('接下來 30 天沒有東西。').waitFor()
    await page.route(reads, (route) => route.fulfill({ status: 500, body: '' }))
    await page.getByRole('button', { name: '顯示更多' }).click()
    await page.locator('.cal-notices', { hasText: '行事曆讀不到。' }).waitFor()
    assert((await page.getByText(/天沒有東西。/).count()) === 0, 'nor was this')
    await page.unroute(reads)
    await page.getByText('接下來 60 天沒有東西。').waitFor({ timeout: 15_000 })
  })

  await step(page, say('展開後沒有新東西，也寫出看到哪一天、從哪一天開始'), async () => {
    const shown = (before: string, day: string, after: string) =>
      list.getByText(new RegExp(`${before} ${slashed(day)} .*${after}`))
    const list = page.locator('.cal-list')
    await shown('看到', dayFrom(today, 59), '為止').waitFor()
    await list.getByRole('button', { name: '更早的' }).click()
    await shown('從', dayFrom(today, -30), '開始').waitFor()
  })

  await step(page, say('在視窗裡改到清單最後一天的隔天：說它在哪一天'), async () => {
    const it = await plain('隔天', [{ 名稱: '午餐', 日期: dayFrom(today, 3) }])
    await page.goto(it.url)
    await page.locator('.cal').waitFor()
    const item = page.locator('.cal-item', { hasText: '午餐' })
    await showAs('清單')
    await item.click()
    await setDay(dayFrom(today, 29))
    await leaveWindow()
    await item.waitFor()
    assert((await toast('「午餐」在').count()) === 0, 'on the last day it is still there')
    await item.click()
    await setDay(dayFrom(today, 30))
    await leaveWindow()
    await toast('「午餐」在').waitFor()
    assert((await item.count()) === 0, 'it is out of the list')
    await showAs('月')
    await month.waitFor()
  })

  await step(page, say('放進行事曆的復原：離線時說還不能、再給一次；別人改過那個版面就不說已經拿掉'), async () => {
    const it = await project('拿掉')
    const boxes = await it.database('打包清單')
    await boxes.rows([{ 名稱: '廚房', 日期: today }])
    const put = async () => {
      await page.getByRole('button', { name: '放進行事曆' }).click()
      await event('廚房').waitFor()
      return toast('放進行事曆了').getByRole('button', { name: '復原' })
    }
    await page.goto(it.url)
    const back = await put()
    await context.setOffline(true)
    await back.click()
    const kept = toast('現在不能復原')
    await kept.waitFor()
    assert((await toast('已經拿掉').count()) === 0, 'it is still there')
    await context.setOffline(false)
    await kept.getByRole('button', { name: '復原' }).click()
    await toast('已經拿掉').waitFor()
    await page.getByRole('button', { name: '放進行事曆' }).waitFor()

    await dismissToasts(page)
    const refused = await put()
    const { views } = await call<{ views: { id: string; type: string }[] }>(page, 'database.rows', {
      ...{ projectId: it.projectId, nodeId: boxes.nodeId },
    })
    const viewId = views.find((v) => v.type === 'calendar')?.id
    await it.write('database.change_view', { nodeId: boxes.nodeId, change: { op: 'rename', viewId, name: '搬家日' } })
    await refused.click()
    await toast('不能復原').waitFor()
    assert((await toast('已經拿掉').count()) === 0, 'nor now')
    await event('廚房').waitFor()
  })

  await step(page, say('表還在打開時結束日期的欄位被刪掉：說沒有改，開始那天也沒動'), async () => {
    const it = await plain('刪欄位', [{ 名稱: '町家', 日期: mid(14), 退房: mid(16) }], ['退房'])
    await openCalendarAt(it.url, '町家')
    const rows = await hold('database.rows', (body) => body.includes(it.db.nodeId))
    await drag(event('町家'), mid(21), mid(14))
    await it.write('database.change_schema', {
      ...{ nodeId: it.db.nodeId, discard: true },
      ops: [{ op: 'delete', column: it.db.column('退房') }],
    })
    await rows()
    await toast('「町家」的日期欄已經不在了').waitFor()
    assert((await it.db.cell('町家', '日期')) === mid(14), 'nothing was written')
    await dayCell(mid(14)).locator('.db-event', { hasText: '町家' }).waitFor()
  })
}

const tracks = (['chromium', 'webkit'] as const).flatMap((engine) =>
  [oneCalendar, others, small, after, late].map((run) => ({ engine, run })),
)
const account = await prepareAccount(PORT + tracks.length)
await Promise.all(tracks.map(({ engine, run }, i) => run(engine, PORT + i, account)))
finish()
