/**
 * Moving tabs about (mouse, finger, keys, a second screen, a reload) and pictures made lighter: the same
 * page at one dot to a pixel while it moves and at two once it stands, with clicks and typing where they were. A real server and Chromium.
 *
 * Pictures go to web/out/browser-tabs/, the chosen ones to docs/decisions/assets/browser-tabs-*.png.
 *
 *   VERIFY_PORT=9200 bun scripts/verify-browser-tabs.ts
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkTabJoined,
  createScript,
  pullSheet,
  removeSamples,
  setupLink,
  sheetRests,
  startServer,
  stopServer,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 9200)
const BASE = `http://localhost:${PORT}`

const site = Bun.serve({
  port: 0,
  fetch(req) {
    const { pathname, searchParams } = new URL(req.url)
    const typed = searchParams.get('q')
    const name = typed ? `打了 ${typed}` : decodeURIComponent(pathname.slice(1)) || '首頁'
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>${name}</title>
      <style>body{font:18px system-ui;margin:0;padding:24px}button,input{font:inherit;position:absolute;left:24px;width:200px;height:48px}
      button{top:90px}input{top:160px;box-sizing:border-box}</style>
      <h1>${name}</h1><button onclick="location.href='/按到了'">按我</button><form><input name="q" aria-label="字"></form>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    )
  },
})

const {
  step,
  open,
  shot: take,
  finish,
} = createScript({
  name: 'browser-tabs',
  expected: /Failed to load resource: the server responded with a status of 401/,
  pictures: {
    'drag-light': 'browser-tabs-drag',
    'drag-dark': 'browser-tabs-drag-dark',
    'menu-light': 'browser-tabs-menu',
    'menu-dark': 'browser-tabs-menu-dark',
    'phone-light': 'browser-tabs-phone',
    'phone-dark': 'browser-tabs-phone-dark',
    'phone-menu-light': 'browser-tabs-phone-menu',
  },
})
/** Every picture is also a look at where the tab meets the toolbar. */
const shot = async (p: Page, name: string) => {
  await checkTabJoined(p)
  await take(p, name)
}

const work = mkdtempSync(join(tmpdir(), 'aina-verify-browser-tabs-'))
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER_ALLOW_PRIVATE: `localhost:${site.port}` })

