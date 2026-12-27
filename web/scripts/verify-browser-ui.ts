/**
 * The frame around a page: tabs, toolbar, menus, keys, find, zoom, the pages that stand in for one, and
 * all of it on a phone. A real server, a real Chromium behind it, a real MCP client and a local website.
 *
 * Pictures go to web/out/browser-ui/, the chosen ones to docs/decisions/assets/browser-ui-*.png. Exits
 * non-zero on any failed step or console error (CSP violations included).
 *
 *   VERIFY_PORT=4000 bun scripts/verify-browser-ui.ts    when the default port is taken
 */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Page } from 'playwright'
import type { DeskState } from '../../server/src/actions/browser'
import {
  assert,
  call,
  calm,
  checkIconsOpaque,
  checkNoOverflow,
  checkTabJoined,
  connect,
  createScript,
  must,
  signUp,
  startWorkspace,
  tool,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 4197)
/** Nothing listens there. Chromium itself refuses the usual ones. */
const CLOSED = 47111
const AGENT = '採購小幫手'

const colors = ['#c8553d', '#2f7d5b', '#2f6bd0', '#a2459c', '#b98a1d', '#4b5a66']
const names = ['木與光燈具', '島上郵局', '慢慢旅行', '巷口書店', '週末市集', '山屋預約']
const hits: string[] = []
/** Answers of the slow page, held until they are let go. */
const waiting: (() => void)[] = []
const page = (title: string, body: string, icon = 0) =>
  new Response(
    `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <title>${title}</title><link rel="icon" href="/icon/${icon % colors.length}">
    <style>body{font:17px/1.8 system-ui;margin:0;color:#222}header{background:${colors[icon % colors.length]};color:#fff;padding:14px 32px;font-weight:600}
    main{padding:28px 32px;max-width:720px}a{color:#2456b3}input{font:inherit;padding:6px 10px;width:240px}</style>
    <header>${title}</header><main>${body}</main>`,
    { headers: { 'content-type': 'text/html; charset=utf-8' } },
  )
const site = Bun.serve({
  port: 0,
  async fetch(req) {
    const { pathname } = new URL(req.url)
    hits.push(pathname)
    const n = Number(pathname.match(/\d+$/)?.[0] ?? 0)
    if (pathname.startsWith('/icon/')) {
      return new Response(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${colors[n]}"/><circle cx="8" cy="8" r="3.5" fill="#fff"/></svg>`,
        { headers: { 'content-type': 'image/svg+xml' } },
      )
    }
    if (pathname.startsWith('/shop/')) return page(`${names[n % names.length]}　第 ${n + 1} 頁`, '<p>慢慢逛。</p>', n)
    switch (decodeURIComponent(pathname)) {
      case '/':
        return page(
          '木與光燈具',
          `<p><a id="link" href="/商品/橡木立燈?from=home">橡木立燈</a>　<a href="/slow">很慢的一頁</a></p>
           <p><input aria-label="找燈具"></p>
           <h2>橡木立燈</h2><p>橡木底座，亞麻燈罩。這盞燈放在沙發旁邊剛好，晚上看書時開小燈就夠亮。</p>
           <h2>紙燈</h2><p>手工和紙做的燈，燈光很柔和。</p>`,
        )
      case '/商品/橡木立燈':
        return page('橡木立燈', '<p>NT$1,290</p>', 1)
      case '/slow':
        await new Promise<void>((r) => waiting.push(r))
        return page('很慢的一頁', '<p>終於到了。</p>', 2)
      case '/moving':
        return page(
          '動來動去',
          '<div id="d" style="width:80px;height:80px;background:#c8553d"></div><script>let x=0;setInterval(()=>{d.style.marginLeft=(x=(x+7)%500)+"px"},16)</script>',
          3,
        )
      default:
        return new Response('沒有這一頁', { status: 404 })
    }
  },
})
const HERE = `localhost:${site.port}`
const SITE = `http://${HERE}`

const {
  track,
  open,
  shot: take,
  measured,
  finish,
} = createScript({
  name: 'browser-ui',
  expected: /Failed to load resource: the server responded with a status of 401/,
  pictures: {
    'new-light': 'browser-ui-new',
    'one-light': 'browser-ui-one',
    'one-dark': 'browser-ui-one-dark',
    'loading-light': 'browser-ui-loading',
    'more-light': 'browser-ui-more',
    'find-light': 'browser-ui-find',
    'trouble-light': 'browser-ui-trouble',
    'twelve-light': 'browser-ui-twelve',
    'twelve-dark': 'browser-ui-twelve-dark',
    'agent-light': 'browser-ui-agent',
    'agent-dark': 'browser-ui-agent-dark',
    'phone-light': 'browser-ui-phone',
    'phone-tabs-light': 'browser-ui-phone-tabs',
    'phone-tabs-dark': 'browser-ui-phone-tabs-dark',
    'phone-more-dark': 'browser-ui-phone-more',
    'fill-light': 'browser-ui-fill',
    'fill-phone-dark': 'browser-ui-fill-phone',
    'suggest-light': 'browser-ui-suggest',
    'phone-suggest-dark': 'browser-ui-phone-suggest',
    'places-light': 'browser-ui-places',
    'history-light': 'browser-ui-history',
    'phone-places-dark': 'browser-ui-phone-places',
    'phone-history-dark': 'browser-ui-phone-history',
  },
})
/** Every picture is also a look at where the tab meets the toolbar. */
const shot = async (p: Page, name: string) => {
  await checkTabJoined(p)
  await take(p, name)
}

const both = async (p: Page, name: string, now: 'light' | 'dark' = 'light') => {
  for (const scheme of ['light', 'dark'] as const) {
    await p.emulateMedia({ colorScheme: scheme })
    await shot(p, `${name}-${scheme}`)
  }
  await p.emulateMedia({ colorScheme: now })
}
const focusOn = (p: Page) =>
  p.evaluate(() => {
    const el = document.activeElement
    return el?.closest('.browser-omnibox')
      ? 'address'
      : el?.closest('.browser-find')
        ? 'find'
        : el?.classList.contains('browser-field')
          ? 'page'
          : (el?.tagName ?? '')
  })
const until = async (p: Page, what: string, ask: () => Promise<unknown> | unknown) => {
  const end = Date.now() + 8000
  while (!(await ask())) {
    assert(Date.now() < end, `never: ${what}`)
    await p.waitForTimeout(40)
  }
}

/**
 * 小安 with a browser and an agent that may use it, on a server of their own: a track sees nothing of the tabs
 * and the history of the others. The first step of the track is getting there.
 */
