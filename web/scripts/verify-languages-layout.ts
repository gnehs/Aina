/**
 * Whether the words of each language fit where they stand (docs/decisions/59). For each language, at 390
 * and at 1280 pixels, real servers of its own, so the sample projects are in it too: every main screen, every section
 * of the settings, and each menu, dialog and part that a button of theirs opens. These are split into `rows`, a server
 * and a browser each, several at a time, at VERIFY_PORT and the ports after it. A program looks for text that leaves
 * its button, is cut off or leaves the screen, and for controls that lie on each other. What Traditional Chinese has
 * too is not about language, and is left out.
 *
 * What is only worth a look, buttons whose words take two lines or end in an ellipsis, is listed and does not
 * fail. Screenshots go to web/out/languages-layout/<language>-<width>-<screen>.png.
 *
 *   VERIFY_PORT=4000 bun scripts/verify-languages-layout.ts [en ja …]   (after build:web)
 */
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { isLanguage, type Language, languages } from '../../server/src/core/languages'
import { inLanguage } from '../../server/src/core/speaking'
import { text as server } from '../../server/src/core/text'
import { text as en } from '../src/languages/en'
import { text as ja } from '../src/languages/ja'
import { text as zhCN } from '../src/languages/zh-CN'
import type { settingsPaths } from '../src/state/router'
import { type WebWords, text as zhTW } from '../src/text'
import { assert, call, calm, createScript, startWorkspace, takePicture } from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3997)
const words: Record<Language, WebWords> = { 'zh-TW': zhTW, en, ja, 'zh-CN': zhCN }
const asked = process.argv.slice(2).filter(isLanguage)
/** Traditional Chinese first: the others are held against it. */
const checked = asked.length ? (['zh-TW', ...asked.filter((l) => l !== 'zh-TW')] as const) : languages
/** As the router has them, whose file needs a browser to load. The type has the addresses too. */
const sections: typeof settingsPaths = {
  profile: '/settings',
  login: '/settings/login',
  devices: '/settings/devices',
  agents: '/agents',
  secrets: '/settings/secrets',
  notifications: '/settings/notifications',
  usage: '/settings/storage',
  about: '/settings/about',
  people: '/admin',
  general: '/admin/general',
  site: '/admin/login',
  address: '/admin/address',
  storage: '/admin/files',
  browser: '/admin/browser',
  terminal: '/admin/terminal',
  network: '/admin/network',
  other: '/admin/other',
}
const widths = [1280, 390] as const
const { out, track, openTab, finish } = createScript({
  name: 'languages-layout',
  expected: /status of 40[134]/,
  pictures: {},
})

type Finding = {
  readonly kind: 'outside' | 'sideways' | 'spills' | 'cut' | 'overlaps' | 'wraps' | 'shortened' | 'touches'
  readonly at: string
  readonly words: string
}

/**
 * Runs in the page. `width` is what was asked for: a phone makes `innerWidth` larger with a page that is too wide.
 * `at` says which element without saying its words, so that languages can be compared.
 */
