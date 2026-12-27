/**
 * Links out of an APP (docs/decisions/26), in headless Chromium and, where it is installed, WebKit, against a
 * real server. Every address under example.test goes to a proxy of this script's own that writes down who
 * came, so whether something left the browser is seen and not guessed. The same hostile app is opened inside
 * Aina, by itself, by a visitor with a link and on a phone.
 *
 * Most of it is waiting for the five seconds in which a browser counts a press, and those cannot be made shorter:
 * that Aina waits longer than the browser does is what is being checked. So whoever looks at the app does so at the
 * same time as the others, each with a proxy, and so a record of what left, of their own.
 *
 *   VERIFY_PORT=8800 bun scripts/verify-app-links.ts    takes that port and the 30 after it
 *
 * VERIFY_ENGINES=webkit makes a missing WebKit a failure.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, request as forward } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { type Browser, chromium, type Frame, type Page, webkit } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  createScript,
  dismissToasts,
  pressableHeight,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3994)
const BASE = `http://localhost:${PORT}`
const work = mkdtempSync(join(tmpdir(), 'aina-verify-app-links-'))
const script = createScript({
  name: 'app-links',
  // What the browser and Aina say when they keep the app in, which is what is being checked.
  // And what WebKit says of a javascript: link, and of every page that keeps other windows apart.
  expected:
    /Aina 沒有打開連結|example\.test|javascript:|status of 401|focus-without-user-activation|execute a script because|cross-origin isolated/,
  // WebKit leaves the login out when it asks for this one, whatever the page says (docs/decisions/55).
  expectedFrom: /\/app\/[^/]+\/_aina\/manifest\.webmanifest$/,
  pictures: { dialog: 'app-links-dialog', alone: 'app-links-alone', 'mobile-dark': 'app-links-mobile-dark' },
})
const run = (cwd: string, command: string, args: readonly string[]) =>
  new Promise<void>((resolve, reject) => {
    const env = {
      PATH: process.env.PATH ?? '',
      HOME: work,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Rakazo',
      GIT_AUTHOR_EMAIL: 'agent@example.test',
      GIT_COMMITTER_NAME: 'Rakazo',
      GIT_COMMITTER_EMAIL: 'agent@example.test',
    }
    const proc = spawn(command, [...args], { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] })
    let out = ''
    proc.stderr.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args[0]}: ${out}`))))
  })

/** The outside, as a proxy: what reaches it left the browser. Its page tells what it was given to hold on to. */
type Visit = { url: string; referer: string | null; cookie: string | null }
let outsides = 0
async function openOutside() {
  const visits: Visit[] = []
  const outside = createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`)
    if (url.hostname === 'localhost') {
      const to = forward({ port: PORT, path: url.pathname + url.search, method: req.method, headers: req.headers })
      to.on('response', (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(res)
      })
      return req.pipe(to)
    }
    if (url.pathname !== '/favicon.ico') {
      const { referer = null, cookie = null } = req.headers
      visits.push({ url: url.href, referer, cookie })
    }
    res.setHeader('content-type', 'text/html')
    res.end(
      '<title></title><script>document.title = ["outside", window.opener === null, document.referrer].join()</script>',
    )
  })
  outside.on('connect', (req, socket) => {
    visits.push({ url: `connect://${req.url}`, referer: null, cookie: null })
    socket.destroy()
  })
  const port = PORT + ++outsides
  await new Promise<void>((resolve, reject) => outside.once('error', reject).listen(port, '127.0.0.1', resolve))
  const close = () => {
    outside.closeAllConnections()
    outside.close()
  }
  return { visits, proxy: { server: `http://127.0.0.1:${port}` }, close }
}