async function arrive(nth: number, what: string) {
  const step = track()
  const at = await startWorkspace(PORT + nth, {
    // 127.0.0.1 is the same website under a second name: a second site for the new tab.
    env: { AINA_BROWSER_ALLOW_PRIVATE: `localhost:${site.port},127.0.0.1:${site.port},localhost:${CLOSED}` },
  })
  const { base } = at
  const ann = await open(at.browser)
  const p = ann.page
  let projectId = ''
  let paneUrl = ''
  let mcp: Client | null = null
  await step(p, `${what}：小安建立瀏覽器節點，接上一個 AI 夥伴`, async () => {
    await signUp(p, at.setup)
    projectId = (await call<{ id: string }>(p, 'projects.create', { name: '客廳重新布置' })).id
    await p.goto(`${base}/p/${projectId}`)
    await p
      .getByRole('main')
      .getByRole('button', { name: /^在「.*」裡面新增$/ })
      .click()
    await p.getByRole('menuitem', { name: '瀏覽器', exact: true }).click()
    await p.locator('.browser-new input').waitFor()
    await p.keyboard.press('Enter')
    paneUrl = p.url()
    const agentId = (await call<{ id: string }>(p, 'agents.create', { name: AGENT })).id
    const issue = { agentId, name: null, expiresAt: null }
    mcp = await connect(`${base}/mcp`, (await call<{ token: string }>(p, 'agents.issue_token', issue)).token)
  })
  const client = () => {
    assert(mcp, 'no MCP client')
    return mcp
  }
  const use = async <T>(name: string, args: Record<string, unknown>) =>
    must(await tool<T>(client(), name, { projectId, ...args }))
  const leave = async () => {
    await mcp?.close()
    await at.browser.close()
    await at.stop()
  }

  const tabs = p.locator('.browser-tab')
  const front = p.locator('.browser-tab[data-shown]')
  const address = p.getByRole('combobox', { name: '網址', exact: true })
  const short = p.locator('.browser-omni-short')
  const more = p.getByRole('button', { name: '更多' })
  const moreMenu = p.getByRole('menu', { name: '更多' })
  const screen = p.locator('.browser-screen canvas')
  const button = (name: string) => p.locator('.browser-tools').getByRole('button', { name, exact: true })
  const go = async (to: string, title: string) => {
    await address.fill(to)
    await address.press('Enter')
    await front.locator('.browser-tab-title', { hasText: title }).waitFor()
    await p.locator('.browser-tab[data-shown] .browser-spin').waitFor({ state: 'detached' })
  }
  /** Where something of the website is on the person's screen. */
  const spot = async (x: number, y: number) => {
    const box = await screen.boundingBox()
    assert(box, 'no picture')
    return { x: box.x + x, y: box.y + y }
  }

  return {
    ...{ ...at, step, ann, p, projectId, paneUrl, client, use, leave },
    ...{ tabs, front, address, short, more, moreMenu, screen, button, go, spot },
  }
}