function look(width: number): { found: Finding[]; seenAny: boolean } {
  const found: Finding[] = []
  let texts = 0
  const seen = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  /** What others draw, and what people wrote. */
  const theirs = '.doc-editor, .bn-editor, iframe, canvas, svg, .sr-only, .visually-hidden, pre, code'
  // One with no words of ours is not what to look at: the place for toasts is always open and mostly empty.
  const speaks = (el: Element) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode())
      if (n.nodeValue?.trim() && n.parentElement && !n.parentElement.closest(theirs)) return true
    return false
  }
  const layers = [
    ...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[popover]'),
  ].filter((el) => seen(el) && !el.matches('.aina-toasts') && speaks(el))
  // Only what is on top can be used, and what it covers is not lying on it.
  const root = layers.at(-1) ?? document.body
  const name = (el: Element) => {
    const id = el.getAttribute('class')?.split(/\s+/).slice(0, 2).join('.') ?? ''
    return `${el.tagName.toLowerCase()}${id ? `.${id}` : ''}`
  }
  const where = (el: Element) => `${el.parentElement ? `${name(el.parentElement)} > ` : ''}${name(el)}`
  const say = (kind: Finding['kind'], el: Element, words = el.textContent ?? '') =>
    found.push({ kind, at: where(el), words: words.trim().replace(/\s+/g, ' ').slice(0, 60) })
  const scrolls = (el: Element | null): boolean => {
    for (let at = el; at && at !== document.documentElement; at = at.parentElement) {
      const { overflowX: o, position } = getComputedStyle(at)
      if ((o === 'auto' || o === 'scroll') && at.scrollWidth > at.clientWidth) return true
      if (position === 'fixed') return false
    }
    return false
  }
  /** Ends past what holds it and hides the rest, with nothing to scroll and no dots to say so. */
  const hidden = (el: Element, right: number) => {
    for (let at: Element | null = el; at && at !== root.parentElement; at = at.parentElement) {
      const { overflowX, textOverflow, position } = getComputedStyle(at)
      if (overflowX === 'auto' || overflowX === 'scroll' || textOverflow === 'ellipsis' || position === 'fixed')
        return false
      if (overflowX !== 'visible' && right > at.getBoundingClientRect().right + 1) return true
    }
    return false
  }
  const holder =
    'button, a[class], [role="tab"], [role="button"], [role="menuitem"], [role="option"], label, th, .aina-badge, select'
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const el = node.parentElement
    if (!node.nodeValue?.trim() || !el || el.closest(theirs) || !seen(el)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    if (box.width < 2 || box.height < 2) continue
    texts++
    const style = getComputedStyle(el)
    // Hidden from sight for those who listen.
    if (el.clientWidth <= 1 && style.position === 'absolute') continue
    const clips = style.overflowX === 'hidden' || style.overflowX === 'clip'
    const over = clips && el.scrollWidth > el.clientWidth + 1
    const control = el.closest(holder)
    if (over && style.textOverflow !== 'ellipsis' && style.webkitLineClamp === 'none') say('cut', el, node.nodeValue)
    else if (over && control) say('shortened', el, node.nodeValue)
    else if (!over && (box.right > width + 1 || box.left < -1) && !scrolls(el)) say('outside', el, node.nodeValue)
    else if (!over && hidden(el, box.right)) say('cut', el, node.nodeValue)
    // A label in a column that is too narrow for it runs into what is beside it.
    const bare = style.display !== 'inline' && style.overflowX === 'visible' && !control
    if (bare && box.right > el.getBoundingClientRect().right + 1) say('spills', el, node.nodeValue)
    if (!control || over) continue
    const held = control.getBoundingClientRect()
    if (box.right > held.right + 1 || box.left < held.left - 1 || box.bottom > held.bottom + 2)
      say('spills', control, node.nodeValue)
    const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top / 4)))
    if (lines.size > 1 && control.matches('button, [role="tab"], .aina-badge')) say('wraps', control, node.nodeValue)
  }
  // Two sentences put together with nothing between them, which only a language with spaces shows.
  if (document.documentElement.lang === 'en')
    for (const el of root.querySelectorAll('p, span, small, li, dd, td'))
      if (
        seen(el) &&
        !el.closest(theirs) &&
        /[a-z][.!?;:,][A-Z][a-z ]/.test(el.textContent ?? '') &&
        ![...el.children].some((c) => getComputedStyle(c).display !== 'inline')
      )
        say('touches', el)
  // A strip of tabs or a table may move sideways. A page or a dialog that does is wider than it was made to be.
  const slides = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowX)
  const ofTables = new Set<Element>()
  for (const table of root.querySelectorAll('table, [role="grid"]'))
    for (let at: Element | null = table; at; at = at.parentElement)
      if (slides(at)) {
        ofTables.add(at)
        break
      }
  for (const el of [root, ...root.querySelectorAll('*')])
    if (slides(el) && el.scrollWidth > el.clientWidth + 1 && el.clientHeight > 160)
      if (seen(el) && !el.closest(theirs) && !ofTables.has(el)) say('sideways', el)
  if (document.documentElement.scrollWidth > width + 1) say('sideways', document.documentElement)
  /** What shows of it: the rest may have scrolled away under the header or the button beside the strip it is in. */
  const shows = (el: Element) => {
    const r = el.getBoundingClientRect()
    const box = { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
    let at: Element | null = el
    while (at) {
      // What is placed is cut only from what it is placed in, and what is fixed by nothing.
      const { position } = getComputedStyle(at)
      if (position === 'fixed') break
      const up: Element | null =
        position === 'absolute' && at instanceof HTMLElement ? at.offsetParent : at.parentElement
      if (!up) break
      const { overflowX, overflowY } = getComputedStyle(up)
      const edge = up.getBoundingClientRect()
      if (overflowX !== 'visible') {
        box.left = Math.max(box.left, edge.left)
        box.right = Math.min(box.right, edge.right)
      }
      if (overflowY !== 'visible') {
        box.top = Math.max(box.top, edge.top)
        box.bottom = Math.min(box.bottom, edge.bottom)
      }
      at = up
    }
    return box
  }
  /** The bar that stays while the rest scrolls beneath it. */
  const bar = (el: Element) => {
    for (let at: Element | null = el; at && at !== root; at = at.parentElement)
      if (/sticky|fixed/.test(getComputedStyle(at).position)) return at
    return null
  }
  const wanted = 'button, a[href], input, select, textarea, [role="tab"]'
  const controls = [...root.querySelectorAll(wanted)].flatMap((el) => {
    if (!seen(el) || el.closest(theirs)) return []
    const box = shows(el)
    if (box.right - box.left <= 4 || box.bottom - box.top <= 4) return []
    // Under another control it is still ours to say. Under anything else it is not there to be pressed.
    const top = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2)
    const other = top?.closest(wanted)
    if (!top || !(el.contains(top) || top.contains(el) || (other && root.contains(other)))) return []
    return [{ el, box, bar: bar(el) }]
  })
  for (const [i, { el: a, box: p, bar: ofA }] of controls.entries()) {
    for (const { el: b, box: q, bar: ofB } of controls.slice(i + 1)) {
      if (a.contains(b) || b.contains(a) || ofA !== ofB) continue
      const wide = Math.min(p.right, q.right) - Math.max(p.left, q.left)
      const high = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)
      if (wide > 3 && high > 3)
        say(
          'overlaps',
          a,
          `${a.textContent || a.getAttribute('aria-label')} × ${b.textContent || b.getAttribute('aria-label')}`,
        )
    }
  }
  return { found, seenAny: texts + controls.length > 0 }
}

const all = new Map<string, Map<string, Finding>>()

/** How many answers each page still waits for, and how many requests it has made. */
const traffic = new WeakMap<Page, { waiting: number; made: number }>()
function follow(page: Page): Page {
  const t = { waiting: 0, made: 0 }
  traffic.set(page, t)
  page.on('request', () => {
    t.waiting++
    t.made++
  })
  const answered = () => void t.waiting--
  page.on('requestfinished', answered)
  page.on('requestfailed', answered)
  return page
}