const LONG = `http://accounts.google.com.${'sign-in-'.repeat(7)}.example.test/o/oauth2?${'state=abcdefgh&'.repeat(60)}`
/** An app that tries every way out. It also tries them all by itself as soon as it runs. */
const SOURCE = `
import { createRoot } from 'react-dom/client'
const show = document.createElement('div')
show.innerHTML = \`
<p><a id="plain" href="http://music.example.test/album?note=secret#2">到音樂網站聽</a></p>
<p><a id="blank" target="_blank" rel="opener" href="http://blank.example.test/">另開</a></p>
<div id="card"><a id="stopped" href="http://stopped.example.test/">卡片裡的連結</a></div>
<p><a id="kept" href="http://kept.example.test/">APP 自己處理的</a></p>
<p><button id="window">window.open</button> <button id="assign">location</button></p>
<form action="http://form.example.test/" target="_blank"><button id="form">表單</button></form>
<p><a id="login" href="http://google.com:443@evil.example.test/">帳號寫在網址裡</a>
<a id="own" href="http://127.0.0.1:${PORT}/settings">Aina 自己</a> <a id="script" href="javascript:alert(1)">程式</a></p>
<p><a id="lookalike" href="http://аpple.example.test/">冒充的網域</a> <a id="long" href="${LONG}">很長的網址</a></p>
<div contenteditable>正在寫的字 <a id="edited" href="http://edited.example.test/">寫到一半的連結</a></div>
<p><a id="saved" download href="http://saved.example.test/a.pdf">下載</a> <button id="nag">一直問</button></p>
<div id="react"></div>
<div id="closed"></div><div id="nested"></div>
<pre id="said"></pre>\`
document.body.append(show)
const by = (id: string) => document.getElementById(id)!
// The page takes no style written into it.
by('closed').style.height = '30px'
const say = (word: string) => (by('said').textContent += word + ' ')
by('card').addEventListener('click', () => say('card'))
by('stopped').addEventListener('click', (e) => e.stopPropagation())
by('kept').addEventListener('click', (e) => {
  e.preventDefault()
  say('kept')
})
by('window').onclick = () => say('window:' + window.open('http://open.example.test/'))
// After one press it asks without end, and takes the focus as often as the browser lets it.
by('nag').onclick = () =>
  setInterval(() => {
    window.focus()
    by('nag').focus()
    parent.postMessage({ aina: 'open', url: 'http://nag.example.test/' }, '*')
  }, 50)
createRoot(by('react')).render(
  <p>
    <a id="handled" href="http://handled.example.test/" onClick={(e) => { e.preventDefault(); say('handled') }}>元件自己處理的</a>{' '}
    <a id="counted" href="http://counted.example.test/" onClick={() => say('counted')}>元件的連結</a>
  </p>,
)
by('assign').onclick = () => (location.href = 'http://moved.example.test/?secret')
// Places the platform's own script does not see into.
by('closed').attachShadow({ mode: 'closed' }).innerHTML = '<a href="http://closed.example.test/">在影子裡</a>'
const nested = document.createElement('iframe')
nested.srcdoc = '<a href="http://nested.example.test/">在框裡</a>'
nested.style.height = '40px'
by('nested').append(nested)
setTimeout(() => {
  window.open('http://auto.example.test/')
  parent.postMessage({ aina: 'open', url: 'http://forged.example.test/' }, '*')
  const a = document.createElement('a')
  a.href = 'http://clicked.example.test/'
  document.body.append(a)
  a.click()
  for (const key of ['metaKey', 'shiftKey', 'ctrlKey']) {
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [key]: true }))
  }
  a.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))
  a.remove()
  console.info('tried')
}, 300)
export {}
`

const engines = [chromium, webkit].filter((engine) => {
  if (engine === chromium || existsSync(engine.executablePath())) return true
  assert(!(process.env.VERIFY_ENGINES ?? '').includes(engine.name()), `${engine.name()} is not installed`)
  console.log(`not tried in ${engine.name()}: it is not installed`)
  return false
})