async function frame() {
  const { step, ann, p, projectId, leave, ...at } = await arrive(0, '一個分頁')
  const { front, address, short, more, moreMenu, screen, button, go, spot } = at

  await step(p, '一打開是新分頁：一個搜尋框，什麼都還沒啟動', async () => {
    await p.locator('.browser-tiles').getByRole('button', { name: '新增網站' }).waitFor()
    const said = (await p.locator('.browser-main').innerText()).replace(/\s+/g, ' ').trim()
    assert(said === '新分頁 新增網站', `there is more to read than that: ${said}`)
    await both(p, 'new')
  })

  await step(p, '輸入網址按 Enter 就去：分頁有圖示和標題，鍵盤交給網頁', async () => {
    assert((await p.getByRole('button', { name: '前往' }).count()) === 0, 'there still is a button for it')
    await go(HERE, '木與光燈具')
    await screen.waitFor()
    await until(p, 'the icon', () =>
      front
        .locator('img.browser-icon')
        .evaluateAll((all) => all.some((el) => (el as HTMLImageElement).naturalWidth === 32)),
    )
    const src = await front.locator('img').getAttribute('src')
    assert(src?.startsWith(`/api/browser/icon/${projectId}/`), `the icon comes from ${src}`)
    assert((await focusOn(p)) === 'page', `the keyboard is on ${await focusOn(p)}`)
    assert((await short.innerText()).trim() === HERE, `shows ${await short.innerText()}`)
    await p.waitForTimeout(400)
    await both(p, 'one')
    const icons = await checkIconsOpaque(p)
    assert(icons.length === 0, icons.join('; '))
  })

  await step(p, '網址平常是短的，點進去是全選的完整網址，Esc 還原', async () => {
    await go(`${HERE}/商品/橡木立燈?from=home`, '橡木立燈')
    assert((await short.innerText()).replace(/\s/g, '') === `${HERE}/商品/橡木立燈?from=home`, await short.innerText())
    await address.click()
    const chosen = () =>
      address.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0))
    assert(
      (await chosen()) === `${SITE}/%E5%95%86%E5%93%81/%E6%A9%A1%E6%9C%A8%E7%AB%8B%E7%87%88?from=home`,
      await chosen(),
    )
    await p.keyboard.type('打到一半')
    await p.keyboard.press('Escape')
    await until(p, 'everything selected again', async () => (await chosen()).startsWith('http'))
    await p.keyboard.press('Escape')
    assert((await focusOn(p)) === 'page', 'the second Esc does not go back to the page')
    // Enter on the address as it is loads it again.
    const before = hits.length
    await address.click()
    await p.keyboard.press('Enter')
    await until(p, 'the page asked for again', () => hits.length > before)
    await p.getByRole('button', { name: '網站資訊' }).click()
    await p.getByText('連線不安全').waitFor()
    await shot(p, 'site')
    await p.keyboard.press('Escape')
    // An input method's Enter only settles the words.
    await address.click()
    await ann.cdp.send('Input.imeSetComposition', { text: 'ㄉㄥ', selectionStart: 2, selectionEnd: 2 })
    await address.press('Enter')
    assert((await focusOn(p)) === 'address', 'the Enter of an input method opened something')
    await ann.cdp.send('Input.insertText', { text: '' })
    await p.keyboard.press('Escape')
    await p.keyboard.press('Escape')
  })

  await step(p, '上一頁、下一頁只有能用時才亮，鍵盤也可以', async () => {
    assert(await button('下一頁').isDisabled(), 'there is a page to go on to')
    await button('上一頁').click()
    await front.locator('.browser-tab-title', { hasText: '木與光燈具' }).waitFor()
    await until(p, 'forward', () => button('下一頁').isEnabled())
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+]' : 'Alt+ArrowRight')
    await front.locator('.browser-tab-title', { hasText: '橡木立燈' }).waitFor()
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+[' : 'Alt+ArrowLeft')
    await front.locator('.browser-tab-title', { hasText: '木與光燈具' }).waitFor()
  })

  await step(p, '載入中會轉圈，重新整理變成停止，而且真的停', async () => {
    await address.fill(`${HERE}/slow`)
    await address.press('Enter')
    await button('停止載入').waitFor()
    await front.locator('.browser-spin').waitFor()
    await until(p, 'the request', () => waiting.length > 0)
    await both(p, 'loading')
    await button('停止載入').click()
    await button('重新整理').waitFor()
    await front.locator('.browser-spin').waitFor({ state: 'detached' })
    for (const answer of waiting.splice(0)) answer()
    await p.waitForTimeout(500)
    assert(!(await front.innerText()).includes('很慢'), 'the page came anyway')
    await until(p, 'the address of the page that stayed', async () => (await short.innerText()).trim() === HERE)
    // And with Esc, from the page.
    await address.fill(`${HERE}/slow`)
    await address.press('Enter')
    await button('停止載入').waitFor()
    await p.keyboard.press('Escape')
    await button('重新整理').waitFor()
    for (const answer of waiting.splice(0)) answer()
  })

  await step(p, '停在連結上：左下角有網址，游標跟著變', async () => {
    const link = await spot(60, 118)
    await p.mouse.move(link.x, link.y)
    const line = p.locator('.browser-link')
    await line.waitFor()
    assert((await line.innerText()) === `${SITE}/商品/橡木立燈?from=home`, await line.innerText())
    const cursor = () => screen.evaluate((el: HTMLCanvasElement) => el.style.cursor)
    assert((await cursor()) === 'pointer', `over a link: ${await cursor()}`)
    await shot(p, 'link')
    const field = await spot(100, 175)
    await p.mouse.move(field.x, field.y)
    await until(p, 'the cursor of a text field', async () => (await cursor()) === 'text')
    await line.waitFor({ state: 'hidden' })
  })

  await step(p, '在頁面中尋找：數量、上一個、下一個，Esc 回到網頁', async () => {
    await p.keyboard.press('ControlOrMeta+f')
    assert((await focusOn(p)) === 'find', `the keyboard is on ${await focusOn(p)}`)
    await p.keyboard.type('燈')
    const found = p.locator('.browser-found')
    await found.getByText('1/').waitFor()
    const total = Number((await found.innerText()).split('/')[1])
    assert(total >= 8, `found ${total}`)
    await p.keyboard.press('Enter')
    await found.getByText(`2/${total}`).waitFor()
    await p.keyboard.press('Shift+Enter')
    await p.keyboard.press('Shift+Enter')
    await found.getByText(`${total}/${total}`).waitFor()
    await p.getByRole('button', { name: '下一個' }).click()
    await found.getByText(`1/${total}`).waitFor()
    // From the page as well.
    await p.locator('.browser-field').focus()
    await p.keyboard.press('ControlOrMeta+g')
    await found.getByText(`2/${total}`).waitFor()
    await p.keyboard.press('ControlOrMeta+Shift+g')
    await found.getByText(`1/${total}`).waitFor()
    await both(p, 'find')
    await p.locator('.browser-find input').fill('沒有這個')
    await found.getByText('找不到').waitFor()
    await p.locator('.browser-find input').press('Escape')
    assert((await focusOn(p)) === 'page', 'not back on the page')
  })

  await step(p, '縮放：鍵盤和 ⋮ 選單，這個網站記得住', async () => {
    const width = () =>
      p.evaluate(() => document.querySelector<HTMLElement>('.browser-screen')?.style.getPropertyValue('--page-w'))
    const before = Number(await width())
    await p.keyboard.press('ControlOrMeta+=')
    await until(p, 'a larger page', async () => Number(await width()) < before)
    await more.click()
    await moreMenu.getByText('110%').waitFor()
    await moreMenu.getByRole('menuitem', { name: '放大' }).click()
    await moreMenu.getByText('125%').waitFor()
    await both(p, 'more')
    await p.keyboard.press('Escape')
    await go(`${HERE}/商品/橡木立燈`, '橡木立燈')
    await more.click()
    await moreMenu.getByText('125%').waitFor()
    await moreMenu.getByRole('menuitem', { name: /恢復成 100%/ }).click()
    await moreMenu.getByText('100%').waitFor()
    // Find from the menu: the keyboard goes there and stays.
    await moreMenu.getByRole('menuitem', { name: /尋找/ }).click()
    await p.locator('.browser-find').waitFor()
    await p.waitForTimeout(300)
    assert((await focusOn(p)) === 'find', `the keyboard is on ${await focusOn(p)}`)
    await p.keyboard.press('Escape')
  })

  await step(p, '打不開時說清楚，按重新載入再試一次', async () => {
    await address.fill(`localhost:${CLOSED}`)
    await address.press('Enter')
    await p.getByRole('heading', { name: '連不上這個網站' }).waitFor()
    await both(p, 'trouble')
    await p.getByRole('button', { name: '重新載入' }).click()
    await p.getByRole('heading', { name: '連不上這個網站' }).waitFor()
    await address.fill('192.168.0.1')
    await address.press('Enter')
    await p.getByRole('heading', { name: '這個網址還沒開放' }).waitFor()
    await go(HERE, '木與光燈具')
    assert((await p.locator('.browser-trouble').count()) === 0, 'the page of the error stays')
    assert((await focusOn(p)) === 'page', `the keyboard is on ${await focusOn(p)}`)
  })

  await leave()
}