/**
 * Until everything asked for is there and drawn, and nothing moves any more: what slides in is outside of the screen
 * until then. Never longer than this, which only a page that goes on for ever takes.
 */
const settle = async (page: Page, within = 10_000) => {
  const t = traffic.get(page)
  assert(t, 'a page that is not followed')
  const end = Date.now() + within
  for (let made = -1; (t.waiting > 0 || t.made !== made) && Date.now() < end; ) {
    made = t.made
    await calm(page, Math.max(1, end - Date.now()))
    // What is loaded once it can be seen, a thumbnail, is asked for with the next frame.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  }
}

/** Of a page that has settled, so there is nothing to wait for. */
const shot = (page: Page, name: string) => takePicture(page, join(out, `${name}.png`), 0)

async function check(page: Page, l: Language, width: number, screen: string) {
  const here = all.get(`${l} ${width}`) ?? new Map<string, Finding>()
  all.set(`${l} ${width}`, here)
  const { found, seenAny } = await page.evaluate(look, width)
  // Or it looked at the wrong thing, and would say that all is well.
  assert(seenAny, `${screen}: nothing to look at`)
  for (const f of found) here.set(`${screen}: ${f.kind} ${f.at}`, f)
}

/**
 * That the check finds what it is for, where it is about to be used: one of each fault is put on top of the page or
 * in the dialog that is open, looked for and taken away. Once it found nothing at all, since it looked at an
 * empty layer. What has scrolled out of sight is planted as well, and is not to be found.
 */
async function catches(page: Page, l: Language, width: number, within: string) {
  const before = new Set((await page.evaluate(look, width)).found.map((f) => `${f.kind} ${f.at}`))
  await page.evaluate(
    ({ within, width }) => {
      const planted = Object.assign(document.createElement('div'), { id: 'planted' })
      // The page allows no styles in HTML.
      const put = (into: Element, tag: string, words: string, style: Partial<CSSStyleDeclaration>) => {
        const el = into.appendChild(document.createElement(tag))
        el.className = `planted-${words.split(' ')[0]?.toLowerCase()}`
        el.textContent = words
        Object.assign(el.style, { whiteSpace: 'nowrap', ...style })
        return el
      }
      put(planted, 'button', 'Long words in a button this small', { width: '60px' })
      put(planted, 'p', 'Cut in the middle of what it says', { width: '60px', overflow: 'hidden' })
      const box = put(planted, 'div', '', { width: '60px', overflow: 'hidden' })
      put(box, 'p', 'Hidden by what is around it', { width: '200px' })
      put(planted, 'p', 'Touches the next.Sentence of the two', { whiteSpace: 'normal' })
      const pair = put(planted, 'div', '', { position: 'relative', height: '40px', overflow: 'hidden' })
      put(pair, 'button', 'Beneath', { position: 'absolute', left: '0', width: '90px' })
      put(pair, 'button', 'Above', { position: 'absolute', left: '20px', width: '90px' })
      const row = put(planted, 'div', '', { display: 'flex', width: '160px' })
      const strip = put(row, 'div', '', { display: 'flex', overflow: 'auto', width: '100px', flex: 'none' })
      put(strip, 'button', 'First', { width: '80px', flex: 'none' })
      put(strip, 'button', 'Scrolled', { width: '80px', flex: 'none' })
      put(row, 'button', 'Beside', { width: '60px', flex: 'none' })
      put(planted, 'div', '', { width: `${width + 200}px`, height: '1px' })
      const outside = put(planted, 'p', 'Outside of the screen', { position: 'fixed', top: '90px', left: '0' })
      document.querySelector(within)?.prepend(planted)
      // Measured from the dialog when that is what it is fixed to.
      outside.style.left = `${width - 40 - outside.getBoundingClientRect().left}px`
    },
    { within, width },
  )
  const { found } = await page.evaluate(look, width)
  await page.evaluate(() => document.querySelector('#planted')?.remove())
  const fresh = found.filter((f) => !before.has(`${f.kind} ${f.at}`))
  const kinds = new Set(fresh.map((f) => f.kind))
  // Sentences are looked at in the one language that has spaces.
  const due = [
    'spills',
    'cut',
    'overlaps',
    'outside',
    'sideways',
    ...(l === 'en' ? (['touches'] as const) : []),
  ] as const
  const missed = due.filter((kind) => !kinds.has(kind))
  assert(missed.length === 0, `planted in ${within} and not found: ${missed.join()}`)
  for (const cut of ['Cut in', 'Hidden by'])
    assert(
      fresh.some((f) => f.kind === 'cut' && f.words.startsWith(cut)),
      `“${cut} …” is not found in ${within}: ${fresh.map((f) => `${f.kind} ${f.words}`).join('; ')}`,
    )
  const wrongly = fresh.filter((f) => f.kind === 'overlaps' && /Scrolled/.test(f.words))
  assert(wrongly.length === 0, 'what has scrolled away is said to lie on the button beside it')
}

const layer = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
/**
 * Presses each button of a screen, one after another, and looks at what that opens or unfolds. Their order is
 * the same in every language, and the data is thrown away. The sidebar is on every screen and pressed on one, and so
 * is the list of sections beside the settings.
 */
async function pressEach(page: Page, l: Language, width: number, screen: string, go: () => Promise<void>) {
  const outside = [
    ...(screen === 'project' ? [] : ['.sidebar *']),
    ...(screen === 'settings-profile' || screen === 'project-general' ? [] : ['.settings-nav *']),
    // It archives the project at once, and every screen after it would be read-only.
    '.project-lifecycle > :first-child *',
  ]
  // The page behind the settings cannot be pressed.
  const within = (await page.locator('.settings[role="dialog"]').isVisible()) ? '.settings[role="dialog"] ' : ''
  const buttons = page.locator(`${within}:is(button, summary, [role="button"]):not(${outside.join()}):visible`)
  const count = Math.min(await buttons.count(), screen === 'project' ? 40 : 24)
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i)
    if (!(await button.isVisible().catch(() => false)) || !(await button.isEnabled().catch(() => false))) continue
    const before = await page.locator('body').innerText()
    const pressed = await button.click({ timeout: 5000 }).then(
      () => true,
      () => false,
    )
    if (!pressed) continue
    await settle(page)
    const opened = (await page.locator(layer).filter({ visible: true }).count()) > 0
    if (!opened && (await page.locator('body').innerText()) === before) continue
    await check(page, l, width, `${screen} pressed ${i}`)
    await shot(page, `${l}-${width}-${screen}-${i}`)
    await go()
  }
}