const both = async (p: Page, name: string) => {
  for (const scheme of ['light', 'dark'] as const) {
    await p.emulateMedia({ colorScheme: scheme })
    await shot(p, `${name}-${scheme}`)
  }
  await p.emulateMedia({ colorScheme: 'light' })
}
const until = async (p: Page, what: string, ask: () => Promise<unknown>) => {
  const end = Date.now() + 8000
  while (!(await ask())) {
    assert(Date.now() < end, `never: ${what}`)
    await p.waitForTimeout(40)
  }
}
const titles = (p: Page) => p.locator('.browser-tab .browser-tab-title').allInnerTexts()
const order = async (p: Page, want: readonly string[]) => {
  const now = () => titles(p).then((all) => all.join())
  await until(p, `the tabs in the order ${want.join()}, not ${await now()}`, async () => (await now()) === want.join())
}
const box = async (p: Page, selector: string, text: string) => {
  const found = await p.locator(selector, { hasText: text }).first().boundingBox()
  assert(found, `${text} is nowhere`)
  return found
}

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser, { screen: { deviceScaleFactor: 2 } })
  const p = ann.page
  await p.goto(setup)
  await p.locator('input[name="username"]').fill('ann')
  await p.locator('input[name="displayName"]').fill('小安')
  await p.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(p)
  await p.getByRole('navigation', { name: '側邊欄' }).waitFor()
  const projectId = (await call<{ id: string }>(p, 'projects.create', { name: '客廳重新布置' })).id
  await p.goto(`${BASE}/p/${projectId}`)
  await p
    .getByRole('main')
    .getByRole('button', { name: /^在「.*」裡面新增$/ })
    .click()
  await p.getByRole('menuitem', { name: '瀏覽器', exact: true }).click()
  await p.locator('.browser-new input').waitFor()
  const pane = p.url()
  const names = ['燈具', '郵局', '書店', '市集']
  const ids: string[] = []
  for (const name of names) {
    const url = `http://localhost:${site.port}/${encodeURIComponent(name)}`
    ids.push((await call<{ tab: string }>(p, 'browser.visit', { projectId, tab: null, url })).tab)
  }
  await order(p, names)

  const second = await open(browser)
  await second.page.context().addCookies(await p.context().cookies())
  await second.page.goto(pane)
  await order(second.page, names)

  await step(p, '用滑鼠拖動分頁：途中讓開，放開就換好，另一個畫面和重新整理後都一樣', async () => {
    const from = await box(p, '.browser-tab', '市集')
    const to = await box(p, '.browser-tab', '郵局')
    await p.mouse.move(from.x + 30, from.y + 15)
    await p.mouse.down()
    await p.mouse.move(to.x + 40, to.y + 15, { steps: 12 })
    await p.waitForTimeout(250)
    await both(p, 'drag')
    await p.mouse.up()
    const want = ['燈具', '市集', '郵局', '書店']
    await order(p, want)
    await order(second.page, want)
    await p.reload()
    await order(p, want)
  })

  await step(p, '拖到一半多開、關掉分頁，放開後拿著的那個仍在放手的位置；Esc 取消', async () => {
    const from = await box(p, '.browser-tab', '書店')
    const to = await box(p, '.browser-tab', '燈具')
    await p.mouse.move(from.x + 30, from.y + 15)
    await p.mouse.down()
    await p.mouse.move(to.x + 40, to.y + 15, { steps: 8 })
    const extra = await call<{ tab: string }>(p, 'browser.visit', {
      projectId,
      tab: null,
      url: `http://localhost:${site.port}/extra`,
    })
    await call(p, 'browser.close_tab', { projectId, tab: ids[1] })
    await p.locator('.browser-tab', { hasText: 'extra' }).waitFor()
    await p.locator('.browser-tab', { hasText: '郵局' }).waitFor({ state: 'detached' })
    // Where the first tab stood before anything stepped aside.
    await p.mouse.move(to.x + 10, to.y + 15, { steps: 4 })
    await p.mouse.up()
    await order(p, ['書店', '燈具', '市集', 'extra'])
    await call(p, 'browser.close_tab', { projectId, tab: extra.tab })
    await order(p, ['書店', '燈具', '市集'])
    const held = await box(p, '.browser-tab', '市集')
    await p.mouse.move(held.x + 30, held.y + 15)
    await p.mouse.down()
    await p.mouse.move(held.x - 500, held.y + 15, { steps: 8 })
    await p.keyboard.press('Escape')
    await p.mouse.up()
    await p.waitForTimeout(300)
    await order(p, ['書店', '燈具', '市集'])
  })

  await step(p, '鍵盤：Alt+Shift+方向鍵移動，焦點跟著走，讀得到結果；選單也能移', async () => {
    const tab = p.locator('.browser-tab-pick', { hasText: '市集' })
    await tab.focus()
    await p.keyboard.press('Alt+Shift+ArrowLeft')
    await order(p, ['書店', '市集', '燈具'])
    await p
      .locator('.browser-tabs [role="status"]', { hasText: '「市集」移到第 2 個，共 3 個' })
      .waitFor({ state: 'attached' })
    const focused = () => tab.evaluate((el) => el === document.activeElement)
    assert(await focused(), 'the focus did not stay with the tab')
    // Both ways: the list is redrawn by moving one node or its neighbour, depending on the way.
    await p.keyboard.press('Alt+Shift+ArrowRight')
    await order(p, ['書店', '燈具', '市集'])
    assert(await focused(), 'the focus was lost on the way right')
    await p.keyboard.press('Alt+Shift+ArrowLeft')
    await order(p, ['書店', '市集', '燈具'])
    assert(await focused(), 'the focus was lost on the way back')
    await p.locator('.browser-tab', { hasText: '市集' }).click({ button: 'right' })
    await p.getByRole('menuitem', { name: '往右移' }).click()
    await order(p, ['書店', '燈具', '市集'])
    await order(second.page, ['書店', '燈具', '市集'])
    await p.waitForTimeout(400)
    await order(p, ['書店', '燈具', '市集'])
    // Pressed again before the move before it has arrived.
    const slowly = '**/api/actions/browser.move_tab'
    for (const [key, then] of [
      ['ArrowLeft', ['市集', '書店', '燈具']],
      ['ArrowRight', ['書店', '燈具', '市集']],
    ] as const) {
      await p.route(slowly, (route) => setTimeout(() => void route.continue(), 700), { times: 1 })
      await tab.focus()
      await p.keyboard.press(`Alt+Shift+${key}`)
      await p.keyboard.press(`Alt+Shift+${key}`)
      await order(p, then)
      await p.waitForTimeout(1200)
      await order(p, then)
      await order(second.page, then)
    }
  })

  // Only a Mac asks for the menu this way; elsewhere it is a press like any other.
  if (process.platform === 'darwin') {
    await step(p, 'Mac：按住 Ctrl 點分頁是右鍵選單，不會把分頁拿起來', async () => {
      const at = await box(p, '.browser-tab', '市集')
      await p.mouse.move(at.x + 30, at.y + 15)
      await p.keyboard.down('Control')
      await p.mouse.down()
      await p.getByRole('menu', { name: '分頁選單' }).waitFor()
      await p.mouse.move(at.x - 200, at.y + 15, { steps: 5 })
      assert((await p.locator('.browser-tabs [data-sorting]').count()) === 0, 'the tab was picked up')
      await p.mouse.up()
      await p.keyboard.up('Control')
      await p.keyboard.press('Escape')
      await p.getByRole('menu', { name: '分頁選單' }).waitFor({ state: 'hidden' })
      await order(p, ['書店', '燈具', '市集'])
    })
  }

  await step(p, '減少動態：拖動時沒有滑動動畫', async () => {
    const transition = async () => {
      const from = await box(p, '.browser-tab', '市集')
      await p.mouse.move(from.x + 30, from.y + 15)
      await p.mouse.down()
      await p.mouse.move(from.x - 40, from.y + 15, { steps: 4 })
      const value = await p
        .locator('.browser-tab', { hasText: '燈具' })
        .evaluate((el) => getComputedStyle(el).transitionDuration)
      await p.keyboard.press('Escape')
      await p.mouse.up()
      return value
    }
    assert((await transition()) === '0.16s', 'nothing moves smoothly at all')
    // Aina's own rule for all of it: a millisecond.
    await p.emulateMedia({ reducedMotion: 'reduce' })
    assert((await transition()) === '0.001s', 'it still slides')
    await p.emulateMedia({ reducedMotion: 'no-preference' })
  })

  await step(p, '省資源：動的時候一般解析度，停下來變清晰，點擊和打字還在原位；選擇會記住', async () => {
    await p.locator('.browser-tab-pick', { hasText: '燈具' }).click()
    // A click is not a long press: no menu of the tab's own comes up.
    assert((await p.getByRole('menu', { name: '分頁選單' }).count()) === 0, 'a click opened the tab menu')
    const canvas = p.locator('.browser-screen canvas')
    const width = () => canvas.evaluate((el: HTMLCanvasElement) => el.width)
    const shown = await canvas.boundingBox()
    assert(shown, 'no picture')
    await until(p, 'two dots to a pixel', async () => (await width()) > shown.width * 1.8)
    await p.getByRole('button', { name: '更多' }).click()
    await p.getByRole('menuitemradio', { name: '省資源' }).click()
    await p.keyboard.press('Escape')
    const scrolls = async () => {
      await p.mouse.move(shown.x + 300, shown.y + 300)
      await until(p, 'one dot to a pixel while it scrolls', async () => {
        await p.mouse.wheel(0, 1)
        return (await width()) < shown.width * 1.2
      })
    }
    await scrolls()
    await until(p, 'two dots to a pixel once it stands', async () => (await width()) > shown.width * 1.8)
    await p.getByRole('button', { name: '更多' }).click()
    await both(p, 'menu')
    await p.keyboard.press('Escape')
    await p.getByRole('menu', { name: '更多' }).waitFor({ state: 'hidden' })
    const title = p.locator('.browser-tab[data-shown] .browser-tab-title')
    const at = await canvas.boundingBox()
    assert(at, 'no picture')
    await scrolls()
    await p.mouse.click(at.x + 124, at.y + 114)
    await until(p, 'the button pressed', async () => (await title.innerText()) === '按到了')
    await p.mouse.click(at.x + 124, at.y + 184)
    await p.keyboard.type('abc')
    await p.keyboard.press('Enter')
    await until(p, 'the typing', async () => (await title.innerText()) === '打了 abc')
    await p.setViewportSize({ width: 1000, height: 700 })
    await until(p, 'the smaller page', async () => {
      const now = await canvas.boundingBox()
      return !!now && now.width < at.width - 100 && Math.abs((await width()) - now.width * 2) < 20
    })
    await p.reload()
    await canvas.waitFor()
    await p.getByRole('button', { name: '更多' }).click()
    await p.getByRole('menuitemradio', { name: '省資源', checked: true }).waitFor()
    await p.getByRole('menuitemradio', { name: '清晰' }).click()
    await until(p, 'sharp again', async () => (await width()) > 1200)
    const icons = await checkIconsOpaque(p)
    assert(icons.length === 0, icons.join('; '))
    await p.setViewportSize({ width: 1280, height: 800 })
    await call(p, 'browser.visit', {
      projectId,
      tab: ids[0],
      url: `http://localhost:${site.port}/${encodeURIComponent('燈具')}`,
    })
    await order(p, ['書店', '燈具', '市集'])
  })

  /** Real touches: the browser itself decides whether a finger scrolls. */
  const finger = async (page: Page) => {
    const cdp = await page.context().newCDPSession(page)
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    return async (from: { x: number; y: number }, to: { x: number; y: number }, restMs: number) => {
      await send('touchStart', from.x, from.y)
      await page.waitForTimeout(restMs)
      for (let i = 1; i <= 10; i++) {
        await send('touchMove', from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10)
        await page.waitForTimeout(16)
      }
      await send('touchEnd')
    }
  }
  const pageFor = async (viewport: { width: number; height: number }) => {
    const touch = await open(browser, { screen: { viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } })
    await touch.page.context().addCookies(await p.context().cookies())
    await touch.page.goto(pane)
    return touch.page
  }

  await step(p, '平板：手指滑動是捲動分頁列，按住再拖才換順序', async () => {
    const tablet = await pageFor({ width: 1024, height: 1000 })
    for (let i = 0; i < 16; i++) await call(p, 'browser.visit', { projectId, tab: null, url: null })
    await until(tablet, 'all the tabs', async () => (await tablet.locator('.browser-tab').count()) === 19)
    await checkTabJoined(tablet)
    const row = tablet.locator('.browser-tabs ul')
    await row.evaluate((el) => el.scrollTo({ left: 0 }))
    const before = await titles(tablet)
    const drag = await finger(tablet)
    const third = await box(tablet, '.browser-tab', '市集')
    const y = third.y + 15
    await drag({ x: third.x + 15, y }, { x: third.x - 80, y }, 0)
    await until(tablet, 'the row scrolled', async () => (await row.evaluate((el) => el.scrollLeft)) > 30)
    assert((await titles(tablet)).join() === before.join(), 'a swipe moved a tab')
    await row.evaluate((el) => el.scrollTo({ left: 0 }))
    await tablet.waitForTimeout(600)
    const held = await box(tablet, '.browser-tab', '市集')
    const first = await box(tablet, '.browser-tab', '書店')
    await drag({ x: held.x + 15, y }, { x: first.x + 5, y }, 600)
    await order(tablet, ['市集', '書店', '燈具', ...before.slice(3)])
    // Moved by the keys past the edge of the row, it stays in sight.
    await tablet.locator('.browser-tab-pick', { hasText: '市集' }).focus()
    for (let i = 0; i < 18; i++) await tablet.keyboard.press('Alt+Shift+ArrowRight')
    await until(tablet, 'the moved tab in sight', async () => {
      const tab = await box(tablet, '.browser-tab', '市集')
      const room = await row.boundingBox()
      return !!room && tab.x >= room.x - 1 && tab.x + tab.width <= room.x + room.width + 1
    })
    for (let i = 0; i < 18; i++) await tablet.keyboard.press('Alt+Shift+ArrowLeft')
    await order(tablet, ['市集', '書店', '燈具', ...before.slice(3)])
    // As the server has it too, before the page that sends it goes.
    const kept = () => call<{ tabs: { title: string }[] }>(p, 'browser.state', { projectId })
    await until(p, 'the order on the server', async () => (await kept()).tabs[0]?.title === '市集')
    await tablet.context().close()
  })

  await step(p, '手機：分頁清單用握把拖動', async () => {
    for (const x of (await call<{ tabs: { id: string; url: string }[] }>(p, 'browser.state', { projectId })).tabs) {
      if (!x.url) await call(p, 'browser.close_tab', { projectId, tab: x.id })
    }
    const phone = await pageFor({ width: 390, height: 760 })
    await phone.locator('.browser-count').click()
    const tabs = phone.locator('.browser-list')
    await sheetRests(tabs)
    const rows = tabs.locator('li strong')
    await until(phone, 'three tabs', async () => (await rows.allInnerTexts()).join() === '市集,書店,燈具')
    const grips = phone.locator('.browser-list-grip')
    const from = await grips.nth(2).boundingBox()
    const to = await grips.nth(0).boundingBox()
    assert(from && to, 'no grips')
    const drag = await finger(phone)
    await drag({ x: from.x + from.width / 2, y: from.y + from.height / 2 }, { x: to.x + to.width / 2, y: to.y + 4 }, 0)
    await until(phone, 'moved to the top', async () => (await rows.allInnerTexts()).join() === '燈具,市集,書店')
    await order(p, ['燈具', '市集', '書店'])
    const grip = phone.getByRole('button', { name: /燈具/ }).and(grips)
    await grip.focus()
    await phone.keyboard.press('ArrowDown')
    await until(phone, 'moved down by keys', async () => (await rows.allInnerTexts()).join() === '市集,燈具,書店')
    assert(await grip.evaluate((el) => el === document.activeElement), 'the focus was lost on the way down')
    await both(phone, 'phone')
    await pullSheet(phone, tabs, 0.15)
    await sheetRests(tabs)
    await pullSheet(phone, tabs, 0.3)
    await tabs.waitFor({ state: 'hidden' })
    await phone.locator('.browser-count').click()
    await phone.getByRole('button', { name: '關閉分頁清單' }).click()
    await phone.getByRole('button', { name: '更多' }).click()
    await phone.getByRole('menuitemradio', { name: '自動' }).waitFor()
    await shot(phone, 'phone-menu-light')
    await phone.context().close()
  })

  await browser.close()
} finally {
  await stopServer(server)
  site.stop(true)
  rmSync(work, { recursive: true, force: true })
}
finish()