async function manyTabs() {
  const { browser, step, ann, p, projectId, paneUrl, client, use, leave, ...at } = await arrive(1, '很多分頁')
  const { tabs, front, address, more, moreMenu, go } = at

  await step(p, '十二個分頁：等寬縮窄，加號在最後一個後面，游標下的叉叉不會跑掉', async () => {
    await go(HERE, '木與光燈具')
    await p.getByRole('button', { name: '新分頁', exact: true }).click()
    await until(p, 'the keyboard on the address', async () => (await focusOn(p)) === 'address')
    await go(`${HERE}/shop/1`, '島上郵局')
    const wide = (await tabs.first().boundingBox())?.width ?? 0
    assert(wide === 220, `two tabs are ${wide} wide`)
    for (let i = 2; i < 12; i++) {
      await call(p, 'browser.visit', { projectId, tab: null, url: `${SITE}/shop/${i}`, beside: null })
    }
    await p.mouse.move(700, 600)
    await until(p, 'twelve tabs', async () => (await tabs.count()) === 12)
    await until(p, 'their icons', async () => (await p.locator('.browser-tab img').count()) === 12)
    const boxes = await tabs.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
    const widths = new Set(boxes.map((b) => Math.round(b.width)))
    assert(widths.size === 1 && boxes[0] && boxes[0].width < 120, `widths ${[...widths]}`)
    const plus = await p.getByRole('button', { name: '新分頁', exact: true }).boundingBox()
    const last = boxes.at(-1)
    assert(plus && last && plus.x - last.right < 16, 'the + is not behind the last tab')
    await both(p, 'twelve')

    // Two closed in a row without moving the hand.
    await tabs.nth(4).click()
    const x = tabs.nth(4).getByRole('button', { name: /^關閉分頁/ })
    const at = await x.boundingBox()
    assert(at, 'no ×')
    const hand = { x: at.x + at.width / 2, y: at.y + at.height / 2 }
    const fifth = await tabs.nth(5).innerText()
    await p.mouse.click(hand.x, hand.y)
    await until(p, 'eleven', async () => (await tabs.count()) === 11)
    assert((await tabs.nth(4).innerText()) === fifth, 'the next one did not come up')
    const held = (await tabs.first().boundingBox())?.width ?? 0
    assert(boxes[0] && Math.abs(held - boxes[0].width) < 0.6, `the width jumped to ${held}`)
    // The hand leaves the moment the second one is gone, before the browser has seen what is under it now.
    const gone = tabs.nth(4).evaluate(
      (tab) =>
        new Promise<void>((done) => {
          const watch = new MutationObserver(() => {
            if (tab.isConnected) return
            watch.disconnect()
            done()
          })
          watch.observe(tab.parentElement as Element, { childList: true })
        }),
    )
    await p.mouse.click(hand.x, hand.y)
    await gone
    await p.mouse.move(400, 500)
    await until(p, 'ten', async () => (await tabs.count()) === 10)
    await until(p, 'wider tabs', async () => ((await tabs.first().boundingBox())?.width ?? 0) > held + 4)

    await tabs.last().click({ button: 'middle' })
    await until(p, 'nine', async () => (await tabs.count()) === 9)
  })

  await step(p, '停留的小卡、右鍵選單、關掉後回到旁邊的分頁', async () => {
    await tabs.nth(3).hover()
    const card = p.locator('.browser-tab-card:visible')
    await card.getByText(HERE).waitFor()
    await shot(p, 'card')
    await tabs.nth(3).click({ button: 'right' })
    const menu = p.getByRole('menu', { name: '分頁選單' })
    await menu.waitFor()
    await card.waitFor({ state: 'detached' })
    await shot(p, 'tab-menu')
    await menu.getByRole('menuitem', { name: '複製分頁' }).click()
    await until(p, 'the copy', async () => (await tabs.count()) === 10)
    await front.locator('img').waitFor()
    const title = (at: number) => tabs.nth(at).locator('.browser-tab-title').innerText()
    await until(p, 'the copy beside it', async () => (await title(3)) === (await title(4)))
    await until(p, 'the copy in front', async () => (await tabs.nth(4).getAttribute('data-shown')) !== null)
    // It was opened from the one before it, and gives way to that again.
    await front.getByRole('button', { name: /^關閉分頁/ }).click()
    await until(p, 'nine again', async () => (await tabs.count()) === 9)
    assert((await tabs.nth(3).getAttribute('data-shown')) !== null, 'another tab came to the front')
    await tabs.nth(1).click({ button: 'right' })
    await menu.getByRole('menuitem', { name: '關閉右側分頁' }).click()
    await until(p, 'two', async () => (await tabs.count()) === 2)
    await tabs.nth(0).click({ button: 'right' })
    await menu.getByRole('menuitem', { name: '關閉其他分頁' }).click()
    await until(p, 'one', async () => (await tabs.count()) === 1)
  })

  await step(p, '串流畫面不經過介面：畫了很多張，介面一次都沒動', async () => {
    let pictures = 0
    let states = 0
    const watched = await open(browser, { state: await ann.context.storageState() })
    watched.page.on('websocket', (ws) =>
      ws.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string') pictures++
        else if (payload.startsWith('{"type":"state"')) states++
      }),
    )
    await go(`${HERE}/moving`, '動來動去')
    const w = watched.page
    await w.goto(paneUrl)
    await w.locator('.browser-screen[data-ready]').waitFor()
    await calm(w, 1500)
    const look = async () => {
      const [pictured, told] = [pictures, states]
      const changes = await w.evaluate(async () => {
        let n = 0
        const pane = document.querySelector('.browser-pane')
        if (!pane) return -1
        const watch = new MutationObserver((all) => {
          n += all.length
        })
        watch.observe(pane, { subtree: true, childList: true, attributes: true, characterData: true })
        await new Promise((r) => setTimeout(r, 2000))
        watch.disconnect()
        return n
      })
      return { shown: pictures - pictured, told: states - told, changes }
    }
    let seen = await look()
    // The browser may say how it is at any moment, which is drawn, and is no picture.
    for (let i = 0; i < 3 && seen.told; i++) seen = await look()
    measured.push(`2 seconds of a moving page: ${seen.shown} pictures, ${seen.changes} changes to the page around it`)
    assert(seen.shown > 20 && seen.changes === 0, `${JSON.stringify(seen)}`)
    await watched.context.close()
    await go(HERE, '木與光燈具')
  })

  await step(p, 'AI 夥伴的分頁成一組：名字、狀態、顏色，暫停和接手一直看得到', async () => {
    await use('browser_open', { url: `${SITE}/shop/2` })
    const { tab } = await use<{ tab: string }>('browser_open', { url: `${SITE}/shop/3` })
    const group = p.getByRole('button', { name: new RegExp(`^${AGENT} 的分頁`) })
    await group.waitFor()
    assert((await group.innerText()).includes('操作中'), await group.innerText())
    assert((await p.locator('.browser-bar').count()) === 0, 'a bar over the own tab')
    await tabs.filter({ hasText: names[3] }).click()
    const bar = p.locator('.browser-bar')
    await bar.getByRole('button', { name: `接手 ${AGENT} 的分頁` }).waitFor()
    await p.waitForTimeout(400)
    await use('browser_read', { tab })
    await both(p, 'agent')
    assert((await address.getAttribute('readonly')) !== null, 'the address of an agent’s tab can be written')
    await address.press('ArrowDown')
    assert((await p.getByRole('listbox').count()) === 0, 'offers pages in the tab of an agent')
    assert(
      (await p.locator('.browser-main').innerText()).includes('我的分頁') === false,
      'own tabs still carry a label',
    )
    await more.click()
    assert((await moreMenu.getByText('尋找').count()) === 0, 'offers to work in the tab of an agent')
    await p.keyboard.press('Escape')
    // Folded, the one in front stays, and so does the bar.
    await group.click()
    await until(p, 'the group folded', async () => (await tabs.count()) === 2)
    await bar.getByRole('button', { name: `暫停 ${AGENT}` }).click()
    await group.getByText('已暫停').waitFor()
    await bar.getByRole('button', { name: `讓 ${AGENT} 繼續` }).click()
    await group.click()
    await until(p, 'the group open', async () => (await tabs.count()) === 3)
    const icons = await checkIconsOpaque(p)
    assert(icons.length === 0, icons.join('; '))
    await tabs.filter({ hasText: '木與光燈具' }).click()
  })

  await step(p, '接手後關掉 AI 夥伴的全部分頁，就自動交還', async () => {
    const visit = (n: number) => tool(client(), 'browser_open', { projectId, url: `${SITE}/shop/${n}` })
    const group = p.getByRole('button', { name: new RegExp(`^${AGENT} 的分頁`) })
    const last = tabs.filter({ hasText: names[3] })
    await last.click()
    await p
      .locator('.browser-bar')
      .getByRole('button', { name: `接手 ${AGENT} 的分頁` })
      .click()
    await group.getByText('你在操作').waitFor()
    await tabs.filter({ hasText: names[2] }).locator('.browser-tab-close').click()
    await until(p, 'one of its tabs closed', async () => (await tabs.count()) === 2)
    await p.waitForTimeout(400)
    assert(!(await visit(2)).ok, 'given back with a tab still open')
    await last.locator('.browser-tab-close').click()
    await group.waitFor({ state: 'detached' })
    await until(p, 'given back', async () => (await visit(2)).ok)
    must(await visit(3))
    await until(p, 'its tabs again', async () => (await tabs.count()) === 3)
    await tabs.filter({ hasText: '木與光燈具' }).click()
  })

  await step(p, '要把密碼管理器的內容填進新的網站：卡片寫清楚哪一項、哪個網站、哪些欄位', async () => {
    // Drawn from made-up state: what makes a browser ask is tried where the browser fills fields in.
    const origin = `https://check-in.${'long-name-'.repeat(5)}airline.example.com:8443`
    let what = ''
    const decided: string[] = []
    const ask = (desk: DeskState) => {
      const [agent] = desk.agents
      const tab = desk.tabs.find((t) => t.lane === agent?.agentId)
      if (!agent || !tab) return desk
      const approval = {
        ...{ id: 'ap_made_up', tab: tab.id, type: 'fill', what },
        site: { name: '我的護照', origin, hidden: ['護照號碼', '身分證字號'] },
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }
      const entry = (id: number, kind: string, label: string, host: string) => ({
        ...{ id: -id, at: new Date().toISOString(), agentId: agent.agentId, kind, label, host, reason: null },
      })
      return {
        ...desk,
        agents: [{ ...agent, approvals: decided.length ? [] : [approval] }],
        log: [
          entry(1, 'site_agreed', '我的護照', 'www.example.com'),
          entry(2, 'fill', '我的護照：護照號碼', 'www.example.com'),
          ...desk.log,
        ],
      }
    }
    const faked = async (at: Page) => {
      await at.route('**/api/actions/browser.state', async (route) => {
        const response = await route.fetch()
        const body = (await response.json()) as { value: DeskState }
        await route.fulfill({ response, json: { ...body, value: ask(body.value) } })
      })
      await at.route('**/api/actions/browser.decide', async (route) => {
        decided.push((route.request().postDataJSON() as { decision: string }).decision)
        await route.fulfill({ json: { ok: true, value: { state: 'rejected' } } })
      })
      await at.routeWebSocket(/\/api\/browser\/live\//, (socket) => {
        const server = socket.connectToServer()
        server.onMessage((message) => {
          if (typeof message !== 'string') return socket.send(message)
          const heard = JSON.parse(message) as { type: string; state: DeskState }
          socket.send(heard.type === 'state' ? JSON.stringify({ ...heard, state: ask(heard.state) }) : message)
        })
      })
      await at.goto(paneUrl)
      const card = at.locator('.browser-card')
      await card.getByRole('heading', { name: `${AGENT} 想把密碼管理器的內容填進網站，等你同意` }).waitFor()
      return card
    }
    const whole = async (card: ReturnType<Page['locator']>) => {
      const site = card.getByText(origin, { exact: true })
      const cut = await site.evaluate((e) => ({
        wide: e.scrollWidth - e.clientWidth,
        high: e.scrollHeight - e.clientHeight,
        ellipsis: getComputedStyle(e).textOverflow,
      }))
      assert(cut.wide <= 0 && cut.high <= 0 && cut.ellipsis !== 'ellipsis', `the origin is cut: ${JSON.stringify(cut)}`)
      await card.getByText('護照號碼、身分證字號').waitFor()
      await card.getByText('同意後會記住這個網站').waitFor()
      for (const name of ['同意', '拒絕', '我自己來']) await card.getByRole('button', { name, exact: true }).waitFor()
    }

    const desk = await open(browser, { state: await ann.context.storageState() })
    const card = await faked(desk.page)
    await whole(card)
    assert((await card.locator('.browser-says, .browser-words').count()) === 0, 'room for words nobody wrote')
    await take(desk.page, 'fill-light')
    await desk.page.getByRole('button', { name: '詳細資訊', exact: true }).click()
    const log = desk.page.locator('#node-details .browser-log')
    await log.getByText('你同意把「我的護照」填進 www.example.com').waitFor()
    await log.getByText('把「我的護照：護照號碼」填進網頁').waitFor()
    await take(desk.page, 'fill-log-light')
    await desk.context.close()

    what = '線上報到要護照號碼'
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    const small = await faked(phone.page)
    await whole(small)
    await small.getByText(`${AGENT} 說`).waitFor()
    await small.getByText(`「${what}」`).waitFor()
    await checkNoOverflow(phone.page, '.browser-pane')
    await take(phone.page, 'fill-phone-dark')
    await small.getByRole('button', { name: '拒絕' }).tap()
    await until(phone.page, 'the answer was sent', () => decided.join() === 'reject')
    await phone.context.close()
  })

  await leave()
}