/** The sample doc shows no database of its own: one is put at its end, once. */
async function embedDatabase(page: Page, doc: string, database: string) {
  const [, , projectId = '', , nodeId = ''] = doc.split('/')
  const target = database.split('/').at(-1)
  const { markdown } = await call<{ markdown: string }>(page, 'doc.read', { projectId, nodeId })
  if (markdown.includes(`aina://database/${target}`)) return
  const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
  const insert = { projectId, nodeId, basis, afterBlockId: null, markdown: `![](aina://database/${target})` }
  await call(page, 'doc.insert_blocks', insert)
}

/** Two databases beside the sample's, each on the calendar with a date of today. */
async function putOnCalendar(page: Page, database: string) {
  const [, , projectId = ''] = database.split('/')
  const write = async <T>(action: string, input: object) => {
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    return call<T>(page, action, { projectId, basis, ...input })
  }
  for (const title of ['1', '2']) {
    const made = await write<{ id: string }>('tree.create_node', { parentId: null, kind: 'database', title })
    const nodeId = made.id
    await write('database.change_view', { nodeId, change: { op: 'add', name: 'C', type: 'calendar' } })
    const { tableId } = await call<{ tableId: string }>(page, 'database.rows', { projectId, nodeId })
    const today = new Date().toLocaleDateString('sv', { timeZone: 'Asia/Taipei' })
    await write('database.write_rows', { nodeId, table: tableId, rows: [{ cells: { col_date: today } }] })
  }
}

type Desk = {
  readonly mine: Page
  readonly l: Language
  readonly width: (typeof widths)[number]
  readonly base: string
  /** The address of each screen. */
  readonly screens: Readonly<Record<string, string>>
}

/** Every screen that `takes` picks, and what each of its buttons opens. */
const walk = (takes: (screen: string) => boolean) => async (desk: Desk) => {
  const { mine, l, width, base, screens } = desk
  await mine.goto(base + (screens.project ?? '/'))
  await embedDatabase(mine, screens.doc ?? '', screens.database ?? '')
  await putOnCalendar(mine, screens.database ?? '')
  // The home page has cards and a line of what was opened, which the visit above to a page does not make.
  if (takes('home')) {
    for (const kind of ['doc', 'database', 'app']) {
      const [, , projectId, , nodeId] = (screens[kind] ?? '').split('/')
      await call(mine, 'pins.add', { projectId, nodeId })
    }
    await mine.goto(base + (screens.doc ?? '/'))
    await settle(mine)
  }
  for (const [screen, path] of Object.entries(screens)) {
    if (!takes(screen)) continue
    const go = async () => {
      await mine.goto(base + path)
      await settle(mine)
    }
    await go()
    assert((await mine.locator('html').getAttribute('lang')) === l, 'the page is in the language')
    await check(mine, l, width, screen)
    await shot(mine, `${l}-${width}-${screen}`)
    if (!screen.startsWith('welcome')) await pressEach(mine, l, width, screen, go)
  }
}