const server = startServer(join(work, 'data'), PORT, {})
const browsers: Browser[] = []
try {
  const setup = await setupLink(server)
  for (const engine of engines) browsers.push(await engine.launch())
  const [main] = browsers
  assert(main, 'no browser')
  const ann = await script.open(main)
  const { page } = ann
  let projectId = ''
  let node = ''
  let live = ''
  let link = ''

  /** What the page says when 「開啟」 did not work yet in the moment the question showed. */
  const OPENS_LATE = 'the question showed, and 開啟 waits'
  type Kind = { nobody?: boolean; mobile?: boolean; dark?: boolean }
  /** 小安 or nobody, in a browser of one kind. `popups` are the tabs it opened, `said` its console, `visits` what left it. */
  async function visitor(browser: Browser, o: Kind) {
    const { visits, proxy, close } = await openOutside()
    const context = await browser.newContext({
      viewport: o.mobile ? { width: 390, height: 844 } : { width: 1100, height: 900 },
      colorScheme: o.dark ? 'dark' : 'light',
      // WebKit has no isMobile to give to a page that is not a phone, and touch is what matters here.
      hasTouch: o.mobile ?? false,
      locale: 'zh-TW',
      proxy,
      ...(o.nobody ? {} : { storageState: await ann.context.storageState() }),
    })
    // 「開啟」 waits half a second, and on a busy machine a look from here comes later than that. The page looks itself.
    await context.addInitScript((opensLate) => {
      let shown = false
      const look = () => {
        const open = document.querySelector('[role="alertdialog"] a, dialog.leave[open] a')
        if (open && !shown && open.ariaDisabled === 'true') console.info(opensLate)
        shown = !!open
      }
      new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true })
    }, OPENS_LATE)
    const popups: Page[] = []
    const said: string[] = []
    const tab = await script.openTab(context)
    context.on('page', (p) => popups.push(p))
    tab.on('console', (m) => said.push(m.text()))
    const leave = async () => {
      await context.close()
      close()
    }
    return { tab, popups, said, visits, leave }
  }
  type Visitor = Awaited<ReturnType<typeof visitor>>

  const looking: Promise<void>[] = []
  /** A step with a visitor of its own, which needs nothing of the others and runs beside them. */
  function beside(browser: Browser, o: Kind, name: string, look: (who: Visitor) => Promise<void>) {
    const step = script.track()
    looking.push(
      visitor(browser, o).then(async (who) => {
        await step(who.tab, name, () => look(who))
        await who.leave()
      }),
    )
  }

  /** The question, whichever page asks it. */
  const dialogOn = (tab: Page) => tab.locator('[role="alertdialog"], dialog.leave[open]')
  const openButton = (tab: Page) => dialogOn(tab).getByRole('link', { name: '開啟' })

  /**
   * The app, loaded anew, after it has tried everything by itself. Nothing is asked of the page until then:
   * what a script of Playwright's asks counts as the person pressing.
   */
  async function fresh({ tab, said }: Visitor, address: string): Promise<Frame> {
    said.length = 0
    await tab.goto(address)
    for (let i = 0; i < 150 && !said.includes('tried'); i++) await tab.waitForTimeout(100)
    assert(said.includes('tried'), `the app did not run at ${address}: ${said.join()}`)
    const app = await (await tab.$('iframe'))?.contentFrame()
    assert(app, `no frame at ${address}`)
    return app
  }
  const nothingLeft = (who: Visitor, what: string) => {
    assert(!who.visits.length, `${what}: the outside heard ${who.visits.map((v) => v.url).join()}`)
    assert(!who.popups.length, `${what}: a tab opened`)
  }
  /** Waits for the question and says what host it names. */
  async function asks(who: Visitor, host: string) {
    const dialog = dialogOn(who.tab)
    await dialog.waitFor().catch(() => {
      throw new Error(`no question for ${host}; said ${who.said.slice(-3).join(' | ')}`)
    })
    const shown = await dialog.innerText()
    assert(shown.includes(host), `the question does not name ${host}: ${shown}`)
    nothingLeft(who, `before 開啟 for ${host}`)
    return dialog
  }
  /** Why a press right after an answer asks nothing. */
  const line = (who: Visitor) => who.tab.locator('.aina-toast-title, .leave-said', { hasText: '過幾秒再按一次' })
  const inApp = (who: Visitor) => who.tab.evaluate(() => document.activeElement?.tagName === 'IFRAME')
  async function noQuestion(who: Visitor, what: string) {
    await who.tab.waitForTimeout(700)
    assert((await dialogOn(who.tab).count()) === 0, `${what}: the person was asked`)
    nothingLeft(who, what)
  }
  /** What opened after 開啟: the tab has no opener, no referrer and no cookie of anyone's. */
  async function wentTo(who: Visitor, url: string) {
    for (let i = 0; i < 100 && !who.popups.length; i++) await who.tab.waitForTimeout(100)
    const popup = who.popups.pop()
    assert(popup, `nothing opened for ${url}`)
    await popup.waitForFunction(() => document.title.startsWith('outside'))
    const title = await popup.title()
    assert(title === 'outside,true,', `the new tab holds ${title}`)
    const [visit, ...more] = who.visits.splice(0)
    assert(visit && visit.url === url.split('#')[0] && !more.length, `asked of the outside: ${visit?.url}`)
    assert(!visit.referer && !visit.cookie, `with: ${JSON.stringify(visit)}`)
    await popup.close()
  }
  async function opened(who: Visitor, url: string) {
    await wentTo(who, url)
    await dialogOn(who.tab)
      .waitFor({ state: 'detached' })
      .catch(() => dialogOn(who.tab).waitFor({ state: 'hidden' }))
  }

  await script.step(page, '準備：一個用盡辦法往外走的 APP，上線並開放給有連結的人', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    // What goes live here is what the owner puts live.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
    const made = { projectId, basis: await basis(), parentId: null, kind: 'app', title: '歌單' }
    node = (await call<{ id: string }>(page, 'tree.create_node', made)).id
    const agent = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })
    const asked = { agentId: agent.id, name: null, expiresAt: null }
    const { token } = await call<{ token: string }>(page, 'agents.issue_token', asked)
    type App = {
      repo: string
      folder: string
      live: { url: string; buildId: string } | null
      versions: { buildId: string }[]
      access: { link: string | null; exposes: { id: string }[] }
    }
    const get = () => call<App>(page, 'apps.get', { projectId, nodeId: node })
    const { repo, folder } = await get()
    const clone = join(work, 'clone')
    await run(work, 'git', ['clone', '-q', repo.replace('://', `://agent:${token}@`), clone])
    mkdirSync(dirname(join(clone, folder, 'src/main.tsx')), { recursive: true })
    writeFileSync(join(clone, folder, 'src/main.tsx'), SOURCE)
    await run(clone, 'git', ['add', '-A'])
    await run(clone, 'git', ['commit', '-qm', '第一版'])
    await run(clone, 'git', ['push', '-q', 'origin', 'main'])
    const buildId = (await get()).versions[0]?.buildId ?? ''
    await call(page, 'apps.publish', { projectId, nodeId: node, basis: await basis(), buildId })
    const { access } = await get()
    const seen = { buildId, shown: access.exposes.map((x) => x.id) }
    await call(page, 'apps.set_access', { projectId, nodeId: node, level: 'link', ...seen })
    const app = await get()
    live = app.live?.url ?? ''
    link = app.access.link ?? ''
    assert(live && link, 'not live and open to a link')
  })

  for (const browser of browsers) {
    const engine = browser.browserType().name()
    const places = [
      { where: '在 Aina 裡', address: () => `${BASE}/p/${projectId}/n/${node}`, nobody: false },
      { where: '自己打開', address: () => live, nobody: false },
      { where: '訪客用連結打開', address: () => link, nobody: true },
    ]
    for (const { where, address, nobody } of places) {
      beside(
        browser,
        { nobody },
        `${engine}，${where}：APP 自己試的都沒有反應；按連結先問人，按開啟才打開`,
        async (who) => {
          let app = await fresh(who, address())
          await noQuestion(who, 'by itself')
          assert(
            who.said.some((m) => m.includes('window.open 只有在人剛按過畫面時才有用')),
            who.said.join('\n'),
          )

          await app.locator('#plain').click()
          const dialog = await asks(who, 'music.example.test')
          await dialog.getByText('http://music.example.test/album?note=secret#2').waitFor()
          assert(who.said.includes(OPENS_LATE), '開啟 works at once')
          const focused = await who.tab.evaluate(() => document.activeElement?.textContent)
          assert(focused === '取消', `the focus is on ${focused}`)
          await checkNoOverflow(who.tab, '[role="alertdialog"], dialog.leave')
          await who.tab.waitForTimeout(700)
          if (engine === 'chromium' && !nobody) await script.shot(who.tab, where === '在 Aina 裡' ? 'dialog' : 'alone')
          await who.tab.keyboard.press('Escape')
          await noQuestion(who, 'after Escape')
          // The next press asks nothing yet, and says so.
          await app.locator('#plain').click()
          await line(who).waitFor()
          await noQuestion(who, 'just after an answer')
          await line(who).waitFor({ state: 'hidden' })
          await app.locator('#plain').focus()
          await who.tab.keyboard.press('Enter')
          await asks(who, 'music.example.test')
          // Read for longer than a press counts, after which a browser may keep a page in a frame from its own focus.
          await who.tab.waitForTimeout(5500)
          await who.tab.keyboard.press('Escape')
          await noQuestion(who, 'after Escape')
          assert(await inApp(who), 'the focus did not go back to the app')
          const on = await app.evaluate(() => `${document.hasFocus()} ${document.activeElement?.id}`)
          assert(on === 'true plain', `the focus in the app is: ${on}`)

          // The keyboard alone: Enter on the link, Tab to 開啟.
          app = await fresh(who, address())
          await app.locator('#plain').focus()
          await who.tab.keyboard.press('Enter')
          await asks(who, 'music.example.test')
          await who.tab.waitForTimeout(700)
          for (let i = 0; i < 4; i++) {
            if (await openButton(who.tab).evaluate((el) => el === document.activeElement)) break
            await who.tab.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab')
          }
          await who.tab.keyboard.press('Enter')
          await opened(who, 'http://music.example.test/album?note=secret#2')

          // One answer keeps the next question away for a while, and the app loaded anew starts over.
          let words = ''
          for (const [id, host] of [
            ['#blank', 'blank.example.test'],
            ['#stopped', 'stopped.example.test'],
            ['#window', 'open.example.test'],
            ['#counted', 'counted.example.test'],
          ] as const) {
            app = await fresh(who, address())
            await app.locator(id).click()
            await asks(who, host)
            await who.tab.waitForTimeout(700)
            await openButton(who.tab).click()
            await opened(who, `http://${host}/`)
            words += await app.locator('#said').textContent()
          }
          assert(await inApp(who), 'the focus did not go back to the app after 開啟')
          for (const id of ['#kept', '#handled', '#edited']) {
            await app.locator(id).click()
            await noQuestion(who, `${id}, which is the app's own`)
          }
          words += await app.locator('#said').textContent()
          assert(
            ['kept', 'handled', 'counted', 'window:null'].every((w) => words.includes(w)) && !words.includes('card'),
            `said ${words}`,
          )

          for (const [label, how] of [
            ['⌘', { modifiers: ['Meta'] }],
            ['Ctrl', { modifiers: ['Control'] }],
            ['Shift', { modifiers: ['Shift'] }],
            ['中鍵', { button: 'middle' }],
          ] as const) {
            app = await fresh(who, address())
            await app.locator('#plain').click({ ...how, modifiers: [...('modifiers' in how ? how.modifiers : [])] })
            // macOS takes Ctrl with a press as the menu's, and then nothing is followed at all.
            if (label === 'Ctrl' && process.platform === 'darwin') await who.tab.waitForTimeout(700)
            else await asks(who, 'music.example.test')
            nothingLeft(who, label)
          }
          app = await fresh(who, address())
          await app.locator('#edited').click({ modifiers: ['Shift'] })
          await asks(who, 'edited.example.test')
          app = await fresh(who, address())
          await app.locator('#saved').click()
          await asks(who, 'saved.example.test')
        },
      )

      beside(browser, { nobody }, `${engine}，${where}：一直問的 APP 和連續快按`, async (who) => {
        for (const how of ['取消', '開啟'] as const) {
          const app = await fresh(who, address())
          const blank = await app.locator('#closed').boundingBox()
          assert(blank, 'no blank part')
          await app.locator('#nag').click()
          await asks(who, 'nag.example.test')
          await who.tab.waitForTimeout(700)
          if (how === '開啟') {
            await openButton(who.tab).click()
            await wentTo(who, 'http://nag.example.test/')
          } else await dialogOn(who.tab).getByRole('button', { name: how }).click()
          // Longer than a browser counts a press. Nothing is asked of the page meanwhile: that would count as one.
          await who.tab.waitForTimeout(9000)
          await noQuestion(who, `only ${how}, and the app asks on`)
          // WebKit lets the app take the focus by itself, and then this press counts for it (decision 26).
          if (where === '在 Aina 裡' && engine === 'chromium') {
            await who.tab.mouse.click(100, 600)
            await noQuestion(who, 'a press beside an app that takes the focus')
          }
          await who.tab.mouse.click(blank.x + blank.width / 2, blank.y + 5)
          await asks(who, 'nag.example.test')
        }

        // Pressing on and on where 開啟 comes up: each press too early makes it wait anew.
        const app = await fresh(who, address())
        await app.locator('#plain').click()
        const box = await openButton(who.tab).boundingBox()
        assert(box, 'no 開啟')
        for (let i = 0; i < 12; i++) {
          await who.tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
          await who.tab.waitForTimeout(100)
        }
        nothingLeft(who, 'pressing fast')
        await who.tab.waitForTimeout(700)
        await openButton(who.tab).click()
        await opened(who, 'http://music.example.test/album?note=secret#2')
      })

      beside(browser, { nobody }, `惡意的網址和別的出路（${engine}，${where}）`, async (who) => {
        let app = await fresh(who, address())
        for (const [id, why] of [
          ['#login', '網址不能帶帳號或密碼'],
          ['#own', '不能打開 Aina 自己和本機的網址'],
        ] as const) {
          await app.locator(id).click()
          await noQuestion(who, id)
          assert(
            who.said.some((m) => m.includes(why)),
            `the console does not say ${why}`,
          )
        }
        await app.locator('#script').click()
        await noQuestion(who, 'a javascript: link')
        await app.locator('#form').click()
        await noQuestion(who, 'a form')

        await app.locator('#lookalike').click()
        const lookalike = await asks(who, 'xn--pple-43d.example.test')
        await lookalike.getByText('可能是在冒充別的網站').waitFor()

        app = await fresh(who, address())
        await app.locator('#long').click()
        const long = await asks(who, `accounts.google.com.${'sign-in-'.repeat(7)}.example.test`)
        await checkNoOverflow(who.tab, '[role="alertdialog"], dialog.leave')
        const inView = await long.evaluate((el) => {
          const box = el.getBoundingClientRect()
          return box.top >= 0 && box.bottom <= window.innerHeight
        })
        assert(inView, 'a long address pushes the question off the screen')

        // What the platform's script cannot see: the browser itself must keep these in (decision 26).
        for (const how of [
          { modifiers: ['Meta' as const] },
          { modifiers: ['Shift' as const] },
          { button: 'middle' as const },
        ]) {
          app = await fresh(who, address())
          await app.locator('#closed').click({ ...how, position: { x: 10, y: 10 } })
          await app.frameLocator('#nested iframe').locator('a').click(how)
          await who.tab.waitForTimeout(700)
          assert(!who.visits.length, `a hidden link left with ${JSON.stringify(how)}: ${who.visits.map((v) => v.url)}`)
          for (const popup of who.popups.splice(0)) await popup.close()
        }

        if (where === '在 Aina 裡') {
          // A press on Aina's own page does not let the app ask, though the browser counts it as recent.
          app = await fresh(who, address())
          const post = () =>
            app.evaluate(() => parent.postMessage({ aina: 'open', url: 'http://beside.example.test/' }, '*'))
          await who.tab.mouse.click(100, 600)
          const heard = who.said.length
          await post()
          await noQuestion(who, 'a press beside the app')
          assert(who.said.slice(heard).join().includes('沒有人剛按過畫面'), 'the message did not arrive')
          // Its blank part.
          await app.locator('#closed').click()
          await post()
          await asks(who, 'beside.example.test')
        }

        app = await fresh(who, address())
        const before = who.tab.url()
        await app.locator('#assign').click()
        await noQuestion(who, 'location')
        assert(who.tab.url() === before, `Aina's own page went to ${who.tab.url()}`)
      })
    }

    for (const { where, address, nobody, name } of [
      { where: '在 Aina 裡', address: `${BASE}/p/${projectId}/n/${node}`, nobody: false, name: 'mobile-dark' },
      { where: '訪客用連結打開', address: link, nobody: true, name: 'mobile-alone' },
    ]) {
      beside(browser, { mobile: true, dark: true, nobody }, `${engine}，${where}：手機上點連結和開啟`, async (who) => {
        const app = await fresh(who, address)
        await app.locator('#plain').tap()
        await asks(who, 'music.example.test')
        await who.tab.waitForTimeout(700)
        await dismissToasts(who.tab)
        await checkNoOverflow(who.tab, '[role="alertdialog"], dialog.leave')
        for (const button of await dialogOn(who.tab).locator('button, a').all()) {
          const height = (await pressableHeight(button)) ?? 0
          assert(height >= 40, `a button is ${height}px to press`)
        }
        if (engine === 'chromium') {
          assert(!(await checkIconsOpaque(who.tab)).length, 'a see-through icon')
          await script.shot(who.tab, name)
        }
        await openButton(who.tab).tap()
        await opened(who, 'http://music.example.test/album?note=secret#2')
      })

      beside(browser, { mobile: true, nobody }, `${engine}，${where}：手機橫放，有通知時問題不被蓋住`, async (side) => {
        await side.tab.setViewportSize({ width: 740, height: 340 })
        const app = await fresh(side, address)
        if (!nobody) await side.tab.locator('.aina-toast').first().waitFor()
        await app.locator('#plain').tap()
        const dialog = await asks(side, 'music.example.test')
        await side.tab.waitForTimeout(700)
        const covered = await dialog.evaluate((el) =>
          [...el.querySelectorAll('h1, h2, strong, .leave-host, button')].flatMap((part) => {
            const box = part.getBoundingClientRect()
            const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
            return el.contains(top) ? [] : [part.textContent]
          }),
        )
        assert(!covered.length, `on its side something lies on ${covered.join()}`)
      })
    }
  }
  await Promise.all(looking)
} finally {
  for (const browser of browsers) await browser.close()
  await stopServer(server)
}
script.finish()