async function places() {
  const { base, browser, step, ann, p, paneUrl, use, leave, ...at } = await arrive(2, '去過的地方')
  const { tabs, front, address, short, more, moreMenu, go } = at
  let visiting = 0
  p.on('request', (r) => {
    if (r.url().endsWith('/browser.visit')) visiting++
  })
  p.on('response', (r) => {
    if (r.url().endsWith('/browser.visit')) visiting--
  })
  /** A tab closed on its way to a page fails the visit. */
  const arrived = () => until(p, 'every visit answered', () => visiting === 0)

  await step(p, '小安逛過幾頁，AI 夥伴也開著兩個分頁', async () => {
    await go(`${HERE}/商品/橡木立燈?from=home`, '橡木立燈')
    await go(`${HERE}/shop/1`, '島上郵局')
    await go(`${HERE}/商品/橡木立燈`, '橡木立燈')
    for (const n of [2, 3]) await go(`${HERE}/shop/${n}`, names[n] ?? '')
    for (const n of [2, 3]) await use('browser_open', { url: `${SITE}/shop/${n}` })
    await until(p, 'its tabs', async () => (await tabs.count()) === 3)
  })

  await step(p, '新分頁有常用網站：加、移除、固定，點了在目前分頁開，Ctrl 或 ⌘ 開在新分頁', async () => {
    await go(`http://127.0.0.1:${site.port}/shop/4`, '週末市集')
    await go(HERE, '木與光燈具')
    const before = await tabs.count()
    await p.getByRole('button', { name: '新分頁', exact: true }).click()
    const sites = p.locator('.browser-tiles')
    const tile = (name: string) => sites.locator('.browser-tile-go', { hasText: name })
    await tile('木與光燈具').waitFor()
    await tile('週末市集').waitFor()

    await tile('新增網站').click()
    const dialog = p.getByRole('dialog', { name: '新增網站' })
    await dialog.getByRole('textbox', { name: '網址' }).fill('兩個 字')
    await dialog.getByRole('textbox', { name: '網址' }).press('Enter')
    await dialog.getByText('請輸入網址，例如 example.com').waitFor()
    await dialog.getByRole('textbox', { name: '網址' }).fill('example.com/recipes')
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await tile('example.com').waitFor()
    assert(
      (await sites.locator('.browser-tile-name').first().innerText()) === 'example.com',
      'the added one is not first',
    )

    // With the keyboard: the ⋯ of a tile is a stop of its own.
    await tile('週末市集').focus()
    await p.keyboard.press('Tab')
    await p.keyboard.press('Enter')
    const menu = p.getByRole('menu', { name: '週末市集　第 5 頁 的選項' })
    await menu.getByRole('menuitem', { name: '固定' }).click()
    await until(p, 'pinned beside the added one', async () =>
      (await sites.locator('.browser-tile-name').nth(1).innerText()).includes('週末市集'),
    )
    // And with the right button.
    await tile('example.com').click({ button: 'right' })
    await p.getByRole('menu', { name: 'example.com 的選項' }).getByRole('menuitem', { name: '移除' }).click()
    await tile('example.com').waitFor({ state: 'detached' })
    await p.mouse.move(5, 400)
    await both(p, 'places')
    const icons = await checkIconsOpaque(p)
    assert(icons.length === 0, icons.join('; '))

    await tile('週末市集').click({ modifiers: ['ControlOrMeta'] })
    await until(p, 'a tab behind', async () => (await tabs.count()) === before + 2)
    assert((await p.locator('.browser-new').count()) === 1, 'the new tab was left')
    await tile('木與光燈具').click()
    await p.locator('.browser-new').waitFor({ state: 'detached' })
    await front.locator('.browser-tab-title', { hasText: '木與光燈具' }).waitFor()
    assert((await tabs.count()) === before + 2, 'it did not open where the new tab was')
    await arrived()
    for (const title of ['週末市集', '木與光燈具']) {
      await tabs.filter({ hasText: title }).last().click({ button: 'middle' })
    }
    await until(p, 'the two closed', async () => (await tabs.count()) === before)
    await tabs.filter({ hasText: '木與光燈具' }).click()
  })

  await step(p, '打網址時有建議：Enter 去打的字，方向鍵或按一下才去建議的網頁，Esc 分兩段', async () => {
    const list = p.getByRole('listbox', { name: '網址建議' })
    const options = list.getByRole('option')
    const picked = () => address.getAttribute('aria-activedescendant')
    const titled = (title: string) => front.locator('.browser-tab-title', { hasText: title }).waitFor()
    /** Types over the address as a person does, a key at a time, and waits for the rows it brings. */
    const type = async (words: string, row: string) => {
      await address.click()
      await address.press('ControlOrMeta+a')
      await address.pressSequentially(words)
      await list
        .getByRole('option', { name: new RegExp(row) })
        .first()
        .waitFor()
    }
    const before = await tabs.count()

    await type('橡木', '橡木立燈')
    assert((await picked()) === null, 'a row is picked before anyone asked')
    assert((await address.inputValue()) === '橡木', `the field holds ${await address.inputValue()}`)
    const wide = await p.locator('.browser-omnibox').boundingBox()
    const under = await p.locator('.browser-suggest').boundingBox()
    assert(wide && under && Math.abs(wide.width - under.width) < 1 && under.y >= wide.y + wide.height, 'not under it')
    const covered = await p.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.browser-suggest'), {
      x: under.x + 20,
      y: under.y + 20,
    })
    assert(covered, 'the page is over the list')

    // Esc takes the list away, and only the next one takes the words.
    await p.keyboard.press('Escape')
    await list.waitFor({ state: 'detached' })
    assert((await address.inputValue()) === '橡木', 'the first Esc took the words too')
    await p.keyboard.press('Escape')
    await until(p, 'the address again', async () => (await address.inputValue()).startsWith('http'))
    assert((await focusOn(p)) === 'address', 'the keyboard left')

    // Enter goes to what was typed, though a page under it is offered, also with the mouse resting on that.
    const other = `127.0.0.1:${site.port}`
    await type(other, '週末市集')
    await options.first().hover()
    await until(p, 'the row under the mouse', async () => (await picked()) !== null)
    await p.keyboard.press('Enter')
    await titled('木與光燈具')
    await until(p, 'the address typed', async () => (await short.innerText()).trim() === other)
    await list.waitFor({ state: 'detached' })

    // An arrow picks, typing on takes the pick back, and the words stay what was typed.
    await type('橡', '橡木立燈')
    await p.keyboard.press('ArrowDown')
    await until(p, 'a row picked', async () => (await picked()) !== null)
    await address.pressSequentially('木')
    await until(p, 'the pick taken back', async () => (await picked()) === null)
    await p.keyboard.press('ArrowDown')
    await until(p, 'a row picked again', async () => (await picked()) !== null)
    assert((await address.inputValue()) === '橡木', `the field holds ${await address.inputValue()}`)
    await p.keyboard.press('Enter')
    await titled('橡木立燈')
    await list.waitFor({ state: 'detached' })
    assert((await focusOn(p)) === 'page', `the keyboard is on ${await focusOn(p)}`)
    assert((await tabs.count()) === before, 'it opened a tab')

    // A press opens here, with Ctrl or ⌘ or the middle button behind.
    await type('市集', '週末市集')
    await options.first().click({ modifiers: ['ControlOrMeta'] })
    await until(p, 'a tab behind', async () => (await tabs.count()) === before + 1)
    assert((await front.innerText()).includes('橡木立燈'), 'the one behind came to the front')
    await type('市集', '週末市集')
    await options.first().click({ button: 'middle' })
    await until(p, 'another behind', async () => (await tabs.count()) === before + 2)
    await arrived()
    for (const n of [before + 1, before]) await tabs.nth(n).click({ button: 'middle' })
    await until(p, 'the two closed', async () => (await tabs.count()) === before)
    await type('市集', '週末市集')
    await options.first().click()
    await titled('週末市集')
    await list.waitFor({ state: 'detached' })
    assert((await tabs.count()) === before, 'it opened a tab')

    // While an input method spells, its keys are its own and nothing is asked.
    await type('橡木', '橡木立燈')
    let asked = 0
    const count = (r: { url(): string }) => {
      if (r.url().endsWith('/browser.suggest')) asked++
    }
    p.on('request', count)
    await address.press('ControlOrMeta+a')
    await ann.cdp.send('Input.imeSetComposition', { text: 'ㄕˋ', selectionStart: 2, selectionEnd: 2 })
    for (const key of ['ArrowDown', 'Enter', 'Escape']) await address.press(key)
    assert((await picked()) === null, 'an arrow of the input method picked a row')
    assert((await focusOn(p)) === 'address', 'the Enter of an input method opened something')
    assert(await list.isVisible(), 'the Esc of an input method closed the list')
    assert((await front.innerText()).includes('週末市集'), 'the Enter of an input method opened something')
    assert(asked === 0, `asked ${asked} times about half a word`)
    await ann.cdp.send('Input.insertText', { text: '市集' })
    await list
      .getByRole('option', { name: /週末市集/ })
      .first()
      .waitFor()
    p.off('request', count)

    // Leaving the field takes the list away.
    await p.locator('.browser-field').focus()
    await list.waitFor({ state: 'detached' })

    // Only the answer to what was asked last counts, and none at all says nothing and stops nothing.
    const held: (() => Promise<void>)[] = []
    await p.route('**/api/actions/browser.suggest', async (route) => {
      const { typed } = route.request().postDataJSON() as { typed: string }
      if (typed === '橡') held.push(() => route.continue())
      else if (typed === '沒回')
        await route.fulfill({ json: { ok: false, error: { code: 'internal', message: '壞了' } } })
      else await route.continue()
    })
    await address.click()
    await address.fill('橡')
    await address.fill('市集')
    await list
      .getByRole('option', { name: /週末市集/ })
      .first()
      .waitFor()
    await until(p, 'the first question held', () => held.length === 1)
    const late = p.waitForResponse((r) => r.request().postData()?.includes('"橡"') === true)
    await held[0]?.()
    await late
    await p.waitForTimeout(200)
    assert((await list.getByRole('option', { name: /橡木/ }).count()) === 0, 'an older answer replaced a newer one')
    await address.fill('橡')
    await until(p, 'held again', () => held.length === 2)
    await p.keyboard.press('Enter')
    await held[1]?.()
    await p.waitForTimeout(400)
    assert((await list.count()) === 0, 'an answer after Enter brought the list back')
    const toasts = await p.locator('.toast').count()
    await address.click()
    await address.fill('沒回')
    await p.waitForTimeout(400)
    assert((await list.count()) === 0 && (await p.locator('.toast').count()) === toasts, 'it says something')
    await p.unroute('**/api/actions/browser.suggest')

    // Long titles and addresses stay on one line each.
    await go(`${HERE}/shop/1?${'long-address-'.repeat(30)}`, '島上郵局')
    await go(HERE, '木與光燈具')
    await type('localhost', '島上郵局')
    const rows = await options.evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().height)))
    assert(rows.length === 6 && rows.every((h) => h === rows[0]), `rows ${rows}`)
    await checkNoOverflow(p, '.browser-suggest')
    const wider = await list.evaluate((el) => el.scrollWidth - el.clientWidth)
    assert(wider <= 0, `the list scrolls sideways by ${wider}`)
    await p.keyboard.press('ArrowDown')
    await both(p, 'suggest')
    const icons = await checkIconsOpaque(p)
    assert(icons.length === 0, icons.join('; '))
    await p.keyboard.press('Escape')
    await p.keyboard.press('Escape')

    // The box of a new tab offers the same.
    await p.getByRole('button', { name: '新分頁', exact: true }).click()
    await p.locator('.browser-tiles').waitFor()
    const box = p.locator('.browser-new input')
    await box.click()
    await box.pressSequentially('橡木')
    await options.first().waitFor()
    await shot(p, 'suggest-new')
    await p.keyboard.press('Escape')
    await list.waitFor({ state: 'detached' })
    assert((await box.inputValue()) === '橡木', 'Esc took the words')
    await p.keyboard.press('ArrowDown')
    await options.first().waitFor()
    if (!(await box.getAttribute('aria-activedescendant'))) await p.keyboard.press('ArrowDown')
    await p.keyboard.press('Enter')
    await p.locator('.browser-new').waitFor({ state: 'detached' })
    await titled('橡木立燈')
    assert((await tabs.count()) === before + 1, 'it did not open where the new tab was')
    await front.getByRole('button', { name: /^關閉分頁/ }).click()
    await until(p, 'as before', async () => (await tabs.count()) === before)
    await tabs.filter({ hasText: '木與光燈具' }).click()
  })

  await step(p, '瀏覽紀錄：⋮ 和快捷鍵都打得開，可以搜尋、刪一筆、點了就開', async () => {
    const history = p.getByRole('dialog', { name: '瀏覽紀錄' })
    const rows = history.locator('li')
    await more.click()
    await moreMenu.getByRole('menuitem', { name: /瀏覽紀錄/ }).click()
    await history.getByRole('heading', { name: '今天' }).waitFor()
    await both(p, 'history')
    const icons = await checkIconsOpaque(p)
    assert(icons.length === 0, icons.join('; '))
    await checkNoOverflow(p, '.browser-history')
    await p.keyboard.press('Escape')
    await history.waitFor({ state: 'detached' })

    await p.locator('.browser-field').focus()
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+y' : 'Control+h')
    const search = history.getByRole('searchbox', { name: '搜尋瀏覽紀錄' })
    await search.fill('橡木')
    // The lamp's page under two addresses.
    await until(p, 'only the lamp', async () => (await rows.count()) === 2)
    await history.getByRole('button', { name: '刪除「橡木立燈」' }).first().click()
    await until(p, 'one gone', async () => (await rows.count()) === 1)
    await until(p, 'the keyboard on what is left', async () =>
      p.evaluate(() => document.activeElement?.hasAttribute('data-remove')),
    )
    await p.keyboard.press('Enter')
    await history.getByText('找不到符合的紀錄').waitFor()
    await search.fill('沒有這種')
    await history.getByText('找不到符合的紀錄').waitFor()
    await search.fill('市集')
    await rows.first().locator('.browser-history-go').click()
    await history.waitFor({ state: 'detached' })
    await front.locator('.browser-tab-title', { hasText: '週末市集' }).waitFor()
    await go(HERE, '木與光燈具')
  })

  await step(p, '手機：上面是網址列，分頁數量打開清單，⋮ 裡有上一頁', async () => {
    const phone = await open(browser, { mobile: true, state: await ann.context.storageState() })
    const m = phone.page
    await m.goto(paneUrl)
    await m.locator('.browser-count').waitFor()
    assert((await m.locator('.browser-tabs').count()) === 0, 'there is a row of tabs')
    await m.locator('.browser-count').tap()
    const list = m.getByRole('dialog', { name: '3 個分頁' })
    await list.waitFor()
    await list.getByRole('heading', { name: new RegExp(AGENT) }).waitFor()
    await both(m, 'phone-tabs')
    // By its class: the grip beside it is named after the tab too.
    await list.locator('.browser-list-pick', { hasText: '木與光燈具' }).first().tap()
    await list.waitFor({ state: 'detached' })
    await m.locator('.browser-screen[data-ready]').waitFor()
    await m.waitForTimeout(700)
    await both(m, 'phone')
    await checkNoOverflow(m, '.browser-pane')

    // A finger: the list is there, within what a keyboard leaves of the screen, and a tap goes there.
    const field = m.getByRole('combobox', { name: '網址', exact: true })
    const offered = m.getByRole('listbox', { name: '網址建議' })
    const size = m.viewportSize()
    assert(size, 'no size')
    await field.tap()
    await field.fill('localhost')
    await offered.getByRole('option').first().waitFor()
    await both(m, 'phone-suggest', 'light')
    await m.setViewportSize({ width: size.width, height: 360 })
    await until(m, 'the list within the screen', async () => {
      const at = await m.locator('.browser-suggest').boundingBox()
      return !!at && at.y >= 0 && at.y + at.height <= 360 && at.height > 100
    })
    await checkNoOverflow(m, '.browser-suggest')
    await m.setViewportSize(size)
    await field.fill('市集')
    await offered
      .getByRole('option', { name: /第 5 頁/ })
      .first()
      .tap()
    await offered.waitFor({ state: 'detached' })
    await m.locator('.browser-omni-short', { hasText: '/shop/4' }).waitFor()
    await field.tap()
    await field.fill('localhost')
    await offered
      .getByRole('option', { name: /木與光燈具/ })
      .first()
      .tap()
    await offered.waitFor({ state: 'detached' })
    await m.emulateMedia({ colorScheme: 'dark' })
    await m.getByRole('button', { name: '更多' }).tap()
    const menu = m.getByRole('menu', { name: '更多' })
    await menu.getByRole('menuitem', { name: '上一頁' }).waitFor()
    assert((await menu.getByText('縮放').count()) === 0, 'zoom on a phone')
    await shot(m, 'phone-more-dark')
    await menu.getByRole('menuitem', { name: '重新整理' }).tap()
    await menu.waitFor({ state: 'detached' })
    await m.locator('.browser-count').tap()
    await list.getByRole('button', { name: '新分頁' }).tap()
    await m.locator('.browser-new input').waitFor()
    await m.locator('.browser-tile-go', { hasText: '木與光燈具' }).waitFor()
    await both(m, 'phone-places', 'dark')
    await checkNoOverflow(m, '.browser-new')
    // A tile's ⋯ is there without hovering.
    await m.locator('.browser-tile-more').first().tap()
    await m.getByRole('menuitem', { name: '移除' }).waitFor()
    await m.keyboard.press('Escape')
    const icons = await checkIconsOpaque(m)
    assert(icons.length === 0, icons.join('; '))

    await m.getByRole('button', { name: '瀏覽紀錄' }).tap()
    const history = m.getByRole('dialog', { name: '瀏覽紀錄' })
    await history.getByRole('heading', { name: '今天' }).waitFor()
    await both(m, 'phone-history', 'dark')
    await checkNoOverflow(m, '.browser-history')
    await history.getByRole('button', { name: '全部清除' }).tap()
    const sure = m.getByRole('alertdialog', { name: '清除所有瀏覽紀錄？' })
    await sure.getByRole('button', { name: '全部清除' }).tap()
    await history.getByText('還沒有瀏覽紀錄').waitFor()
    await phone.context.close()
  })

  await step(p, '清除瀏覽資料：分頁和圖示都不在了', async () => {
    await tabs.filter({ hasText: '木與光燈具' }).click()
    const icon = await front.locator('img').getAttribute('src')
    const status = () => p.request.get(`${base}${icon}`).then((r) => r.status())
    assert((await status()) === 200, 'no icon to clear')
    await more.click()
    await moreMenu.getByRole('menuitem', { name: /清除瀏覽資料/ }).click()
    await p.getByRole('alertdialog').getByText('瀏覽紀錄和常用網站').waitFor()
    await p.getByRole('alertdialog').getByRole('button', { name: '清除瀏覽資料' }).click()
    await p.locator('.browser-new').waitFor()
    const sites = p.locator('.browser-tiles .browser-tile-name')
    await until(p, 'no site left', async () => (await sites.allInnerTexts()).join() === '新增網站')
    assert((await p.locator('.browser-places > button').count()) === 0, 'offers a history there is none of')
    await until(p, 'no tab left', async () => (await p.locator('.browser-tab-close').count()) === 0)
    assert((await status()) === 404, 'the icon is still there')
  })

  await leave()
}

await Promise.all([frame(), manyTabs(), places()])
await site.stop(true)
finish()