/** What takes more than one press to reach. */
async function reach({ mine, l, width, base, screens: paths }: Desk) {
  const t = words[l]
  await mine.goto(base + (paths.project ?? '/'))
  await settle(mine)
  await catches(mine, l, width, '.main-scroll')
  await embedDatabase(mine, paths.doc ?? '', paths.database ?? '')
  // The calendar of all projects, first with nothing on it and then with two databases to choose between.
  await mine.goto(`${base}/calendar`)
  await settle(mine)
  await check(mine, l, width, 'calendar-all-empty')
  await shot(mine, `${l}-${width}-calendar-all-empty`)
  await putOnCalendar(mine, paths.database ?? '')
  // Subscribing to it: before there is an address, and with one, what goes in it unfolded.
  await mine.goto(`${base}/calendar`)
  await mine.locator('.cal-subscribe').click()
  const feed = mine.locator('.cal-feed')
  await feed.getByRole('button', { name: t.calendar.subscribe.create, exact: true }).click()
  await feed.locator('.cal-feed-way').first().waitFor()
  await feed.locator('summary').click()
  await settle(mine)
  await check(mine, l, width, 'calendar-subscribe')
  await shot(mine, `${l}-${width}-calendar-subscribe`)
  await mine.goto(base + (paths.files ?? '/'))
  await settle(mine)
  const row = mine.locator('[role="row"]', { hasText: 'note.txt' })
  await mine
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('note') })
  // With a mouse the box is there once the row is pointed at.
  await row.hover()
  await row.getByRole('checkbox').click()
  const actions = mine.locator('.file-actions')
  if (!(await actions.isVisible()))
    await mine.getByRole('button', { name: t.details.title, exact: true }).first().click()
  await actions.waitFor()
  await settle(mine)
  await check(mine, l, width, 'file-selected')
  await shot(mine, `${l}-${width}-file-selected`)
  // The doc's database: the block, the view menu over it, and the window that inserts another.
  // In Markdown, as pressing each button leaves it, the view has no button.
  await mine.evaluate(() => localStorage.removeItem('aina.doc.markdown'))
  await mine.goto(base + (paths.doc ?? '/'))
  await settle(mine)
  const embed = mine.locator('.doc-editor .doc-embed-database').first()
  await embed.scrollIntoViewIfNeeded()
  await embed.locator('.db-embed-switch').click()
  await mine.getByRole('menu').waitFor()
  await settle(mine)
  await check(mine, l, width, 'database-views')
  await shot(mine, `${l}-${width}-database-views`)
  await mine.keyboard.press('Escape')
  const insert = mine.getByRole('button', { name: t.doc.embed.database.insert, exact: true })
  if (!(await insert.isVisible()))
    await mine.getByRole('button', { name: t.details.title, exact: true }).first().click()
  await insert.click()
  await mine.locator('.db-picker-view').first().waitFor()
  await settle(mine)
  await check(mine, l, width, 'database-picker')
  await shot(mine, `${l}-${width}-database-picker`)
  // The options of a column, and what is asked before what was changed in them is lost.
  const [, , inProject, , nodeId] = (paths.database ?? '').split('/')
  type Columns = { tableId: string; columns: { id: string; type: string }[] }
  const { columns, tableId } = await call<Columns>(mine, 'database.rows', { projectId: inProject, nodeId })
  const choice = columns.find((c) => c.type === 'select' || c.type === 'multi')
  assert(choice, 'the sample database has a column of options')
  // Pressing each button adds a table and leaves that one open. This is about the first, in its first view.
  await mine.evaluate(
    (keys) => {
      for (const key of keys) localStorage.removeItem(key)
    },
    [`aina-table-${nodeId}`, `aina-view-${tableId}`],
  )
  await mine.goto(base + (paths.database ?? '/'))
  await settle(mine)
  await mine.locator(`.db-head [data-at="head|${choice.id}"]`).click()
  await mine.getByRole('menuitem', { name: t.database.columnMenu.options, exact: true }).click()
  const options = mine.getByRole('dialog').locator('.db-option-list')
  await options.waitFor()
  await settle(mine)
  await check(mine, l, width, 'database-options')
  await shot(mine, `${l}-${width}-database-options`)
  await options.locator('input').first().fill('A')
  await mine.keyboard.press('Escape')
  await mine.getByRole('alertdialog').waitFor()
  await settle(mine)
  await check(mine, l, width, 'discard')
  await shot(mine, `${l}-${width}-discard`)
  // The form a new row is filled in in.
  await mine.goto(base + (paths.database ?? '/'))
  await settle(mine)
  await mine.locator('.db-toolbar').getByRole('button', { name: t.database.form.open, exact: true }).click()
  await mine.locator('.db-form').waitFor()
  await settle(mine)
  await check(mine, l, width, 'row-form')
  await shot(mine, `${l}-${width}-row-form`)
  // A row's window with the way to its document, and that document's page with the row's columns above it.
  await mine.goto(base + (paths.database ?? '/'))
  await settle(mine)
  await mine.locator('.db-body [role="row"] .db-gutter').first().click()
  await mine.getByRole('menuitem', { name: t.database.row.open, exact: true }).click()
  const write = mine.getByRole('dialog').getByRole('button', {
    name: new RegExp(`^(${t.database.row.addBody}|${t.database.row.openBody})$`),
  })
  await write.waitFor()
  await settle(mine)
  await check(mine, l, width, 'row')
  await shot(mine, `${l}-${width}-row`)
  await write.click()
  await mine.getByRole('region', { name: t.database.row.fields }).waitFor()
  await settle(mine)
  await check(mine, l, width, 'row-document')
  await shot(mine, `${l}-${width}-row-document`)
  await mine.goto(base + (paths.project ?? '/'))
  await settle(mine)
  await mine.getByRole('button', { name: t.share.open, exact: true }).first().click()
  await settle(mine)
  await check(mine, l, width, 'share')
  await shot(mine, `${l}-${width}-share`)
  // The project's settings scroll in their body, not as a whole.
  await catches(mine, l, width, '[role="dialog"] .settings-body')
  // A page that embeds what a link to it does not show, so that its dialog says which.
  const [, , projectId] = (paths.project ?? '').split('/')
  const { basis } = await call<{ basis: number }>(mine, 'projects.get', { projectId })
  const page = await call<{ id: string }>(mine, 'tree.create_node', {
    ...{ projectId, basis, parentId: null, kind: 'doc', title: `Share ${width}` },
  })
  const embeds = (['database', 'app'] as const).map((kind) => `![](aina://${kind}/${paths[kind]?.split('/').at(-1)})`)
  await call(mine, 'doc.insert_blocks', {
    ...{ projectId, nodeId: page.id, afterBlockId: null, markdown: embeds.join('\n\n') },
    basis: (await call<{ basis: number }>(mine, 'projects.get', { projectId })).basis,
  })
  await mine.goto(`${base}/p/${projectId}/n/${page.id}`)
  await settle(mine)
  const menu = mine.getByRole('button', { name: t.nodeMenu.actions(`Share ${width}`), exact: true })
  // The details may still be open from the file above.
  if (!(await menu.isVisible())) await mine.getByRole('button', { name: t.details.title, exact: true }).first().click()
  await menu.click()
  await mine.getByRole('menuitem', { name: t.links.menu }).click()
  // The titles are the sample's, in quotes of the language: the first is enough to wait for.
  await mine
    .getByRole('dialog')
    .getByRole('status')
    .filter({ hasText: t.links.unseen([''], 1).slice(0, 4) })
    .waitFor()
  await settle(mine)
  await check(mine, l, width, 'link-unseen')
  await shot(mine, `${l}-${width}-link-unseen`)
  // The logs of an app's server. The sample's app has none, so what the server would say of one is put here.
  await mine.route('**/api/actions/apps.get', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    const site = 'tiles.example.com'
    for (const v of body.value?.versions ?? []) Object.assign(v, { server: true, sites: [site] })
    if (body.value) {
      body.value.reach = { open: [`https://${site}`], closed: [] }
      const error = { buildId: 'b', number: 1, count: 3, lastAt: '2026-01-02T03:04:05.000Z', stack: '', path: '/' }
      body.value.runtimeErrors = [{ ...error, message: `TypeError: ${'x'.repeat(200)}` }]
    }
    await route.fulfill({ response, json: body })
  })
  const run = { at: '2026-01-02T03:04:05.000Z', version: 'preview', number: 12, who: 'Rakazo', ms: 1234 }
  const used = { cpuMs: 12, memoryMb: 48 }
  await mine.route('**/api/actions/apps.logs', (route) =>
    route.fulfill({
      json: {
        ok: true,
        value: {
          runs: [
            {
              ...{ ...run, ...used, runId: 2, request: `GET /api/${'albums/'.repeat(12)}`, status: null },
              ...{ error: 'unavailable', detail: 'server/index.ts:1', unfinished: true, output: 'x'.repeat(300) },
            },
            { ...run, ...used, runId: 1, request: 'scheduled', status: 200, version: 'dev', number: null },
          ],
        },
      },
    }),
  )
  const [, , ofApp, , appId] = (paths.app ?? '').split('/')
  await call(mine, 'automation.save', {
    ...{ projectId: ofApp, name: `Close the orders of the day ${width}`, source: { kind: 'webhook' } },
    action: { kind: 'app', nodeId: appId, hook: 'orders' },
  })
  await mine.goto(base + (paths.app ?? '/'))
  await settle(mine)
  const column = mine.locator('#node-details')
  if (!(await column.isVisible()))
    await mine.getByRole('button', { name: t.details.title, exact: true }).first().click()
  const head = column.locator('.panel-head')
  // On a phone the page before slides back in, and nothing on it can be pressed until it is there.
  const back = async () => {
    await head.locator('.panel-back').click()
    await settle(mine)
  }
  const look = async (screen: string) => {
    await settle(mine)
    await check(mine, l, width, screen)
    await shot(mine, `${l}-${width}-${screen}`)
  }
  await column.locator('[data-row="versions"]').waitFor()
  await look('app-details')
  for (const name of ['access', 'reach', 'versions', 'automation', 'dev', 'errors'] as const) {
    // The page about errors is one step further in, from the one about development.
    if (name === 'errors') await column.locator('[data-row="dev"]').click()
    await column.locator(`[data-row="${name}"]`).click()
    await column.locator(`.panel-head[data-page="${name}"]`).waitFor()
    await look(`app-${name}`)
    if (name === 'automation') {
      await column.locator('.automation-name').first().waitFor()
      await column.getByRole('button', { name: t.app.logs.title, exact: true }).click()
      await mine.locator('.app-run summary').first().click()
      await look('app-logs')
      await mine.keyboard.press('Escape')
      await mine.locator('.app-run').first().waitFor({ state: 'detached' })
      await column.getByRole('button', { name: t.automation.add, exact: true }).click()
      await mine.getByRole('dialog').getByLabel('Webhook').check()
      await look('app-automation-form')
      await mine.keyboard.press('Escape')
      await mine.getByRole('alertdialog').getByRole('button', { name: t.discard.confirm, exact: true }).click()
      await mine.locator('.automation-form').waitFor({ state: 'detached' })
      await column.locator('.automation-name').first().click()
      await column.locator('.automation-actions').waitFor()
      await look('app-trigger')
      await back()
    }
    while (await head.getAttribute('data-page')) await back()
  }
  // The details of a terminal. Which systems have one differs, so what the server would say of a busy one is
  // put here.
  const desk = {
    ...{ problem: null, why: null, kind: 'macos', running: [] },
    inside: {
      commands: Array.from({ length: 8 }, (_, i) => ({
        ...{ id: `c${i}`, kind: 'command', text: `python3 ${'albums/'.repeat(8)}`, by: 'Rakazo', agent: null },
        ...{ reason: null, startedAt: run.at, end: { why: 'exited', code: 1, at: run.at } },
      })),
      otherShells: 2,
      usage: { memoryMb: 512, diskMb: 2048 },
      limits: { memoryMb: 2048, diskMb: 10_240, commands: 4, maxMinutes: 60 },
      agents: [{ agentId: 'a', name: 'Rakazo', owner: 'Ann', paused: true, mayPause: true }],
      mayAllow: true,
      sites: ['registry.npmjs.org', '*.githubusercontent.com'],
      addresses: [{ id: 'd', host: '192.168.100.200', ports: [8123, 8443], allowed: true }],
      blocked: [{ host: `${'files.'.repeat(8)}example.com`, port: 8443, why: 'not_listed', count: 12, at: run.at }],
    },
  }
  await mine.routeWebSocket(/\/api\/terminal\/live\//, (socket) => socket.send(JSON.stringify({ state: desk })))
  const [, , ofTrip] = (paths.project ?? '').split('/')
  await mine.goto(`${base}/p/${ofTrip}/terminal`)
  await settle(mine)
  if (!(await column.isVisible()))
    await mine.getByRole('button', { name: t.details.title, exact: true }).first().click()
  await column.locator('[data-row="sites"]').waitFor()
  await look('terminal-details')
  for (const name of ['agents', 'sites', 'addresses', 'folder', 'older'] as const) {
    await column.locator(`[data-row="${name}"]`).click()
    await column.locator(`.panel-head[data-page="${name}"]`).waitFor()
    await look(`terminal-${name}`)
    await back()
  }
  // A browser's new tab and history. What was visited is put here, as above.
  const at = Date.parse(run.at)
  const long = `https://example.com/${'albums/'.repeat(12)}`
  const site = { url: long, title: 'x'.repeat(80), icon: null, pinned: false }
  const kept = { sites: [site, { ...site, url: 'https://example.org/', title: '', pinned: true }], visited: true }
  const past = { items: [{ url: long, title: site.title, icon: null, at }], next: at }
  const offered = { items: [{ url: long, title: site.title, icon: null }] }
  for (const [action, value] of Object.entries({ sites: kept, history: past, suggest: offered }))
    await mine.route(`**/api/actions/browser.${action}`, (route) => route.fulfill({ json: { ok: true, value } }))
  await mine.goto(`${base}/p/${ofTrip}/browser`)
  await settle(mine)
  await mine.locator('.browser-tile-more').first().click()
  await mine.getByRole('menu').waitFor()
  await look('browser-site-menu')
  await mine.keyboard.press('Escape')
  await look('browser-new')
  await mine.locator('.browser-new input').fill('example')
  await mine.locator('.browser-suggest').waitFor()
  await look('browser-suggest')
  await mine.keyboard.press('Escape')
  await mine.locator('.browser-tile-go', { hasText: t.browser.sites.add }).click()
  await mine.getByRole('dialog').waitFor()
  await look('browser-add-site')
  await mine.keyboard.press('Escape')
  await mine.locator('.browser-places').getByRole('button', { name: t.browser.history.title }).click()
  await mine.locator('.browser-history li').first().waitFor()
  await look('browser-history')
  await mine.locator('.browser-history').getByRole('button', { name: t.browser.history.clear }).click()
  await mine.getByRole('alertdialog').waitFor()
  await look('browser-history-clear')
  await mine.keyboard.press('Escape')
  // The menu of a card on the home page.
  const [, , pinnedIn, , pinned] = (paths.doc ?? '').split('/')
  await call(mine, 'pins.add', { projectId: pinnedIn, nodeId: pinned })
  await mine.goto(`${base}/`)
  await settle(mine)
  // On a wide screen it shows on the card one is on.
  await mine.locator('.start-pins > li').first().hover()
  await mine.locator('.start-pin-more').first().click()
  await mine.getByRole('menu').waitFor()
  await look('home-pin-menu')
  await mine.keyboard.press('Escape')
  // A browser that has opened nothing yet lists the projects.
  await mine.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('aina-recent-')) localStorage.removeItem(key)
  })
  await mine.goto(`${base}/`)
  await mine.locator('[aria-labelledby="start-projects"]').waitFor()
  await settle(mine)
  await look('home-new')
}

const ofServer = new Set(
  Object.entries(sections).flatMap(([s, p]) => (p.startsWith('/admin') ? [`settings-${s}`] : [])),
)
const ofAccount = (screen: string) => screen.startsWith('settings-') && !ofServer.has(screen)
/** In this order: pressing the buttons of the database makes the tables that a calendar then offers to add. */
const contents = /^(welcome-.*|doc|database|app|files|project|calendar|calendar-all)$/
/** The rows need nothing of each other. The longest is first. A screen that no other row takes is in the second. */
const rows: readonly { readonly name: string; readonly run: (desk: Desk) => Promise<void> }[] = [
  { name: 'the contents of a project and the calendars', run: walk((screen) => contents.test(screen)) },
  {
    name: 'the rest of the workspace',
    run: walk((screen) => !contents.test(screen) && !screen.startsWith('settings-')),
  },
  { name: 'the settings of the account', run: walk(ofAccount) },
  { name: 'what is further in', run: reach },
  { name: 'the settings of the server', run: walk((screen) => ofServer.has(screen)) },
]

type Job = Pick<Desk, 'l' | 'width'> & { readonly row: (typeof rows)[number]; readonly step: ReturnType<typeof track> }

/** One row in one language at one width, on a server and in a browser of its own. */
async function lookAt({ l, width, row, step }: Job, port: number) {
  const env = { AINA_LANGUAGE: l, AINA_BROWSER: 'on', AINA_TERMINAL: 'on' }
  const { base, setup: link, browser, stop } = await startWorkspace(port, { env })
  const open = async (width: number, from?: Page) => {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 800 },
      isMobile: width === 390,
      hasTouch: width === 390,
      locale: l,
      timezoneId: 'Asia/Taipei',
      ...(from && { storageState: await from.context().storageState() }),
    })
    return follow(await openTab(context))
  }
  const page = await open(1280)
  const paths: Record<string, string> = {}

  await step(page, `${l} ${width} ${row.name}: the first account, with samples of its language`, async () => {
    await page.goto(link)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('Ann')
    await page.getByRole('button', { name: inLanguage(l, () => server.auth.setupSubmit), exact: true }).click()
    await page.waitForURL(/\/p\/[^/]+\/n\//, { timeout: 30_000 })
    const { projects } = await call<{ projects: { id: string }[] }>(page, 'projects.list', {})
    for (const { id } of projects) {
      type Tree = { tree: { id: string; kind: string }[] }
      const { tree } = await call<Tree>(page, 'projects.get', { projectId: id })
      // The sample trip is the one with more than one doc.
      const whole = tree.filter((n) => n.kind === 'doc').length > 1
      for (const n of tree) paths[whole ? n.kind : `welcome-${n.kind}`] = `/p/${id}/n/${n.id}`
      if (whole) {
        const page = `/p/${id}`
        const more = {
          files: `${page}/files`,
          automation: `${page}/automation`,
          'project-general': `${page}/settings`,
          'project-members': `${page}/settings/members`,
          'project-links': `${page}/settings/links`,
          passwords: `${page}/passwords`,
          calendar: `${page}/calendar`,
        }
        Object.assign(paths, { project: page, ...more })
      }
    }
    assert(paths.doc && paths.database && paths.app, 'the sample trip has one of each')
    // Its app is built from now on, and what is said of it differs until that is done.
    const [, , projectId, , nodeId] = paths.app.split('/')
    type Built = { building: boolean; versions: unknown[] }
    const built = async () => {
      const app = await call<Built>(page, 'apps.get', { projectId, nodeId })
      return !app.building && app.versions.length > 0
    }
    const end = Date.now() + 60_000
    while (!(await built())) {
      assert(Date.now() < end, 'the app of the sample is not built')
      await page.waitForTimeout(100)
    }
  })
  if (row === rows[0]) {
    const stranger = await open(width)
    await step(stranger, `${l} ${width}: before anyone is signed in`, async () => {
      for (const [screen, path] of [
        ['login', '/'],
        ['link-gone', '/auth/login/nothing'],
        ['invite-gone', '/auth/invite/nothing'],
      ] as const) {
        await stranger.goto(base + path)
        await settle(stranger)
        await check(stranger, l, width, screen)
        await shot(stranger, `${l}-${width}-${screen}`)
      }
    })
    await stranger.close()
  }
  const mine = await open(width, page)
  // It would go on asking its server for what is new.
  await page.close()
  const screens = {
    ...paths,
    ...Object.fromEntries(Object.entries(sections).map(([s, p]) => [`settings-${s}`, p])),
    'calendar-all': '/calendar',
    home: '/',
    changes: '/changes',
  }
  await step(mine, `${l} ${width}: ${row.name}`, () => row.run({ mine, l, width, base, screens }))
  // Also after a failure: a page left open asks the stopped server for as long as the others take.
  await browser.close()
  await stop()
}
const jobs: Job[] = checked.flatMap((l) =>
  widths.flatMap((width) => rows.map((row) => ({ l, width, row, step: track() }))),
)
const compare = track()
const waiting = rows.flatMap((row) => jobs.filter((job) => job.row === row))
/** Each keeps more than one core busy. With more at once they wait for each other, and time out on a full machine. */
const atOnce = Math.max(1, Math.floor((availableParallelism() * 2) / 3))
await Promise.all(
  Array.from({ length: Math.min(atOnce, waiting.length) }, async (_, i) => {
    for (let job = waiting.shift(); job; job = waiting.shift()) await lookAt(job, PORT + i)
  }),
)

const looks: ReadonlySet<Finding['kind']> = new Set(['wraps', 'shortened'])
const browser = await chromium.launch()
await compare(
  await openTab(await browser.newContext()),
  'every language fits where Traditional Chinese does',
  async () => {
    const wrong: string[] = []
    const worthALook: string[] = []
    for (const l of checked.filter((l) => l !== 'zh-TW')) {
      for (const width of widths) {
        const usual = all.get(`zh-TW ${width}`)
        for (const [key, f] of all.get(`${l} ${width}`) ?? []) {
          if (usual?.has(key)) continue
          const line = `${l} ${width} ${key}: ${f.words}`
          if (looks.has(f.kind)) worthALook.push(line)
          else wrong.push(line)
        }
      }
    }
    for (const [where, found] of all) console.log(`  ${where}: ${found.size} found, with the usual ones`)
    // What Traditional Chinese has as well is not of the languages, and still said: once, with its first words.
    const usual = new Map<string, string>()
    for (const width of widths)
      for (const f of all.get(`zh-TW ${width}`)?.values() ?? [])
        if (!usual.has(`${width} ${f.kind} ${f.at}`)) usual.set(`${width} ${f.kind} ${f.at}`, f.words)
    for (const [key, words] of usual) console.log(`  USUAL ${key}: ${words}`)
    for (const line of worthALook) console.log(`  LOOK  ${line}`)
    for (const line of wrong) console.log(`  WRONG ${line}`)
    assert(wrong.length === 0, `${wrong.length} do not fit, listed above`)
  },
)
await browser.close()
finish()
